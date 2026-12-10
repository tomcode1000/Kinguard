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
