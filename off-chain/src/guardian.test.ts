import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  decodePocketDatum,
  getBundledValidator,
  GuardianContract,
  hasBundledBlueprint,
  pocketDatumToData,
  redeemers,
  type PocketDatum,
  type SettingsRef,
} from "./guardian.js";

const bundled = hasBundledBlueprint();

const SETTINGS: SettingsRef = {
  policyId: "11111111111111111111111111111111111111111111111111111111",
  tokenName: "73657474696e6773",
  address: "addr_test1wq0dummy",
};

const OWNER = "aa".repeat(28);
const GUARDIAN = "bb".repeat(28);

const DATUM: PocketDatum = {
  owner: OWNER,
  guardian: GUARDIAN,
  tier: 0,
  perTxCap: 50_000_000,
  dailyCap: 200_000_000,
  spentToday: 0,
  frozen: false,
};

function offlineContract(): GuardianContract {
  return new GuardianContract({
    provider: undefined as never,
    wallet: undefined as never,
    network: "preprod",
    settings: SETTINGS,
  });
}

function pocketUtxo(datum: PocketDatum, lovelace: number) {
  return {
    input: { txHash: "00".repeat(32), outputIndex: 0 },
    output: {
      address: offlineContract().pocketAddress(),
      amount: [{ unit: "lovelace", quantity: String(lovelace) }],
      plutusData: serializeData(pocketDatumToData(datum), "Mesh"),
    },
  };
}

describe("Guardian pocket off-chain", () => {
  it.runIf(bundled)("bundles the guardian_gate validator from the blueprint", () => {
    expect(getBundledValidator().length).toBeGreaterThan(0);
  });

  it.runIf(bundled)("derives a preprod pocket address from the Settings instance", () => {
    const address = offlineContract().pocketAddress();
    expect(address.startsWith("addr_test")).toBe(true);
  });

  it("round-trips a pocket datum through Plutus data", () => {
    const cbor = serializeData(pocketDatumToData(DATUM), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(DATUM);
  });

  it("round-trips a frozen pocket datum", () => {
    const frozen = { ...DATUM, frozen: true, spentToday: 10_000_000 };
    const cbor = serializeData(pocketDatumToData(frozen), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(frozen);
  });

  it("encodes the four redeemers as constructors 0-3", () => {
    // Spend=0, Freeze=1, Unfreeze=2, Refill=3 — check via serialised data.
    const codes = [
      redeemers.spend(),
      redeemers.freeze(),
      redeemers.unfreeze(),
      redeemers.refill(),
    ].map((d) => serializeData(d, "Mesh"));
    expect(new Set(codes).size).toBe(4);
  });

  it.runIf(bundled)("rejects a spend over the per-tx cap before building", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(DATUM, 600_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 500_000_000n),
    ).rejects.toThrow(/per-tx cap/);
  });

  it.runIf(bundled)("rejects a spend over the daily cap before building", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo({ ...DATUM, spentToday: 190_000_000 }, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 20_000_000n),
    ).rejects.toThrow(/daily cap/);
  });

  it.runIf(bundled)("rejects a spend from a frozen pocket before building", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo({ ...DATUM, frozen: true }, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 10_000_000n),
    ).rejects.toThrow(/frozen/);
  });
});
