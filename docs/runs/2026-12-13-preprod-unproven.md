# Unproven items — Preprod proofs (2026-12-13)

Submission day. Four items were still unproven after the v4 redeploy
(2026-12-12): heir-signed inheritance claim, pocket weekly cap,
scam-shield 24h success, vault-level 2-of-3. This run proves what can
honestly be proven before the 18:00 UTC submission deadline and says
plainly what cannot.

Starting state (verified via Koios Preprod, 2026-12-13 ~12:46 UTC):
- Repo HEAD `a777562`, 121 commits, clean tree.
- Deploy wallet `addr_test1qpx4a4h33ph3xfapnyn0qgqvdlfugku28uaxfczftde0ee8sxree33n56hh78gntuvn47cfzzg9n27pzy8f2xek622nspa90nv`: **9,784.589051 tADA**.
- Pocket validator v4: script `31b13ce874829c361099be0befbb00aac12148bc6b947e8845aa2325`,
  address `addr_test1wqcmz08gwjpfcdssnxlqhmamqz4vzg2gh34egl5ggk4zxfg4g96gf`,
  v4 pockets hold **150 ADA** total.
- Main vault (v1, 1-of-1): `addr_test1wpsf8l2fc74t83c9txwrryuemvynj7h2f7de7fen9vme2ussxp2kk`,
  holds **10 ADA**.

## 1. Heir-signed inheritance claim — NOT PROVEN (cannot be done with the current code)

