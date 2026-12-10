import { resolveScriptHash } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { VaultContract, vaultConfigAddress, type VaultDeployment } from "./vault.js";

const ZERO_HASH = "00".repeat(28);
const GUARDIAN = "aa".repeat(28);
const MEMBER = "bb".repeat(28);

const DEPLOYMENT: VaultDeployment = {
  seedUtxo: { txHash: "00".repeat(32), outputIndex: 0 },
  configDeployment: {
    seedUtxo: { txHash: "11".repeat(32), outputIndex: 0 },
    authKeyHash: GUARDIAN,
    applyDelay: 0,
  },
  walletTokenName: "66616d696c792d7661756c74", // "family-vault" in hex
  adminKeyHash: GUARDIAN,
};

const CONFIG = { members: [GUARDIAN, MEMBER], threshold: 2 };

function vault(): VaultContract {
  return new VaultContract({
    provider: undefined as never,
    network: "preprod",
    wallet: undefined as never,
    deployment: DEPLOYMENT,
    config: CONFIG,
  });
}

// Valid testnet addresses derived from the vault itself: the vault address
// and its config Settings address. (Fake bech32 strings fail bech32 decode
// inside the library's addressToData.)
function allowedAddresses(): string[] {
  return [vault().vaultAddress(), vaultConfigAddress(DEPLOYMENT, 0)];
}

// Change address of the standard test mnemonic ("abandon" x11 + "about"),
// derived offline with MeshWallet — a real key-locked testnet address.
const KEY_ADDRESS =
  "addr_test1qq8ac7qqy0vtulyl7wntmsxc6wex80gvcyjy33qffrhm7sh927ysx5sftuw0dlft05dz3c7revpf7jx0xnlcjz3g69mqkt5dmn";

function mockUtxo(address: string = vault().vaultAddress()) {
  return {
    input: { txHash: "00".repeat(32), outputIndex: 0 },
    output: {
      address,
      amount: [{ unit: "lovelace", quantity: "1000000000" }],
    },
  };
}

describe("Family vault (ContractsLibrary smart_wallet)", () => {
  it("derives a preprod vault address and a 28-byte wallet hash", () => {
    const v = vault();
    expect(v.vaultAddress().startsWith("addr_test")).toBe(true);
    expect(v.walletHash()).toMatch(/^[0-9a-f]{56}$/);
  });

  it("builds five delegated spender scripts, all distinct", () => {
    const v = vault();
    const scripts = v.spenderScripts(allowedAddresses());
    expect(scripts).toHaveLength(5);
    const hashes = scripts.map((s) => resolveScriptHash(s.code, s.version));
    expect(new Set(hashes).size).toBe(5);
  });

  it("builds a wallet datum with the period-limit state initialised", () => {
    const v = vault();
    const datum = v.walletDatum(allowedAddresses());
    expect(datum.spenders).toHaveLength(5);
    expect(datum.depositors).toEqual([]);
    // Stateful period-limit script (index 1) carries state data, not 0.
    expect(datum.spenders[1]!.data).not.toBe(0);
    expect(datum.spenders[0]!.data).toBe(0);
  });

  it("builds mint parts for the vault", () => {
    const v = vault();
    // The seed UTxO is spent by key (walletMintParts spends it as pubKey),
    // so it must sit at a key address, not at the vault script address.
    const parts = v.mintParts(mockUtxo(KEY_ADDRESS) as never, allowedAddresses());
    expect(parts.length).toBeGreaterThan(0);
  });

  it("builds spend parts with the M-of-N settings reference", () => {
    const v = vault();
    const allowed = allowedAddresses();
    const datum = v.walletDatum(allowed);
    const parts = v.spendParts({
      walletUtxo: mockUtxo() as never,
      settingsUtxo: mockUtxo() as never,
      datum,
      payoutAddress: allowed[0]!,
      payoutAmount: [{ unit: "lovelace", quantity: "10000000" }],
      changeAmount: [{ unit: "lovelace", quantity: "990000000" }],
      signers: [GUARDIAN, MEMBER],
      spenderScripts: v.spenderScripts(allowed),
    });
    expect(parts.length).toBeGreaterThan(0);
  });

  it("uses a zero-hash placeholder only in the offline test", () => {
    expect(ZERO_HASH).toHaveLength(56);
  });
});
