import { deserializeDatum, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { redeemers } from "./guardian.js";

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

function constrIndex(data: unknown): number {
  const json = deserializeDatum<PlutusJson>(serializeData(data as never, "Mesh"));
  return Number(json.constructor);
}

function constrFields(data: unknown): PlutusJson[] {
  const json = deserializeDatum<PlutusJson>(serializeData(data as never, "Mesh"));
  return json.fields ?? [];
}

/** Redeemer constructor indices must match the validator: Spend=0 … ApplyCapRaise=7. */
describe("guardian_gate redeemer indices", () => {
  it.each([
    ["Spend", redeemers.spend(), 0],
    ["Freeze", redeemers.freeze(), 1],
    ["Unfreeze", redeemers.unfreeze(), 2],
    ["Refill", redeemers.refill(), 3],
    ["PanicFreeze", redeemers.panicFreeze(), 4],
    ["AllowRecipient", redeemers.allowRecipient("ee".repeat(28)), 5],
    ["RequestCapRaise", redeemers.requestCapRaise(), 6],
    ["ApplyCapRaise", redeemers.applyCapRaise(60_000_000), 7],
  ] as const)("%s is constructor %i", (_name, redeemer, index) => {
    expect(constrIndex(redeemer)).toBe(index);
  });

  it("AllowRecipient carries the recipient hash", () => {
    const fields = constrFields(redeemers.allowRecipient("ee".repeat(28)));
    expect(fields).toHaveLength(1);
    expect(fields[0]!.bytes).toBe("ee".repeat(28));
  });

  it("ApplyCapRaise carries the new cap in lovelace", () => {
    const fields = constrFields(redeemers.applyCapRaise(60_000_000));
    expect(fields).toHaveLength(1);
    expect(Number(fields[0]!.int)).toBe(60_000_000);
  });

  it("no-arg redeemers carry no fields", () => {
    for (const r of [
      redeemers.spend(),
      redeemers.freeze(),
      redeemers.unfreeze(),
      redeemers.refill(),
      redeemers.panicFreeze(),
      redeemers.requestCapRaise(),
    ]) {
      expect(constrFields(r)).toHaveLength(0);
    }
  });
});
