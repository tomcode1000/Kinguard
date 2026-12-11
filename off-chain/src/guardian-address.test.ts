import { describe, expect, it } from "vitest";

import { GuardianContract, type SettingsRef } from "./guardian.js";

const SETTINGS: SettingsRef = {
  policyId: "11".repeat(28),
  tokenName: "73657474696e6773",
  address: "addr_test1wq0dummy",
};

function contract(settings: SettingsRef): GuardianContract {
  return new GuardianContract({
    provider: undefined as never,
    wallet: undefined as never,
    network: "preprod",
    settings,
  });
}

describe("pocket address derivation", () => {
  it("is deterministic for the same Settings instance", () => {
    const c = contract(SETTINGS);
    expect(c.pocketAddress()).toBe(c.pocketAddress());
    expect(c.pocketAddress()).toMatch(/^addr_test1w/);
  });

  it("changes when the Settings instance changes", () => {
    const other: SettingsRef = { ...SETTINGS, policyId: "22".repeat(28) };
    expect(contract(other).pocketAddress()).not.toBe(contract(SETTINGS).pocketAddress());
  });

  it("is a script address, not a key address", () => {
    expect(contract(SETTINGS).pocketAddress().startsWith("addr_test1w")).toBe(true);
  });
});
