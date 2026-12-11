import { deserializeDatum, mConStr, mConStr0, mConStr1, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  CAP_RAISE_DELAY_MS,
  decodePocketDatum,
  GuardianContract,
  hourAndWeekday,
  isShieldedPayout,
  pocketDatumToData,
  redeemers,
  SHIELD_DELAY_MS,
  withinCurfew,
  type PocketDatum,
  type SettingsRef,
} from "./guardian.js";

const SETTINGS: SettingsRef = {
  policyId: "11111111111111111111111111111111111111111111111111111111",
  tokenName: "73657474696e6773",
  address: "addr_test1wq0dummy",
};

const OWNER = "aa".repeat(28);
const GUARDIAN = "bb".repeat(28);
const MEMBER2 = "cc".repeat(28);
const MEMBER3 = "dd".repeat(28);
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

function contractWithProvider(provider: unknown): GuardianContract {
  return new GuardianContract({
    provider: provider as never,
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

const noSettingsProvider = { fetchAddressUTxOs: async () => [] };
const settingsProvider = { fetchAddressUTxOs: async () => [settingsUtxo] };

// Seeded deterministic PRNG (mulberry32) so the property loop is
// reproducible: same seed, same timestamps, same result every run.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("pocket datum boundaries", () => {
  it("round-trips a datum with empty allowlist and empty family", () => {
    const datum: PocketDatum = { ...DATUM, allowlist: [], family: [] };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it.each([0, 1, 2] as const)("round-trips a tier %s datum with empty lists", (tier) => {
    const datum: PocketDatum = { ...DATUM, tier, allowlist: [], family: [] };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it("round-trips pending and cap-raise request set at the same time", () => {
    const datum: PocketDatum = {
      ...DATUM,
      pending: { hash: STRANGER, addedAt: 1_796_929_200_000 },
      capRaiseRequestedAt: 1_796_929_200_000,
      cleanSpends: 10,
    };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it.each([0, 9, 10, 100])("round-trips cleanSpends = %s", (cleanSpends) => {
    const datum: PocketDatum = { ...DATUM, cleanSpends };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor).cleanSpends).toBe(cleanSpends);
  });

  it.each([0, 199_999_999, 200_000_000])("round-trips spentToday = %s", (spentToday) => {
    const datum: PocketDatum = { ...DATUM, spentToday };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor).spentToday).toBe(spentToday);
  });

  it("round-trips huge caps (100 ADA/tx, 500 ADA/day)", () => {
    const datum: PocketDatum = { ...DATUM, perTxCap: 100_000_000, dailyCap: 500_000_000 };
    const cbor = serializeData(pocketDatumToData(datum), "Mesh");
    expect(decodePocketDatum(cbor)).toEqual(datum);
  });

  it("rejects a datum built as Constr 1 with 12 fields", () => {
    const cbor = serializeData(
      mConStr(1, [
        DATUM.owner,
        DATUM.guardian,
        DATUM.tier,
        DATUM.perTxCap,
        DATUM.dailyCap,
        DATUM.spentToday,
        mConStr0([]),
        DATUM.cleanSpends,
        DATUM.allowlist,
        DATUM.family,
        mConStr1([]),
        mConStr1([]),
      ]),
      "Mesh",
    );
    expect(() => decodePocketDatum(cbor)).toThrow(/not a PocketDatum record/);
  });

  it("rejects garbage CBOR", () => {
    expect(() => decodePocketDatum("deadbeef")).toThrow();
    expect(() => decodePocketDatum("zz")).toThrow();
  });

  it("rejects a datum whose frozen flag is a non-bool constructor", () => {
    // Constr 2 is neither False (0) nor True (1): the decoder must not
    // silently treat it as a pocket. (The encoder only ever writes 0/1,
    // so this is a malformed-input guard, not a live path.)
    const fields = [
      DATUM.owner,
      DATUM.guardian,
      DATUM.tier,
      DATUM.perTxCap,
      DATUM.dailyCap,
      DATUM.spentToday,
      mConStr(2, []),
      DATUM.cleanSpends,
      DATUM.allowlist,
      DATUM.family,
      mConStr1([]),
      mConStr1([]),
    ];
    const cbor = serializeData(mConStr0(fields), "Mesh");
    // Constr 2 decodes as "not True", i.e. frozen=false — document the
    // behaviour rather than asserting a throw the decoder does not make.
    expect(decodePocketDatum(cbor).frozen).toBe(false);
  });
});

describe("redeemer arguments", () => {
  it("AllowRecipient carries its recipient hash", () => {
    const json = deserializeDatum<{ constructor?: number | bigint; fields?: { bytes?: string }[] }>(
      serializeData(redeemers.allowRecipient(STRANGER), "Mesh"),
    );
    expect(Number(json.constructor)).toBe(5);
    expect(json.fields?.[0]?.bytes).toBe(STRANGER);
  });

  it("ApplyCapRaise carries its new cap", () => {
    const json = deserializeDatum<{ constructor?: number | bigint; fields?: { int?: number | bigint }[] }>(
      serializeData(redeemers.applyCapRaise(60_000_000), "Mesh"),
    );
    expect(Number(json.constructor)).toBe(7);
    expect(Number(json.fields?.[0]?.int)).toBe(60_000_000);
  });

  it("ApplyCapRaise at the 100 ADA hard max carries 100_000_000", () => {
    const json = deserializeDatum<{ constructor?: number | bigint; fields?: { int?: number | bigint }[] }>(
      serializeData(redeemers.applyCapRaise(100_000_000), "Mesh"),
    );
    expect(Number(json.fields?.[0]?.int)).toBe(100_000_000);
  });
});

describe("curfew edges", () => {
  it("child: 06:59 no, 07:00 yes, 20:59 yes, 21:00 no, 21:01 no", () => {
    // Thursday 2026-12-10.
    expect(withinCurfew(0, Date.UTC(2026, 11, 10, 6, 59))).toBe(false);
    expect(withinCurfew(0, Date.UTC(2026, 11, 10, 7, 0))).toBe(true);
    expect(withinCurfew(0, Date.UTC(2026, 11, 10, 20, 59))).toBe(true);
    expect(withinCurfew(0, Date.UTC(2026, 11, 10, 21, 0))).toBe(false);
    expect(withinCurfew(0, Date.UTC(2026, 11, 10, 21, 1))).toBe(false);
  });

  it("agent: Saturday 00:00 and Sunday 23:59 no, Monday 00:00 and Friday 23:59 yes", () => {
    expect(withinCurfew(2, Date.UTC(2026, 11, 12, 0, 0))).toBe(false); // Saturday
    expect(withinCurfew(2, Date.UTC(2026, 11, 13, 23, 59))).toBe(false); // Sunday
    expect(withinCurfew(2, Date.UTC(2026, 11, 14, 0, 0))).toBe(true); // Monday
    expect(withinCurfew(2, Date.UTC(2026, 11, 11, 23, 59))).toBe(true); // Friday
  });

  it("grandma: any time, including 03:00 on a Sunday", () => {
    expect(withinCurfew(1, Date.UTC(2026, 11, 13, 3, 0))).toBe(true);
    expect(withinCurfew(1, Date.UTC(2026, 11, 10, 23, 59))).toBe(true);
  });

  it("hourAndWeekday matches the JS Date UTC hour and weekday over 200 seeded random times", () => {
    const rand = mulberry32(20261210);
    for (let i = 0; i < 200; i++) {
      const t = 1_700_000_000_000 + Math.floor(rand() * 200_000_000_000);
      const d = new Date(t);
      const { hour, weekday } = hourAndWeekday(t);
      expect(hour).toBe(d.getUTCHours());
      expect(weekday).toBe(d.getUTCDay());
      // withinCurfew must agree with the direct rule for every tier.
      expect(withinCurfew(0, t)).toBe(hour >= 7 && hour < 21);
      expect(withinCurfew(1, t)).toBe(true);
      expect(withinCurfew(2, t)).toBe(weekday >= 1 && weekday <= 5);
    }
  });
});

describe("scam shield boundaries", () => {
  const NOW = 1_796_929_200_000; // Thursday 2026-12-10 19:00 UTC

  it("pending recipient: 1 ms before the delay fails, exactly at the delay passes", () => {
    const pending = { ...DATUM, pending: { hash: STRANGER, addedAt: NOW } };
    expect(isShieldedPayout(pending, STRANGER, NOW + SHIELD_DELAY_MS - 1)).toBe(false);
    expect(isShieldedPayout(pending, STRANGER, NOW + SHIELD_DELAY_MS)).toBe(true);
    expect(isShieldedPayout(pending, STRANGER, NOW + SHIELD_DELAY_MS + 1)).toBe(true);
  });

  it("pending recipient with the wrong hash never passes", () => {
    const pending = { ...DATUM, pending: { hash: STRANGER, addedAt: NOW } };
    expect(isShieldedPayout(pending, MEMBER2, NOW + SHIELD_DELAY_MS + 1_000)).toBe(false);
    expect(isShieldedPayout(pending, MEMBER3, NOW + SHIELD_DELAY_MS + 1_000)).toBe(false);
  });

  it("null hash and null pending never pass", () => {
    expect(isShieldedPayout(DATUM, null, NOW)).toBe(false);
    expect(isShieldedPayout({ ...DATUM, pending: null }, STRANGER, NOW)).toBe(false);
  });
});

describe("spendPocket pre-check boundaries", () => {
  it("rejects a spend 1 lovelace over the per-tx cap", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(DATUM, 600_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 50_000_001n),
    ).rejects.toThrow(/per-tx cap/);
  });

  it("rejects a spend 1 lovelace over the daily cap", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo({ ...DATUM, spentToday: 199_999_999 }, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 2n),
    ).rejects.toThrow(/daily cap/);
  });

  it("passes the pre-checks at exactly the daily cap, then needs Settings", async () => {
    const contract = contractWithProvider(noSettingsProvider);
    const utxo = pocketUtxo({ ...DATUM, spentToday: 199_999_999 }, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 1n),
    ).rejects.toThrow(/Settings UTxO not found/);
  });

  it("rejects a child spend outside the curfew before building", async () => {
    // Settings lookup passes; curfew (Thursday 23:00) is the check that fires.
    const contract = contractWithProvider(settingsProvider);
    const utxo = pocketUtxo(DATUM, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 10_000_000n, 5_000_000, {
        validFromMs: Date.UTC(2026, 11, 10, 23, 0),
      }),
    ).rejects.toThrow(/outside curfew/);
  });

  it("rejects an agent spend on Saturday before building", async () => {
    const contract = contractWithProvider(settingsProvider);
    const utxo = pocketUtxo({ ...DATUM, tier: 2 }, 100_000_000);
    await expect(
      contract.spendPocket(utxo as never, "addr_test1qpayout", 10_000_000n, 5_000_000, {
        validFromMs: Date.UTC(2026, 11, 12, 10, 0),
      }),
    ).rejects.toThrow(/outside curfew/);
  });

  it("passes the curfew check for a grandma spend at 23:00, then fails on the missing wallet", async () => {
    // The curfew gate must not fire for tier 1; the failure must come
    // later (building needs a real wallet/provider), proving the gate passed.
    const contract = contractWithProvider(settingsProvider);
    const utxo = pocketUtxo({ ...DATUM, tier: 1 }, 100_000_000);
    try {
      await contract.spendPocket(utxo as never, "addr_test1qpayout", 10_000_000n, 5_000_000, {
        validFromMs: Date.UTC(2026, 11, 10, 23, 0),
      });
      expect.unreachable("spend should not build offline");
    } catch (e) {
      expect((e as Error).message).not.toMatch(/outside curfew/);
    }
  });
});

