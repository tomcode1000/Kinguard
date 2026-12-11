import { describe, expect, it } from "vitest";

import {
  CAP_RAISE_DELAY_MS,
  CLEAN_SPENDS_FOR_RAISE,
  DAILY_CAP,
  LARGE_SPEND_THRESHOLD,
  MAX_FEE,
  MAX_PER_TX_CAP,
  PER_TX_CAP,
  SHIELD_DELAY_MS,
  WEEKLY_CAP,
} from "./guardian.js";
import {
  INACTIVITY_MS,
  INHERITANCE_DEMO_APPLY_DELAY_MS,
  REGISTER_MIN_UTXO_LOVELACE,
  WAIT_MS,
} from "./inheritance.js";
import { PROPOSE_TTL_MS } from "./settings.js";
import {
  VAULT_FEE_CAP,
  VAULT_PER_TX_CAP,
  VAULT_WEEK_INTERVAL_MS,
  VAULT_WEEKLY_CAP,
} from "./vault.js";

/**
 * Pin every product constant. If a cap, threshold, or delay changes, the
 * validator, the off-chain pre-checks, the frontend labels, and the docs must
 * change together — a failing test here is the tripwire.
 */
describe("product constants (pinned)", () => {
  it("pocket caps: 50 ADA/tx, 200 ADA/day, 500 ADA/week spec-only", () => {
    expect(PER_TX_CAP).toBe(50_000_000);
    expect(DAILY_CAP).toBe(200_000_000);
    expect(WEEKLY_CAP).toBe(500_000_000);
    expect(DAILY_CAP).toBe(4 * PER_TX_CAP);
  });

  it("large spends need a co-sign over 20 ADA", () => {
    expect(LARGE_SPEND_THRESHOLD).toBe(20_000_000);
    expect(LARGE_SPEND_THRESHOLD).toBeLessThan(PER_TX_CAP);
  });

  it("fee cap is 5 ADA for pocket and vault alike", () => {
    expect(MAX_FEE).toBe(5_000_000);
    expect(VAULT_FEE_CAP).toBe(5_000_000);
  });

  it("growing caps: 10 clean spends, max 100 ADA/tx, 10-minute apply delay", () => {
    expect(CLEAN_SPENDS_FOR_RAISE).toBe(10);
    expect(MAX_PER_TX_CAP).toBe(100_000_000);
    expect(MAX_PER_TX_CAP).toBe(2 * PER_TX_CAP);
    expect(CAP_RAISE_DELAY_MS).toBe(600_000);
  });

  it("scam shield: a new recipient unlocks after exactly 24h", () => {
    expect(SHIELD_DELAY_MS).toBe(86_400_000);
  });

  it("vault limits: 500 ADA/tx, 2,000 ADA/week, one-week interval", () => {
    expect(VAULT_PER_TX_CAP).toBe(500_000_000);
    expect(VAULT_WEEKLY_CAP).toBe(2_000_000_000);
    expect(VAULT_WEEK_INTERVAL_MS).toBe(604_800_000);
    expect(VAULT_WEEKLY_CAP).toBe(4 * VAULT_PER_TX_CAP);
  });

  it("inheritance: 90 days inactive, 30-day wait, 10-min demo delay", () => {
    expect(INACTIVITY_MS).toBe(90 * 24 * 60 * 60 * 1000);
    expect(WAIT_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(INHERITANCE_DEMO_APPLY_DELAY_MS).toBe(600_000);
    expect(REGISTER_MIN_UTXO_LOVELACE).toBe(2_000_000n);
  });

  it("settings proposals live 3 minutes", () => {
    expect(PROPOSE_TTL_MS).toBe(180_000);
  });
});
