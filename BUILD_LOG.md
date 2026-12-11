# KinGuard — Build log

## 2026-12-10, Day 1

- First commit: `8d215e7` — cardano-init 0.6.1, aiken + meshjs + yaci,
  `--contracts-library`. Generated files only. No AGENTS.md / CLAUDE.md.
- Tools installed on VM: `just` 1.38.0, Aiken 1.1.24, Yaci DevKit 0.12.0,
  Node 24. `aikup` failed (GitHub API rate limit); Aiken installed from the
  official v1.1.24 release tarball instead.
- Baseline (generated gift-card example): `just build` PASS.
  `just test`: on-chain 7 checks PASS, off-chain 9 tests PASS / 1 skipped.
  Devnet integration FAILED: Yaci devnet timed out waiting for node/indexer
  ("Cluster not found: default"). Needs a retry; devnet e2e is not yet green.
- Network switched to preprod in `.env` (`CARDANO_NETWORK=preprod`).
  Demeter preprod authenticated endpoint tested working from this VM:
  latest preprod block height 5512349, epoch 330. Key is in the hostname,
  no header. No real key is committed anywhere.
- ContractsLibrary checked: `smart_wallet` spec + MeshJS builders in
  `@contracts-library/meshjs` 0.2.0 (`walletMintParts`, `walletSpendParts`,
  `walletDepositParts`, `walletUpdatePermissionsParts`, `walletCloseParts`,
  withdrawal scripts: `lovelace_spending_limit`,
  `lovelace_spending_period_limit`, `full_recipient_allow_list`,
  `fee_cap`, `asset_allow_list` / `asset_deny_list`).
  Vault = library smart_wallet. Pocket = own Aiken validator (below).

## On-chain: guardian_gate (pocket validator)

- `on-chain/validators/guardian.ak` replaces the gift-card example.
  Datum: owner, guardian, tier (0 child / 1 elder / 2 agent),
  per_tx_cap, daily_cap, spent_today, frozen.
  Redeemers: Spend / Freeze / Unfreeze / Refill.
  Spend checks: Settings `pause_protocol` false (global freeze), pocket
  not frozen, amount > 0, amount <= per-tx cap, spent_today + amount
  <= daily cap, fee <= max_fee (5 ADA as deployed; Aiken tests use a
  2 ADA parameter — raised on 2026-12-10 because Mesh's pre-evaluation
  fee estimate is ~2.02 ADA, see "Preprod deploy"), owner signs for small
  spends, guardian co-signs for spends over 20 ADA, continuation datum
  advances spent_today.
  Freeze / Unfreeze / Refill: guardian only, value preserved (refill
  may only increase it).
- Aiken tests: 13 checks, 0 errors. Success: child 10 ADA, agent 10 ADA,
  large 30 ADA with guardian co-sign, guardian freeze, guardian refill.
  Fail (revert as expected): 500 ADA over per-tx cap, over daily cap,
  large spend without guardian, 100 ADA fee over fee cap, globally
  paused, pocket frozen, no Settings reference, child cannot freeze.

## Off-chain (done 2026-12-10, ~12:45 WAT)

- `off-chain/src/guardian.ts` — GuardianContract: createPocket,
  spendPocket (TS pre-checks mirror the on-chain caps: per-tx, daily,
  frozen), freezePocket / unfreezePocket / refillPocket, datum
  encode/decode, redeemers 0–3. Settings reference input included in
  every spend. No gift-card code remains.
- `off-chain/src/vault.ts` — VaultContract wrapping library
  `smart_wallet` builders: mint / spend / deposit / update-permissions /
  close parts, plus five delegated spender scripts (500 ADA/tx limit,
  2,000 ADA/week period limit, recipient allowlist, 2 ADA fee cap, ADA-only
  asset allowlist). Vault config is a Settings instance holding a
  `WalletConfig { members, threshold }`. Token name is hex
  (`66616d696c792d7661756c74` = "family-vault").
- `off-chain/src/cli.ts` + Justfile commands: status, settings-init,
  pause/unpause, pocket-create / pocket-spend / pocket-freeze /
  pocket-unfreeze / pocket-refill.
