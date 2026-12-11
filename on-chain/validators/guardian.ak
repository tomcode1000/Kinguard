use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval.{IntervalBound, IntervalBoundType, between}
use cardano/address
use cardano/address.{VerificationKey}
use cardano/assets.{AssetName, PolicyId, from_lovelace, lovelace_of}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use helpers.{mock_output_reference, with_settings}
use protocol_settings

// KinGuard — pocket spending validator, v2.
//
// One pocket UTxO per person (child, elderly parent, agent helper). The
// family vault is a ContractsLibrary `smart_wallet` (see off-chain
// `src/vault.ts`); the vault funds pockets, and a pocket is spent through
// this validator. The two stages compose: vault spend enforces M-of-N,
// recipient allow-list, period limits and fee cap; pocket spend enforces
// the per-person caps, freeze, and large-spend co-sign below.
//
// Caps (lovelace): per-tx cap and daily cap live in the datum so the
// guardian can set a different cap per pocket. Defaults in the off-chain
// code are 50 ADA per tx and 200 ADA per day. A spend over 20 ADA is
// "large" inside a pocket and needs the guardian to co-sign — or a
// 2-of-3 family vote (see below).
// The global freeze is the contracts-library Settings protocol:
// `pause_protocol = True` freezes every pocket at once (guardian changes
// it with an apply delay, so caps cannot be raised instantly).
// A per-pocket freeze is the datum's `frozen` flag, set by the guardian
// — or by the pocket's owner themselves, with one tap (panic freeze);
// only the guardian can unfreeze.
//
// Day 4 features (all enforced here, on chain):
// 1. Panic freeze — the owner freezes their own pocket; guardian unfreezes.
// 2. Scam shield — a payout to an address outside the pocket's allowlist
//    needs the guardian's live signature. An address the guardian adds
//    (AllowRecipient) is pending until `shield_delay_ms` has passed, then
//    it spends normally. A stranger can never be paid on first contact
//    without the guardian signing.
// 3. Curfew — child pockets (tier 0) spend 07:00–21:00 UTC, agent pockets
//    (tier 2) spend Monday–Friday UTC, read from the transaction validity
//    range, which the ledger already hands scripts as POSIX time
//    (milliseconds since the epoch — see cardano/transaction
//    `ValidityRange`). Elderly pockets (tier 1) have no curfew: grandma
//    must be able to pay for medicine at night.
//    (v3 fix, 2026-12-10: the first v2 build treated the bound as a slot
//    and added system_start + slot*1000 — a double conversion, since the
//    bound is already POSIX ms. On preprod that made the curfew hour
//    pseudo-random and spends failed about half the time. The
//    `system_start_ms` parameter is gone; the bound is used directly.)
// 4. Growing caps — every small spend (<= 20 ADA) earns one clean spend.
//    After 10 clean spends the guardian may request a cap raise; applying
//    it needs `cap_raise_delay_ms` to pass, the new cap is at most
//    100 ADA, and the clean-spend count resets to 0.
// 5. Family vote — a large spend is authorised by the guardian's signature
//    OR by any 2 of the 3 family members in the datum's `family` list.
//    (The vault's own config stays 1-of-1 in the demo; see README.)
// Inheritance (heir + inactivity claim + veto) lives in the vault-config
// Settings flow off-chain; see docs/runs/2026-12-10-preprod.md Day 4.

/// Tier of the pocket owner: 0 = child, 1 = elderly parent, 2 = agent helper.
pub type PocketDatum {
  owner: VerificationKeyHash,
  guardian: VerificationKeyHash,
  tier: Int,
  per_tx_cap: Int,
  daily_cap: Int,
  spent_today: Int,
  frozen: Bool,
  /// Small spends (<= 20 ADA) completed. Earns a cap raise at 10.
  clean_spends: Int,
  /// Recipient payment key hashes that may be paid without extra approval.
  allowlist: List<VerificationKeyHash>,
  /// The 3 family members who may approve large spends 2-of-3.
  family: List<VerificationKeyHash>,
  /// Address the guardian added, unlocking after `shield_delay_ms`.
  pending: Option<PendingRecipient>,
  /// When the guardian requested a cap raise (None = no request open).
  cap_raise_requested_at: Option<Int>,
}

/// An address the guardian added to the pocket, with the time it was added.
pub type PendingRecipient {
  hash: VerificationKeyHash,
  added_at: Int,
}

pub type Action {
  Spend
  Freeze
  Unfreeze
  Refill
  PanicFreeze
  AllowRecipient(VerificationKeyHash)
  RequestCapRaise
  ApplyCapRaise(Int)
}

/// Spends over this amount (lovelace) inside a pocket need guardian co-sign
/// (or a 2-of-3 family vote).
pub const large_spend_threshold: Int = 20_000_000

/// Hard maximum for a raised per-tx cap (lovelace).
pub const max_per_tx_cap: Int = 100_000_000

/// Clean small spends that earn a cap raise.
pub const clean_spends_for_raise: Int = 10

pub const curfew_start_hour: Int = 7
pub const curfew_end_hour: Int = 21
pub const ms_per_day: Int = 86_400_000
pub const ms_per_hour: Int = 3_600_000

fn bound_time(bound: IntervalBound) -> Option<Int> {
  when bound.bound_type is {
    IntervalBoundType.Finite(time) -> Some(time)
    _ -> None
  }
}

/// POSIX ms of the transaction, from the validity range's lower bound
/// (falling back to the upper bound). The bound is already POSIX time:
/// the ledger converts the transaction's slot range to milliseconds
/// before the script sees it, so no slot-clock conversion belongs here.
/// A spend with no finite bound has no trustworthy time, so it fails:
/// every spend must carry a validity range.
fn tx_time_ms(tx: Transaction) -> Option<Int> {
  let lower = bound_time(tx.validity_range.lower_bound)
  let upper = bound_time(tx.validity_range.upper_bound)
  when lower is {
    Some(time) -> Some(time)
    None ->
      when upper is {
        Some(time) -> Some(time)
        None -> None
      }
  }
}

