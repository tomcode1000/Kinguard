import { describe, expect, it } from "vitest";

import {
  vaultConfigAddress,
  vaultConfigParams,
  type VaultDeployment,
} from "./vault.js";

const DEPLOYMENT: VaultDeployment = {
  seedUtxo: { txHash: "00".repeat(32), outputIndex: 0 },
  configDeployment: {
    seedUtxo: { txHash: "11".repeat(32), outputIndex: 0 },
    authKeyHash: "aa".repeat(28),
    applyDelay: 0,
  },
  walletTokenName: "66616d696c792d7661756c74",
  adminKeyHash: "aa".repeat(28),
};

describe("vault config (Settings holding WalletConfig)", () => {
  it("derives a deterministic config address", () => {
    const a = vaultConfigAddress(DEPLOYMENT, 0);
    expect(a).toBe(vaultConfigAddress(DEPLOYMENT, 0));
    expect(a.startsWith("addr_test")).toBe(true);
  });

  it("changes the config address when the config seed changes", () => {
    const other: VaultDeployment = {
      ...DEPLOYMENT,
      configDeployment: {
        ...DEPLOYMENT.configDeployment,
        seedUtxo: { txHash: "22".repeat(32), outputIndex: 0 },
      },
    };
    expect(vaultConfigAddress(other, 0)).not.toBe(vaultConfigAddress(DEPLOYMENT, 0));
  });

  it("binds propose and apply auth to the config admin key", () => {
    const params = vaultConfigParams(DEPLOYMENT);
    expect(params.proposeAuth).toEqual({ kind: "key", hash: "aa".repeat(28) });
    expect(params.applyAuth).toEqual(params.proposeAuth);
  });

  it("carries the config apply delay through", () => {
    const params = vaultConfigParams({
      ...DEPLOYMENT,
      configDeployment: { ...DEPLOYMENT.configDeployment, applyDelay: 86_400_000 },
    });
    expect(params.applyDelay).toBe(86_400_000);
  });
});
