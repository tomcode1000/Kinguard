use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address
use cardano/assets.{AssetName, PolicyId, from_lovelace, lovelace_of}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use helpers.{mock_output_reference, with_settings}
use protocol_settings

// Family Guardian Wallet — pocket spending validator.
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
// "large" inside a pocket and needs the guardian to co-sign as well.
// The global freeze is the contracts-library Settings protocol:
// `pause_protocol = True` freezes every pocket at once (guardian changes
// it with an apply delay, so caps cannot be raised instantly).
// A per-pocket freeze is the datum's `frozen` flag, set by the guardian.

/// Tier of the pocket owner: 0 = child, 1 = elderly parent, 2 = agent helper.
pub type PocketDatum {
  owner: VerificationKeyHash,
  guardian: VerificationKeyHash,
  tier: Int,
  per_tx_cap: Int,
  daily_cap: Int,
  spent_today: Int,
  frozen: Bool,
}

pub type Action {
  Spend
  Freeze
  Unfreeze
  Refill
}

/// Spends over this amount (lovelace) inside a pocket need guardian co-sign.
pub const large_spend_threshold: Int = 20_000_000

validator guardian_gate(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  max_fee: Int,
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
        let authorised =
          if spent > large_spend_threshold {
            list.has(tx.extra_signatories, pocket.guardian)
          } else {
            list.has(tx.extra_signatories, pocket.owner)
          }
        and {
          !settings.pause_protocol,
          !pocket.frozen,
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

const test_pocket = PocketDatum {
  owner: test_owner,
  guardian: test_guardian,
  tier: 0,
  per_tx_cap: 50_000_000,
  daily_cap: 200_000_000,
  spent_today: 0,
  frozen: False,
}

fn pocket_input(value: Int) -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: Output {
      address: address.from_verification_key(test_owner),
      value: from_lovelace(value),
      datum: InlineDatum(test_pocket),
      reference_script: None,
    },
  }
}

fn pocket_tx(
  cont_value: Int,
  cont_datum: PocketDatum,
  signers: List<VerificationKeyHash>,
  fee: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [pocket_input(100_000_000)],
    outputs: [
      Output {
        address: address.from_verification_key(test_owner),
        value: from_lovelace(cont_value),
        datum: InlineDatum(cont_datum),
        reference_script: None,
      },
    ],
    extra_signatories: signers,
    fee,
  }
}

fn run_spend(tx: Transaction) -> Bool {
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
        Output {
          address: address.from_verification_key(test_owner),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(PocketDatum { ..pocket, spent_today: 10_000_000 }),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
    }
      |> with_settings(False)
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    Some(pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

test success_large_spend_with_guardian_cosign() {
  // 30 ADA is over the 20 ADA large-spend threshold, so the guardian signs.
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
        Output {
          address: address.from_verification_key(test_owner),
          value: from_lovelace(100_000_000),
          datum: InlineDatum(
            PocketDatum { ..test_pocket, spent_today: 500_000_000 },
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

test fail_spend_over_daily_cap() fail {
  // 190 ADA already spent today + 20 ADA now exceeds the 200 ADA daily cap.
  let pocket = PocketDatum { ..test_pocket, spent_today: 190_000_000 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [pocket_input(100_000_000)],
      outputs: [
        Output {
          address: address.from_verification_key(test_owner),
          value: from_lovelace(80_000_000),
          datum: InlineDatum(
            PocketDatum { ..pocket, spent_today: 210_000_000 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
    }
      |> with_settings(False)
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
    Some(pocket),
    Spend,
    mock_output_reference(0),
    tx,
  )
}

test fail_large_spend_without_guardian_cosign() fail {
  // 30 ADA without the guardian's signature.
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
        Output {
          address: address.from_verification_key(test_owner),
          value: from_lovelace(90_000_000),
          datum: InlineDatum(
            PocketDatum { ..pocket, spent_today: 10_000_000 },
          ),
          reference_script: None,
        },
      ],
      extra_signatories: [test_owner],
      fee: 1_000_000,
    }
      |> with_settings(False)
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
      address: address.from_verification_key(test_owner),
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
  Transaction {
    ..placeholder,
    inputs: [pocket_input_with(pocket, input_value)],
    outputs: [
      Output {
        address: address.from_verification_key(test_owner),
        value: from_lovelace(cont_value),
        datum: InlineDatum(cont_datum),
        reference_script: None,
      },
    ],
    extra_signatories: signers,
    fee,
  }
}

fn run_spend_with(pocket: PocketDatum, tx: Transaction) -> Bool {
  guardian_gate.spend(
    #"11111111111111111111111111111111111111111111111111111111",
    "settings",
    2_000_000,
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, spent_today: 20_000_000 },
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
      PocketDatum { ..pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..pocket, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, tier: 2, spent_today: 10_000_000 },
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
      PocketDatum { ..test_pocket, spent_today: 5_000_000 },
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