fn payout_key_hash(payout: Output) -> Option<VerificationKeyHash> {
  when payout.address.payment_credential is {
    VerificationKey(vkh) -> Some(vkh)
    _ -> None
  }
}

validator guardian_gate(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  max_fee: Int,
  shield_delay_ms: Int,
  cap_raise_delay_ms: Int,
) {
  spend(
    datum: Option<PocketDatum>,
    redeemer: Action,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(pocket) = datum
    expect Some(own_input) =
      list.find(tx.inputs, fn(input) { input.output_reference == own_ref })
    expect Some(continuation) =
      list.find(
        tx.outputs,
        fn(output) { output.address == own_input.output.address },
      )
    expect InlineDatum(raw) = continuation.datum
    expect new_datum: PocketDatum = raw
    let input_lovelace = lovelace_of(own_input.output.value)
    let cont_lovelace = lovelace_of(continuation.value)
    when redeemer is {
      Spend -> {
        let settings =
          protocol_settings.read(tx, settings_policy, settings_token_name)
        let spent = input_lovelace - cont_lovelace
        // The payout is the non-pocket output carrying exactly what left.
        expect Some(payout) =
          list.find(
            tx.outputs,
            fn(output) {
              output.address != own_input.output.address
                && lovelace_of(output.value) == spent
            },
          )
        let payout_hash = payout_key_hash(payout)
        expect Some(now_ms) = tx_time_ms(tx)
        let hour = now_ms % ms_per_day / ms_per_hour
        // 1970-01-01 was a Thursday; weekday 0 = Sunday .. 6 = Saturday.
        let weekday = (now_ms / ms_per_day + 4) % 7
        let curfew_ok =
          when pocket.tier is {
            0 -> hour >= curfew_start_hour && hour < curfew_end_hour
            1 -> True
            _ -> weekday >= 1 && weekday <= 5
          }
        // Scam shield: allowlisted, or pending and its delay has passed.
        // Anything else needs the guardian's live signature (see below).
        let shield_ok =
          when payout_hash is {
            Some(h) ->
              list.has(pocket.allowlist, h)
                || when pocket.pending is {
                  Some(p) -> p.hash == h && now_ms >= p.added_at + shield_delay_ms
                  None -> False
                }
            None -> False
          }
        let guardian_signs = list.has(tx.extra_signatories, pocket.guardian)
        // Count each family member at most once: folding over the
        // family list (not the signatures) means one member's signature
        // appearing twice still counts as one vote. The old code folded
        // over extra_signatories, so [member2, member2] reached quorum.
        let family_votes =
          list.foldl(
            pocket.family,
            0,
            fn(member, count) {
              if list.has(tx.extra_signatories, member) { count + 1 } else { count }
            },
          )
        let large = spent > large_spend_threshold
        let authorised =
          if large {
            guardian_signs || family_votes >= 2
          } else {
            list.has(tx.extra_signatories, pocket.owner)
          }
        // A stranger payment always needs the guardian's live signature too.
        let shield_gate = shield_ok || guardian_signs
        let new_clean_spends =
          if spent <= large_spend_threshold {
            pocket.clean_spends + 1
          } else {
            pocket.clean_spends
          }
        and {
          !settings.pause_protocol,
          !pocket.frozen,
          curfew_ok,
          shield_gate,
          spent > 0,
          cont_lovelace >= 0,
          spent <= pocket.per_tx_cap,
          pocket.spent_today + spent <= pocket.daily_cap,
          tx.fee <= max_fee,
          authorised,
          continuation.address == own_input.output.address,
          new_datum
            == PocketDatum {
              ..pocket,
              spent_today: pocket.spent_today + spent,
              clean_spends: new_clean_spends,
            },
        }
      }
      Freeze -> {
        and {
          list.has(tx.extra_signatories, pocket.guardian),
          cont_lovelace == input_lovelace,
          new_datum == PocketDatum { ..pocket, frozen: True },
        }
      }
      Unfreeze -> {
        and {
          list.has(tx.extra_signatories, pocket.guardian),
          cont_lovelace == input_lovelace,
          new_datum == PocketDatum { ..pocket, frozen: False },
        }
      }
      Refill -> {
        and {
          list.has(tx.extra_signatories, pocket.guardian),
          cont_lovelace >= input_lovelace,
          new_datum == pocket,
        }
      }
      PanicFreeze -> {
        // The owner freezes their own pocket with one tap. Only the
        // guardian can unfreeze (Unfreeze branch above).
        and {
          list.has(tx.extra_signatories, pocket.owner),
          cont_lovelace == input_lovelace,
          new_datum == PocketDatum { ..pocket, frozen: True },
        }
      }
      AllowRecipient(hash) -> {
        expect Some(now_ms) = tx_time_ms(tx)
        and {
          list.has(tx.extra_signatories, pocket.guardian),
          cont_lovelace == input_lovelace,
          new_datum == PocketDatum {
            ..pocket,
            pending: Some(PendingRecipient { hash, added_at: now_ms }),
          },
        }
      }
      RequestCapRaise -> {
        expect Some(now_ms) = tx_time_ms(tx)
        and {
          list.has(tx.extra_signatories, pocket.guardian),
          pocket.clean_spends >= clean_spends_for_raise,
          cont_lovelace == input_lovelace,
          new_datum == PocketDatum {
            ..pocket,
            cap_raise_requested_at: Some(now_ms),
          },
        }
      }
      ApplyCapRaise(new_cap) -> {
        expect Some(now_ms) = tx_time_ms(tx)
        expect Some(requested_at) = pocket.cap_raise_requested_at
        and {
          list.has(tx.extra_signatories, pocket.guardian),
          now_ms >= requested_at + cap_raise_delay_ms,
          new_cap > pocket.per_tx_cap,
          new_cap <= max_per_tx_cap,
          cont_lovelace == input_lovelace,
          new_datum == PocketDatum {
            ..pocket,
            per_tx_cap: new_cap,
            cap_raise_requested_at: None,
            clean_spends: 0,
          },
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const test_owner: VerificationKeyHash =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const test_guardian: VerificationKeyHash =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const test_member2: VerificationKeyHash =
  #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const test_member3: VerificationKeyHash =
  #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const test_stranger: VerificationKeyHash =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

/// The tests pass POSIX times directly, exactly as the ledger hands
/// them to the script (see `tx_time_ms`): no slot conversion anywhere.
const test_shield_delay: Int = 86_400_000
const test_cap_raise_delay: Int = 86_400_000

/// Thursday 2026-12-10 19:00 UTC — inside the child curfew, a weekday.
const test_time: Int = 1_796_929_200_000
/// Same day 23:00 UTC — outside the child curfew.
const test_time_night: Int = 1_796_943_600_000
/// Same day 07:00 UTC — curfew start (inclusive).
const test_time_morning: Int = 1_796_886_000_000
/// Same day 21:00 UTC — curfew end (exclusive).
const test_time_evening: Int = 1_796_936_400_000
/// Friday 2026-12-11 10:00 UTC — a weekday morning.
const test_time_friday: Int = 1_796_983_200_000
/// Saturday 2026-12-12 19:00 UTC — a weekend evening.
const test_time_saturday: Int = 1_797_102_000_000
/// Friday 2026-12-11 19:00 UTC — 24h after the 19:00 add (shield delay).
const test_time_friday_evening: Int = 1_797_015_600_000
/// Friday 2026-12-11 12:00 UTC — a midday spend the next day.
const test_time_noon_next_day: Int = 1_796_990_400_000
/// Thursday 2026-12-10 06:59 UTC — one minute before the child curfew starts.
const test_time_06_59: Int = 1_796_885_940_000
/// Thursday 2026-12-10 20:59 UTC — one minute before the child curfew ends.
const test_time_20_59: Int = 1_796_936_340_000
/// Thursday 2026-12-10 21:01 UTC — one minute after the child curfew ends.
const test_time_21_01: Int = 1_796_936_460_000
/// Sunday 2026-12-13 19:00 UTC — a weekend evening.
const test_time_sunday: Int = 1_797_188_400_000
/// Monday 2026-12-14 00:00 UTC — the first minute of the working week.
const test_time_monday_midnight: Int = 1_797_206_400_000
/// Friday 2026-12-11 20:59 UTC — a weekday evening.
const test_time_friday_20_59: Int = 1_797_022_740_000
/// Saturday 2026-12-12 00:00 UTC — the first minute of the weekend.
const test_time_saturday_midnight: Int = 1_797_033_600_000
/// Friday 2026-12-11 18:59:59.999 UTC — 1 ms before the 24h shield /
/// cap-raise delay that started Thursday 19:00.
const test_time_1ms_before_delay: Int = 1_797_015_599_999

const test_pocket = PocketDatum {
  owner: test_owner,
  guardian: test_guardian,
  tier: 0,
  per_tx_cap: 50_000_000,
  daily_cap: 200_000_000,
  spent_today: 0,
  frozen: False,
  clean_spends: 0,
  allowlist: [test_owner, test_guardian],
  family: [test_guardian, test_member2, test_member3],
  pending: None,
  cap_raise_requested_at: None,
}

/// The pocket's address in tests: a script address, like the real
/// guardian_gate address on chain (never a key address, so it cannot be
/// confused with a payout output).
fn pocket_address() -> address.Address {
  address.from_script(
    #"22222222222222222222222222222222222222222222222222222222",
  )
}

fn pocket_input(value: Int) -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: Output {
      address: pocket_address(),
      value: from_lovelace(value),
      datum: InlineDatum(test_pocket),
      reference_script: None,
    },
  }
}

fn payout_output(vkh: VerificationKeyHash, value: Int) -> Output {
  Output {
    address: address.from_verification_key(vkh),
    value: from_lovelace(value),
    datum: NoDatum,
    reference_script: None,
  }
}

fn with_time(tx: Transaction, time_ms: Int) -> Transaction {
  Transaction { ..tx, validity_range: between(time_ms, time_ms + 600_000) }
}

/// A spend-shaped tx: input 100 ADA, payout to `payout_vkh`, continuation
/// back to the pocket, validity Thursday 2026-12-10 19:00 UTC.
fn pocket_tx(
  cont_value: Int,
  cont_datum: PocketDatum,
  signers: List<VerificationKeyHash>,
  fee: Int,
) -> Transaction {
  pocket_tx_to(cont_value, cont_datum, signers, fee, test_owner)
}

fn pocket_tx_to(
  cont_value: Int,
  cont_datum: PocketDatum,
  signers: List<VerificationKeyHash>,
  fee: Int,
  payout_vkh: VerificationKeyHash,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [pocket_input(100_000_000)],
    outputs: [
      payout_output(payout_vkh, 100_000_000 - cont_value),
      Output {
        address: pocket_address(),
        value: from_lovelace(cont_value),
        datum: InlineDatum(cont_datum),
        reference_script: None,
      },
    ],
    extra_signatories: signers,
    fee,
    validity_range: between(test_time, test_time + 600_000),
  }
}

fn run_spend(tx: Transaction) -> Bool {
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(test_pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

fn run_action(action: Action, tx: Transaction) -> Bool {
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(test_pocket),
    action,
    mock_output_reference(0),
    tx,
  )
}

test success_child_spends_10_ada() {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test success_agent_spends_10_ada() {
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        payout_output(test_owner, 10_000_000),
        Output {
          address: pocket_address(),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(
            PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
      validity_range: between(test_time, test_time + 600_000),
    }
      |> with_settings(False)
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

test success_large_spend_with_guardian_cosign() {
  // 30 ADA is over the 20 ADA large-spend threshold, so the guardian signs.
  // A large spend does not earn a clean spend.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_agent_spends_500_ada_over_cap() fail {
  // 500 ADA exceeds the 50 ADA per-tx cap (pocket holds 600 ADA).
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(600_000_000)],
      outputs: [
        payout_output(test_owner, 500_000_000),
        Output {
          address: pocket_address(),
          value: from_lovelace(100_000_000),
          datum: InlineDatum(
            PocketDatum { ..test_pocket, spent_today: 500_000_000 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
      validity_range: between(test_time, test_time + 600_000),
    }
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_over_daily_cap() fail {
  // 190 ADA already spent today + 20 ADA now exceeds the 200 ADA daily cap.
  let pocket = PocketDatum { ..test_pocket, spent_today: 190_000_000 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        payout_output(test_owner, 20_000_000),
        Output {
          address: pocket_address(),
          value: from_lovelace(80_000_000),
          datum: InlineDatum(
            PocketDatum { ..pocket, spent_today: 210_000_000 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
      validity_range: between(test_time, test_time + 600_000),
    }
      |> with_settings(False)
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

test fail_large_spend_without_guardian_cosign() fail {
  // 30 ADA without the guardian's signature (and without a family vote).
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_with_100_ada_fee_over_fee_cap() fail {
  // Fee 100 ADA exceeds the 2 ADA fee cap.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      100_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_when_globally_paused() fail {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(True)
  run_spend(tx)
}

test fail_spend_when_pocket_frozen() fail {
  let pocket = PocketDatum { ..test_pocket, frozen: True }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        payout_output(test_owner, 10_000_000),
        Output {
          address: pocket_address(),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(
            PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
      validity_range: between(test_time, test_time + 600_000),
    }
      |> with_settings(False)
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

test fail_spend_without_settings_reference() fail {
  run_spend(
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    ),
  )
}

test success_guardian_freezes_pocket() {
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action(Freeze, tx)
}

test fail_child_cannot_freeze_pocket() fail {
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_action(Freeze, tx)
}

test success_guardian_refills_pocket() {
  let tx =
    pocket_tx(150_000_000, test_pocket, [test_guardian], 1_000_000)
      |> with_settings(False)
  run_action(Refill, tx)
}

// ------------------------- BOUNDARY & COVERAGE TESTS ------------------------

// Helpers for tests that need a pocket datum other than `test_pocket`.
fn pocket_input_with(pocket: PocketDatum, value: Int) -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: Output {
      address: pocket_address(),
      value: from_lovelace(value),
      datum: InlineDatum(pocket),
      reference_script: None,
    },
  }
}

fn spend_tx(
  input_value: Int,
  pocket: PocketDatum,
  cont_value: Int,
  cont_datum: PocketDatum,
  signers: List<VerificationKeyHash>,
  fee: Int,
) -> Transaction {
  spend_tx_to(input_value, pocket, cont_value, cont_datum, signers, fee, test_owner)
}

fn spend_tx_to(
  input_value: Int,
  pocket: PocketDatum,
  cont_value: Int,
  cont_datum: PocketDatum,
  signers: List<VerificationKeyHash>,
  fee: Int,
  payout_vkh: VerificationKeyHash,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [pocket_input_with(pocket, input_value)],
    outputs: [
      payout_output(payout_vkh, input_value - cont_value),
      Output {
        address: pocket_address(),
        value: from_lovelace(cont_value),
        datum: InlineDatum(cont_datum),
        reference_script: None,
      },
    ],
    extra_signatories: signers,
    fee,
    validity_range: between(test_time, test_time + 600_000),
  }
}

fn run_spend_with(pocket: PocketDatum, tx: Transaction) -> Bool {
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

fn run_action_with(pocket: PocketDatum, action: Action, tx: Transaction) -> Bool {
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    test_shield_delay,
    test_cap_raise_delay,
    Some(pocket),
    action,
    mock_output_reference(0),
    tx,
  )
}

// --- Per-tx cap boundary: exactly 50 ADA passes, 51 ADA fails. ---
// 50 ADA is over the 20 ADA large-spend threshold, so the guardian signs.
test success_spend_exactly_per_tx_cap_50_ada() {
  let tx =
    pocket_tx(
      50_000_000,
      PocketDatum { ..test_pocket, spent_today: 50_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_51_ada_over_per_tx_cap() fail {
  let tx =
    pocket_tx(
      49_000_000,
      PocketDatum { ..test_pocket, spent_today: 51_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Daily cap boundary: 150 + 50 = 200 exactly passes, 150 + 51 fails. ---
test success_spend_exactly_daily_cap_200_ada() {
  let pocket = PocketDatum { ..test_pocket, spent_today: 150_000_000 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      50_000_000,
      PocketDatum { ..pocket, spent_today: 200_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_spend_201_ada_over_daily_cap() fail {
  let pocket = PocketDatum { ..test_pocket, spent_today: 150_000_000 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      49_000_000,
      PocketDatum { ..pocket, spent_today: 201_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

// --- Fee cap boundary: exactly 2 ADA passes, 2 ADA + 1 lovelace fails. ---
test success_spend_with_fee_exactly_2_ada() {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      2_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_with_fee_2_ada_plus_1_lovelace() fail {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      2_000_001,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Zero and negative spends. ---
test fail_spend_zero() fail {
  // Nothing leaves the pocket: spent = 0, continuation datum unchanged.
  let tx =
    pocket_tx(100_000_000, test_pocket, [test_owner], 1_000_000)
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_more_than_pocket_holds() fail {
  // Spend 110 ADA from a 100 ADA pocket: continuation would be -10 ADA.
  // Fails on the per-tx cap (110 > 50) before the value even matters.
  let tx =
    pocket_tx(
      -10_000_000,
      PocketDatum { ..test_pocket, spent_today: 110_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_negative_continuation_with_raised_caps() fail {
  // Same over-spend, but with caps raised so the caps alone would allow it:
  // the validator must still reject a negative continuation value.
  let pocket =
    PocketDatum {
      ..test_pocket,
      per_tx_cap: 200_000_000,
      daily_cap: 500_000_000,
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      -10_000_000,
      PocketDatum { ..pocket, spent_today: 110_000_000 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

// --- Wrong signer. ---
test fail_small_spend_signed_only_by_guardian() fail {
  // A small spend needs the owner's signature; the guardian alone is not
  // enough (the guardian only substitutes for large spends).
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_small_spend_signed_by_nobody() fail {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test success_large_spend_signed_by_owner_and_guardian() {
  // 30 ADA is large: the guardian must co-sign; the owner signing too is
  // fine — the guardian's presence is what the validator checks.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_owner, test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Large-spend threshold boundary: exactly 20 ADA is not "large". ---
test success_spend_exactly_20_ada_owner_only() {
  let tx =
    pocket_tx(
      80_000_000,
      PocketDatum { ..test_pocket, spent_today: 20_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_20_ada_plus_1_lovelace_owner_only() fail {
  let tx =
    pocket_tx(
      79_999_999,
      PocketDatum { ..test_pocket, spent_today: 20_000_001 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Tier coverage: elder tier 1 spends, and the tier survives the spend. ---
test success_elder_spends_10_ada() {
  let pocket = PocketDatum { ..test_pocket, tier: 1 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_agent_tier_spend_preserves_tier() {
  // Agent tier 2 (covered for success already); here the continuation datum
  // must keep tier 2 — covered by the datum equality, made explicit.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_spend_continuation_changes_tier() fail {
  // The continuation datum flips the tier from child (0) to agent (2).
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        tier: 2,
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- spent_today must advance by exactly the amount spent. ---
test fail_spend_continuation_with_wrong_spent_today() fail {
  // Spends 10 ADA but the continuation datum claims only 5 ADA spent today.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 5_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Freeze / Unfreeze. ---
test success_guardian_unfreezes_pocket() {
  let pocket = PocketDatum { ..test_pocket, frozen: True }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, frozen: False },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, Unfreeze, tx)
}

test fail_child_cannot_unfreeze_pocket() fail {
  let pocket = PocketDatum { ..test_pocket, frozen: True }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, frozen: False },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, Unfreeze, tx)
}

test fail_freeze_with_changed_value() fail {
  // Freeze must preserve the pocket's value: 10 ADA may not leave with it.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action(Freeze, tx)
}

test success_freeze_already_frozen_pocket() {
  // Freezing a pocket that is already frozen is a no-op the guardian may do.
  let pocket = PocketDatum { ..test_pocket, frozen: True }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, frozen: True },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, Freeze, tx)
}

test success_freeze_without_settings_reference() {
  // The Freeze branch never reads Settings, so it works with no reference
  // input at all (unlike Spend, which fails without one).
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_guardian],
      1_000_000,
    )
  run_action(Freeze, tx)
}

// --- Refill. ---
test fail_refill_decreasing_value() fail {
  // A refill may not take value out of the pocket.
  let tx =
    pocket_tx(90_000_000, test_pocket, [test_guardian], 1_000_000)
      |> with_settings(False)
  run_action(Refill, tx)
}

test success_refill_same_value() {
  // A zero top-up keeps the value and the datum exactly as they are.
  let tx =
    pocket_tx(100_000_000, test_pocket, [test_guardian], 1_000_000)
      |> with_settings(False)
  run_action(Refill, tx)
}

test fail_refill_by_owner() fail {
  // Only the guardian may refill; the owner signing alone is not enough.
  let tx =
    pocket_tx(150_000_000, test_pocket, [test_owner], 1_000_000)
      |> with_settings(False)
  run_action(Refill, tx)
}

test success_refill_preserves_spent_today_and_frozen() {
  // A refill on a frozen pocket with 30 ADA already spent today keeps both
  // fields: the datum must be unchanged, whatever the pocket's state.
  let pocket =
    PocketDatum { ..test_pocket, spent_today: 30_000_000, frozen: True }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      150_000_000,
      pocket,
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, Refill, tx)
}

// --- Continuation datum tampering. ---
test fail_spend_continuation_changes_per_tx_cap() fail {
  // The continuation datum quietly raises the per-tx cap from 50 to 60 ADA.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        per_tx_cap: 60_000_000,
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_at_different_address() fail {
  // The only output goes to the guardian's address, not back to the pocket:
  // there is no continuation UTxO at the pocket address at all.
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        Output {
          address: address.from_verification_key(test_guardian),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(
            PocketDatum { ..test_pocket, spent_today: 10_000_000 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
    }
      |> with_settings(False)
  run_spend(tx)
}

// ------------------------- DAY 4 FEATURE TESTS -------------------------

// --- 1. Panic freeze: the owner freezes their own pocket. ---
test success_owner_panic_freezes_pocket() {
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_action(PanicFreeze, tx)
}

test fail_guardian_cannot_panic_freeze() fail {
  // Panic freeze is the owner's tap, not the guardian's: the guardian
  // signing alone must not freeze a pocket through this redeemer.
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action(PanicFreeze, tx)
}

test success_guardian_unfreezes_after_panic_freeze() {
  // After a panic freeze, only the guardian can unfreeze.
  let pocket = PocketDatum { ..test_pocket, frozen: True }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, frozen: False },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, Unfreeze, tx)
}

test fail_panic_freeze_with_changed_value() fail {
  // A panic freeze may not take value out of the pocket.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_action(PanicFreeze, tx)
}

// --- 2. Scam shield: allowlist, stranger, pending recipient. ---
test fail_spend_to_stranger_without_guardian() fail {
  // A payout to an address outside the allowlist, signed by the owner
  // alone, is refused — the scammer's first payment is the trap.
  let tx =
    pocket_tx_to(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
      test_stranger,
    )
      |> with_settings(False)
  run_spend(tx)
}

test success_spend_to_stranger_with_guardian_cosign() {
  // The same stranger payment, co-signed live by the guardian, goes
  // through: the guardian can approve a new recipient on the spot.
  let tx =
    pocket_tx_to(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner, test_guardian],
      1_000_000,
      test_stranger,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_to_pending_recipient_before_delay() fail {
  // The guardian added the stranger at 19:00 Thursday; the spend is at
  // the same time, 24h before the address unlocks.
  let pocket =
    PocketDatum {
      ..test_pocket,
      pending: Some(PendingRecipient {
        hash: test_stranger,
        added_at: 1_796_929_200_000,
      }),
    }
  let tx =
    spend_tx_to(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
      test_stranger,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_spend_to_pending_recipient_after_delay() {
  // Same pending recipient, but the spend is Friday 19:00 — exactly 24h
  // after it was added, so the address has unlocked.
  let pocket =
    PocketDatum {
      ..test_pocket,
      pending: Some(PendingRecipient {
        hash: test_stranger,
        added_at: 1_796_929_200_000,
      }),
    }
  let tx =
    spend_tx_to(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
      test_stranger,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_guardian_adds_recipient() {
  // AllowRecipient: guardian-only, records the address and the time.
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum {
        ..test_pocket,
        pending: Some(PendingRecipient {
          hash: test_stranger,
          added_at: 1_796_929_200_000,
        }),
      },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action(AllowRecipient(test_stranger), tx)
}

test fail_owner_cannot_add_recipient() fail {
  // Only the guardian may add a recipient to the pocket.
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum {
        ..test_pocket,
        pending: Some(PendingRecipient {
          hash: test_stranger,
          added_at: 1_796_929_200_000,
        }),
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_action(AllowRecipient(test_stranger), tx)
}

// --- 3. Curfew: child hours, agent weekdays, elder exempt. ---
test fail_child_spend_at_23_00() fail {
  // Child pocket, Thursday 23:00 UTC — past the 21:00 curfew.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_night)
      |> with_settings(False)
  run_spend(tx)
}

test success_child_spend_at_07_00() {
  // Child pocket, Thursday 07:00 UTC — curfew start, inclusive.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_morning)
      |> with_settings(False)
  run_spend(tx)
}

test fail_child_spend_at_21_00() fail {
  // Child pocket, Thursday 21:00 UTC — curfew end, exclusive.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_evening)
      |> with_settings(False)
  run_spend(tx)
}

test fail_agent_spend_on_saturday() fail {
  // Agent pocket, Saturday 19:00 UTC — agents work weekdays only.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_saturday)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_agent_spend_on_friday() {
  // Agent pocket, Friday 10:00 UTC — a weekday, inside hours.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_friday)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_elder_spend_at_23_00() {
  // Elderly pocket, Thursday 23:00 UTC — no curfew for grandma.
  let pocket = PocketDatum { ..test_pocket, tier: 1 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_night)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_spend_without_validity_range() fail {
  // No finite validity bound, so the validator has no trustworthy time
  // for the curfew check and refuses the spend.
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        payout_output(test_owner, 10_000_000),
        Output {
          address: pocket_address(),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(
            PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
    }
      |> with_settings(False)
  run_spend(tx)
}

// --- 4. Growing caps: clean spends, request, apply. ---
test success_small_spend_earns_clean_spend() {
  // A 10 ADA spend advances clean_spends 9 -> 10: the child has earned
  // the right to ask for a higher cap.
  let pocket = PocketDatum { ..test_pocket, clean_spends: 9 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 10 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_large_spend_earns_no_clean_spend() {
  // A 30 ADA spend does not earn a clean spend.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000, clean_spends: 0 },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_cap_raise_request_with_9_clean_spends() fail {
  // 9 clean spends are not enough; 10 are needed.
  let pocket = PocketDatum { ..test_pocket, clean_spends: 9 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, cap_raise_requested_at: Some(1_796_929_200_000) },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, RequestCapRaise, tx)
}

test success_cap_raise_request_with_10_clean_spends() {
  let pocket = PocketDatum { ..test_pocket, clean_spends: 10 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, cap_raise_requested_at: Some(1_796_929_200_000) },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, RequestCapRaise, tx)
}

test fail_cap_raise_apply_before_delay() fail {
  // Requested Thursday 19:00, applied at the same time — the delay
  // (24h in the test parameters) has not passed.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        per_tx_cap: 60_000_000,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(60_000_000), tx)
}

test success_cap_raise_apply_after_delay() {
  // Requested Thursday 19:00, applied Friday 19:00 — exactly 24h later.
  // New cap 60 ADA, request cleared, clean spends reset to 0.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        per_tx_cap: 60_000_000,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(60_000_000), tx)
}

test fail_cap_raise_apply_over_100_ada() fail {
  // A raise to 101 ADA breaks the 100 ADA hard maximum.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        per_tx_cap: 101_000_000,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(101_000_000), tx)
}

test fail_cap_raise_apply_without_request() fail {
  // No cap-raise request is open, so there is nothing to apply.
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum {
        ..test_pocket,
        per_tx_cap: 60_000_000,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_action(ApplyCapRaise(60_000_000), tx)
}

// --- 5. Family vote: 2-of-3 approves a large spend. ---
test success_large_spend_with_family_vote() {
  // 30 ADA, signed by two family members (not the guardian): the vote
  // approves the spend.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_member2, test_member3],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_large_spend_with_one_family_vote() fail {
  // 30 ADA, signed by one family member only: one vote is not a quorum.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_member2],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_large_spend_with_family_vote_to_stranger() fail {
  // Two family votes approve the amount — but the payout is a stranger,
  // and the scam shield still needs the guardian's live signature.
  let tx =
    pocket_tx_to(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_member2, test_member3],
      1_000_000,
      test_stranger,
    )
      |> with_settings(False)
  run_spend(tx)
}

test success_spend_noon_next_day() {
  // Tomorrow 2026-12-11 12:00 UTC: child curfew allows midday spends.
  // Regression test for the v3 time fix: the old code treated this
  // POSIX time as a slot and failed the spend on the live chain.
  let tx =
    pocket_tx(
      95_000_000,
      PocketDatum { ..test_pocket, spent_today: 5_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
      |> with_time(test_time_noon_next_day)
  run_spend(tx)
}

// ----------------- STRESS TESTS (added 2026-12-11) -----------------
// Boundary and just-past-boundary checks for the pocket validator.
// Every test below is new: the pre-existing suite already covers the
// 50/51 ADA per-tx cap, 150+50/51 daily cap, 2 ADA fee, zero spend,
// negative continuation, 20/20+1 ADA threshold, guardian-only small
// spend, per-tx-cap/tier/spent_today datum tampering, freeze/unfreeze,
// refill, panic freeze by owner/guardian, shield allow/pending at the
// delay, curfew 07:00/21:00/23:00/Saturday/Friday, cap-raise 9/10 and
// apply at/before the delay, 101 ADA cap, no request, family vote
// member2+member3 and 1-of-3, no validity range, no Settings reference.

// --- Daily cap, second boundary: 190 + 10 = 200 exactly passes. ---
test success_spend_daily_cap_190_plus_10_exactly_200() {
  let pocket = PocketDatum { ..test_pocket, spent_today: 190_000_000 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 200_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_spend_daily_cap_200_plus_1_ada() fail {
  // 200 ADA already spent today + 1 ADA now = 201 > 200 daily cap.
  let pocket = PocketDatum { ..test_pocket, spent_today: 200_000_000 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      99_000_000,
      PocketDatum { ..pocket, spent_today: 201_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

// --- Wrong signer: a stranger's signature alone authorises nothing. ---
test fail_small_spend_signed_by_stranger_only() fail {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_stranger],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Family vote: every quorum shape. ---
test success_large_spend_family_vote_guardian_plus_member2() {
  // 30 ADA, guardian + member2: two of the three family members.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_guardian, test_member2],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test success_large_spend_family_vote_all_three() {
  // 30 ADA, all three family members voting: a full quorum.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_guardian, test_member2, test_member3],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_large_spend_wrong_voter_stranger_plus_member() fail {
  // 30 ADA, one family member plus a stranger: the stranger is not
  // family, so this is still only one vote.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_stranger, test_member2],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_large_spend_duplicate_family_vote_counts_once() fail {
  // 30 ADA, the same family member listed twice: one person is one
  // vote, however many times their signature appears. Regression test
  // for the duplicate-vote counting bug (see validator fix, 2026-12-11):
  // the vote used to be counted per signature, so this passed.
  let tx =
    pocket_tx(
      70_000_000,
      PocketDatum { ..test_pocket, spent_today: 30_000_000 },
      [test_member2, test_member2],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Wrong tier: tiers outside 0/1/2 fall through to the agent rule.
// (Documented behaviour, not a rejection: the validator's curfew has
// no tier-range check, so an unknown tier is treated like an agent —
// weekday-only, no hour limit. See the report for the hardening note.)
test success_tier_3_spends_like_agent_on_weekday() {
  let pocket = PocketDatum { ..test_pocket, tier: 3 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_tier_3_spend_on_saturday() fail {
  let pocket = PocketDatum { ..test_pocket, tier: 3 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_saturday)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_tier_minus_1_spends_like_agent_on_weekday() {
  let pocket = PocketDatum { ..test_pocket, tier: -1 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_tier_minus_1_spend_on_saturday() fail {
  let pocket = PocketDatum { ..test_pocket, tier: -1 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_saturday)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

// --- Continuation datum tampering: every remaining field. ---
test fail_spend_continuation_changes_daily_cap() fail {
  // The continuation datum quietly raises the daily cap 200 -> 250 ADA.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        daily_cap: 250_000_000,
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_changes_owner() fail {
  // The continuation datum swaps the owner to the stranger.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        owner: test_stranger,
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_changes_guardian() fail {
  // The continuation datum swaps the guardian to the stranger.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        guardian: test_stranger,
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_flips_frozen_flag() fail {
  // The spend itself flips the pocket to frozen in the continuation.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        frozen: True,
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_wrong_clean_spends() fail {
  // A 10 ADA spend must earn a clean spend (0 -> 1); the continuation
  // claims it stayed at 0, hiding the child's progress.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 0 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_changes_allowlist() fail {
  // The continuation datum empties the allowlist mid-spend.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        allowlist: [],
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_changes_family() fail {
  // The continuation datum swaps member3 for the stranger, so a future
  // "family vote" could be cast by an outsider.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        family: [test_guardian, test_member2, test_stranger],
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_continuation_changes_pending() fail {
  // The continuation datum invents a pending recipient (the stranger)
  // that the guardian never added.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum {
        ..test_pocket,
        pending: Some(PendingRecipient {
          hash: test_stranger,
          added_at: 1_796_929_200_000,
        }),
        spent_today: 10_000_000,
        clean_spends: 1,
      },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_spend(tx)
}

// --- Frozen and globally paused at the same time. ---
test fail_spend_frozen_and_paused_together() fail {
  let pocket = PocketDatum { ..test_pocket, frozen: True }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_settings(True)
  run_spend_with(pocket, tx)
}

// --- Curfew edges, minute by minute. ---
test fail_child_spend_at_06_59() fail {
  // Child pocket, Thursday 06:59 UTC — one minute before curfew starts.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_06_59)
      |> with_settings(False)
  run_spend(tx)
}

test success_child_spend_at_20_59() {
  // Child pocket, Thursday 20:59 UTC — the last minute inside curfew.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_20_59)
      |> with_settings(False)
  run_spend(tx)
}

test fail_child_spend_at_21_01() fail {
  // Child pocket, Thursday 21:01 UTC — one minute past curfew end.
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_21_01)
      |> with_settings(False)
  run_spend(tx)
}

test fail_agent_spend_on_sunday() fail {
  // Agent pocket, Sunday 19:00 UTC — agents work weekdays only.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_sunday)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_agent_spend_monday_00_00() {
  // Agent pocket, Monday 00:00 UTC — the first minute of the working
  // week; agents have a weekday rule, not an hour rule.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_monday_midnight)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_agent_spend_friday_20_59() {
  // Agent pocket, Friday 20:59 UTC — a weekday evening, still allowed.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_friday_20_59)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_agent_spend_saturday_00_00() fail {
  // Agent pocket, Saturday 00:00 UTC — the weekend starts at midnight.
  let pocket = PocketDatum { ..test_pocket, tier: 2 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_saturday_midnight)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_elder_spend_on_saturday() {
  // Elderly pocket, Saturday 19:00 UTC — no curfew for grandma, and
  // no weekday rule either.
  let pocket = PocketDatum { ..test_pocket, tier: 1 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_saturday)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

// --- Scam shield edges. ---
test fail_spend_to_pending_recipient_1ms_before_delay() fail {
  // The guardian added the stranger Thursday 19:00; the spend is
  // Friday 18:59:59.999 — 1 ms before the 24h delay has passed.
  let pocket =
    PocketDatum {
      ..test_pocket,
      pending: Some(PendingRecipient {
        hash: test_stranger,
        added_at: 1_796_929_200_000,
      }),
    }
  let tx =
    spend_tx_to(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
      test_stranger,
    )
      |> with_time(test_time_1ms_before_delay)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test success_spend_to_allowlisted_stranger_owner_only() {
  // A stranger the guardian put on the allowlist pays normally, with
  // the owner's signature alone — no live guardian co-sign needed.
  let pocket =
    PocketDatum { ..test_pocket, allowlist: [test_owner, test_guardian, test_stranger] }
  let tx =
    spend_tx_to(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
      test_stranger,
    )
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

test fail_spend_to_script_address_payout() fail {
  // The payout goes to a script address, which has no payment key
  // hash: the shield cannot allowlist it and the guardian did not
  // co-sign, so the spend is refused.
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        Output {
          address: address.from_script(
            #"33333333333333333333333333333333333333333333333333333333",
          ),
          value: from_lovelace(10_000_000),
          datum: NoDatum,
          reference_script: None,
        },
        Output {
          address: pocket_address(),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(
            PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
      validity_range: between(test_time, test_time + 600_000),
    }
      |> with_settings(False)
  run_spend(tx)
}

test fail_spend_to_other_address_while_pending_open() fail {
  // A pending recipient unlocks only that one address: paying a
  // different stranger (member2, not allowlisted) while the stranger's
  // pending entry is open is still refused without the guardian.
  let pocket =
    PocketDatum {
      ..test_pocket,
      pending: Some(PendingRecipient {
        hash: test_stranger,
        added_at: 1_796_929_200_000,
      }),
    }
  let tx =
    spend_tx_to(
      100_000_000,
      pocket,
      90_000_000,
      PocketDatum { ..pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      1_000_000,
      test_member2,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_spend_with(pocket, tx)
}

// --- Panic freeze: a stranger cannot freeze someone else's pocket. ---
test fail_stranger_cannot_panic_freeze() fail {
  let tx =
    pocket_tx(
      100_000_000,
      PocketDatum { ..test_pocket, frozen: True },
      [test_stranger],
      1_000_000,
    )
      |> with_settings(False)
  run_action(PanicFreeze, tx)
}

// --- AllowRecipient overwrites an earlier pending recipient. ---
test success_guardian_overwrites_pending_recipient() {
  // The stranger was pending since Thursday 19:00; the guardian now
  // replaces them with member2, stamped at the current time.
  let pocket =
    PocketDatum {
      ..test_pocket,
      pending: Some(PendingRecipient {
        hash: test_stranger,
        added_at: 1_796_929_200_000,
      }),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        pending: Some(PendingRecipient {
          hash: test_member2,
          added_at: 1_796_929_200_000,
        }),
      },
      [test_guardian],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, AllowRecipient(test_member2), tx)
}

// --- RequestCapRaise: only the guardian may ask. ---
test fail_owner_cannot_request_cap_raise() fail {
  let pocket = PocketDatum { ..test_pocket, clean_spends: 10 }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum { ..pocket, cap_raise_requested_at: Some(1_796_929_200_000) },
      [test_owner],
      1_000_000,
    )
      |> with_settings(False)
  run_action_with(pocket, RequestCapRaise, tx)
}

// --- ApplyCapRaise edges. ---
test fail_cap_raise_apply_1ms_before_delay() fail {
  // Requested Thursday 19:00, applied Friday 18:59:59.999 — 1 ms early.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        per_tx_cap: 60_000_000,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_time(test_time_1ms_before_delay)
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(60_000_000), tx)
}

test fail_cap_raise_apply_same_cap_as_old() fail {
  // A "raise" to the same 50 ADA cap is not a raise.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(50_000_000), tx)
}

test success_cap_raise_apply_to_exactly_100_ada() {
  // A raise to exactly the 100 ADA hard maximum is allowed.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        per_tx_cap: 100_000_000,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_guardian],
      1_000_000,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(100_000_000), tx)
}

test fail_cap_raise_apply_by_owner() fail {
  // Only the guardian may apply a cap raise, even after the delay.
  let pocket =
    PocketDatum {
      ..test_pocket,
      clean_spends: 10,
      cap_raise_requested_at: Some(1_796_929_200_000),
    }
  let tx =
    spend_tx(
      100_000_000,
      pocket,
      100_000_000,
      PocketDatum {
        ..pocket,
        per_tx_cap: 60_000_000,
        cap_raise_requested_at: None,
        clean_spends: 0,
      },
      [test_owner],
      1_000_000,
    )
      |> with_time(test_time_friday_evening)
      |> with_settings(False)
  run_action_with(pocket, ApplyCapRaise(60_000_000), tx)
}

// --- Fee floor: a zero fee is within the 2 ADA cap. ---
test success_spend_with_zero_fee() {
  let tx =
    pocket_tx(
      90_000_000,
      PocketDatum { ..test_pocket, spent_today: 10_000_000, clean_spends: 1 },
      [test_owner],
      0,
    )
      |> with_settings(False)
  run_spend(tx)
}
