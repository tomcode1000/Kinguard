# Security policy

## What KinGuard is

A family guardian wallet on Cardano Preprod (testnet). No real funds are
involved. The deploy wallet holds test ADA only.

## Reporting a vulnerability

Open a GitHub issue on https://github.com/tomcode1000/Kinguard with the
validator, the failing case, and a minimal reproduction. Do not post a
mainnet key, a mnemonic, or any secret in an issue.

## Known limits (honest gaps)

- Pocket recipient allowlist is not enforced inside the pocket validator;
  the allowlist lives in the vault and in the scam-shield co-sign rule.
- Pocket weekly cap (500 ADA) is not enforced on chain.
- Vault config is 1-of-1, not 2-of-2. The family vote is pocket-level only.
- Scam-shield success after the full 24h is Aiken-only.
- Inheritance claim is admin-signed, not heir-signed.
- A compromised pocket can drain its daily cap (200 ADA) before a freeze.
- The ContractsLibrary version used is pre-release/unaudited; the repo pins
  the version and adds its own validator tests (Aiken 111 checks).
- See `docs/THREAT_MODEL.md` for the full list.

## Secrets

- Never commit `.env.local`, a mnemonic, a Demeter key, or a Blockfrost key.
  The deploy wallet mnemonic lives only in `off-chain/.env.local` on the
  build VM (gitignored, mode 600).
- The `abandon` test mnemonic that appears in test files is the public
  standard test vector, devnet only, never funded on mainnet.
