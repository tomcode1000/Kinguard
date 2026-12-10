# Family Guardian Wallet protocol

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
(and a second family member), threshold 2. Agent never touches it.

Delegated spender scripts (from the library, via `@contracts-library/meshjs`):
- `lovelace_spending_limit` — per-tx cap out of the vault.
- `lovelace_spending_period_limit` — weekly cap out of the vault.
- `full_recipient_allow_list` — vault may only pay pocket addresses
  and approved recipients.
- `fee_cap` — max fee per vault spend.
- `asset_allow_list` — ADA + approved tokens only.

The vault's M-of-N config (`members`, `threshold`) is read from a
settings UTxO as a reference input, per the library spec.

### Pocket — `guardian_gate` (own Aiken validator)

One pocket UTxO per person, locked at the `guardian_gate` script address.

Datum `PocketDatum { owner, guardian, tier, per_tx_cap, daily_cap,
spent_today, frozen }`. Defaults: 50 ADA per tx, 200 ADA per day,
500 ADA per week (weekly cap is enforced by the vault's period limit
when the pocket is funded, and by the daily cap on repeated spends).

Redeemers: `Spend | Freeze | Unfreeze | Refill`.

Spend rules:
- Settings `pause_protocol` must be False (global freeze, changed
  with an apply delay so caps cannot be raised instantly).
- Pocket must not be frozen.
- Amount > 0, <= per-tx cap, spent_today + amount <= daily cap.
- Fee <= max_fee (2 ADA).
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

## Implementation

- Validators: `on-chain/validators/guardian.ak` (pocket);
  vault validators are the library's compiled `smart_wallet` in
  `@contracts-library/meshjs`.
- Transactions: `off-chain/src/guardian.ts` (pocket) and
  `off-chain/src/vault.ts` (smart wallet builders).
- Compiled validators: `blueprint/plutus.json` (CIP-57 blueprint).