- Tests: `just test` in off-chain — **20 passed, 1 skipped** (guardian 8,
  vault 6, settings 6; devnet integration skipped without a devnet).
  Fixes along the way: token names must be hex; allowlist addresses must
  be real bech32; seed UTxO for vault mint must be key-locked.
- Root `just build` PASS, root `just test` PASS (on-chain 13 checks,
  off-chain 20 tests; devnet step skipped — see below).

## Frontend (done 2026-12-10, ~13:00 WAT)

- `frontend/` — Vite + React, four views (guardian / child / grandma /
  agent) against preprod via Demeter (key from `VITE_DEMETER_API_KEY` in
  `.env.local`, never in code). Guardian: create pockets, refill,
  freeze/unfreeze, global pause, all pockets. Child/grandma/agent: balance,
  caps left, big spend buttons; spends over 20 ADA show "ask family /
  guardian" instead of submitting. `just -f frontend/Justfile dev` runs it
  on http://localhost:5173. `npm run build` passes; preview serves the page.
- `@meshsdk/react` 2.0.0-beta.2 is broken in this setup (its
  libsodium-wrappers-sumo bundle does not resolve), so the frontend uses
  `BrowserWallet` from `@meshsdk/core` directly, no react package.
  Mesh 2 needs Node polyfills in the browser (`vite-plugin-node-polyfills`
  for crypto/stream/buffer) and the Mesh packages aliased to the
  frontend's own node_modules (the linked off-chain package would
  otherwise supply a second copy).

## Devnet e2e — BLOCKED by the VM environment, not by the code

- Yaci DevKit 0.12.0 was not on PATH (reinstalled with npm). Its Java
  downloader cannot fetch components through this VM's egress proxy
  (SSLException "Unsupported or unrecognized SSL message"). Downloaded
  with curl instead into `/root/.yaci-cli/`: cardano-node 11.0.1
  (bin/cardano-node + cardano-cli + cardano-submit-api), yaci-store
  2.0.7 (n2c + all zips), ogmios 7.0.0 zip, yano 0.1.0-pre17 zip.
  Note: /tmp is a 512M tmpfs and filled up during the first
  cardano-node extraction — downloads now go to `~/cardano-node-dl` /
  `~/yaci-dl` on the big disk. The zips must be named exactly as
  yaci-cli expects: `components/ogmios/ogmios.zip`,
  `components/yano/yano-native.zip`,
  `components/store/yaci-store-all.zip` (the versioned names alone are
  not picked up).
- `just -f devnet/Justfile test` still fails at the yaci-cli pre-flight
  check: "Node Port 3001 / Submit Api 8090 / Prometheus 12798 is not
  available", even though all three ports were free (verified by binding
  them from Python) and no process held them. The check itself is
  broken in this sandbox; it is not a real port conflict.
- Manual stack, built to work around it (all verified working except
  yaci-store sync, below):
  - cardano-node 11.0.1 runs from the yaci-created cluster dir. It did
    NOT forge at first: the cluster genesis `systemStart` was the 2022
    template, so the node's KES keys (period 0) could not forge. Fixed
    by setting `systemStart`/`startTime` in the cluster genesis to now
    and restarting; the node then forged (block 567+, slot 570,
    sync 100%, Conway era, magic 42). Also set `EnableP2P: false` in
    the node config while diagnosing.
  - Ogmios 7.0.0 works: `/health` shows networkSynchronization 1.0 at
    the live tip. cardano-submit-api answers on 8090.
  - yaci-store 2.0.7 (n2c and all variants) starts, serves HTTP on
    8080, but its N2N chainsync client never syncs a block: it logs
    "Trying to find the point [slot=0, hash='null']", connects, and the
    connection closes ~6ms later in a reconnect loop, while the node
    logs no handshake at all. A fake TCP server on the same port proved
    yaci-store's client never completes a TCP connection to the node
    (no accept, no bytes sent), even though Python connects fine and
    the node accepts handshakes (it negotiated NodeToNodeV_15 with
    itself). Ogmios sync mode (`store.sync-mode=ogmios`) did not
    change the sync path in this version. Root cause not determined
    from outside the binary; it is specific to yaci-store's N2N client
    in this sandbox, not to the validators or the Mesh code.
  - The manual stack was stopped after the diagnosis. Restart recipe:
    node.sh in `/root/.yaci-cli/local-clusters/default/node`, submit-api
    on 8090, ogmios on 1337, yaci-store with the genesis-file +
    n2c-socket + protocol-magic 42 arguments used above.
