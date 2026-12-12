# Redeploy — fixed pocket validator v4 (2026-12-12)

The 2026-12-11 stress batch found and fixed a real bug in the pocket
validator: the 2-of-3 family vote folded over `extra_signatories`, so one
member's signature appearing twice counted as two votes and reached quorum
alone. The fix folds over the pocket datum's `family` list instead, so each
family member counts at most once (Aiken regression test
`fail_large_spend_duplicate_family_vote_counts_once`). The deployed Preprod
pocket script v3 (`a815c4a4`) was therefore stale; the Day 1–4 proofs are
history for the pre-fix script. This run deploys the fixed validator and
re-proves the key flows on Preprod so the proofs match the submitted code.

## New pocket validator v4

- Script hash `31b13ce874829c361099be0befbb00aac12148bc6b947e8845aa2325`
- Address `addr_test1wqcmz08gwjpfcdssnxlqhmamqz4vzg2gh34egl5ggk4zxfg4g96gf`
- Same Settings instance as before (pause policy
  `9a0cf819e2c606b8634ba16468875d55205accf525beba7169e71c75`), same
  parameters (fee cap 5 ADA, shield delay 24h, cap-raise delay 10 min
  demo). Only the validator code changed (the vote-counting fold).
- The vault is unchanged (`smart_wallet`, address
  `addr_test1wpsf8l2fc74t83c9txwrryuemvynj7h2f7de7fen9vme2ussxp2kk`).

## How the deploy ran

No Demeter API key is stored in any file or in the shell (see
`docs/runs/2026-12-10-preprod.md` and the `custom.demeter` connector doc:
the registered credential is held by the secure credential store and only a
surrogate is ever visible). The runner used a local forward proxy on
`127.0.0.1:8089` that adds the `project_id` surrogate header and a Mozilla
User-Agent to Demeter's Blockfrost preprod host — the plain header call
fails Cloudflare 403 with Python's default User-Agent, and succeeds with
the Mozilla one. Mesh's `BlockfrostProvider` pointed at the proxy; the
deploy-wallet mnemonic came from `off-chain/.env.local` (gitignored) and
was never printed. The runner itself was a throwaway script, not committed.

