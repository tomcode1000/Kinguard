import { describe, expect, it } from "vitest";

import {
  VAULT_PER_TX_CAP,
  VAULT_WEEK_INTERVAL_MS,
  VAULT_WEEKLY_CAP,
} from "./vault.js";

/** The weekly period limit buckets time into whole weeks (7 x 24h). */
describe("vault weekly period", () => {
  it("the interval is exactly one week in ms", () => {
    expect(VAULT_WEEK_INTERVAL_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("week buckets are stable: two times in one week share a bucket", () => {
    const week = (t: number) => Math.floor(t / VAULT_WEEK_INTERVAL_MS);
    // Buckets are epoch-aligned, not Monday-aligned: start from a boundary.
    const monday = Date.UTC(2026, 11, 7, 0, 0, 0);
    const start = Math.floor(monday / VAULT_WEEK_INTERVAL_MS) * VAULT_WEEK_INTERVAL_MS;
    expect(week(start)).toBe(week(start + 6 * 24 * 60 * 60 * 1000));
    expect(week(start)).not.toBe(week(start + 7 * 24 * 60 * 60 * 1000));
    expect(week(start + VAULT_WEEK_INTERVAL_MS - 1)).toBe(week(start));
  });

  it("four max per-tx spends exactly fill the weekly cap", () => {
    expect(4 * VAULT_PER_TX_CAP).toBe(VAULT_WEEKLY_CAP);
    expect(4 * VAULT_PER_TX_CAP + 1).toBeGreaterThan(VAULT_WEEKLY_CAP);
  });
});
