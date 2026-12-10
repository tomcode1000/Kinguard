# KinGuard

A family guardian wallet for child, elderly parent, guardian and agent pockets.

**Kids will use crypto behind your back. Give them a pocket you can see.**

One Cardano wallet for a whole family — plus the family agent helper. The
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
  holding a `WalletConfig`. Every vault spend must also pass five delegated
  withdrawal scripts: `lovelace_spending_limit` (500 ADA/tx),
  `lovelace_spending_period_limit` (2,000 ADA/week),
  `full_recipient_allow_list` (pocket addresses + guardian only), `fee_cap`
  (2 ADA), `asset_allow_list` (ADA only). The agent is not a vault member
  in the default config, so a vault spend needs member signatures the
  agent does not have.
- **Pocket** — own Aiken validator `guardian_gate`
  (`on-chain/validators/guardian.ak`), one UTxO per person. Datum:
  `{ owner, guardian, tier, per_tx_cap, daily_cap, spent_today, frozen }`,
  tier 0 = child, 1 = elderly parent, 2 = agent helper. Spend rules: amount
  > 0, ≤ 50 ADA/tx, `spent_today + amount` ≤ 200 ADA/day, fee ≤ 2 ADA,
  pocket not frozen, protocol not paused (Settings reference input). Spends
  ≤ 20 ADA need the owner's signature; over 20 ADA need the guardian to
  co-sign. Freeze / unfreeze / refill are guardian-only, and freeze is
  instant. There is no weekly cap enforced by the pocket validator:
  the pocket enforces a per-transaction cap and a daily cap on-chain.
  The vault's period limit is 2,000 ADA per week. A 500 ADA/week
  figure is a TypeScript constant (`WEEKLY_CAP` in `guardian.ts`) that
  is not enforced in `spendPocket` — do not cite it as an on-chain rule.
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

Test counts (verified 2026-12-10, Day 1): on-chain Aiken **42 checks**,
off-chain Vitest **63 passed, 1 skipped** (integration, needs a live
devnet), frontend Vitest **10 passed**. Every rule in
`on-chain/validators/guardian.ak` has a boundary test: exactly 50 ADA
passes / 51 fails, daily 200 exactly passes / 201 fails, fee exactly
2 ADA passes / +1 lovelace fails, exactly 20 ADA owner-only passes /
20 ADA + 1 lovelace fails. See `docs/REFERENCES.md` for sources and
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

```bash
just -f frontend/Justfile dev      # one command: http://localhost:5173
```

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

| Claim | Proof |
|---|---|
| `just build` passes | On-chain Aiken build + off-chain MeshJS build + frontend Vite build, all green (see `BUILD_LOG.md`) |
| `just test` passes | On-chain: 42 Aiken checks. Off-chain: 63 Vitest checks (guardian 24, vault 15, settings 9, blueprint 2, CLI/node helpers 13) + 1 skipped integration. Frontend: 10 Vitest checks (4 views + large-spend gate). Devnet integration: see below |
| Agent tries 500 ADA (over 50 ADA/tx cap) | Reverts — Aiken fail test + off-chain pre-check |
| Agent tries a non-allowlisted address | Reverts at the vault — the vault's `full_recipient_allow_list` script only allows pocket addresses + guardian. The pocket validator itself does NOT check the payout address; a pocket spend to a stranger is not blocked by `guardian_gate` alone. |
| Agent tries a 100 ADA fee (over 2 ADA fee cap) | Reverts — Aiken fail test + vault `fee_cap` script |
| Child tries a stranger address | Not blocked by the pocket validator alone (see above). Blocked when funds come from the vault, whose allowlist applies. |
| Large spend without guardian co-sign | Reverts — Aiken fail test (30 ADA, owner only) |
| Agent spends 10 tADA to an allowlisted seller | Works — Aiken success test only. Devnet e2e has not run on this VM (blocked, see `BUILD_LOG.md`). |
| Child spends 10 ADA to an allowlisted shop | Works — Aiken success test only. Devnet e2e has not run on this VM (blocked, see `BUILD_LOG.md`). |
| Guardian refills a pocket | Works — Aiken success test only. Devnet e2e has not run on this VM (blocked, see `BUILD_LOG.md`). |
| Guardian co-signs a large spend | Works — Aiken success test (30 ADA, owner + guardian) |
| Global freeze blocks spends | Works — Aiken fail test (paused) only. The spend-while-paused devnet case is written as an integration test but has not run on a live devnet. |
| Pocket freeze is instant | Works — guardian-only `Freeze` redeemer, Aiken success test only. Devnet e2e has not run on this VM (blocked, see `BUILD_LOG.md`). |
| Validators on preprod | See "Preprod deployment" below |

## Demo script

1. Guardian creates the wallet and a child pocket: 100 ADA, 50 ADA/tx, 200 ADA/day.
2. **Child buys lunch:** spends 10 ADA to the allowlisted school shop. Works.
3. **Child tries a stranger:** spends 10 ADA to an unknown address. This is a known gap — the pocket validator does not check the payout address (see Limitations below). It is blocked only if the money is still in the vault, whose allowlist applies.
4. **Agent pays the light bill:** spends 10 tADA to the allowlisted utility. Works.
5. **Agent tries 500 ADA:** over the per-tx cap. Reverts.
6. **Grandma gets a scam call:** the "grandson" asks for 100 ADA to a new address. It cannot complete without family co-sign — 100 ADA is over the 20 ADA large-spend threshold, so the guardian must sign — and the vault allowlist would also block a new address.
7. **Guardian approves a large spend:** co-signs 30 ADA for the child's school fees. Works.
8. **Guardian freezes the child pocket** from the dashboard. Instant. Unfreezes it after.

## Preprod deployment

_Validators are not deployed to preprod yet — deployment needs a funded
preprod wallet (tADA) and a mnemonic, which are not on this VM. When deployed,
script addresses and policy IDs go here, with dated transaction proofs in
`docs/runs/`._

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

- **Pocket has no recipient allowlist.** `guardian_gate` checks caps,
  fee, freeze, pause and signers, but not the payout address. The
  allowlist lives in the vault (`full_recipient_allow_list`), so it
  protects money still in the vault, not money already in a pocket.
  Adding a pocket allowlist is the highest-priority follow-up.
- **No weekly cap in the pocket.** See Architecture above.
- **Devnet end-to-end test has not run on this VM** (Yaci DevKit
  blocked — see `BUILD_LOG.md`). Evidence is Aiken checks +
  off-chain unit tests + the written integration test, not a live
  devnet run.
- **Preprod deployment has not happened yet** — needs a funded
  preprod wallet (see Preprod deployment above).
- **ContractsLibrary is pre-release and unaudited** [4].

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
  pocket) — stretch goal, Day 2 green only.
- Chore rewards (+10 ADA on completion), 2-of-3 guardian recovery /
  inheritance after inactivity, scam denylist — stretch goals.
- The vault's 2-of-2 co-sign is enforced on-chain when the config threshold
  is 2; the solo devnet demo runs the vault config at threshold 1 so one
  person can run it end to end.
