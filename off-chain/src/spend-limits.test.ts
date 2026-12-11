import { describe, expect, it } from "vitest";

import {
  DAILY_CAP,
  LARGE_SPEND_THRESHOLD,
  MAX_FEE,
  MAX_PER_TX_CAP,
  PER_TX_CAP,
  WEEKLY_CAP,
} from "./guardian.js";

/** The caps as a family: how many max-size spends fit in each budget. */
describe("spend limits as budgets", () => {
  it("a full day is exactly 4 max-size spends", () => {
    expect(DAILY_CAP / PER_TX_CAP).toBe(4);
  });

  it("the spec weekly cap is 10 max-size spends", () => {
    expect(WEEKLY_CAP / PER_TX_CAP).toBe(10);
  });

  it("the fee cap is 10% of a max-size spend", () => {
    expect(MAX_FEE / PER_TX_CAP).toBe(0.1);
  });

  it("the large-spend threshold is 40% of the per-tx cap", () => {
    expect(LARGE_SPEND_THRESHOLD / PER_TX_CAP).toBe(0.4);
  });

  it("the grown cap is exactly double the starting cap", () => {
    expect(MAX_PER_TX_CAP).toBe(2 * PER_TX_CAP);
  });
});
