import { describe, expect, it } from "vitest";

import { payoutKeyHash } from "./guardian.js";

/** James's public Preprod address (from the repo run file). Never a secret. */
const JAMES_PREPROD =
  "addr_test1qpddjp89n6eh2upz8m26yd9ys785xptae8yhmrgdtwpnn0e6hwtmu8rq87zgfg6qzvvzvgtdyzgffvyas8pyc0kqutjsj7985k";

describe("payoutKeyHash", () => {
  it("returns a 56-hex payment key hash for a real Preprod address", () => {
    const hash = payoutKeyHash(JAMES_PREPROD);
    expect(hash).toMatch(/^[0-9a-f]{56}$/);
  });

  it("is deterministic for the same address", () => {
    expect(payoutKeyHash(JAMES_PREPROD)).toBe(payoutKeyHash(JAMES_PREPROD));
  });

  it("returns null for garbage, empty, and mainnet-looking input", () => {
    expect(payoutKeyHash("")).toBeNull();
    expect(payoutKeyHash("not-an-address")).toBeNull();
    expect(payoutKeyHash("addr1qfake")).toBeNull();
  });
});