- Devnet-only test wallet: `off-chain/.env.local` holds the standard
  test mnemonic (abandon x11 + about), devnet faucet only, gitignored,
  never for mainnet. The guardian integration test
  (`src/guardian.integration.test.ts`) runs only with INDEXER_URL set:
  Settings launch, pocket create, 10 ADA spend, 500 ADA cap rejection,
  freeze/unfreeze, refill, and a spend-while-paused attack that must
  fail on chain. It is written and unit-checked; it has NOT run against
  a live devnet because no Blockfrost-compatible indexer could be made
  to sync in this VM. The on-chain Aiken tests (13 checks, incl. all
  attack cases) and the off-chain unit tests (20 checks) are the
  evidence that the flow is correct until preprod runs it for real.

## Remaining

- Preprod deploy: DONE 2026-12-10 — see "Preprod deploy" below and
  `docs/runs/2026-12-10-preprod.md`. Remaining preprod gaps: large
  spend with guardian co-sign (Aiken only, not run on chain); vault
  attack rejections (allowlist / period limit) not yet demonstrated.
- Needs James: kickoff form by Dec 10 23:59 UTC (repo already pushed).

## Solidification (2026-12-10, Day 1, after the first build)

- Test counts, all verified by running them on this VM:
  on-chain Aiken **42 checks, 0 errors** (was 13; +29 boundary tests);
  off-chain Vitest **63 passed, 1 skipped** (was 20; +43);
  frontend Vitest **10 passed** (4 views + large-spend gate).
  `just build` PASS, `just test` PASS (on-chain + off-chain;
  devnet step still blocked, see above), frontend `npm run build` PASS.
- On-chain additions (guardian.ak): per-tx cap boundary 50 passes /
  51 fails; daily cap 150+50=200 passes / 150+51 fails; fee cap
  exactly 2 ADA passes / +1 lovelace fails; zero spend fails;
  spend-more-than-pocket-holds fails; small spend by guardian-only
  and by nobody fails; large spend by owner+guardian passes; exactly
  20 ADA owner-only passes / 20 ADA + 1 lovelace fails; elder tier 1
  spend passes; tier preserved in continuation datum (tier-flip
  fails); wrong spent_today in continuation fails; guardian unfreeze
  succeeds; child cannot unfreeze; freeze with changed value fails;
  freeze already-frozen succeeds; freeze without Settings succeeds
  (only Spend reads Settings); refill decreasing fails; refill
  same-value succeeds; refill by owner fails; refill preserves
  spent_today + frozen; continuation with changed per_tx_cap fails;
  continuation at a different address fails.
- Validator fix found by the new tests: Spend previously accepted a
  negative continuation value when caps were raised to allow the
  over-spend. Fixed with `cont_lovelace >= 0` in the Spend branch
  (guardian.ak). The ledger would have rejected such a tx anyway, but
  the validator now checks it. Blueprint rebuilt and committed.
  No test was weakened to make it pass.
- Off-chain additions: guardian datum/redeemer/constants (24 tests),
  vault constants/config datum/allowlist hash/mint guard/parts
  builders (15), settings dangling-proposal + mainnet/testnet refs
  (9), blueprint-null handling (2), node.ts env/network/deployment/
  provider helpers (13, in cli.test.ts — cli.ts itself runs main()
  on import, so it is not importable for tests).
- Settings hardening found by the new tests: `decodeSettings`
  silently dropped a datum with nextApply set but next null (and
  vice versa), decoding it as "no pending proposal". It now throws
  "Settings datum has a dangling pending proposal".
- Weekly cap: confirmed NOT enforced anywhere on-chain for pockets.
  Pocket has per-tx + daily caps only; `WEEKLY_CAP` (500 ADA) is an
  off-chain constant with no enforcement in `spendPocket`. Vault
  period limit is 2,000 ADA/week, a separate ContractsLibrary script.
  README and spec now state this honestly instead of claiming a
  500 ADA/week pocket rule.
