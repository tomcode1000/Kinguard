import { describe, expect, it } from "vitest";

import {
  chainTime,
  settingsParams,
  type SettingsDeployment,
} from "./settings.js";

const DEPLOYMENT: SettingsDeployment = {
  seedUtxo: {
    txHash: "00".repeat(32),
    outputIndex: 0,
  },
  authKeyHash: "bb".repeat(28),
  applyDelay: 0,
};

describe("chainTime and settings params", () => {
  it("converts a block time in seconds to POSIX ms", async () => {
    const fetcher = { get: async () => ({ time: 1_796_929_200 }) } as never;
    expect(await chainTime(fetcher)).toBe(1_796_929_200_000);
  });

  it("handles a block time given as a string", async () => {
    const fetcher = { get: async () => ({ time: "1796929200" }) } as never;
    expect(await chainTime(fetcher)).toBe(1_796_929_200_000);
  });

  it("settingsParams binds propose and apply auth to the same key", () => {
    const params = settingsParams(DEPLOYMENT);
    expect(params.proposeAuth).toEqual({ kind: "key", hash: "bb".repeat(28) });
    expect(params.applyAuth).toEqual(params.proposeAuth);
    expect(params.applyDelay).toBe(0);
    expect(params.seedUtxo).toBe(DEPLOYMENT.seedUtxo);
    expect(params.settingsTokenName).toBe("73657474696e6773");
  });

  it("settingsParams carries the deployment apply delay through", () => {
    const params = settingsParams({ ...DEPLOYMENT, applyDelay: 86_400_000 });
    expect(params.applyDelay).toBe(86_400_000);
  });
});