The code cannot do an heir-signed claim. `off-chain/src/inheritance.ts`
states the honest limit in its header: the library's Settings auth is a
single key, so the claim proposal is signed by the config admin key (the
guardian's key, held by the demo) — the heir cannot propose with the
current auth model. A production claim needs the config auth to be an
inheritance-aware script that lets the heir propose once the register
shows inactivity. That validator is not built; it is the next step.

What the Day 4 proof did establish, and still stands: the register, the
heartbeat, the claim proposal, the veto by overwriting the pending
proposal, the delayed apply (demo timers: 10-minute apply delay,
register seeded with lastSeen 91 days in the past), and the heir then
spending from the vault. The proposal signature on that claim was the
admin key, not the heir key. No new claim was faked for this run: launching
a config with the heir as the admin key would not be an inheritance claim,
it would just be the heir as admin.

## 2. Pocket weekly cap — NOT PROVEN (not implemented in the validator)

The v4 pocket validator enforces no weekly cap. `PocketDatum`
(`on-chain/validators/guardian.ak`) carries `daily_cap` and `spent_today`
only; there is no `weekly_cap` or `spent_week` field, and the `Spend`
branch checks only `spent_today + spent <= daily_cap` and
`spent <= per_tx_cap`. A grep of the validator finds no weekly-cap logic
(the word "week" appears only in curfew/weekday code). The locked plan
caps (50 ADA/tx, 200/day, 500/week) therefore hold on chain only for the
per-tx and daily limits; the 500/week figure is a product rule, not an
on-chain rule. Per the task brief, no new validator version was built for
this today: a new validator would need a redeploy and re-proving everything
with hours left before the deadline.

## 3. Scam-shield 24h success — NOT PROVEN (needs a real 24-hour wait)

No demo shield delay exists in the code. `shield_delay_ms` is a script
parameter, 24h (`SHIELD_DELAY_MS = 86_400_000`) in the deployed v4
pockets, and the `AllowRecipient` branch of the validator forces the
pending recipient's `added_at` to the transaction time, so the wait cannot
be backdated honestly. A pocket with a short shield delay would be a
different script (different parameters mean a different script hash and
address), not the deployed v4 — that would be a new validator instance,
which the task forbids redeploying today. The only honest proof needs a
real 24 hours after a recipient is added. That cannot complete before the
19:00 WAT deadline. What stands: the Aiken tests for the shield, and the
Day 1–4 record that a stranger payout without the guardian's signature is
rejected.

## 4. Vault-level 2-of-3 — PROVEN (new vault v2, redeployed 2026-12-13)

A new vault v2 was launched on Preprod with config
{ members: [deploy key `4d5ed6f1…`, member2 `d23972e1…`, member3 `2ab1a2ba…`],
threshold: 2, applyDelay: 0 } and allowlist [v4 pocket address, deploy
wallet address]. Member2/3 are fresh throwaway keys generated for this
run (members only sign, hold no funds; mnemonics kept out of the repo).
The original vault v1 (1-of-1, 10 ADA) is untouched.

- New vault config policy `ae6caa8d0f7e7d804924e8f6c28d4943ddbe9a3ffe70335336524215`,
  address `addr_test1wzhxe25dpal8mqzfyn50ds5df9pam0568ll8qv6nxefyy9g5fmvvk`
- New vault script hash `a9b6fc29fb66f9667ea034d0f07f93930a13f12d27a971c5efd8c0e1`,
  address `addr_test1wz5mdlpfldn0jen75q6dpurljwfs5yl395n6juw9alvvpcgmxpmwh`
- Seed txs: config launch `95063ae2ced7b9c9980c4e2800d19b7d82b331a30be6afc4ccfe26513d7366da`
  (block 5524383); vault mint `8c52bc4626838b3f972785aacd8461c583791e06b5f08bb3de92049a6b5b5c45`
  (block 5524384); deposit +100 ADA `206fa20fbf308fbbc92f78c643a937d7ed2e51dc50aea7e8e3bda6ecdc503ed4`
  (block 5524385). Deployed spender scripts: per-tx limit 500 ADA, weekly
  period limit 2000 ADA/week, recipient allowlist (fee cap and asset
  allowlist omitted, as in v1 — the five-script mint exceeds the tx size).

| Flow | Result |
|---|---|
| 2-of-3 vault spend: 5 ADA to the v4 pocket address, signed by deploy key + member2 only (member3 did not sign) | ✅ `591ebe1b269f2d41154efd54d2a8e127668e4f2eace82d6b01192c5e78cdb364` (block 5524388, fee 0.911901 ADA). Output #0 is 5 ADA at the v4 pocket address carrying the demo child pocket's datum inline, byte-identical to the demo child's own datum. Vault datum period state now `{ period: 1797465600000, accSpend: 5000000 }`, NFT still at the vault. |
| 1-of-3 vault spend: same amount, recipient, validity window and datum, only the deploy key signing | ❌ Rejected at build by script evaluation — `TxBuildError: spend: script evaluation failed: Spend[0] failed: Error evaluated`, vault script `a9b6fc29…`, budget mem 209292 / steps 64379979. No tx landed; vault stayed 102 ADA. |
| Vault-to-v4-pocket top-up | ✅ Same tx `591ebe1b…` as the 2-of-3 spend: the 5 ADA payout to the v4 pocket address is the top-up. |

Honest notes on the vault proof. Same-key caveat as every demo run: the
deploy key is one of the three vault members and also pocket
owner/guardian; the 2-of-3 proof is two independent keys signing (deploy
+ fresh member2), with member3 not signing. The top-up is a datum-carrying
payout to the pocket address, not a merge into the demo child's 100 ADA
UTxO (a vault spend cannot spend the pocket UTxO, which is locked by the
pocket script); the pocket now holds two datum UTxOs with identical datums
(100 + 5 ADA). Full write-up: `docs/runs/2026-12-13-vault-v2.md`.

## Final state (verified via Koios Preprod, 2026-12-13 ~14:05 UTC)

- Deploy wallet: **9,672.055550 tADA** (was 9,784.589051; 100 ADA to the
  vault, ~2.53 ADA fees).
- New vault v2: **97 ADA** (1 UTxO, NFT present).
- v4 pockets: **155 ADA** (5 UTxOs: demo child 100 + 5 top-up, child 5,
  vote 30, grandma 15).
- Old vault v1: **10 ADA, untouched**.
- James's wallet: **9,464.831243 tADA, unchanged**.
- Old v3 pockets: 55 ADA; v1 pockets: 120 ADA; v2 pockets: 160 ADA
  (unspendable leftovers, as before).

## Tests

- `just test`: Aiken **111 checks, 0 errors**; off-chain **191 passed,
  1 skipped**; devnet integration skipped (no devnet on the VM).
- Frontend: **58 passed** (separate run, `npm test` in `frontend/`).
- Total: **360 checks**.