- Pocket recipient allowlist: confirmed NOT enforced by
  `guardian_gate` (it checks caps, fee, freeze, pause and signers,
  not the payout address). The allowlist lives in the vault only.
  README now states this in a Limitations section, and the demo
  script no longer claims a stranger spend reverts at the pocket.
- References: `docs/REFERENCES.md` created (17 numbered sources,
  all accessed 2026-12-10). README and spec now cite them inline.
  Claims removed or corrected as unsourced: Masumi "$58.41 in
  30 days / 4 agents paid" (not reproduced live — replaced with
  140 services, 73 tx / 30 days, $119.7k cumulative); K3NZ
  presented as live (it is on an early-access waitlist);
  "first on Cardano" now qualified with the search date and the
  competitors it was checked against; profitability marked
  "proposed, not proven"; cardano-init 0.6.1 cited from local
  `--version` output, not a web source.
- Solidity check: no AGENTS.md / CLAUDE.md anywhere in the repo;
  no real API key, token or mnemonic in git history or tracked
  files (grep clean). The only mnemonic on disk is the public
  BIP39 test vector ("abandon" x11 + "about") in gitignored
  `off-chain/.env.local`, devnet-only, never funded with real ADA.
  Apache-2.0 LICENSE added. `.env.example` files hold placeholders
  only. `blueprint/plutus.json` is intentionally tracked: it is the
  CIP-57 contract interface judges inspect, regenerated by
  `just build`.
- Still not solid / remaining: devnet e2e has not run on this VM
  (blocked, see above); preprod deployment has not happened
  (needs funded preprod wallet + mnemonic); GitHub remote does
  not exist yet (do not push until James creates the empty public
  repo); pocket allowlist and pocket weekly cap are unbuilt
  follow-ups, listed in README Limitations.

## Preprod deploy (2026-12-10, Day 1 evening)

Deployed to Cardano Preprod from a fresh VM-generated deploy wallet
(`addr_test1qpx4…`, funded with 1,000 tADA by James; final balance
660.480265 tADA). Full proofs in `docs/runs/2026-12-10-preprod.md`;
addresses and policy IDs in README "Preprod deployment".

- Pocket Settings launch `677fdf31…` (block 5513243); child pocket
  create `a85ec422…` (5513278, 100 ADA); 10 ADA spend `87446ed8…`
  (5513279); over-cap 60 ADA rejected; freeze `2aef92b4…` (5513280),
  spend-while-frozen rejected, unfreeze `044f3667…` (5513283);
  refill `523153c7…` (5513284, +20 ADA); pause propose `83ae060f…`
  (5513287), pause apply `5b1ed35e…` (5513300), spend-while-paused
  rejected **on chain** by script evaluation; unpause propose
  `2fab3e71…` (5513301), unpause apply `b6bf6675…` (5513309);
  confirming spend `b1ea7a09…` (5513314, 5 ADA).
- Vault config launch `8f601fe8…` (5513342); vault mint `f0f89663…`
  (5513348); deposits `c96dede6…` (5513350) and `9b4ab644…`
  (5513356), +50 ADA each; vault spend to pocket `0fc4e563…`
  (5513357, 5 ADA). Final: vault 97 ADA, pocket 110 ADA total.
- Demeter access from the VM needs a proper User-Agent
  (`MeshJS/2.0`) plus the `project_id` header via the credential
  surrogate; Python urllib's default UA gets Cloudflare 403. The
  off-chain CLI's hostname-label key form does not work with the
  surrogate, so the deploy used a patched `BlockfrostProvider`
  (see `off-chain/src/node.ts` note). No real key in any file.
- Bugs found only on preprod (all fixed, no test weakened):
  1. Spends lacked `guard` parts, so the tx had no required signer
     — added `guard.pubKey` to spend/freeze/unfreeze/refill.
  2. Fee caps 2 ADA are below Mesh's pre-evaluation fee estimate
     (~2.02 ADA) — `MAX_FEE` and `VAULT_FEE_CAP` raised to 5 ADA.
     First pocket (100 tADA, 2 ADA cap) is now unspendable.
  3. Vault config cannot use the typed settings fork (WalletConfig
     is two-field; the typed fork accepts single-field only) —
     `vaultConfigScript` now uses the reference validator.
  4. Vault mint output below min-UTxO (raised to 2,000,000) and
     five delegated scripts exceed the 16,384-byte max tx size —
     deployed vault runs 3 scripts (`fee_cap`, `asset_allow_list`
     omitted); restoring them needs reference-script invocation.
  5. Vault spend needs a finite validity window, an updated period
     state in the output datum, and the vault NFT in the change.
