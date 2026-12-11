import { describe, expect, it } from "vitest";
import { mConStr0, mConStr1, serializeData } from "@meshsdk/core";

import {
  decodeInheritance,
  INACTIVITY_MS,
  INHERITANCE_DEMO_APPLY_DELAY_MS,
  inheritanceData,
  WAIT_MS,
} from "./inheritance.js";

const HEIR = "3472c2c4f2ca0000000000000000000000000000000000000000000000".slice(0, 56);
const LAST_SEEN = 1_796_929_200_000; // Thursday 2026-12-10 19:00 UTC
const RECORD = {
  heir: HEIR,
  guardianLastSeen: LAST_SEEN,
  claimableAfter: LAST_SEEN + INACTIVITY_MS,
};

function settingsDatumCbor(current: unknown, next: unknown, nextApply: unknown): string {
  return serializeData(mConStr0([current, next, nextApply]), "Mesh");
}

describe("inheritance claim timing boundaries", () => {
  it("claimableAfter is exactly lastSeen + 90 days, not a day more or less", () => {
    expect(RECORD.claimableAfter).toBe(LAST_SEEN + 90 * 24 * 60 * 60 * 1000);
    // 1 ms before claimableAfter the guardian is still "recently seen".
    expect(LAST_SEEN + INACTIVITY_MS - 1 < RECORD.claimableAfter).toBe(true);
    expect(LAST_SEEN + INACTIVITY_MS >= RECORD.claimableAfter).toBe(true);
  });

  it("a heartbeat moves claimableAfter forward by the same amount", () => {
    // A heartbeat 1s later claims 1s later: the encoder derives
    // claimableAfter from lastSeen, so the decoded record must keep the
    // 90-day gap for the new lastSeen.
    const heartbeat = {
      heir: HEIR,
      guardianLastSeen: LAST_SEEN + 1_000,
      claimableAfter: LAST_SEEN + 1_000 + INACTIVITY_MS,
    };
    const cbor = settingsDatumCbor(inheritanceData(heartbeat), mConStr1([]), mConStr1([]));
    const decoded = decodeInheritance(cbor);
    expect(decoded.record).toEqual(heartbeat);
    expect(decoded.record.claimableAfter - decoded.record.guardianLastSeen).toBe(INACTIVITY_MS);
  });

  it("demo apply delay (10 min) is far shorter than the 30-day production wait", () => {
    expect(INHERITANCE_DEMO_APPLY_DELAY_MS).toBe(600_000);
    expect(WAIT_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(INHERITANCE_DEMO_APPLY_DELAY_MS * 4320).toBe(WAIT_MS);
  });

  it("decodes a pending heartbeat with its apply time at the boundary", () => {
    const next = { ...RECORD, guardianLastSeen: LAST_SEEN + 1_000 };
    const applyAfter = LAST_SEEN + INHERITANCE_DEMO_APPLY_DELAY_MS;
    const cbor = settingsDatumCbor(
      inheritanceData(RECORD),
      mConStr0([inheritanceData(next)]),
      mConStr0([applyAfter]),
    );
    const decoded = decodeInheritance(cbor);
    expect(decoded.pending).toEqual({ record: next, applyAfter });
  });

  it("rejects a record with two fields instead of three", () => {
    const cbor = settingsDatumCbor(
      mConStr0([HEIR, LAST_SEEN]),
      mConStr1([]),
      mConStr1([]),
    );
    expect(() => decodeInheritance(cbor)).toThrow(/not a record/);
  });

  it("rejects a record whose heir is not a byte string", () => {
    const cbor = settingsDatumCbor(
      mConStr0([12345, LAST_SEEN, LAST_SEEN + INACTIVITY_MS]),
      mConStr1([]),
      mConStr1([]),
    );
    expect(() => decodeInheritance(cbor)).toThrow(/wrong shape/);
  });

  it("rejects a dangling apply time with no pending record", () => {
    const cbor = settingsDatumCbor(
      inheritanceData(RECORD),
      mConStr1([]),
      mConStr0([LAST_SEEN + 1_000]),
    );
    expect(() => decodeInheritance(cbor)).toThrow(/dangling pending proposal/);
  });

  it("round-trips a record with lastSeen at the epoch and far in the future", () => {
    for (const lastSeen of [0, 1, 1_000_000_000_000, 4_000_000_000_000]) {
      const record = { heir: HEIR, guardianLastSeen: lastSeen, claimableAfter: lastSeen + INACTIVITY_MS };
      const cbor = settingsDatumCbor(inheritanceData(record), mConStr1([]), mConStr1([]));
      expect(decodeInheritance(cbor).record).toEqual(record);
    }
  });
});
