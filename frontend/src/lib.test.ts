import { describe, expect, it, vi, afterEach } from "vitest";

import { ADA, TIERS, demeterProvider } from "./lib";

// lib.ts only needs BlockfrostProvider from @meshsdk/core: stub it and
// capture the URL it is constructed with.
vi.mock("@meshsdk/core", () => ({
  BlockfrostProvider: class {
    url: string;
    constructor(url: string) {
      this.url = url;
    }
  },
}));

describe("ADA formatting", () => {
  it("formats whole ADA amounts with two decimals", () => {
    expect(ADA(0)).toBe("0.00");
    expect(ADA(1_000_000)).toBe("1.00");
    expect(ADA(100_000_000)).toBe("100.00");
    expect(ADA(200_000_000)).toBe("200.00");
  });

  it("formats fractional amounts and bigints", () => {
    expect(ADA(1_500_000)).toBe("1.50");
    expect(ADA(45_000_000)).toBe("45.00");
    expect(ADA(50_000_000n)).toBe("50.00");
    expect(ADA(999)).toBe("0.00");
  });
});

describe("demeterProvider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("throws when VITE_DEMETER_API_KEY is not set", () => {
    vi.stubEnv("VITE_DEMETER_API_KEY", "");
    expect(() => demeterProvider()).toThrow(/VITE_DEMETER_API_KEY is not set/);
  });

  it("builds the preprod Blockfrost URL from the key", () => {
    vi.stubEnv("VITE_DEMETER_API_KEY", "testkey123");
    const provider = demeterProvider() as unknown as { url: string };
    expect(provider.url).toBe(
      "https://testkey123.cardano-preprod.blockfrost-m1.dmtr.host/api/v0",
    );
  });
});

describe("TIERS", () => {
  it("maps each non-guardian view to its on-chain tier", () => {
    expect(TIERS.child).toEqual({ label: "Child", tier: 0 });
    expect(TIERS.grandma).toEqual({ label: "Grandma", tier: 1 });
    expect(TIERS.agent).toEqual({ label: "Agent helper", tier: 2 });
  });
});