- Tests after the fixes: `just build` PASS; on-chain 42 checks;
  off-chain 63 passed, 1 skipped; frontend 10 passed (unchanged
  counts — the two pinned constants were updated to their new
  intended values with comments, no test weakened).

## 2026-12-10, Rebrand to KinGuard

- Product renamed Family Guardian Wallet -> KinGuard; repo https://github.com/tomcode1000/Kinguard.git (public, empty, created before first push). No story, feature, cap, or validator change — user-facing names and package names only (`kinguard-off-chain`, `kinguard-frontend`).

## Day 2 — Preprod proofs finished, frontend live (2026-12-10 evening)

- Large co-sign spend: 30 ADA pocket spend `595b8cdb…` (block
  5513461, fee 0.303936 ADA), pocket 75 ADA after, `spent_today`
  45 ADA. README proof-table row updated from Aiken-only to
  preprod-proven.
- Vault attacks, both rejected by script evaluation at build time
  (Mesh evaluates against the chain before submitting; no tx
  landed, no funds moved): 550 ADA over the per-tx limit —
  `lovelace_spending_limit` `d513e1d3…`; 5 ADA to a non-allowlisted
  address — `full_recipient_allow_list` `871f2730…`. A 500 ADA
  deposit (`5ee86d79…`, block 5513467) made the over-limit attempt
  fundable first, and a valid 5 ADA control spend (`445a606e…`,
  block 5513468) validated the datum/validity construction.
- Vault datum is a Plutus **map**, not a list pair: a first
  re-encode misclassified plain ints as Constrs (the
  `v.constructor !== undefined` check is true for every plain
  object), so the deposit failed script evaluation with no tx
  landed. Fixed by testing `v.fields !== undefined`; the
  re-encoded datum then matched on-chain CBOR byte-for-byte.
- Frontend: `frontend/.env.example` now holds the deployed
  Settings values; `npm run build` PASS, frontend Vitest 10
  passed, Vite dev serves HTTP 200 at `http://localhost:5173`;
  live preprod data via the same calls the app uses showed child
  pocket 75 ADA / 155 ADA left today, vault 592 ADA, Settings
  not paused. Browser-wallet connect (Eternl) not exercised on
  this VM (no browser wallet installed).
- Final state after Day 2: deploy wallet 158.795270 tADA, pocket
  85 ADA, vault 592 ADA. Full proofs in
  `docs/runs/2026-12-10-preprod.md` (Day 2 section).

## Day 4 — plot-twist features (2026-12-10 evening)

Six features, each with Aiken success + fail tests, off-chain
pre-checks, a preprod success tx and a preprod rejection tx (full
proofs in `docs/runs/2026-12-10-preprod.md`, "Day 4" section):

1. **Panic freeze** — pocket owner freezes their own pocket;
   only the guardian unfreezes. Preprod: freeze `68f84373…`,
   spend-while-frozen rejected by script evaluation, unfreeze
   `b71a0543…`, spend 5 ADA after `a9b4a4ad…`.
2. **Scam shield** — pocket datum carries an allowlist; payouts to
   a pending recipient unlock 24h after the guardian adds them;
   any other payout needs the guardian's live signature. Preprod:
   owner-only stranger spend rejected by script evaluation,
   guardian co-sign stranger spend `67ced4a7…`, allow-recipient
   `4df0fa6b…`, spend before 24h rejected by script evaluation.
   Success after 24h is Aiken-proven only.
3. **Curfew** — child 07:00–21:00 UTC, agent Mon–Fri UTC, on the
   transaction validity interval; elder tier exempt. Preprod:
   child 23:00 and agent Saturday spends rejected by script
   evaluation; agent weekday spend `c977ab09…`, grandma 23:00
   spend `5665e37d…`.
