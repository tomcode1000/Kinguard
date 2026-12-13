# Vault migration — v1 8 ADA into vault v2 (2026-12-13)

The original vault (v1) still held 10 ADA after vault v2 launched with a
2-of-3 config. This run moves that balance into v2 so there is one live
vault. No validator changed, no pocket redeployed, no new feature.

## The 10 ADA is really 8 ADA

A vault spend can only remove value: the continuation output must stay a
subset of the wallet input (`validate_spend_continuation` in the
ContractsLibrary checks), and it must keep the wallet NFT. The
continuation carries the 3-spender datum, which needs ~1,805,890 lovelace
min-UTxO (the Day 1 mint finding). So the most that can leave v1 in one
spend is 10 ADA minus that floor. The migration moves **8 ADA** and leaves
**2 ADA + NFT** in v1 as its minimum continuation. Emptying v1 completely
would need closing the vault (burning the NFT, deregistering the scripts),
which is out of scope for this run.

## Route

Two steps, as planned. The v1 allowlist is [v1 pocket, deploy wallet],
so the spend to the deploy wallet passes the allowlist script.

1. **v1 vault -> deploy wallet, 8 ADA.** 1-of-1 config (deploy key signs).
   Payout 8,000,000 lovelace, change 2,000,000 lovelace + the family-vault
   NFT (policy `6093fd49…`). Period state advanced in the continuation
   datum: `{ period: 1797465600000, accSpend: 592000000 }` ->
   `{ period: 1797465600000, accSpend: 600000000 }` (same week bucket, cap
   2,000 ADA/week).
2. **Deploy wallet -> v2 vault deposit, 8 ADA.** Same deposit method as the
   v2 launch (deposit +100 ADA, tx `206fa20f`). The v2 datum is unchanged
   by a deposit, so the continuation datum is byte-identical to the
   pre-deposit one (datum hash `716e69fd…` before and after).

## How it ran

Same route as the 2026-12-12 redeploy and the vault v2 launch: no Demeter
key in any file or in the shell. The runner reused the already-running
local forward proxy on `127.0.0.1:8089` (started for the vault v2 run,
`/tmp/vault-v2-proxy.py`) that adds the `project_id` surrogate header plus
a Mozilla User-Agent to Demeter's Blockfrost preprod host; Mesh's
`BlockfrostProvider` pointed at the proxy. The deploy-wallet mnemonic came
from `off-chain/.env.local` (gitignored) and was never printed. The runner
was a throwaway script (`off-chain/migrate-vault.mjs`), deleted before
committing. Datums were fetched from Koios `datum_info` and attached to
the UTxOs as `plutusData`, since both vault datums are hash-only on chain.

Two fixes found while running, both before any value moved:
- `MeshWallet.getChangeAddress()` is async in Mesh v2; the first run
  aborted on the address check before building anything.
- The first spend build submitted with `validFrom = Date.now()` and was
  rejected at submit: `OutsideValidityIntervalUTxO`, current SlotNo
  141486018 vs `invalidBefore` 141486020 — the VM clock runs ~2 s ahead of
  chain slot time. The window was moved to [-2 min, +3 min] around now and
  the retry landed. No fee was paid for the rejected submit.

## Proofs (all verified via Koios preprod)

| Flow | Result |
|---|---|
| v1 spend 8 ADA to deploy wallet | ✅ `a5a22cf8b22c626d4a821749e032eb6b3c71bbdcd1ff3742e95e3d1317b84628` (block 5524509, fee 0.894756 ADA) |
| v1 continuation datum on chain | ✅ New UTxO `a5a22cf8…#1`, 2,000,000 lovelace + NFT, datum period 1797465600000, accSpend 600,000,000 (verified via `datum_info`) |
| v2 deposit 8 ADA | ✅ `a3093dcd5ce6dc9bf6dd80268896bb12e4d495391915e10f387d6f330cda6dce` (block 5524510, fee 0.488635 ADA) |
| v2 datum unchanged | ✅ Datum hash `716e69fd…` before and after the deposit |

## Final state (verified via Koios preprod, 2026-12-13)

- Old vault (v1): **2 ADA** (1 UTxO, NFT still there) — was 10 ADA.
- New vault (v2): **105 ADA** (1 UTxO, NFT still there) — was 97 ADA.
- Deploy wallet: **9,670.672159 tADA** (4 UTxOs) — was 9,672.055550;
  net -1.383391 ADA (8 ADA in, 8 ADA out, 0.894756 + 0.488635 fees).
- v4 pocket address: **155 ADA total** (5 UTxOs, unchanged).
- James's wallet: **9,464.831243 tADA** (unchanged).

## Honest notes

- v1 keeps 2 ADA, not 0. That is the min-UTxO floor for the NFT-bearing
  continuation, not a leftover by mistake. Closing v1 entirely would burn
  its NFT and deregister its scripts; the vault is left alive with its
  minimum balance.
- The deploy key signed the v1 spend alone (1-of-1 config, as designed);
  the v2 deposit needed no member signatures.
- Still not proven on preprod (unchanged): scam-shield 24h success
  (Aiken-only), inheritance claim heir-signed (admin-signed), pocket
  weekly cap.

## Tests

- `just test`: Aiken **111 checks, 0 errors**; off-chain **191 passed,
  1 skipped**; devnet integration skipped (no devnet locally).
- Frontend: **58 passed** (separate run, `npm test` in `frontend/`).
- Total: **360 checks**. No code changed in this run.
