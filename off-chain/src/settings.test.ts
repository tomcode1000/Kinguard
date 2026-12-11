import { mConStr0, serializeData } from "@meshsdk/core";
import { proposalTiming, settingsDatumToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import {
  decodeSettings,
  PROPOSE_TTL_MS,
  protocolSettingsData,
  type SettingsDeployment,
  settingsRefFor,
} from "./settings.js";

// Offline: Settings script derivation and datum encoding are pure.
const DEPLOYMENT: SettingsDeployment = {
  seedUtxo: {
    txHash: "0000000000000000000000000000000000000000000000000000000000000000",
    outputIndex: 0,
  },
  authKeyHash: "00000000000000000000000000000000000000000000000000000000",
  applyDelay: 0,
};

describe("ProtocolSettings off-chain", () => {
  it("derives the settings NFT and address from a deployment", () => {
    const ref = settingsRefFor(DEPLOYMENT, 0);
    expect(ref.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(ref.tokenName).toBe("73657474696e6773"); // "settings"
    expect(ref.address.startsWith("addr_test")).toBe(true);
  });

  it("binds the instance to its seed UTxO", () => {
    const other = { ...DEPLOYMENT, seedUtxo: { ...DEPLOYMENT.seedUtxo, outputIndex: 1 } };
    expect(settingsRefFor(other, 0).policyId).not.toBe(
      settingsRefFor(DEPLOYMENT, 0).policyId,
    );
  });

  it.each([true, false])("round-trips pause_protocol = %s through the datum", (paused) => {
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(paused),
        next: protocolSettingsData(!paused),
        nextApply: 1_700_000_000_000,
      }),
      "Mesh",
    );
    expect(decodeSettings(cbor).state).toEqual({
      paused,
      pending: { paused: !paused, applyAfter: 1_700_000_000_000 },
    });
  });

  it("decodes a datum with no pending proposal", () => {
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(false),
        next: null,
        nextApply: null,
      }),
      "Mesh",
    );
    expect(decodeSettings(cbor).state).toEqual({ paused: false, pending: null });
  });

  it("rejects a value that is not a ProtocolSettings record", () => {
    const cbor = serializeData(
      settingsDatumToData({ current: mConStr0([5]), next: null, nextApply: null }),
      "Mesh",
    );
    expect(() => decodeSettings(cbor)).toThrow(/not a ProtocolSettings record/);
  });

  it("rejects a datum with nextApply set but no pending value", () => {
    // A dangling apply time with nothing to apply is malformed, not a
    // no-pending datum: the decoder must not silently drop it.
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(false),
        next: null,
        nextApply: 1_700_000_000_000,
      }),
      "Mesh",
    );
    expect(() => decodeSettings(cbor)).toThrow(/dangling pending proposal/);
  });

  it("rejects a datum with a pending value but no nextApply", () => {
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(false),
        next: protocolSettingsData(true),
        nextApply: null,
      }),
      "Mesh",
    );
    expect(() => decodeSettings(cbor)).toThrow(/dangling pending proposal/);
  });

  it("derives a mainnet address with networkId 1, testnet with 0", () => {
    expect(settingsRefFor(DEPLOYMENT, 1).address.startsWith("addr1")).toBe(true);
    expect(settingsRefFor(DEPLOYMENT, 0).address.startsWith("addr_test")).toBe(true);
    // Same instance, different network: policy id identical, address differs.
    expect(settingsRefFor(DEPLOYMENT, 1).policyId).toBe(
      settingsRefFor(DEPLOYMENT, 0).policyId,
    );
    expect(settingsRefFor(DEPLOYMENT, 1).address).not.toBe(
      settingsRefFor(DEPLOYMENT, 0).address,
    );
  });

  it("pins the propose TTL at 3 minutes", () => {
    expect(PROPOSE_TTL_MS).toBe(180_000);
  });

  it.each([
    [0, 1_700_000_000_000],
    [600_000, 1_700_000_600_000],
  ])("proposalTiming: nextApply = validFrom + ttl + applyDelay (delay %s ms)", (applyDelay, expected) => {
    const validFrom = 1_700_000_000_000 - 180_000;
    expect(
      proposalTiming({ validFrom, applyDelay, ttlMs: PROPOSE_TTL_MS }).nextApply,
    ).toBe(expected);
  });

  it("decodes a pending pause with its apply time at the boundary", () => {
    const applyAfter = 1_700_000_000_000;
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(false),
        next: protocolSettingsData(true),
        nextApply: applyAfter,
      }),
      "Mesh",
    );
    const decoded = decodeSettings(cbor);
    expect(decoded.state).toEqual({ paused: false, pending: { paused: true, applyAfter } });
    expect(decoded.datum.nextApply).toBe(applyAfter);
  });
});