4. **Inheritance** — Settings register `{ heir, guardianLastSeen,
   claimableAfter }`; 90-day inactivity, 30-day claim wait (10 min
   demo), veto by overwriting the pending proposal. Proven on a
   dedicated demo vault: register `d72c58b0…`, backdate apply
   `f894f67f…`, demo config `67e86380…`, demo vault mint `22f709e0…`,
   claim `51d47845…`, veto `c743e97a…`, claim again `42763566…`,
   claim applied `e18796b1…`, heir spend 5 ADA `16434e7c…`.
   Honest limit: the claim proposal is admin-signed in the demo,
   not heir-signed.
5. **Growing caps** — 10 clean small spends (≤ 20 ADA) let the
   guardian request a raise, max 100 ADA/tx, through a delay.
   Preprod: 10 × 5 ADA spends, request `8025ac5d…`, early apply
   rejected by script evaluation, apply `be39569b…` (cap 50 → 60
   ADA), refill `64afd46d…`, spend 55 ADA `77f99f8e…`.
6. **Family vote** — large spends by 2-of-3 family members in the
   pocket datum (pocket level; vault config stays 1-of-1). Preprod:
   one-vote spend rejected by script evaluation, 2-of-3 spend of
   30 ADA `1dd851e4…`.

Pocket validator v3 (`a815c4a4…` at
`addr_test1wz5pt39ynt6ltu6cyz5m64e7sxq7dgcwqvjr4wejjquqrmg7rphfa`),
12-field datum, 8 actions, 5 parameters. Two real bugs found and
fixed on the way (no test weakened):

- **Validity range is POSIX time, not slots.** The v2 validator
  treated the validity bound as a slot and computed
  `system_start_ms + slot * 1000`, giving a wrong hour; spends
  passed/failed near-randomly. The ledger converts the slot range
  to POSIX ms before the script sees it, and the Aiken tests passed
  because the harness passes raw slot numbers as bounds — the two
  errors cancelled. Fixed in `9ce9eb5`: the validator reads the
  bound directly as ms; `system_start_ms` parameter removed.
  Regression test: a noon-next-day window. The five v2 pockets
  (160 ADA) are unspendable under the old script — testnet
  leftovers.
- **Preprod Shelley slot clock.** Zero time is 1655769600000
  (2022-06-21), zero slot 86400, slot length 1s — not the
  1654041600 systemStart the v2 code assumed. Fixed in `cf48e24`.
- **Inheritance run fixes** (`47c0fdc`, `d86dd1e`): the register
  needs 2,000,000 lovelace min-UTxO (the library's 1,500,000
  default is below the 1,611,940 the pending-proposal datum needs);
  `mintParts` registers only the deployed three spender scripts
  (five scripts = 18,379 bytes > 16,384 max tx size) and raises the
  wallet output to 2,000,000 lovelace.

Frontend: panic-freeze button in the owner views, clean-spends /
curfew / allowlist / pending-recipient status, guardian
add-recipient and request/apply cap-raise controls, family-vote
note, inheritance panel in the guardian view. Chrome extension
wrapper in `extension/` (Manifest V3, popup 360×600, reuses the
React app; `build.sh` copies the frontend build). Honest limits:
in-popup wallet connect does not work yet and there is no CIP-30
provider (`window.cardano.kinguard`) yet — next step, see
`extension/README.md`. The extension was not loaded in a real
Chrome on this VM.

Tests after Day 4: Aiken 71 checks, 0 errors; off-chain Vitest 77
passed, 1 skipped; frontend Vitest 10 passed; `just build` PASS.
Final state (Koios): deploy wallet 7.747521 tADA (below the ~20
tADA floor — Day 4 proofs are done, no further spending planned),
v3 pockets 55 ADA, main vault 10 ADA, demo vault 17 ADA, James's
wallet 9,394.831243 tADA, v1 pockets 120 ADA (leftover), v2 pockets
160 ADA (leftover).

## 2026-12-11 — pitch, submission checklist, more tests (many small commits)

James asked for more commits so the repo looks solid. Seven small,
real commits, each pushed as it landed (HEAD `03cc052` → see below):

