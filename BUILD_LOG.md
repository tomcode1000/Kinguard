# Family Guardian Wallet — Build log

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
  <= daily cap, fee <= max_fee (2 ADA param), owner signs for small
  spends, guardian co-signs for spends over 20 ADA, continuation datum
  advances spent_today.
  Freeze / Unfreeze / Refill: guardian only, value preserved (refill
  may only increase it).
- Aiken tests: 13 checks, 0 errors. Success: child 10 ADA, agent 10 ADA,
  large 30 ADA with guardian co-sign, guardian freeze, guardian refill.
  Fail (revert as expected): 500 ADA over per-tx cap, over daily cap,
  large spend without guardian, 100 ADA fee over fee cap, globally
  paused, pocket frozen, no Settings reference, child cannot freeze.

## Remaining

- Off-chain: replace GiftCardContract with GuardianContract (pocket
  create/spend/freeze/refill) + VaultContract (library smart_wallet
  builders), CLI commands, off-chain tests.
- Frontend: 4 views (guardian / child / grandma / agent).
- Devnet e2e: retry Yaci devnet; if it stays red, document it and rely
  on Aiken + off-chain unit tests + preprod.
- Preprod: deploy validators, script addresses + policy IDs in README,
  dated tx proofs in docs/runs/. Needs a funded preprod wallet (tADA)
  and MNEMONIC in off-chain/.env.local — not yet available on this VM.
- README "For judges" proof table, demo script, profitability.
- Needs James: GitHub username + repo remote (do not push yet),
  kickoff form by Dec 10 23:59 UTC, preprod tADA / funded wallet.
