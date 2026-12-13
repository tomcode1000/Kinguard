# KinGuard

A family guardian wallet for child, elderly parent, guardian and agent pockets.

**One wallet. Four pockets. Everyone protected.**

Child, grandma, guardian, and agent. Each has their own pocket, limits, and rules, enforced on chain, not on trust.

One Cardano wallet for a whole family, plus the family agent helper. The
guardian holds the vault. Each person gets a pocket with caps the guardian
sets. Small spends work alone; big spends need the guardian; scams bounce off
the allowlist; the guardian can freeze any pocket instantly.

Built for the Cardano DevX Hackathon (AlwaysTrue / IOG) — "Build DeFi on
Cardano", hacking 10 Dec 12:00 – 13 Dec 18:00 UTC [1][2] — from
[cardano-init](https://github.com/input-output-hk/cardano-init) 0.6.1 [3] with the
ContractsLibrary [4]. Every factual claim in this README is sourced in
[docs/REFERENCES.md](docs/REFERENCES.md); numbers in brackets are
references there. Prices and the "first on Cardano" wording are qualified
there too — see [17].

## Contents

- [The idea in one minute](#the-idea-in-one-minute)
- [Architecture](#architecture)
- [Quick Start](#quick-start)
- [Off-chain: MeshJS](#off-chain-meshjs)
- [Frontend](#frontend)
- [contracts-library (beta)](#contracts-library-beta)
- [Devnet: Yaci DevKit](#devnet-yaci-devkit)
- [Network](#network)
- [For judges — proof table](#for-judges--proof-table)
- [Demo script](#demo-script)
- [Preprod deployment](#preprod-deployment)
- [Profitability — proposed, not proven](#profitability--proposed-not-proven)
- [Limitations — known gaps, stated honestly](#limitations--known-gaps-stated-honestly)
- [References](#references)
- [Licence](#licence)
- [What is not built (yet)](#what-is-not-built-yet)

## The idea in one minute

- **Child (age 12):** gets pocket money, buys lunch and books. Cannot buy
  gambling, cannot send to a stranger, cannot spend over the cap. Learns money
  inside safe walls — instead of operating a wallet behind their parents' back.
- **Elderly parent (age 78):** small spends work. A scammer impersonating a
  grandchild or a bank cannot take a large amount: large spends need a
  son/daughter to co-sign, the daily cap holds. Elder fraud is the pain
  this pocket addresses: in 2025, 201,266 victims aged 60+ reported
  $7.748 billion in losses to the FBI IC3, average loss $38,500 [5].
- **Guardian (the adult in the middle):** creates the wallet, sets caps,
  refills pockets, approves big spends, freezes a pocket instantly, sees every
  spend in the audit log.
- **Agent helper:** pays the light bill and buys groceries — small amounts,
  allowlisted sellers only, never touches the vault.

## Architecture

```
kinguard/
├── Justfile                    # Task orchestration
├── on-chain/                   # Aiken — guardian_gate pocket validator
├── off-chain/                  # MeshJS — pocket + vault + Settings bindings
├── frontend/                   # Vite + React — guardian / child / grandma / agent views
├── devnet/                     # Yaci DevKit — local devnet + integration test
├── blueprint/                  # CIP-57 Plutus blueprint (built plutus.json)
├── spec/                       # Protocol specification (plain Markdown)
├── docs/runs/                  # Dated preprod transaction proofs
└── README.md
```

### On-chain

- **Vault** — ContractsLibrary `smart_wallet` (see `off-chain/src/vault.ts`).
  Family savings, M-of-N members with a threshold read from a Settings UTxO
  holding a `WalletConfig`. The vault contract defines five delegated
  withdrawal scripts: `lovelace_spending_limit` (500 ADA/tx),
  `lovelace_spending_period_limit` (2,000 ADA/week),
  `full_recipient_allow_list` (pocket addresses + guardian only), `fee_cap`
  (5 ADA), `asset_allow_list` (ADA only). The agent is not a vault member
  in the default config, so a vault spend needs member signatures the
  agent does not have. The instance deployed on preprod runs three of the
  five scripts — `fee_cap` and `asset_allow_list` are omitted there, because
  the library attaches every delegated script's full code to the mint and
  spend transactions and five scripts exceed the 16,384-byte maximum
  transaction size (see "Preprod deployment").
- **Pocket** — own Aiken validator `guardian_gate`
  (`on-chain/validators/guardian.ak`), one UTxO per person. Datum (v3,
  Day 4): `{ owner, guardian, tier, per_tx_cap, daily_cap, spent_today,
  frozen, clean_spends, allowlist, family, pending, cap_raise_requested_at }`,
  tier 0 = child, 1 = elderly parent, 2 = agent helper. Spend rules: amount
  > 0, ≤ 50 ADA/tx, `spent_today + amount` ≤ 200 ADA/day, fee ≤ 5 ADA
  (deployed cap — see below),
  pocket not frozen, protocol not paused (Settings reference input). Spends
  ≤ 20 ADA need the owner's signature; over 20 ADA need the guardian to
  co-sign, or 2-of-3 family members from the datum's `family` list
  (Day 4 family vote). Payout rules (Day 4 scam shield): an allowlisted
  recipient spends normally; a pending recipient unlocks 24h after the
  guardian adds it; any other payout needs the guardian's live signature.
  Curfew (Day 4): child spends only 07:00–21:00 UTC, agent spends only
  Monday–Friday UTC, enforced on the transaction validity interval; the
  elderly tier has no curfew. Freeze / unfreeze / refill are guardian-only,
  and freeze is instant — and the pocket owner can panic-freeze their own
  pocket (Day 4), which only the guardian can unfreeze. Small spends
  (≤ 20 ADA) count as clean spends; after 10, the guardian can request a
  cap raise (max 100 ADA/tx) through a delay (Day 4 growing caps). There
  is no weekly cap enforced by the pocket validator:
  the pocket enforces a per-transaction cap and a daily cap on-chain.
  The vault's period limit is 2,000 ADA per week. A 500 ADA/week
  figure is a TypeScript constant (`WEEKLY_CAP` in `guardian.ts`) that
  is not enforced in `spendPocket` — do not cite it as an on-chain rule.
- **Inheritance** — a second Settings instance (`off-chain/src/inheritance.ts`)
  holds `{ heir, guardianLastSeen, claimableAfter }`. If the guardian is
  quiet for 90 days, the heir can claim the vault after a 30-day wait (the
  vault config's apply delay; 10 minutes in the demo), and any family
  member can veto during the wait by overwriting the pending proposal.
  Proven on preprod on a dedicated demo vault (Day 4). Honest limit: the
  claim proposal is signed by the config admin key in the demo — the heir
  cannot propose with the current auth model; a production claim needs an
  inheritance-aware config auth validator (not built).
- **Settings** — ContractsLibrary `settings/`. One instance holds
  `pause_protocol` (the global freeze every pocket spend reads); the vault's
  config is a second Settings instance holding `WalletConfig`. Changes are
  propose + apply with an apply delay, so caps and members cannot be raised
  instantly. (Use a 24h delay in production; the devnet demo uses 0.)

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just clean    # Remove build artifacts
```

Test counts (verified 2026-12-11): on-chain Aiken **111 checks**,
off-chain Vitest **191 passed, 1 skipped** (integration, needs a live
devnet), frontend Vitest **58 passed** (360 checks total). Every rule in
`on-chain/validators/guardian.ak` has a boundary test: exactly 50 ADA
passes / 51 fails, daily 200 exactly passes / 201 fails, fee exactly
2 ADA passes / +1 lovelace fails (Aiken parameter test — the deployed
cap is 5 ADA, see "Preprod deployment"), exactly 20 ADA owner-only passes /
20 ADA + 1 lovelace fails. Day 4 added 28 Aiken checks and 14 off-chain
checks (panic freeze, scam shield, curfew, growing caps, family vote,
inheritance register). 11 Dec added 2 off-chain boundary tests (agent
weekday curfew, cap-raise delay) and 3 frontend tests for the Day 4
controls, then a 125-test stress batch (40 Aiken, 57 off-chain,
28 frontend) that found and fixed a duplicate family-vote counting bug
(see BUILD_LOG.md). That fix changed the validator, so the deployed
Preprod pocket script v3 (`a815c4a4`) went stale; it was redeployed on
2026-12-12 as v4 (`31b13ce8…`, see "Preprod deployment"), with the key
flows re-proven on chain — the Day 1–4 Preprod proofs are history for
the pre-fix script. See `docs/REFERENCES.md` for sources and
`BUILD_LOG.md` for the full list.

## Off-chain: MeshJS

```bash
just build-off-chain
just test-off-chain
just -f off-chain/Justfile settings-init          # launch Settings (unpaused); saves settings.json
just -f off-chain/Justfile pocket-create 0 <ownerKeyHash> <lovelace>   # tier 0=child, 1=elderly, 2=agent
just -f off-chain/Justfile pocket-spend <txhash> <payout> <lovelace>
just -f off-chain/Justfile pocket-freeze <txhash>   # guardian, instant
just -f off-chain/Justfile pocket-unfreeze <txhash>
just -f off-chain/Justfile pocket-refill <txhash> <lovelace>
just -f off-chain/Justfile pause                    # global freeze via Settings
just -f off-chain/Justfile unpause
```

## Frontend

Four views against preprod (Demeter Blockfrost, key in the hostname — never
in code). Copy `frontend/.env.example` to `frontend/.env.local` and fill in
`VITE_DEMETER_API_KEY` plus the Settings deployment from `off-chain/settings.json`.
The example file already holds the deployed Settings values (seed tx
`31a66eeb…`, index 0, auth key hash `4d5ed6f1…`, apply delay 0); only the
Demeter key needs adding.

```bash
cp frontend/.env.example frontend/.env.local   # add your Demeter preprod key
just -f frontend/Justfile dev      # one command: http://localhost:5173 (verified 2026-12-11: serves HTTP 200)
```

Then connect an Eternl wallet (preprod) in the browser and pick a view.
Verified on Preprod 2026-12-10 (Day 2): `npm run build` passes; frontend
Vitest 47 passed (all four views render, plus the large-spend gate, plus
connected-view tests for the Day 4 controls — panic freeze, curfew,
cap raise, family vote, scam-shield status, plus boundary tests for the
gate, empty states, frozen pockets and caps left);
Vite dev serves HTTP 200 at `http://localhost:5173`; live preprod data
fetched through the same calls the app uses (`ProtocolSettings.read()` +
`GuardianContract.findPocketUtxos()`) showed Settings not paused, child
pocket 75 ADA with 155 ADA left today, vault 592 ADA. Only a tier-0
child pocket exists on chain, so the grandma and agent views correctly
show "No pocket yet." Connecting a real browser wallet was not exercised
on this VM (no browser wallet installed); view rendering and the
large-spend gate are covered by the Vitest render tests instead.

- **Guardian:** create pockets, set caps, refill, freeze/unfreeze, global
  pause, see all pockets.
- **Child:** balance, caps left, big buttons. Large spends show "the guardian
  needs to approve this".
- **Grandma:** same simple view; large spends show "ask your son or daughter".
- **Agent:** balance, caps left, allowed sellers, pay bill.

## contracts-library (beta)

The pocket validator is gated by a **Settings** instance from IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library):
while its `pause_protocol` flag is `true`, no pocket can be spent. The
Settings validator ships precompiled in `@contracts-library/meshjs`, so it
isn't in `blueprint/plutus.json`. The library is pre-release and not audited [4]:
its behavior and script hashes may change between v0.x versions.

## Devnet: Yaci DevKit

`just test-integration` spins up a throwaway devnet, runs the integration
smoke test plus the off-chain guardian integration test against it, and tears
it down. `just -f devnet/Justfile dev` starts a persistent devnet that
off-chain components connect to automatically (via `.env`).

Note: on this VM, Yaci DevKit's Java downloader cannot fetch its components
through the egress proxy (SSL error); `cardano-node` 11.0.1, `yaci-store`
2.0.7, `ogmios` 7.0.0 and `yano` 0.1.0-pre17 were downloaded with curl into
`/root/.yaci-cli/` instead. See `BUILD_LOG.md`.

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in
[`.env`](.env). This project targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```

Public networks use [Demeter](https://demeter.run)'s Blockfrost-compatible API
(`DEMETER_API_KEY` in `.env`, key in the hostname, no header) [16].
Free tier: 5 requests/second, about 430,000/day [16]. No real key is
committed anywhere; `.env.example` holds placeholders only.

## For judges — proof table

Feature pages with the full proof for each rule: [`docs/features/caps-and-cosign.md`](docs/features/caps-and-cosign.md), [`docs/features/freeze-and-pause.md`](docs/features/freeze-and-pause.md), [`docs/features/panic-freeze.md`](docs/features/panic-freeze.md), [`docs/features/scam-shield.md`](docs/features/scam-shield.md), [`docs/features/curfew.md`](docs/features/curfew.md), [`docs/features/inheritance.md`](docs/features/inheritance.md), [`docs/features/growing-caps.md`](docs/features/growing-caps.md), [`docs/features/family-vote.md`](docs/features/family-vote.md). Architecture and threat model: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).

| Claim | Proof |
|---|---|
| `just build` passes | On-chain Aiken build + off-chain MeshJS build + frontend Vite build, all green (see `BUILD_LOG.md`) |
| `just test` passes | On-chain: 111 Aiken checks. Off-chain: 191 Vitest checks passed + 1 skipped. Frontend: 58 Vitest checks. Devnet integration: see below |
| Agent tries 500 ADA (over 50 ADA/tx cap) | Reverts — Aiken fail test + off-chain pre-check + preprod build rejection (`docs/runs/2026-12-10-preprod.md`) |
| Agent tries a non-allowlisted address | Reverts at the vault — the vault's `full_recipient_allow_list` script only allows pocket addresses + guardian. Proven on preprod Day 2: a 5 ADA vault spend to a non-allowlisted address was rejected by script evaluation, no tx landed. The pocket validator (v3) also checks the payout address now — see the scam-shield row below. |
| Agent tries a 100 ADA fee (over 5 ADA fee cap) | Reverts — Aiken fail test (2 ADA parameter). The deployed pocket cap is 5 ADA; preprod spends paid ~0.30 ADA. |
| Child tries a stranger address | Reverts at the pocket (v3 scam shield) — Day 4: an owner-only spend to a stranger was rejected by script evaluation (`Spend[0] failed`, pocket script `a815c4a4…`), no tx landed; the same 5 ADA with guardian co-sign landed as tx `67ced4a7…`. A newly added recipient unlocks only after 24h — a spend before that was rejected by script evaluation. |
| Panic freeze | Works — Day 4: owner panic-freeze tx `68f84373…`, pocket `frozen: true`; spend while frozen rejected by script evaluation; guardian unfreeze tx `b71a0543…`; spend 5 ADA after unfreeze tx `a9b4a4ad…`. |
| Curfew | Works — Day 4: child spend at 23:00 UTC and agent spend on Saturday both rejected by script evaluation (`Spend[0]` / `Spend[1] failed`, pocket script `a815c4a4…`); agent weekday spend 5 ADA tx `c977ab09…`; grandma 23:00 spend 5 ADA tx `5665e37d…` (elder tier has no curfew). |
| Growing caps | Works — Day 4: 10 × 5 ADA clean spends, cap-raise request tx `8025ac5d…`, apply before the delay rejected by script evaluation, apply after the delay tx `be39569b…` (cap 50 → 60 ADA, clean spends reset), refill +50 ADA tx `64afd46d…`, spend 55 ADA under the new cap tx `77f99f8e…` (over the old 50 ADA cap). Hard max 100 ADA/tx. |
| Family vote (2-of-3) | Works — Day 4: large spend with one family vote rejected by script evaluation (`Spend[1] failed`, pocket script `a815c4a4…`); 30 ADA spend with 2-of-3 family vote tx `1dd851e4…`. Re-proven 2026-12-12 under the fixed v4 script (`31b13ce8…`): one-vote and duplicate-vote large spends both rejected by script evaluation, 2-of-3 vote 30 ADA spend tx `84d8a148…` (block 5520524). Vault level too since 2026-12-13: vault v2 runs a 2-of-3 config — 1-of-3 vault spend rejected by script evaluation (`Spend[0] failed`, vault script `a9b6fc29…`), 2-of-3 vault spend 5 ADA tx `591ebe1b…` (block 5524388). Same-key caveat: owner and guardian are the same deploy key in this solo demo. |
| Inheritance | Works — Day 4, on a dedicated demo vault: register launch tx `d72c58b0…` (heir `64448317…`, lastSeen 2026-12-10, claimable after 90 days); backdate to 91 days without a heartbeat applied tx `f894f67f…` (claimable now: true); demo vault mint tx `22f709e0…`; claim proposed tx `51d47845…`; veto tx `c743e97a…` (pending overwritten to guardian + member3, claim never applied); claim re-proposed tx `42763566…`; claim applied tx `e18796b1…` (current members [`64448317`]); heir spend 5 ADA tx `16434e7c…`. Production timers are 90-day inactivity + 30-day wait; the demo wait is 10 minutes. Honest limit: the claim proposal is admin-signed in the demo, not heir-signed (see Limitations). |
| Large spend without guardian co-sign | Reverts — Aiken fail test (30 ADA, owner only) |
| Agent spends 10 tADA to an allowlisted seller | Works — preprod tx `87446ed8…` (block 5513279, fee 0.303462 ADA) |
| Child spends 10 ADA to an allowlisted shop | Works — preprod tx `87446ed8…` (same tx; payout to James's preprod address) |
| Guardian refills a pocket | Works — preprod tx `523153c7…` (block 5513284, +20 ADA, pocket 110 ADA) |
| Guardian co-signs a large spend | Works — preprod tx `595b8cdb…` (block 5513461, fee 0.303936 ADA): 30 ADA from the child pocket to James's address, pocket 75 ADA after, `spent_today` 45 ADA. Day 2, `docs/runs/2026-12-10-preprod.md`. |
| Grandma (tier 1) spends, owner-only + co-sign | Works — Day 3: 10 ADA owner-only tx `58bc2375…` (block 5513532), then 30 ADA guardian co-sign tx `d235c2db…` (block 5513534), pocket 10 ADA after, `spent_today` 40 ADA. Same-key caveat: owner and guardian are the same deploy key in this solo demo. |
| Agent (tier 2) pocket spends | Works — Day 3: create 50 ADA tx `90283e20…` (block 5513535), spend 10 ADA tx `2d759495…` (block 5513536), pocket 40 ADA after. Paid to the deploy wallet (allowlisted); the v1 pocket validator has no recipient allowlist, so this proves the tier-2 pocket spends, not an allowlist check. The v3 validator (Day 4) does check the payout address — see the scam-shield row above. |
| Daily cap enforced on chain | Works — Day 3: child pocket refilled +100 ADA, then 50 + 50 + 50 ADA spends (`c924e8fa…`, `c1e9a46a…`, `916f1ae0…`, blocks 5513538/5513540/5513545) took `spent_today` 45 → 195 ADA; a further 10 ADA spend (would reach 205) was rejected by the pre-check and by script evaluation (`Spend[0] failed`, pocket script `73df311d…`), no tx landed. |
| Freeze + refill + unfreeze (grandma) | Works — Day 3: freeze tx `70987b75…` (block 5513552); spend while frozen rejected by pre-check and by script evaluation; refill +10 ADA while frozen tx `dda87cbc…` (block 5513553); unfreeze tx `4f4ebe9b…` (block 5513554); spend 5 ADA after unfreeze tx `1e8df0c2…` (block 5513555), pocket 15 ADA after. |
| Pause round 2 blocks spends, then recovery | Works — Day 3: pause apply tx `90c24e65…` (block 5513569), spend while paused rejected by script evaluation (`Spend[1] failed`, pocket script `73df311d…`); unpause apply tx `ac91b1c7…` (block 5513575); spend 5 ADA after unpause tx `5c8c9555…` (block 5513576), child `spent_today` exactly 200 ADA. |
| Over per-tx cap / zero spend | Revert on chain — Day 3: raw 60 ADA agent spend (cap 50) and raw 0 ADA child spend both rejected by script evaluation (`Spend[0] failed`, pocket script `73df311d…`), no tx landed, no funds moved. |
| Vault spend over the per-tx limit | Reverts on chain — preprod Day 2: a 550 ADA vault spend to the allowlisted pocket was rejected by script evaluation (`lovelace_spending_limit`, 500 ADA/tx cap), no tx landed, no funds moved. |
| Vault spend to a non-allowlisted address | Reverts on chain — preprod Day 2: a 5 ADA vault spend to James's address (not on the vault allowlist) was rejected by script evaluation (`full_recipient_allow_list`), no tx landed, no funds moved. |
| Global freeze blocks spends | Works — preprod: pause applied tx `5b1ed35e…` (block 5513300), spend-while-paused rejected on chain by script evaluation |
| Pocket freeze is instant | Works — preprod tx `2aef92b4…` (block 5513280); spend-while-frozen rejected; unfreeze tx `044f3667…` |
| Vault pays the pocket 5 ADA | Works — preprod tx `0fc4e563…` (block 5513357, fee 0.890697 ADA), vault 97 ADA after; repeated Day 3, tx `b79a724a…` (block 5513557, fee 0.892986 ADA), vault 407 ADA after |
| Validators on preprod | See "Preprod deployment" below |

## Demo script

1. Guardian creates the wallet and a child pocket: 100 ADA, 50 ADA/tx, 200 ADA/day.
2. **Child buys lunch:** spends 10 ADA to the allowlisted school shop. Works.
3. **Child tries a stranger:** spends 10 ADA to an unknown address. The v3 scam shield blocks it — owner-only stranger spends are rejected by script evaluation; the same spend with guardian co-sign works, and a recipient the guardian adds unlocks after 24h.
4. **Agent pays the light bill:** spends 10 tADA to the allowlisted utility. Works.
5. **Agent tries 500 ADA:** over the per-tx cap. Reverts.
6. **Grandma gets a scam call:** the "grandson" asks for 100 ADA to a new address. It cannot complete without family co-sign — 100 ADA is over the 20 ADA large-spend threshold, so the guardian must sign — and the address is not on the pocket allowlist, so the shield blocks an owner-only spend.
7. **Guardian approves a large spend:** co-signs 30 ADA for the child's school fees. Works. (Or two of three family members approve instead — Day 4 family vote.)
8. **Guardian freezes the child pocket** from the dashboard. Instant. Unfreezes it after. The child can also panic-freeze their own pocket; only the guardian can unfreeze it.

## Preprod deployment

Deployed 2026-12-10 (all verified on chain via Koios preprod; full
transaction proofs in [`docs/runs/2026-12-10-preprod.md`](docs/runs/2026-12-10-preprod.md)).

| Contract | Address / ID |
|---|---|
| Pocket validator `guardian_gate` (fee cap 5 ADA) | Script hash `73df311d1ed6d5f21183c9eb9f4c5b72325832b895269b34b269bacb`, address `addr_test1wpea7vgarmtdtus3s0y7h86vtderykpjhz2jdxe5kf5m4jcue20x8` |
| Pocket Settings (pause) | Policy `9a0cf819e2c606b8634ba16468875d55205accf525beba7169e71c75`, token `73657474696e6773` ("settings"), address `addr_test1wzdqe7qeutrqdwrrfwskg6y8t42jqkkv75jmawn3d8n3cag2kjccl` |
| Vault `smart_wallet` | Script hash `6093fd49c7aab3c705599c319399db09397aea4f9b9f27332b379572`, address `addr_test1wpsf8l2fc74t83c9txwrryuemvynj7h2f7de7fen9vme2ussxp2kk`, token `66616d696c792d7661756c74` ("family-vault") |
| Vault config Settings | Policy `fa43f5225298983c7214505d428e8618f9e95df45e60960afd70d833`, token `73657474696e6773`, address `addr_test1wray8afz22vfs0rjz3g96s5wscv0n62a730xp9s2l4cdsvcut3tlu` |
| Vault `smart_wallet` v2 (redeploy 2026-12-13) | Script hash `a9b6fc29fb66f9667ea034d0f07f93930a13f12d27a971c5efd8c0e1`, address `addr_test1wz5mdlpfldn0jen75q6dpurljwfs5yl395n6juw9alvvpcgmxpmwh`, token `66616d696c792d7661756c74` — same contract and same 3 spender scripts, but config 2-of-3 and allowlist [v4 pocket, deploy wallet]. 2-of-3 spend tx `591ebe1b…` (block 5524388); 1-of-3 spend rejected by script evaluation. The v1 vault above is untouched (10 ADA). Full proofs in `docs/runs/2026-12-13-vault-v2.md`; records in `off-chain/vault-v2.json` / `off-chain/vault-config-v2.json`. |
| Vault config Settings v2 | Policy `ae6caa8d0f7e7d804924e8f6c28d4943ddbe9a3ffe70335336524215`, token `73657474696e6773`, address `addr_test1wzhxe25dpal8mqzfyn50ds5df9pam0568ll8qv6nxefyy9g5fmvvk` — members [deploy key, member2, member3], threshold 2 |
| Deployed vault spenders (3 of 5) | `lovelace_spending_limit` `d513e1d36750f575ba27ba7628bdd73d5f0ab0e05582add3db64f46d`, `lovelace_spending_period_limit` `ba65eb220ed4b1385576422fb10666cfc807bd05154e8d799b2dbd8f`, `full_recipient_allow_list` `871f2730e145d4a6cf295ec1e250552a73278c742755d94294287d4e` |
| Pocket validator `guardian_gate` v4 (redeploy 2026-12-12) | Script hash `31b13ce874829c361099be0befbb00aac12148bc6b947e8845aa2325`, address `addr_test1wqcmz08gwjpfcdssnxlqhmamqz4vzg2gh34egl5ggk4zxfg4g96gf` — the duplicate family-vote counting fix (each member counts at most once). The v3 script above is history; v4 pockets are fresh. Full proofs in `docs/runs/2026-12-12-preprod-redeploy.md`. |
| Inheritance register (Day 4) | Address `addr_test1wz8ydgr2qtvasu9mesk89wn8gvw0hrzlr0a7yjqrqfuvqngr53au2`, launch tx `d72c58b0…`, heir `64448317…` (see `off-chain/inheritance.json`) |
| Demo vault config (Day 4) | Address `addr_test1wz64q68j3lwz58g9x40qyelq9us0zq8lwljs6tllefchksgrt4d70`, launch tx `67e86380…`, apply delay 600,000 ms (10 min demo; production 30 days) |
| Demo vault (Day 4 inheritance) | Address `addr_test1wz9cvgmlsfx2z80ulecvrvfxug6j59pgkwsl9rnj5k7rfpsehhj03`, mint tx `22f709e0…`, token `66616d696c792d7661756c742d64656d6f` ("family-vault-demo"), 3 scripts like production |

Key transactions (preprod): Settings launch `677fdf31…` (block 5513243);
pocket create `a85ec422…` (block 5513278, 100 ADA); 10 ADA spend
`87446ed8…` (block 5513279); freeze `2aef92b4…` (block 5513280);
unfreeze `044f3667…` (block 5513283); refill `523153c7…` (block 5513284);
pause propose `83ae060f…` (block 5513287), pause apply `5b1ed35e…`
(block 5513300); unpause propose `2fab3e71…` (block 5513301), unpause
apply `b6bf6675…` (block 5513309); confirm spend `b1ea7a09…` (block
5513314); vault config launch `8f601fe8…` (block 5513342); vault mint
`f0f89663…` (block 5513348); vault deposit `9b4ab644…` (block 5513356,
+50 ADA); vault spend to pocket `0fc4e563…` (block 5513357, 5 ADA).
Day 2 (2026-12-10): large co-sign spend `595b8cdb…` (block 5513461,
30 ADA); vault deposit `5ee86d79…` (block 5513467, +500 ADA); vault
spend to pocket `445a606e…` (block 5513468, 5 ADA); vault attacks
rejected by script evaluation with no tx landing (550 ADA over the
per-tx limit; 5 ADA to a non-allowlisted address). Final state after
Day 2: deploy wallet 158.795270 tADA, pocket 85 ADA, vault 592 ADA.
Day 3 (2026-12-10): grandma pocket `ab7321a4…` (block 5513530, 50
ADA), agent pocket `90283e20…` (block 5513535, 50 ADA); daily cap
proven with 3 × 50 ADA child spends (`c924e8fa…`, `c1e9a46a…`,
`916f1ae0…`) and a 10 ADA over-cap spend rejected by script
evaluation; grandma freeze `70987b75…` (block 5513552), refill while
frozen `dda87cbc…`, unfreeze `4f4ebe9b…`; vault to pocket
`b79a724a…` (block 5513557, 5 ADA); pause round 2 apply `90c24e65…`
(block 5513569), unpause apply `ac91b1c7…` (block 5513575), recovery
spend `5c8c9555…` (block 5513576, child `spent_today` exactly 200
ADA). Final state after Day 3: deploy wallet 101.539291 tADA, pocket
120 ADA (child 20, grandma 15, agent 70, plus three 5 ADA payouts),
vault 407 ADA.
Day 4 (2026-12-10, v3 pockets at
`addr_test1wz5pt39ynt6ltu6cyz5m64e7sxq7dgcwqvjr4wejjquqrmg7rphfa`):
panic freeze `68f84373…`, spend-while-frozen rejected by script
evaluation, unfreeze `b71a0543…`, spend after unfreeze `a9b4a4ad…`;
child 23:00 and agent Saturday spends rejected by script evaluation,
agent weekday spend `c977ab09…`, grandma 23:00 spend `5665e37d…`;
owner-only stranger spend rejected by script evaluation, guardian
co-sign stranger spend `67ced4a7…`, allow-recipient `4df0fa6b…`,
spend before 24h rejected by script evaluation; one-vote large spend
rejected by script evaluation, 2-of-3 family-vote spend `1dd851e4…`
(30 ADA); 10 × 5 ADA clean spends, cap-raise request `8025ac5d…`,
early apply rejected by script evaluation, apply `be39569b…` (cap
50 → 60 ADA), refill `64afd46d…` (+50 ADA), spend 55 ADA `77f99f8e…`;
inheritance on the demo vault — register `d72c58b0…`, backdate apply
`f894f67f…`, demo config `67e86380…`, demo vault mint `22f709e0…`,
claim `51d47845…`, veto `c743e97a…`, claim again `42763566…`, claim
applied `e18796b1…`, heir spend `16434e7c…` (5 ADA). Final state
after Day 4 (verified via Koios): deploy wallet 7.747521 tADA, v3
pockets 55 ADA (child 5, cap 5, agent 15, grandma 15, shield 15),
main vault 10 ADA, demo vault 17 ADA, James's wallet 9,394.831243
tADA, v1 pockets 120 ADA (leftover), v2 pockets 160 ADA
(unspendable under the v2 script — see the run file for the
validity-range time bug it found).
Redeploy 2026-12-12 (v4 pockets at
`addr_test1wqcmz08gwjpfcdssnxlqhmamqz4vzg2gh34egl5ggk4zxfg4g96gf`,
script `31b13ce8…`, after James's 10,000 tADA top-up
`b5b70632…` block 5520282): child pocket `0b20592e…` (block 5520511,
40 ADA), vote pocket `4c5a4705…` (5520512, 60 ADA), grandma pocket
`61ed96cc…` (5520513, 20 ADA), demo child pocket `d2045881…`
(5520515, 100 ADA, left full for the demo video); child 5 ADA spend
`2733e2a9…` (5520518), freeze `997446e2…` (5520520), spend-while-frozen
rejected by script evaluation, unfreeze `a7a8afcd…` (5520522),
guardian co-sign 30 ADA spend `ca9c0979…` (5520523), one-vote large
spend rejected by script evaluation, duplicate-vote large spend
rejected by script evaluation (one member listed twice counts once),
2-of-3 family-vote 30 ADA spend `84d8a148…` (5520524), grandma 5 ADA
spend `bd3dba6a…` (5520525). Final state after the redeploy (verified
via Koios): deploy wallet 9,784.589051 tADA, v4 pockets 150 ADA,
main vault 10 ADA, James's wallet 9,464.831243 tADA. Full proofs in
`docs/runs/2026-12-12-preprod-redeploy.md`. Known gap: the vault
allowlist does not include the v4 pocket address, so vault-to-v4-pocket
top-ups need a vault redeploy; pockets were funded from the deploy
wallet instead.

Two things the deploy changed in the code, both proven necessary on
chain (see `docs/runs/2026-12-10-preprod.md` for the full story):

- **Pocket fee cap raised 2 → 5 ADA** (`MAX_FEE` in
  `off-chain/src/guardian.ts`). Mesh builds the transaction for
  evaluation with placeholder maximum execution budgets, which prices
  its fee at ~2.02 ADA — over a 2 ADA cap — so every spend failed
  evaluation before Mesh could lower the fee to the real ~0.30 ADA.
  The Aiken boundary tests still use a 2 ADA cap as a parameter; the
  validator logic is unchanged.
- **Pocket/vault spends must carry a `guard` part.** Mesh's
  `TxBuilder` only writes `extra_signatories` from `guard` parts, so
  the first preprod spend had no required signer and the validator
  rejected it. `spendPocket`, `freezePocket`, `unfreezePocket` and
  `refillPocket` now add the right signer's `guard.pubKey`.
- **Vault config uses the reference settings validator, not the typed
  fork** (`vaultConfigScript` in `off-chain/src/vault.ts`). The typed
  fork only accepts single-field `Constr(0, [_])` values, while
  `WalletConfig` is two-field — the config launch failed evaluation
  until this changed.
- **Vault fee cap raised 2 → 5 ADA** (`VAULT_FEE_CAP`), same Mesh
  fee-estimate reason as the pocket.
- **Deployed vault runs 3 of its 5 delegated scripts** (see table
  above). Five scripts exceed the 16,384-byte maximum transaction
  size when the library attaches them all; restoring `fee_cap` and
  `asset_allow_list` needs reference-script invocation, which this
  library version does not support.

Known deploy leftovers (testnet only, no real funds): the first pocket
created under the 2 ADA cap holds 100 tADA at
`addr_test1wzt4pd26hvjvp6eqsaelgarw7vl63d78f44vttr2dllm3eqtxy892` and
can no longer be spent (its fee cap is below Mesh's evaluation fee);
one orphaned vault-config Settings UTxO holds 1.5 tADA at
`addr_test1wrltc0355zq49ra9f724qnqj6a2fvncupd9ufqm5jxs28dca672zc`.

## Profitability — proposed, not proven

- **$5/month per family** (proposed subscription for the guardian dashboard,
  audit log and scam alerts). 5,000 families at $5/month would be
  $25,000/month — arithmetic, not a forecast; no families are paying yet.
- **0.5–1% fee on agent-helper volume** (proposed; bill payments and
  purchases the family agent makes through allowlisted sellers).
  Agent volume on Cardano is tiny today: the Masumi registry listed
  140 services on 2026-12-10, with 73 on-chain transactions in the
  last 30 days [6] — so this fee is upside, not the business case.
  The family subscription is the business case.

## Limitations — known gaps, stated honestly

- **No weekly cap in the pocket.** See Architecture above. The
  pocket recipient allowlist, by contrast, IS enforced on-chain
  since validator v3 (Day 4 scam shield) — the bullet that used to
  sit here is closed.
- **Family vote is pocket-level and vault-level.** The vault v2
  redeploy (2026-12-13) runs a 2-of-3 config — 1-of-3 vault spend
  rejected by script evaluation, 2-of-3 vault spend tx `591ebe1b…`
  (see `docs/runs/2026-12-13-vault-v2.md`). The original v1 vault
  stays 1-of-1 (solo demo key) with its 10 ADA untouched. Owner and
  guardian are the same deploy key in this demo.
- **Inheritance claim is admin-signed, not heir-signed.** The
  library's Settings auth is a single key, so the demo claim
  proposal is signed by the config admin key (the guardian's key).
  A production claim needs an inheritance-aware config auth
  validator (not built). The production vault config also has
  applyDelay 0, so the 30-day claim wait lives on the demo vault
  config only; switching production to such a config is a vault
  redeploy.
- **Scam-shield success after 24h is Aiken-proven only.** The
  rejection before 24h is proven on chain (Day 4); the spend after
  the delay was not waited out on preprod.
- **Devnet end-to-end test has not run on this VM** (Yaci DevKit
  blocked — see `BUILD_LOG.md`). Evidence is Aiken checks +
  off-chain unit tests + the written integration test, not a live
  devnet run. The preprod deploy (see above) is the live end-to-end
  evidence instead: every demo flow ran on preprod.
- **Deployed vault runs 3 of its 5 delegated scripts** (`fee_cap` and
  `asset_allow_list` omitted — five scripts exceed the 16,384-byte
  maximum transaction size when attached; see "Preprod deployment").
- **ContractsLibrary is pre-release and unaudited** [4].
- **CIP-30 provider injection is not built.** The Chrome extension
  wrapper (`extension/`) reuses the web app UI, but there is no
  `window.cardano.kinguard` for other dApps yet, and in-popup wallet
  connect does not work — see `extension/README.md`.
- **Vault allowlist includes the v4 pocket address since the v2
  redeploy (2026-12-13).** Vault v2's `full_recipient_allow_list` is
  [v4 pocket address, deploy wallet address]; a vault-to-v4-pocket
  top-up is proven on chain (5 ADA, tx `591ebe1b…`). The original v1
  vault still has the old allowlist (v1 pocket + deploy wallet).
- **Deploy wallet after the 2026-12-13 vault v2 redeploy** holds
  9,672.06 tADA (100 ADA went to the new vault v2, ~2.53 ADA in fees).
  The demo child pocket holds 100 ADA for the demo video, plus a 5 ADA
  datum-carrying top-up from vault v2 (tx `591ebe1b…`).

## References

See [docs/REFERENCES.md](docs/REFERENCES.md) for every source behind
the claims in this README — hackathon rules [1][2], cardano-init [3],
ContractsLibrary [4], elder fraud [5], the agent market [6],
GeroWallet [7], Mesh Multisig [8], Clarity [9], ada-agent-wallet [10],
Binance Junior [11], K3NZ [12], Safe / ERC-7715 [13], Kind Finance [14],
Boss Stash [15], Demeter [16], and the qualified "first on Cardano"
wording [17].

On competitors: GeroWallet multisig (launched 9 Dec 2026, v2.8.2) is
M-of-N only, with no caps or tiers on its own page [7]; Mesh Multisig
and Clarity are M-of-N / DAO treasury tools [8][9]; ada-agent-wallet
enforces limits off-chain in a daemon that holds a decrypted mnemonic
in memory [10]; Binance Junior, K3NZ and Kind Finance are parent-controlled
allowance products off-chain or on other chains [11][12][14]. Tiered
spending is solved on EVM (Safe Allowance Module, ERC-7715) [13] —
this project claims first *on Cardano* in the qualified sense in [17],
not first ever.

## Licence

Apache-2.0 — see [LICENSE](LICENSE). Same licence as the
cardano-init scaffold this project was generated from.

## What is not built (yet)

- Per-signer custom validator rule (different caps per signer, not just per
  pocket) — stretch goal.
- Pocket weekly cap on-chain (the vault period limit is 2,000 ADA/week;
  the pocket enforces per-tx and daily caps only).
- Chore rewards (+10 ADA on completion), scam denylist — stretch goals.
- CIP-30 provider injection (`window.cardano.kinguard`) so other dApps
  can connect to KinGuard; in-popup wallet connect in the extension.
- Inheritance-aware vault-config auth so the heir (not the admin key)
  can propose the claim; and switching the production vault config to
  a 30-day apply delay.
- The vault's 2-of-3 co-sign is proven on chain: vault v2 runs a
  2-of-3 config (2026-12-13, tx `591ebe1b…`); the original v1 vault
  still runs its solo-demo 1-of-1 config with 10 ADA untouched.
