import { mConStr0, mConStr1, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  decodeInheritance,
  INACTIVITY_MS,
  inheritanceData,
  WAIT_MS,
} from "./inheritance.js";

const HEIR = "3472c2c4f2ca0000000000000000000000000000000000000000000000".slice(0, 56);
const LAST_SEEN = 1_796_929_200_000;

function settingsDatumCbor(current: unknown, next: unknown, nextApply: unknown): string {
  return serializeData(mConStr0([current, next, nextApply]), "Mesh");
}

describe("inheritance record encoding", () => {
  it("round-trips a record with a different heir and last-seen time", () => {
    const record = {
      heir: "ff".repeat(28),
      guardianLastSeen: LAST_SEEN + 86_400_000,
      claimableAfter: LAST_SEEN + 86_400_000 + INACTIVITY_MS,
    };
    const cbor = settingsDatumCbor(inheritanceData(record), mConStr1([]), mConStr1([]));
    expect(decodeInheritance(cbor).record).toEqual(record);
  });

  it("the full claim deadline is lastSeen + 90 days + 30 days", () => {
    const claimableAfter = LAST_SEEN + INACTIVITY_MS;
    const deadline = claimableAfter + WAIT_MS;
    expect(deadline - LAST_SEEN).toBe(120 * 24 * 60 * 60 * 1000);
  });

  it("a veto window of 30 days is far longer than the 10-minute demo delay", () => {
    expect(WAIT_MS).toBeGreaterThan(600_000 * 100);
  });

  it("rejects a record wrapped in the wrong constructor", () => {
    const record = { heir: HEIR, guardianLastSeen: LAST_SEEN, claimableAfter: LAST_SEEN + INACTIVITY_MS };
    const cbor = settingsDatumCbor(mConStr1([inheritanceData(record)]), mConStr1([]), mConStr1([]));
    expect(() => decodeInheritance(cbor)).toThrow();
  });
});
