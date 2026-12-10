import { resolveScriptHash } from "@meshsdk/core";
import { walletConfigToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import {
  DEPLOYED_SPENDER_COUNT,
  VAULT_FEE_CAP,
  VAULT_MIN_UTXO_LOVELACE,
  VAULT_PER_TX_CAP,
  VAULT_TOKEN_NAME,
  VAULT_WEEKLY_CAP,
  VaultContract,
  vaultConfigAddress,
  vaultConfigDatum,
  type VaultDeployment,
} from "./vault.js";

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
    // The library hardcodes the wallet output at 1,500,000 lovelace, but
    // the wallet datum needs ~1,805,890 min-UTxO on preprod, so mintParts
    // raises it to VAULT_MIN_UTXO_LOVELACE (Day 1 deploy finding).
    const flat = (parts as unknown[]).flat(Infinity);
    const out = flat.find(
      (p) => typeof p === "object" && p !== null && (p as { kind?: string }).kind === "output",
    ) as { output: { amount: { coin: string } } };
    expect(out.output.amount.coin).toBe(String(VAULT_MIN_UTXO_LOVELACE));
    // Only the deployed three scripts are registered at mint: all five
    // build to 18,379 bytes, over the 16,384-byte max tx size (Day 4
    // inheritance demo mint, 2026-12-10). Registration is a stake
    // certificate per script (withdraw_zero registerWithdrawalScript).
    const registrations = flat.filter(
      (p) => typeof p === "object" && p !== null && (p as { kind?: string }).kind === "certificate",
    );
    expect(registrations).toHaveLength(DEPLOYED_SPENDER_COUNT);
  });

  it("deploys three of the five spender scripts", () => {
    const v = vault();
    expect(v.spenderScripts(allowedAddresses())).toHaveLength(5);
    expect(v.deployedSpenderScripts(allowedAddresses())).toHaveLength(DEPLOYED_SPENDER_COUNT);
    expect(v.datumForScripts(v.deployedSpenderScripts(allowedAddresses())).spenders).toHaveLength(
      DEPLOYED_SPENDER_COUNT,
    );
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

  it("pins the vault cap constants and the vault token name", () => {
    expect(VAULT_PER_TX_CAP).toBe(500_000_000);
    expect(VAULT_WEEKLY_CAP).toBe(2_000_000_000);
    // 5 ADA, not 2: Mesh's pre-evaluation fee estimate is ~2.02 ADA, so
    // a 2 ADA cap makes every real vault spend fail evaluation.
    // See VAULT_FEE_CAP in vault.ts.
    expect(VAULT_FEE_CAP).toBe(5_000_000);
    expect(VAULT_TOKEN_NAME).toBe(Buffer.from("family-vault", "utf8").toString("hex"));
  });

  it("vaultConfigDatum round-trips the members and threshold", () => {
    const datum = vaultConfigDatum(CONFIG);
    expect(datum.current).toEqual(walletConfigToData(CONFIG));
    expect(datum.next).toBeNull();
    expect(datum.nextApply).toBeNull();
    // A different threshold is a different config datum.
    expect(vaultConfigDatum({ ...CONFIG, threshold: 1 }).current).not.toEqual(
      datum.current,
    );
  });

  it("vaultConfigAddress is mainnet with networkId 1, testnet with 0", () => {
    expect(vaultConfigAddress(DEPLOYMENT, 1).startsWith("addr1")).toBe(true);
    expect(vaultConfigAddress(DEPLOYMENT, 0).startsWith("addr_test")).toBe(true);
  });

  it("builds five spender scripts even with an empty allowlist", () => {
    const v = vault();
    const scripts = v.spenderScripts([]);
    expect(scripts).toHaveLength(5);
    const hashes = scripts.map((s) => resolveScriptHash(s.code, s.version));
    expect(new Set(hashes).size).toBe(5);
  });

  it("changing the allowlist changes only the allowlist script hash", () => {
    const v = vault();
    const one = v.walletDatum([allowedAddresses()[0]!]);
    const two = v.walletDatum(allowedAddresses());
    expect(one.spenders).toHaveLength(5);
    expect(two.spenders).toHaveLength(5);
    // Index 2 is the full-recipient allowlist script; the other four are
    // parameterised by the vault alone and must not move.
    for (const i of [0, 1, 3, 4]) {
      expect(two.spenders[i]!.scriptHash).toBe(one.spenders[i]!.scriptHash);
    }
    expect(two.spenders[2]!.scriptHash).not.toBe(one.spenders[2]!.scriptHash);
  });

  it("mintParts throws on a non-key-locked (script) seed UTxO", () => {
    const v = vault();
    // The seed UTxO must be spendable by key; the vault's own script
    // address is not.
    expect(() =>
      v.mintParts(mockUtxo(v.vaultAddress()) as never, allowedAddresses()),
    ).toThrow(/not by a key/);
  });

  it("builds deposit parts", () => {
    const v = vault();
    const parts = v.depositParts({
      walletUtxo: mockUtxo() as never,
      datum: v.walletDatum(allowedAddresses()),
      deposit: [{ unit: "lovelace", quantity: "10000000" }],
    });
    expect(parts.length).toBeGreaterThan(0);
  });

  it("builds update-permissions parts with a new datum", () => {
    const v = vault();
    const allowed = allowedAddresses();
    const newDatum = v.walletDatum([allowed[0]!]);
    const parts = v.updatePermissionsParts({
      walletUtxo: mockUtxo() as never,
      newDatum,
    });
    expect(parts.length).toBeGreaterThan(0);
  });

  it("builds close parts", () => {
    const v = vault();
    const parts = v.closeParts({ walletUtxo: mockUtxo() as never });
    expect(parts.length).toBeGreaterThan(0);
  });

  it("uses a zero-hash placeholder only in the offline test", () => {
    expect(ZERO_HASH).toHaveLength(56);
  });
});