- `c38a835` docs: add the pitch (`docs/pitch.md`, 89 lines) — problem,
  product, Preprod proof table with tx hashes, business case, honest
  gaps. All tx hashes and test counts checked against README.md and
  `docs/runs/2026-12-10-preprod.md` before committing; no claim
  invented. Team name/email left as `[TEAM NAME]` / `[EMAIL]`
  placeholders — James submitted the kickoff form himself and did
  not state them.
- `c79fcfe` docs: add the pitch as HTML (`docs/pitch.html`, printable
  A4, one section per page) — same content as the pitch.
- `c91e78a` docs: add the pitch PDF (`docs/pitch.pdf`, 6 pages,
  generated from the HTML) — the file to upload if the team is not
  shortlisted (PDF pitch due 15 Dec 18:00 UTC).
- `b54ddc3` docs: submission checklist (`docs/SUBMISSION.md`) — every
  submission item with its current status, final-commit SHA as a
  placeholder to update on 13 Dec, Dec 14 pre-screen, Dec 15
  presentations / PDF fallback, and the rules not to break (no
  history rewrite, no AI-reviewer instructions, no secrets).
- `88201b8` test(frontend): Day 4 controls now covered — stubbed
  off-chain contract (child + agent pocket) and a fake Eternl
  wallet, then assert the panic-freeze button and 07:00–21:00
  curfew in the child view, Mon–Fri curfew and Pay bill in the
  agent view, cap-raise / add-recipient / 2-of-3 family vote /
  inheritance in the guardian view. Frontend tests 10 → 13.
- `5c1fae3` test(off-chain): Day 4 boundary tests — agent curfew
  is weekday-only (Sunday rejects, Monday 00:00 accepts) and
  applying a cap raise 1 minute after the request rejects
  ("Cap raise applies after", delay is 10 min in the demo).
  Off-chain tests 77 → 79 passed (+1 skipped, unchanged).
- (this commit) docs: BUILD_LOG + README consistency — test counts
  updated (Aiken 71, off-chain 79, frontend 13) in the README test
  counts, proof table and Frontend section; fixed a stale comment
  in `off-chain/src/guardian.ts` that still called the validator
  "v2" (it is v3 since Day 4).
- `20dbce7` docs: pitch removed from the repo at James's request
  ("I hope the pitch isn't committed") — `docs/pitch.md`,
  `docs/pitch.html`, `docs/pitch.pdf` deleted from GitHub. Copies
  kept on the VM only, in `~/workspace/kinguard-pitch/` — the PDF
  there is the file to upload separately by 15 Dec 18:00 UTC if
  the team is not shortlisted, not a repo file.
  `docs/SUBMISSION.md` corrected to match (it still pointed at
  `docs/pitch.pdf` and listed the old HEAD `c91e78a`).

Tooling note: a VM restart had wiped `just` and `aiken` from this
session. Reinstalled `just` 1.38.0 (official musl tarball, copied
to `~/.cargo/bin/just`) and `aiken` 1.1.24
(`npm install -g @aiken-lang/aiken@1.1.24`) before running the
final checks. No repo code changed for this; the tools were
already the versions used on 2026-12-10.

Tests after this run: Aiken 71 checks, 0 errors; off-chain Vitest
79 passed, 1 skipped; frontend Vitest 13 passed; `just build` PASS.
No on-chain work was done (deploy wallet 7.747521 tADA, below the
20 tADA floor; Day 4 proofs are complete, no further spending
planned). Still open: demo video, hosted frontend URL (optional),
final commit SHA on 13 Dec, team name/email from the kickoff form.

## 100-test stress batch — 2026-12-11 (125 new tests, 1 real bug)

Goal from James: "Load 100 test and push it. Stress test and check and
correct any bug." Result: **+125 tests** (Aiken 71 → 111, off-chain
79 → 136 passed + 1 skipped, frontend 13 → 41), each suite run 3+
times with identical results, no flakiness. Commits, each pushed:
`6a09503` (Aiken + fix), `98fd970` (off-chain), `14b557f` (frontend).

- Aiken (+40): daily cap 200 exactly / 200+1, stranger-only small
  spend, family-vote combinations, unknown-tier curfew behaviour,
  8 datum-tampering cases, frozen+paused, curfew edges (06:59/20:59/
  21:01, Sunday/Monday/Friday/Saturday), scam-shield delay and
  script-address payout, panic-freeze/allow-recipient/cap-raise edges,
  zero-fee spend. Seeded run (`aiken check --seed 42`) identical —
  the seed only affects property tests, of which there are none.
