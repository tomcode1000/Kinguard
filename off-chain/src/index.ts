// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { GuardianContract, VaultContract, ProtocolSettings } from "family-guardian-wallet-off-chain";
//
// Node-only helpers (reading the blueprint from disk, building a wallet from
// environment variables, persisting the Settings deployment) live behind the
// "family-guardian-wallet-off-chain/node" subpath so they never reach a browser
// bundle.
export * from "./guardian.js";
export * from "./settings.js";
export * from "./vault.js";
