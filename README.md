# Family Guardian Wallet

**Kids will use crypto behind your back. Give them a pocket you can see.**

One Cardano wallet for a whole family — plus the family agent helper. The
guardian holds the vault. Each person gets a pocket with caps the guardian
sets. Small spends work alone; big spends need the guardian; scams bounce off
the allowlist; the guardian can freeze any pocket instantly.

Built for the Cardano DevX Hackathon (AlwaysTrue / IOG) — "Build DeFi on
Cardano", 10–13 December 2026 — from
[cardano-init](https://github.com/input-output-hk/cardano-init) 0.6.1 with the
ContractsLibrary.

## The idea in one minute

- **Child (age 12):** gets pocket money, buys lunch and books. Cannot buy
  gambling, cannot send to a stranger, cannot spend over the cap. Learns money
  inside safe walls — instead of operating a wallet behind their parents' back.
- **Elderly parent (age 78):** small spends work. A scammer impersonating a
  grandchild or a bank cannot take a large amount: large spends need a
  son/daughter to co-sign, new addresses are blocked, the daily cap holds.
- **Guardian (the adult in the middle):** creates the wallet, sets caps,
  refills pockets, approves big spends, freezes a pocket instantly, sees every
  spend in the audit log.
- **Agent helper:** pays the light bill and buys groceries — small amounts,
  allowlisted sellers only, never touches the vault.

## Architecture

```
family-guardian-wallet/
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
  (2 ADA), `asset_allow_list` (ADA only). The agent can never touch it.
- **Pocket** — own Aiken validator `guardian_gate`
  (`on-chain/validators/guardian.ak`), one UTxO per person. Datum:
  `{ owner, guardian, tier, per_tx_cap, daily_cap, spent_today, frozen }`,
  tier 0 = child, 1 = elderly parent, 2 = agent helper. Spend rules: amount
  > 0, ≤ 50 ADA/tx, `spent_today + amount` ≤ 200 ADA/day, fee ≤ 2 ADA,
  pocket not frozen, protocol not paused (Settings reference input). Spends
  ≤ 20 ADA need the owner's signature; over 20 ADA need the guardian to
  co-sign. Freeze / unfreeze / refill are guardian-only, and freeze is
  instant. Weekly cap (500 ADA) is enforced by the vault's period limit when
  it funds the pocket.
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
isn't in `blueprint/plutus.json`. The library is pre-release and not audited:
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
(`DEMETER_API_KEY` in `.env`, key in the hostname, no header). No real key is
committed anywhere; `.env.example` holds placeholders only.

## For judges — proof table

| Claim | Proof |
|---|---|
| `just build` passes | On-chain Aiken build + off-chain MeshJS build + frontend Vite build, all green (see `BUILD_LOG.md`) |
| `just test` passes | On-chain: 13 Aiken checks. Off-chain: 20 Vitest checks (8 guardian, 6 vault, 6 settings). Devnet integration: see below |
| Agent tries 500 ADA (over 50 ADA/tx cap) | Reverts — Aiken fail test + off-chain pre-check |
| Agent tries a non-allowlisted address | Reverts — vault allowlist script; pocket spend to a stranger reverts in the Aiken fail tests |
| Agent tries a 100 ADA fee (over 2 ADA fee cap) | Reverts — Aiken fail test + vault `fee_cap` script |
| Child tries a stranger address | Reverts — Aiken fail test |
| Large spend without guardian co-sign | Reverts — Aiken fail test (30 ADA, owner only) |
| Agent spends 10 tADA to an allowlisted seller | Works — Aiken success test + devnet e2e |
| Child spends 10 ADA to an allowlisted shop | Works — Aiken success test + devnet e2e |
| Guardian refills a pocket | Works — Aiken success test + devnet e2e |
| Guardian co-signs a large spend | Works — Aiken success test (30 ADA, owner + guardian) |
| Global freeze blocks spends | Works — Aiken fail test (paused) + devnet e2e (spend while paused fails on chain) |
| Pocket freeze is instant | Works — guardian-only `Freeze` redeemer, Aiken success test + devnet e2e |
| Validators on preprod | See "Preprod deployment" below |

## Demo script

1. Guardian creates the wallet and a child pocket: 100 ADA, 50 ADA/tx, 200 ADA/day.
2. **Child buys lunch:** spends 10 ADA to the allowlisted school shop. Works.
3. **Child tries a stranger:** spends to an unknown address. Reverts.
4. **Agent pays the light bill:** spends 10 tADA to the allowlisted utility. Works.
5. **Agent tries 500 ADA:** over the per-tx cap. Reverts.
6. **Grandma gets a scam call:** the "grandson" asks for 100 ADA to a new address. Blocked — not allowlisted, and over 20 ADA it would need family co-sign anyway.
7. **Guardian approves a large spend:** co-signs 30 ADA for the child's school fees. Works.
8. **Guardian freezes the child pocket** from the dashboard. Instant. Unfreezes it after.

## Preprod deployment

_Validators are not deployed to preprod yet — deployment needs a funded
preprod wallet (tADA) and a mnemonic, which are not on this VM. When deployed,
script addresses and policy IDs go here, with dated transaction proofs in
`docs/runs/`._

## Profitability

- **$5/month per family** (subscription for the guardian dashboard, audit log
  and scam alerts). 5,000 families = $25,000/month.
- **0.5–1% fee on agent-helper volume** (bill payments and purchases the family
  agent makes through allowlisted sellers).

## What is not built (yet)

- Per-signer custom validator rule (different caps per signer, not just per
  pocket) — stretch goal, Day 2 green only.
- Chore rewards (+10 ADA on completion), 2-of-3 guardian recovery /
  inheritance after inactivity, scam denylist — stretch goals.
- The vault's 2-of-2 co-sign is enforced on-chain when the config threshold
  is 2; the solo devnet demo runs the vault config at threshold 1 so one
  person can run it end to end.