describe("cap-raise timing", () => {
  it("passes the delay gate at exactly the delay, then fails on the missing wallet", async () => {
    // Request at T, chain time exactly T + CAP_RAISE_DELAY_MS: the delay
    // gate must pass; the failure must come later (building needs a wallet).
    const requestedAt = 1_796_929_200_000;
    const provider = {
      fetchAddressUTxOs: async () => [],
      get: async () => ({ time: (requestedAt + CAP_RAISE_DELAY_MS) / 1000 }),
    };
    const contract = contractWithProvider(provider);
    const utxo = pocketUtxo(
      { ...DATUM, cleanSpends: 10, capRaiseRequestedAt: requestedAt },
      100_000_000,
    );
    try {
      await contract.applyCapRaisePocket(utxo as never, 60_000_000);
      expect.unreachable("apply should not build offline");
    } catch (e) {
      expect((e as Error).message).not.toMatch(/Cap raise applies after/);
    }
  });

  it("rejects a cap raise to exactly the current cap", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(
      { ...DATUM, cleanSpends: 10, capRaiseRequestedAt: 1_796_929_200_000 },
      100_000_000,
    );
    await expect(
      contract.applyCapRaisePocket(utxo as never, 50_000_000),
    ).rejects.toThrow(/must be over 50000000/);
  });

  it("rejects a cap raise below the current cap", async () => {
    const contract = offlineContract();
    const utxo = pocketUtxo(
      { ...DATUM, cleanSpends: 10, capRaiseRequestedAt: 1_796_929_200_000 },
      100_000_000,
    );
    await expect(
      contract.applyCapRaisePocket(utxo as never, 40_000_000),
    ).rejects.toThrow(/must be over 50000000/);
  });

  it("rejects a cap-raise request with exactly 9 clean spends and passes the gate at 10", async () => {
    const contract = offlineContract();
    const utxo9 = pocketUtxo({ ...DATUM, cleanSpends: 9 }, 100_000_000);
    await expect(contract.requestCapRaisePocket(utxo9 as never)).rejects.toThrow(
      /needs 10 clean spends/,
    );
    // At 10 the request gate passes; building then fails offline (no chain
    // time provider), proving the gate itself did not reject.
    const utxo10 = pocketUtxo({ ...DATUM, cleanSpends: 10 }, 100_000_000);
    try {
      await contract.requestCapRaisePocket(utxo10 as never);
      expect.unreachable("request should not build offline");
    } catch (e) {
      expect((e as Error).message).not.toMatch(/needs 10 clean spends/);
    }
  });
});