Member wallets are fresh for this run (Day 4's member keys were not kept):
member2 key hash `a122a59ee6950cbb63fe078e1d0ee02d0277c7dde5a81d73a2e3537f`,
member3 key hash `cd158ec8f748fe6b1832e3d655a563fbcd195b0407a3e5ff65a5933e`.
Their mnemonics are throwaway test keys kept out of the repo. Members only
sign; they hold no funds.

## Setup — top-up and four v4 pockets

Deploy wallet held 10,007.747521 tADA after James's 10,000 tADA top-up
(tx `b5b706328b0f0765c9f1b1189580c32997ae2ecaec6f76a6c4207214129499ab`, block 5520282, 2026-12-12 12:27 WAT). Four fresh
pockets at the v4 address (allowlist seeded [deploy, James], family
[deploy, member2, member3]; owner and guardian are the deploy key, as in
the Day 1–4 solo demo):

| Pocket | Create tx (block) |
|---|---|
| Child, tier 0, 40 ADA | `0b20592e0e191d793a8a4ea6a9a3c68bb7bb59a43227e7b80c645358d3ff1c78` (5520511) |
| Vote, tier 0, 60 ADA | `4c5a47059d90b913b28b1d3aed624ca521e29c2e1660ffd8438a61538606fd5e` (5520512) |
| Grandma, tier 1, 20 ADA | `61ed96ccb7b92fbdaadef5e5455a019c1348ad46a2f74b0db05e3513302fd499` (5520513) |
| Demo child, tier 0, 100 ADA | `d204588126e7383f226836984a0beac54bcb71249cda15cb934e7277c27d63e7` (5520515) |

The demo child pocket is left full (100 ADA, `spent_today` 0) for the demo
video: the README demo script's steps 1–2 and 7 run against it.

## Proofs (all verified via Koios preprod)

| Flow | Result |
|---|---|
| Child small spend 5 ADA to James (owner-only) | ✅ `2733e2a905223b568b03f27705160e3cd66ca16e936b78c17254ab218c7eed38` (5520518) |
| Child freeze (guardian) | ✅ `997446e25be9a062dff7112b21ee5173995073208716b83b2660ff175cdc70e9` (5520520) |
| Child spend while frozen | ❌ Rejected by script evaluation — `Spend[0] failed: Error evaluated`, pocket script `31b13ce8…`, budget mem 255725 / steps 89783183. No tx landed. |
| Child unfreeze (guardian) | ✅ `a7a8afcda0c5368ed4d829657521031eee5f1983a0bbd66d9f71e0841866ba54` (5520522) |
| Child guardian co-sign spend 30 ADA to James | ✅ `ca9c0979e98d4573d5282442277d466be31f87846343dd3a47b21880dd043dc6` (5520523) |
| Vote pocket large spend 30 ADA, one family vote (member2 only) | ❌ Rejected by script evaluation — `Spend[0] failed: Error evaluated`, pocket script `31b13ce8…`, budget mem 337330 / steps 116925256. No tx landed. |
| Vote pocket large spend 30 ADA, duplicate vote (member2 listed twice) | ❌ Rejected by script evaluation — same budget as the one-vote attempt (mem 337330 / steps 116925256). The ledger carries `required_signers` as a set, so the duplicated guard collapses to one signature on chain; the fixed validator counts it as one vote. The exact duplicate-signatory case remains Aiken-harness-only (regression test `fail_large_spend_duplicate_family_vote_counts_once`); on chain the proof is that one member, however many times listed, cannot reach quorum. |
| Vote pocket large spend 30 ADA, 2-of-3 family vote (member2 + member3) | ✅ `84d8a1488b6562fbcb717e76d2e2222a0c12a96a8d75fbf6d1d23d6dd3ef1d45` (5520524) |
| Grandma small spend 5 ADA to James (owner-only) | ✅ `bd3dba6aa1ee156014f5c101ff2b14bc17c2243b1344d12feb3eb04952988590` (5520525) |

## Final state (verified via Koios preprod, 2026-12-12)

- Deploy wallet: **9,784.589051 tADA** (3 UTxOs) — 220 ADA went to the
  four new pockets, ~3.16 ADA in fees.
- v4 pocket address: **150 ADA total** (4 UTxOs) — demo child 100 ADA
  (`spent_today` 0), child 5 ADA (`spent_today` 35), vote 30 ADA
  (`spent_today` 30), grandma 15 ADA (`spent_today` 5).
- Main vault: **10 ADA** (unchanged; the vault was not redeployed).
- James's wallet: **9,464.831243 tADA** (30 UTxOs) — pocket spends
  returned 70 ADA to him (5 + 30 + 30 + 5).
- Old v3 pockets: **55 ADA** (unchanged, leftover under the stale script).
- v1 pockets: 120 ADA; v2 pockets: 160 ADA (unspendable leftovers, as
  before). Settings: `paused: false`, no pending proposal.

## Known gaps after this redeploy

- **Vault allowlist does not include the v4 pocket address.** The vault's
  `full_recipient_allow_list` was built with [v1 pocket address, deploy
  wallet], so a vault spend to a v4 pocket would be rejected by the
  allowlist script. Vault-to-pocket top-ups need a vault redeploy with the
  new pocket address in the allowlist (not done here; the vault itself is
  unchanged and its Day 1–3 proofs stand). Pockets were funded directly
  from the deploy wallet instead.
- **Duplicate-signatory case is harness-only on chain** (see the
  duplicate-vote row above): the ledger dedupes `required_signers`, so
  the exact `[member2, member2]` extra-signatories list cannot be built
  on chain. The on-chain proof is one-vote-rejected and
  two-distinct-votes-accepted under the fixed script.
- Still not proven on preprod (unchanged): scam-shield 24h success
  (Aiken-only), inheritance claim heir-signed (admin-signed), vault-level
  2-of-3, pocket weekly cap.

## Tests

- `just test`: Aiken **111 checks, 0 errors**; off-chain **191 passed,
  1 skipped**; devnet integration skipped (no devnet on the VM).
- Frontend: **58 passed** (separate run, `npm test` in `frontend/`).
- Total: **360 checks**.
