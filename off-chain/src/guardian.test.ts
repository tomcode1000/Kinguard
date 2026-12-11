import { deserializeDatum, mConStr, mConStr0, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  CAP_RAISE_DELAY_MS,
  CLEAN_SPENDS_FOR_RAISE,
  DAILY_CAP,
  decodePocketDatum,
  findValidator,
  getBundledValidator,
  GuardianContract,
  hasBundledBlueprint,
  isShieldedPayout,
  LARGE_SPEND_THRESHOLD,
  MAX_FEE,
  MAX_PER_TX_CAP,
  PER_TX_CAP,
  pocketDatumToData,
  redeemers,
  SHIELD_DELAY_MS,
  WEEKLY_CAP,
  withinCurfew,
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
const STRANGER = "ee".repeat(28);

const DATUM: PocketDatum = {
  owner: OWNER,
  guardian: GUARDIAN,
  tier: 0,
  perTxCap: 50_000_000,
  dailyCap: 200_000_000,
  spentToday: 0,
  frozen: false,
  cleanSpends: 0,
  allowlist: [OWNER, GUARDIAN],
  family: [GUARDIAN],
  pending: null,
  capRaiseRequestedAt: null,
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

// A Settings UTxO: findSettingsUtxo only requires plutusData to be present.
const settingsUtxo = {
  input: { txHash: "11".repeat(32), outputIndex: 0 },
  output: {
    address: SETTINGS.address,
    amount: [
      { unit: "lovelace", quantity: "2000000" },
      { unit: SETTINGS.policyId + SETTINGS.tokenName, quantity: "1" },
    ],
    plutusData: "d87980",
  },
};

function contractWithProvider(provider: unknown): GuardianContract {
  return new GuardianContract({
    provider: provider as never,
    wallet: undefined as never,
    network: "preprod",
    settings: SETTINGS,
  });
}

// Provider that finds no Settings UTxO: spends fail in settingsUtxoOrThrow,
// after the cap/frozen pre-checks have passed.
const noSettingsProvider = { fetchAddressUTxOs: async () => [] };
// Provider that finds one: spends get past the Settings lookup.
const settingsProvider = { fetchAddressUTxOs: async () => [settingsUtxo] };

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

  it.each([1, 2] as const)("round-trips a tier %s pocket datum", (tier) => {
    const datum = { ...DATUM, tier };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it("round-trips perTxCap/dailyCap variants and a non-zero spentToday", () => {
    const datum: PocketDatum = {
      ...DATUM,
      tier: 1,
      perTxCap: 10_000_000,
      dailyCap: 25_000_000,
      spentToday: 7_500_000,
    };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it("round-trips a pocket datum with allowlist, family, pending and cap-raise request", () => {
    const datum: PocketDatum = {
      ...DATUM,
      cleanSpends: 9,
      allowlist: [OWNER, GUARDIAN, STRANGER],
      family: [GUARDIAN, "cc".repeat(28), "dd".repeat(28)],
      pending: { hash: STRANGER, addedAt: 1_796_929_200_000 },
      capRaiseRequestedAt: 1_796_929_200_000,
    };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it("rejects a datum with the wrong constructor", () => {
    // Constr 1 with the same 12 fields is not a PocketDatum record.
    const cbor = serializeData(
      mConStr(1, [
        DATUM.owner,
        DATUM.guardian,
        DATUM.tier,
        DATUM.perTxCap,
        DATUM.dailyCap,
        DATUM.spentToday,
        mConStr0([]),
      ]),
      "Mesh",
    );
    expect(() => decodePocketDatum(cbor)).toThrow(/not a PocketDatum record/);
  });

  it("rejects a datum with the wrong field count", () => {
    const cbor = serializeData(
      mConStr0([
        DATUM.owner,
        DATUM.guardian,
        DATUM.tier,
        DATUM.perTxCap,
        DATUM.dailyCap,
        DATUM.spentToday,
      ]),
      "Mesh",
    );
    expect(() => decodePocketDatum(cbor)).toThrow(/not a PocketDatum record/);
  });

  it("rejects an empty datum string", () => {
    expect(() => decodePocketDatum("")).toThrow();
  });

  it("findValidator finds a validator by title suffix", () => {
    const blueprint = {
      validators: [{ title: "guardian_gate.spend", compiledCode: "deadbeef" }],
    };
    expect(findValidator(blueprint, "guardian_gate.spend")).toBe("deadbeef");
  });

  it("findValidator throws a useful message for an unknown validator", () => {
    const blueprint = {
      validators: [{ title: "guardian_gate.spend", compiledCode: "deadbeef" }],
    };
    expect(() => findValidator(blueprint, "vault.spend")).toThrow(
      /Validator "vault\.spend" not found in blueprint\. Available: guardian_gate\.spend/,
    );
  });

  it("encodes the eight redeemers as constructors 0-7", () => {
    // Spend=0, Freeze=1, Unfreeze=2, Refill=3, PanicFreeze=4,
    // AllowRecipient=5, RequestCapRaise=6, ApplyCapRaise=7.
    const codes = [
      redeemers.spend(),
      redeemers.freeze(),
      redeemers.unfreeze(),
      redeemers.refill(),
      redeemers.panicFreeze(),
      redeemers.allowRecipient(STRANGER),
      redeemers.requestCapRaise(),
      redeemers.applyCapRaise(60_000_000),
    ].map((d) => serializeData(d, "Mesh"));
    expect(new Set(codes).size).toBe(8);
  });

  it("encodes each redeemer as its own distinct constr index 0-7", () => {
    const indices = [
      redeemers.spend(),
      redeemers.freeze(),
      redeemers.unfreeze(),
      redeemers.refill(),
      redeemers.panicFreeze(),
      redeemers.allowRecipient(STRANGER),
      redeemers.requestCapRaise(),
      redeemers.applyCapRaise(60_000_000),
    ].map((d) => {
      const json = deserializeDatum<{ constructor?: number | bigint }>(
        serializeData(d, "Mesh"),
      );
      return Number(json.constructor);
    });
    expect(indices).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("pins the cap, threshold and Day 4 constants", () => {
    expect(PER_TX_CAP).toBe(50_000_000);
    expect(DAILY_CAP).toBe(200_000_000);
    expect(WEEKLY_CAP).toBe(500_000_000);
    expect(LARGE_SPEND_THRESHOLD).toBe(20_000_000);
    // 5 ADA, not 2: Mesh's pre-evaluation fee estimate (placeholder max
    // execution budgets) is ~2.02 ADA, so a 2 ADA cap makes every real
    // spend fail evaluation. See MAX_FEE in guardian.ts.
    expect(MAX_FEE).toBe(5_000_000);
    expect(MAX_PER_TX_CAP).toBe(100_000_000);
    expect(CLEAN_SPENDS_FOR_RAISE).toBe(10);
    expect(SHIELD_DELAY_MS).toBe(86_400_000);
    expect(CAP_RAISE_DELAY_MS).toBe(600_000);
  });

  it.runIf(bundled)("rejects a spend of zero before building", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(DATUM, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 0n),
    ).rejects.toThrow(/must be positive/);
  });

  it.runIf(bundled)("rejects a negative spend before building", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(DATUM, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", -10_000_000n),
    ).rejects.toThrow(/must be positive/);
  });

  it.runIf(bundled)("rejects spending the whole pocket (continuation required)", async () => {
    // Caps raised so the cap checks pass and the continuation check is the
    // one that fires; the Settings UTxO is present so the lookup passes too.
    const contract = contractWithProvider(settingsProvider);
    const bigCaps = { ...DATUM, perTxCap: 200_000_000, dailyCap: 500_000_000 };
    const utxo = pocketUtxo(bigCaps, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 100_000_000n),
    ).rejects.toThrow(/continuation required/);
  });

  it.runIf(bundled)("passes the pre-checks at exactly the per-tx cap, then needs Settings", async () => {
    // 50 ADA is exactly the per-tx cap: no cap error, the failure is the
    // missing Settings UTxO (building the tx itself needs a live chain).
    const contract = contractWithProvider(noSettingsProvider);
    const utxo = pocketUtxo(DATUM, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 50_000_000n),
    ).rejects.toThrow(/Settings UTxO not found/);
  });

  it.runIf(bundled)("passes the pre-checks at exactly the daily cap, then needs Settings", async () => {
    // 150 ADA spent today + 50 ADA now = exactly the 200 ADA daily cap.
    const contract = contractWithProvider(noSettingsProvider);
    const utxo = pocketUtxo({ ...DATUM, spentToday: 150_000_000 }, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 50_000_000n),
    ).rejects.toThrow(/Settings UTxO not found/);
  });

  it.runIf(bundled)("pocketDatumOf throws when the UTxO has no inline datum", async () => {
    const contract = offlineContract();
    const utxo = {
      input: { txHash: "00".repeat(32), outputIndex: 0 },
      output: {
        address: contract.pocketAddress(),
        amount: [{ unit: "lovelace", quantity: "100000000" }],
      },
    };
    expect(() => contract.pocketDatumOf(utxo as never)).toThrow(/no inline datum/);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 10_000_000n),
    ).rejects.toThrow(/no inline datum/);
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

  it("curfew: child spends 07:00-21:00 UTC, agent Mon-Fri, elder any time", () => {
    // Thursday 2026-12-10 19:00 UTC: inside the child curfew.
    expect(withinCurfew(0, 1_796_929_200_000)).toBe(true);
    // Same day 23:00 UTC: past the child curfew.
    expect(withinCurfew(0, 1_796_943_600_000)).toBe(false);
    // 07:00 inclusive, 21:00 exclusive.
    expect(withinCurfew(0, 1_796_886_000_000)).toBe(true);
    expect(withinCurfew(0, 1_796_936_400_000)).toBe(false);
    // Agent: Friday 10:00 ok, Saturday 19:00 not.
    expect(withinCurfew(2, 1_796_983_200_000)).toBe(true);
    expect(withinCurfew(2, 1_797_102_000_000)).toBe(false);
    // Elder: any time, including 23:00.
    expect(withinCurfew(1, 1_796_943_600_000)).toBe(true);
  });

  it("scam shield: allowlisted ok, pending after 24h ok, stranger not", () => {
    const now = 1_796_929_200_000; // Thursday 19:00 UTC
    expect(isShieldedPayout(DATUM, OWNER, now)).toBe(true);
    expect(isShieldedPayout(DATUM, STRANGER, now)).toBe(false);
    expect(isShieldedPayout(DATUM, null, now)).toBe(false);
    const pending = {
      ...DATUM,
      pending: { hash: STRANGER, addedAt: now },
    };
    expect(isShieldedPayout(pending, STRANGER, now)).toBe(false);
    expect(isShieldedPayout(pending, STRANGER, now + 86_400_000)).toBe(true);
    expect(isShieldedPayout(pending, STRANGER, now + 86_400_000 - 1)).toBe(false);
  });

  it.runIf(bundled)("rejects a cap-raise request with fewer than 10 clean spends", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo({ ...DATUM, cleanSpends: 9 }, 100_000_000);
    await expect(contract.requestCapRaisePocket(utxo as never)).rejects.toThrow(
      /needs 10 clean spends/,
    );
  });

  it.runIf(bundled)("rejects applying a cap raise with no open request", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(DATUM, 100_000_000);
    await expect(
      contract.applyCapRaisePocket(utxo as never, 60_000_000),
    ).rejects.toThrow(/No cap-raise request/);
  });

  it.runIf(bundled)("rejects applying a cap raise over the 100 ADA hard max", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(
      { ...DATUM, cleanSpends: 10, capRaiseRequestedAt: 1_796_929_200_000 },
      100_000_000,
    );
    await expect(
      contract.applyCapRaisePocket(utxo as never, 101_000_000),
    ).rejects.toThrow(/at most 100000000/);
  });

  it("curfew: agent spends are weekday-only — Sunday no, Monday 00:00 yes", () => {
    // 2026-12-13 is a Sunday, 2026-12-14 a Monday.
    expect(withinCurfew(2, Date.UTC(2026, 11, 13, 0, 0))).toBe(false);
    expect(withinCurfew(2, Date.UTC(2026, 11, 13, 23, 59))).toBe(false);
    expect(withinCurfew(2, Date.UTC(2026, 11, 14, 0, 0))).toBe(true);
    expect(withinCurfew(2, Date.UTC(2026, 11, 14, 23, 59))).toBe(true);
    // Child has no weekday rule (only the 07:00–21:00 window).
    expect(withinCurfew(0, Date.UTC(2026, 11, 13, 12, 0))).toBe(true);
  });

  it.runIf(bundled)("rejects applying a cap raise before the delay has passed", async () => {
    // Chain time 1 minute after the request; the delay is CAP_RAISE_DELAY_MS (10 min).
    const provider = {
      fetchAddressUTxOs: async () => [],
      get: async () => ({ time: 1_796_929_200 + 60 }),
    };
    const contract = contractWithProvider(provider);
    const utxo = pocketUtxo(
      { ...DATUM, cleanSpends: 10, capRaiseRequestedAt: 1_796_929_200_000 },
      100_000_000,
    );
    expect(CAP_RAISE_DELAY_MS).toBe(600_000);
    await expect(
      contract.applyCapRaisePocket(utxo as never, 60_000_000),
    ).rejects.toThrow(/Cap raise applies after/);
  });
});