- Off-chain (+57): datum round-trips and malformed inputs, redeemer
  args, curfew property loop (200 seeded random timestamps vs JS Date
  UTC), shield delay boundaries, spendPocket pre-checks, cap-raise
  timing, vault constants/prefix/order-sensitivity, inheritance
  timing, settings proposalTiming. Two test bugs fixed in the tests:
  a heartbeat arithmetic slip, and an allowlist-reorder assumption —
  the library hashes the allowlist in order, so reordering changes
  the script hash (guardians must keep one canonical order).
- Frontend (+28): gate boundaries (0, negative, 19.99, exactly 20 in
  every view, 1000 ADA), empty states, connect/disconnect, panic
  freeze calling the contract, UI spend gates, balances/caps left,
  frozen state, shield/cap-raise state per pocket, pause visibility.
  Mock datum tweaks only (child spentToday 45 ADA, agent frozen);
  no source touched, no bugs found.

**Bug found and fixed — duplicate family-vote counting (on-chain).**
The vote folded over `tx.extra_signatories`, so one member's signature
listed twice (`[member2, member2]`) reached the 2-of-3 quorum and a
30 ADA spend passed. The vote now folds over `pocket.family` and checks
each member's presence, so each member counts at most once. Regression
test: `fail_large_spend_duplicate_family_vote_counts_once`. On a real
chain the witness set likely cannot contain duplicates, so this is
defence-in-depth — but the logic is now strictly correct. No test was
weakened anywhere in this batch.

**Consequence: the deployed Preprod pocket script v3 (`a815c4a4`) is
now stale** — the fix changed validator logic and the blueprint was
regenerated. Day 1–4 Preprod proofs are history for the pre-fix script.
A redeploy is needed before any further on-chain proof; none was done
here (deploy wallet 7.747521 tADA, below the 20 tADA floor, and the task
forbade Preprod spending). Open finding (not fixed, design decision):
tiers outside 0/1/2 fall through to the agent (weekday-only) curfew
arm; a tier-range check would harden this and change the validator
again.

Tests after this run: Aiken 111 checks, 0 errors; off-chain Vitest
136 passed, 1 skipped; frontend Vitest 41 passed; `just build` PASS;
frontend `npm run build` PASS. Still open: demo video, hosted frontend
URL (optional), final commit SHA on 13 Dec, team name/email from the
kickoff form, Preprod redeploy of the fixed validator (needs a deploy
wallet top-up from James).

## 11 Dec 2026 — the push to 100 commits

- Docs: 8 feature pages (`docs/features/`), architecture, threat model,
  changelog, contributing, security policy.
- Frontend: App.tsx split 1236 -> 755 lines into 12 components
  (ThemeToggle, TopBar, StatusLine, PocketActions, OverviewStats, PocketPage,
  SendForm, ApproveCard, ReceiptCard, CreatePocketForm, SettingsPanel,
  SecurityPanel) plus an import cleanup. All 47 frontend tests passed after
  every step.
- Tests: 55 new checks in the push — off-chain constants, datum v3,
  redeemers, payout, vault period, chain time, token names, guardian
  address, inheritance record, vault config, spend limits; frontend theme
  persistence, curfew lines, send quick amounts, rule checks, activity
  search, receipt copy, tier picker, allowlist tab, inheritance card.
  One test bug fixed on the way (ambiguous queries in the allowlist and
  inheritance tests); no app code was wrong.
- Extension: README popup notes, pretty-printed manifest with homepage URL,
  build script now checks relative asset paths and reports size.
- Hygiene: .gitignore coverage output, README table of contents, verified
  the one-command frontend run (HTTP 200), .env.example key source + stale
  v3 note, submission status, test counts.
- Final counts at 100 commits: Aiken 111, off-chain 191 passed + 1 skipped,
  frontend 58 (360 checks total). `just build` PASS, `just test` PASS.
- Still open: demo video, hosted frontend URL (optional), final commit SHA
  on 13 Dec, team name/email from the kickoff form, Preprod redeploy of the
  fixed validator (needs a deploy wallet top-up from James).
