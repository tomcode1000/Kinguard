import { resolveScriptHash } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  DEPLOYED_SPENDER_COUNT,
  VAULT_FEE_CAP,
  VAULT_MIN_UTXO_LOVELACE,
  VAULT_PER_TX_CAP,
  VAULT_TOKEN_NAME,
  VAULT_WEEKLY_CAP,
  VAULT_WEEK_INTERVAL_MS,
  VaultContract,
  vaultConfigAddress,
  type VaultDeployment,
} from "./vault.js";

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

function allowedAddresses(): string[] {
  return [vault().vaultAddress(), vaultConfigAddress(DEPLOYMENT, 0)];
}

describe("vault boundary constants", () => {
  it("pins the per-tx cap at exactly 500 ADA and the weekly cap at 2000 ADA", () => {
    expect(VAULT_PER_TX_CAP).toBe(500_000_000);
    expect(VAULT_WEEKLY_CAP).toBe(2_000_000_000);
    expect(VAULT_WEEKLY_CAP).toBe(4 * VAULT_PER_TX_CAP);
  });

  it("pins the week interval at exactly 7 days in ms", () => {
    expect(VAULT_WEEK_INTERVAL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(VAULT_WEEK_INTERVAL_MS).toBe(604_800_000);
  });

  it("pins the fee cap at 5 ADA and the min-UTxO at 2 ADA", () => {
    expect(VAULT_FEE_CAP).toBe(5_000_000);
    expect(VAULT_MIN_UTXO_LOVELACE).toBe(2_000_000);
    expect(VAULT_FEE_CAP).toBeGreaterThan(2_000_000);
  });

  it("pins the deployed spender count at 3 of 5", () => {
    expect(DEPLOYED_SPENDER_COUNT).toBe(3);
    expect(VAULT_TOKEN_NAME).toBe(Buffer.from("family-vault", "utf8").toString("hex"));
  });
});

describe("vault spender scripts", () => {
  it("deployed scripts are a prefix of the full five, in order", () => {
    const v = vault();
    const allowed = allowedAddresses();
    const full = v.spenderScripts(allowed);
    const deployed = v.deployedSpenderScripts(allowed);
    expect(deployed).toHaveLength(DEPLOYED_SPENDER_COUNT);
    const fullHashes = full.map((s) => resolveScriptHash(s.code, s.version));
    const deployedHashes = deployed.map((s) => resolveScriptHash(s.code, s.version));
    expect(deployedHashes).toEqual(fullHashes.slice(0, DEPLOYED_SPENDER_COUNT));
  });

  it("reordering the allowlist changes the allowlist script hash (order matters)", () => {
    // The allowlist is a Plutus list, so order is part of the script
    // parameter: a reordered allowlist is a different script, even though
    // it permits the same recipients. Guardians must keep one canonical
    // order when updating the allowlist; the other four scripts do not move.
    const v = vault();
    const allowed = allowedAddresses();
    const reversed = [...allowed].reverse();
    const a = v.spenderScripts(allowed);
    const b = v.spenderScripts(reversed);
    const hashA = resolveScriptHash(a[2]!.code, a[2]!.version);
    const hashB = resolveScriptHash(b[2]!.code, b[2]!.version);
    expect(hashA).not.toBe(hashB);
    for (const i of [0, 1, 3, 4]) {
      expect(resolveScriptHash(b[i]!.code, b[i]!.version)).toBe(
        resolveScriptHash(a[i]!.code, a[i]!.version),
      );
    }
  });

  it("adding one recipient changes only the allowlist script hash", () => {
    const v = vault();
    const allowed = allowedAddresses();
    const more = [...allowed, vault().vaultAddress()];
    const a = v.spenderScripts(allowed);
    const b = v.spenderScripts(more);
    for (const i of [0, 1, 3, 4]) {
      expect(resolveScriptHash(b[i]!.code, b[i]!.version)).toBe(
        resolveScriptHash(a[i]!.code, a[i]!.version),
      );
    }
    expect(resolveScriptHash(b[2]!.code, b[2]!.version)).not.toBe(
      resolveScriptHash(a[2]!.code, a[2]!.version),
    );
  });

  it("period-limit datum state starts at period 0, accSpend 0 for every script set", () => {
    const v = vault();
    const allowed = allowedAddresses();
    for (const scripts of [v.spenderScripts(allowed), v.deployedSpenderScripts(allowed)]) {
      const datum = v.datumForScripts(scripts);
      expect(datum.spenders).toHaveLength(scripts.length);
      expect(datum.spenders[1]!.data).not.toBe(0);
      // All non-state spenders carry the canonical marker 0.
      datum.spenders.forEach((s, i) => {
        if (i !== 1) expect(s.data).toBe(0);
      });
      expect(datum.depositors).toEqual([]);
    }
  });

  it("wallet datum and deployed datum agree on the first three spenders", () => {
    const v = vault();
    const allowed = allowedAddresses();
    const full = v.walletDatum(allowed);
    const deployed = v.datumForScripts(v.deployedSpenderScripts(allowed));
    expect(full.spenders.slice(0, 3)).toEqual(deployed.spenders);
  });
});
