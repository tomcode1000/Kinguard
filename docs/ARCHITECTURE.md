# KinGuard architecture

Money lives on Cardano. The website is the control room. The extension is the
later layer that lets other dApps connect.

## On chain (Aiken, `on-chain/validators/guardian.ak`)

- **Pocket validator `guardian_gate` (v3).** One UTxO per person. 12-field
  datum: owner, guardian, tier, per-tx cap, daily cap, spent today, frozen,
  clean spends, allowlist (recipient payment key hashes), family (3 members),
  pending recipient, cap-raise request time. 8 actions: Spend, Freeze,
  Unfreeze, Refill, PanicFreeze (owner-only), AllowRecipient (guardian),
  RequestCapRaise (guardian, needs 10 clean spends), ApplyCapRaise (guardian,
  after the delay, max 100 ADA/tx, resets clean spends).
  Script hash `a815c4a49af5f5f35820a9bd573e8181e6a30e03243abb32903801ed`,
  address `addr_test1wz5pt39ynt6ltu6cyz5m64e7sxq7dgcwqvjr4wejjquqrmg7rphfa`.
  Note: a duplicate-vote fix after deployment changed the validator, so this
  deployed script is stale until a redeploy.
- **Vault `smart_wallet`** (ContractsLibrary). Holds family savings. Delegated
  spender scripts: `lovelace_spending_limit` (500 ADA/tx),
  `lovelace_spending_period_limit` (2,000 ADA/week), `full_recipient_allow_list`.
  `fee_cap` and `asset_allow_list` are omitted on the deployment: five scripts
  exceed the 16,384-byte max tx size. Vault config is a Settings instance
  holding `WalletConfig { members, threshold }`; deployed config is 1-of-1.
- **Settings** (ContractsLibrary). Pause flag and rule changes, with an apply
  delay and a 24h veto window. Pocket Settings policy
  `9a0cf819e2c606b8634ba16468875d55205accf525beba7169e71c75`; vault config policy
  `fa43f5225298983c7214505d428e8618f9e95df45e60960afd70d833`.

## Off chain (`off-chain/src/`)

- `guardian.ts`: `GuardianContract` — create/spend/freeze/unfreeze/refill,
  panic freeze, allow recipient, cap raise; datum encode/decode; TypeScript
  pre-checks that mirror the on-chain caps (a pre-check rejection is not an
  on-chain proof — the run file says which is which).
- `vault.ts`: `VaultContract` wrapping the ContractsLibrary smart wallet.
- `settings.ts`: propose/apply with delay.
- `inheritance*.ts`: heir registration, claim, veto.
- `node.ts`: Demeter Blockfrost provider (key in hostname), network config.

## Frontend (`frontend/`)

- Vite + React, light theme by default with a dark switch (persisted).
- Pages: landing, connect (Eternl/Nami via CIP-30), welcome, family overview,
  pocket management, child/grandma/agent pocket pages, Send ADA, approve,
  receipt, create pocket, spending rules, security, activity.
- The frontend reads pocket UTxOs and Settings from Preprod; it never holds
  funds and never sees a mnemonic.

## Extension (`extension/`)

- Manifest V3 wrapper reusing the same React build (`build.sh` copies
  `frontend/dist` into `extension/app/`). Popup 360x600. No CIP-30 provider
  yet (`window.cardano.kinguard` is not built); in-popup wallet connect does
  not work because wallets inject CIP-30 into web pages, not extension popups.
