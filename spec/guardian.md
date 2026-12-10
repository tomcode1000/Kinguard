# KinGuard protocol

Kids will use crypto behind their parents' back. Give them a pocket
you can see. One wallet, four pockets: child, elderly parent, guardian
vault, agent helper.

## Actors

| Actor | Role |
|---|---|
| Guardian | Adult in the middle. Holds the vault, sets caps, refills pockets, approves large spends, freezes pockets. |
| Child (tier 0) | Spends from their pocket, within caps, to allowlisted shops only. |
| Elderly parent (tier 1) | Spends small amounts freely; large spends need guardian co-sign; scam addresses blocked. |
| Agent helper (tier 2) | Pays bills / buys groceries, small amounts, allowlisted sellers only. Never touches the vault. |

## Two stages

### Vault — ContractsLibrary `smart_wallet`

One smart wallet holds the family savings. Members are the guardian
(and a second family member), threshold 2 in the production config.
The agent is not a member in the default config. (The solo devnet demo
runs the vault config at threshold 1 so one person can run it end to
end — see README.)

Delegated spender scripts (from the library, via `@contracts-library/meshjs`):
- `lovelace_spending_limit` — per-tx cap out of the vault.
- `lovelace_spending_period_limit` — weekly cap out of the vault.
- `full_recipient_allow_list` — vault may only pay pocket addresses
  and approved recipients.
- `fee_cap` — max fee per vault spend.
- `asset_allow_list` — ADA only (the vault code allows `[["", []]]`, i.e. lovelace only).

The vault's M-of-N config (`members`, `threshold`) is read from a
settings UTxO as a reference input, per the library spec.

### Pocket — `guardian_gate` (own Aiken validator)

One pocket UTxO per person, locked at the `guardian_gate` script address.

Datum `PocketDatum { owner, guardian, tier, per_tx_cap, daily_cap,
spent_today, frozen }`. Defaults: 50 ADA per tx, 200 ADA per day.
There is no weekly cap enforced by the pocket validator. The vault's
period limit is 2,000 ADA per week [4]; a 500 ADA/week figure in the
off-chain code (`WEEKLY_CAP`) is a constant, not an enforced rule.

Redeemers: `Spend | Freeze | Unfreeze | Refill`.

Spend rules:
- Settings `pause_protocol` must be False (global freeze, changed
  with an apply delay so caps cannot be raised instantly).
- Pocket must not be frozen.
- Amount > 0, <= per-tx cap, spent_today + amount <= daily cap.
- Fee <= max_fee (5 ADA as deployed on preprod; the Aiken tests
  parameterise it at 2 ADA. Raised from 2 ADA on 2026-12-10 because
  Mesh prices the pre-evaluation fee at ~2.02 ADA from placeholder
  maximum execution budgets — see `docs/runs/2026-12-10-preprod.md`.)
- Amount <= 20 ADA: owner signs. Amount > 20 ADA: guardian co-signs.
- Continuation UTxO at the same address, same datum except
  `spent_today` advances by the amount spent.

Freeze / Unfreeze / Refill: guardian only. Freeze sets `frozen=True`
with value preserved. Refill may only increase value, datum unchanged.

## Invariants

1. Pocket funds leave only through `guardian_gate` Spend, within caps.
2. A frozen pocket (per-pocket or global pause) cannot spend.
3. Large pocket spends need the guardian.
4. Vault funds leave only through the smart wallet: M-of-N + all
   delegated scripts must approve.
5. No AI-reviewer instructions are in this repo.

## References

Hackathon rules [1][2], cardano-init [3], ContractsLibrary [4] and
Demeter [16] are sourced in `docs/REFERENCES.md`. Competitor claims
in this spec (M-of-N only, off-chain limits, EVM tiering) are sourced
there as [7][8][9][10][13].

## Implementation

- Validators: `on-chain/validators/guardian.ak` (pocket);
  vault validators are the library's compiled `smart_wallet` in
  `@contracts-library/meshjs`.
- Transactions: `off-chain/src/guardian.ts` (pocket) and
  `off-chain/src/vault.ts` (smart wallet builders).
- Compiled validators: `blueprint/plutus.json` (CIP-57 blueprint).
