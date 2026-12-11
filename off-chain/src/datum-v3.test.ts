import { mConStr1, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  decodePocketDatum,
  pocketDatumToData,
  type PocketDatum,
} from "./guardian.js";

const OWNER = "aa".repeat(28);
const GUARDIAN = "bb".repeat(28);

function v3Datum(overrides: Partial<PocketDatum> = {}): PocketDatum {
  return {
    owner: OWNER,
    guardian: GUARDIAN,
    tier: 0,
    perTxCap: 50_000_000,
    dailyCap: 200_000_000,
    spentToday: 45_000_000,
    frozen: false,
    cleanSpends: 10,
    allowlist: [OWNER, GUARDIAN],
    family: [GUARDIAN, "cc".repeat(28), "dd".repeat(28)],
    pending: null,
    capRaiseRequestedAt: null,
    ...overrides,
  };
}

describe("pocket datum v3 (12 fields) round-trips", () => {
  it("round-trips a frozen pocket with a pending recipient and an open cap raise", () => {
    const datum = v3Datum({
      frozen: true,
      pending: { hash: "ee".repeat(28), addedAt: 1_796_929_200_000 },
      capRaiseRequestedAt: 1_796_929_200_000,
    });
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it("round-trips every tier with its own caps", () => {
    for (const tier of [0, 1, 2] as const) {
      const datum = v3Datum({ tier, perTxCap: 60_000_000, spentToday: 0, cleanSpends: 3 });
      const cbor = serializeData(pocketDatumToData(datum), "Mesh");
      const decoded = decodePocketDatum(cbor);
      expect(decoded.tier).toBe(tier);
      expect(decoded.perTxCap).toBe(60_000_000);
      expect(decoded.cleanSpends).toBe(3);
      expect(decoded.pending).toBeNull();
      expect(decoded.capRaiseRequestedAt).toBeNull();
    }
  });

  it("round-trips an empty allowlist and family", () => {
    const datum = v3Datum({ allowlist: [], family: [] });
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    const decoded = decodePocketDatum(cbor);
    expect(decoded.allowlist).toEqual([]);
    expect(decoded.family).toEqual([]);
  });

  it("rejects a datum with the wrong constructor", () => {
    const cbor = serializeData(mConStr1([pocketDatumToData(v3Datum())]), "Mesh");
    expect(() => decodePocketDatum(cbor)).toThrow(/not a PocketDatum/);
  });

  it("rejects a datum with the wrong field count", () => {
    const cbor = serializeData(mConStr1([]), "Mesh");
    expect(() => decodePocketDatum(cbor)).toThrow(/not a PocketDatum/);
  });

  it("rejects garbage CBOR", () => {
    expect(() => decodePocketDatum("deadbeef")).toThrow();
  });
});
