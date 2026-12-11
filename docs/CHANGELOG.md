# KinGuard changelog

## Day 1 — 10 Dec 2026

- Scaffold from `cardano-init` 0.6.1 (first commit `8d215e7`, no AGENTS.md/CLAUDE.md).
- Pocket validator `guardian_gate` (v1): caps 50 ADA/tx, 200 ADA/day, fee cap
  2 ADA (later 5 ADA), freeze/refill, guardian co-sign over 20 ADA.
- Vault from ContractsLibrary `smart_wallet`; Settings pause.
- Frontend: 4 views against Preprod. Tests: Aiken 13, off-chain 20.
- Solidified: Aiken 42, off-chain 63, frontend 10; `docs/REFERENCES.md` (17 sources).

## Day 2 — 10 Dec 2026 (evening)

- Preprod deploy: pocket `73df311d…`, vault `6093fd49…`, Settings policies in README.
- 30 ADA guardian co-sign spend proven; vault 550 ADA over-limit and 5 ADA
  non-allowlisted attacks rejected on chain.
- Frontend live against Preprod. Commit `d7ba884`.

## Day 3 — 10 Dec 2026 (evening)

- Grandma (tier 1) and agent (tier 2) pockets; child daily cap proven on chain
  (195/200, then 10 ADA rejected); freeze/refill/unfreeze; vault to grandma;
  pause round 2. Commit `928af35`.

## Day 4 — 10 Dec 2026 (evening)

- Six plot-twist features on pocket validator v3 (`a815c4a4`): panic freeze,
  scam shield, curfew, inheritance, growing caps, family vote 2-of-3.
- Bug found: v2 validity range used slots, not POSIX ms; five v2 pockets
  (160 ADA) unspendable leftovers.
- Tests: Aiken 71, off-chain 77, frontend 10. Commit `03cc052`.

## 11 Dec 2026

- Pitch written, then removed from the repo at James's request (kept in
  `~/workspace/kinguard-pitch/`). Submission checklist added.
- 125-test stress batch: Aiken 111, off-chain 136, frontend 41. Real bug
  found and fixed: the 2-of-3 family vote counted a duplicated signature
  twice. Consequence: deployed v3 script is stale; redeploy needs a top-up.
- Figma design mirrored in the frontend: light theme by default with a dark
  switch, landing, connect, all app pages wired; AI slop removed.
  Tests: frontend 47, total 294. Commit `bb2624c`.
- Docs push to 100 commits: feature pages, architecture, threat model, this
  changelog, component splits, more tests.
