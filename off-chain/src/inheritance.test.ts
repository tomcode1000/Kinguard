import { describe, expect, it } from "vitest";
import { mConStr0, mConStr1, serializeData } from "@meshsdk/core";

import {
  decodeInheritance,
  INACTIVITY_MS,
  INHERITANCE_DEMO_APPLY_DELAY_MS,
  inheritanceData,
  REGISTER_MIN_UTXO_LOVELACE,
  WAIT_MS,
} from "./inheritance.js";

const HEIR = "3472c2c4f2ca0000000000000000000000000000000000000000000000".slice(0, 56);
const RECORD = {
  heir: HEIR,
  guardianLastSeen: 1_796_929_200_000,
  claimableAfter: 1_796_929_200_000 + INACTIVITY_MS,
};

function settingsDatumCbor(current: unknown, next: unknown, nextApply: unknown): string {
  return serializeData(mConStr0([current, next, nextApply]), "Mesh");
}

describe("inheritance record data", () => {
  it("encodes and decodes a record round-trip", () => {
    const cbor = settingsDatumCbor(inheritanceData(RECORD), mConStr1([]), mConStr1([]));
    const decoded = decodeInheritance(cbor);
    expect(decoded.record).toEqual(RECORD);
    expect(decoded.pending).toBeNull();
  });

  it("decodes a pending record with its apply time", () => {
    const next = { ...RECORD, guardianLastSeen: 1_796_929_200_000 + 1_000 };
    const cbor = settingsDatumCbor(
      inheritanceData(RECORD),
      mConStr0([inheritanceData(next)]),
      mConStr0([1_797_000_000_000]),
    );
    const decoded = decodeInheritance(cbor);
    expect(decoded.record).toEqual(RECORD);
    expect(decoded.pending).toEqual({ record: next, applyAfter: 1_797_000_000_000 });
  });

  it("rejects a record with the wrong shape", () => {
    const cbor = settingsDatumCbor(mConStr0([HEIR]), mConStr1([]), mConStr1([]));
    expect(() => decodeInheritance(cbor)).toThrow(/not a record/);
  });

  it("rejects a dangling pending proposal", () => {
    const cbor = settingsDatumCbor(
      inheritanceData(RECORD),
      mConStr0([inheritanceData(RECORD)]),
      mConStr1([]),
    );
    expect(() => decodeInheritance(cbor)).toThrow(/dangling pending proposal/);
    const cbor2 = settingsDatumCbor(inheritanceData(RECORD), mConStr1([]), mConStr0([1]));
    expect(() => decodeInheritance(cbor2)).toThrow(/dangling pending proposal/);
  });

  it("production timers are 90 days inactivity and a 30-day wait", () => {
    expect(INACTIVITY_MS).toBe(90 * 24 * 60 * 60 * 1000);
    expect(WAIT_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(INHERITANCE_DEMO_APPLY_DELAY_MS).toBe(600_000);
    expect(INHERITANCE_DEMO_APPLY_DELAY_MS).toBeLessThan(WAIT_MS);
  });

  it("claimableAfter is lastSeen plus the 90-day inactivity window", () => {
    expect(RECORD.claimableAfter - RECORD.guardianLastSeen).toBe(INACTIVITY_MS);
  });

  it("launches the register above the propose continuation's min-UTxO", () => {
    // A backdate propose failed on preprod on 2026-12-10: the pending
    // datum needs 1,611,940 min-UTxO, over the library's 1,500,000
    // default, and proposeParts copies the launch value forward.
    expect(REGISTER_MIN_UTXO_LOVELACE).toBe(2_000_000n);
    expect(REGISTER_MIN_UTXO_LOVELACE).toBeGreaterThan(1_611_940n);
  });
});
