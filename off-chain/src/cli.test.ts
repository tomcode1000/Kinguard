import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BlockfrostProvider, YaciProvider } from "@meshsdk/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createProvider,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  type GuardianEnv,
  type SettingsDeployment,
} from "./node.js";

// cli.ts itself is not importable without side effects: it runs main() on
// import. The testable surface behind it is ./node.ts — env loading, network
// resolution, deployment persistence, provider construction. These tests
// cover that surface offline; the CLI commands themselves stay devnet-only.
//
// loadEnv is pointed at no dotenv files and the five env keys it reads are
// cleared around every test, so the ambient shell and ../.env cannot leak in.
const ENV_KEYS = [
  "CARDANO_NETWORK",
  "DEMETER_API_KEY",
  "INDEXER_URL",
  "YACI_ADMIN_URL",
  "MNEMONIC",
] as const;

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

const MNEMONIC = "abandon ".repeat(11) + "about";

describe("loadEnv", () => {
  it("reports the missing keys when nothing is set", () => {
    const result = loadEnv([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing).toContain("MNEMONIC");
      expect(result.missing.join(" ")).toContain("DEMETER_API_KEY");
    }
  });

  it("loads a Demeter (Blockfrost) env with key + mnemonic", () => {
    process.env.DEMETER_API_KEY = "test-key";
    process.env.MNEMONIC = MNEMONIC;
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.env.network).toBe("preview");
      expect(result.env.networkId).toBe(0);
      expect(result.env.provider).toEqual({
        kind: "blockfrost",
        url: expect.stringContaining("test-key"),
      });
      expect(result.env.mnemonic).toHaveLength(12);
    }
  });

  it("prefers a local devnet when INDEXER_URL is set", () => {
    process.env.INDEXER_URL = "http://localhost:8080";
    process.env.YACI_ADMIN_URL = "http://localhost:10000";
    process.env.MNEMONIC = MNEMONIC;
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.env.provider).toEqual({
        kind: "yaci",
        url: "http://localhost:8080",
        adminUrl: "http://localhost:10000",
      });
    }
  });

  it("rejects an unknown CARDANO_NETWORK", () => {
    process.env.CARDANO_NETWORK = "midnight";
    process.env.DEMETER_API_KEY = "test-key";
    process.env.MNEMONIC = MNEMONIC;
    const result = loadEnv([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing.join(" ")).toContain("CARDANO_NETWORK");
    }
  });

  it("maps mainnet to networkId 1", () => {
    process.env.CARDANO_NETWORK = "mainnet";
    process.env.DEMETER_API_KEY = "test-key";
    process.env.MNEMONIC = MNEMONIC;
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.env.networkId).toBe(1);
  });
});

describe("resolveNetwork", () => {
  const blockfrostEnv: GuardianEnv = {
    network: "preprod",
    networkId: 0,
    provider: { kind: "blockfrost", url: "https://example.invalid" },
    mnemonic: MNEMONIC.split(" "),
  };

  it("returns the named network for a non-devnet provider", async () => {
    await expect(
      resolveNetwork(blockfrostEnv, undefined as never),
    ).resolves.toBe("preprod");
  });

  it("derives a devnet custom network from the indexer's genesis + latest block", async () => {
    const yaciEnv: GuardianEnv = {
      ...blockfrostEnv,
      provider: { kind: "yaci", url: "http://localhost:8080" },
    };
    const provider = {
      get: async (path: string) =>
        path === "genesis"
          ? { slot_length: 1, epoch_length: 432000, network_magic: 42 }
          : { slot: 100, time: 1_700_000_000 },
    };
    const network = await resolveNetwork(yaciEnv, provider as never);
    expect(network).toMatchObject({ name: "devnet", networkId: 0, magic: 42 });
  });

  it("falls back to 1s slots when the devnet serves no genesis", async () => {
    const yaciEnv: GuardianEnv = {
      ...blockfrostEnv,
      provider: { kind: "yaci", url: "http://localhost:8080" },
    };
    const provider = {
      get: async (path: string) => {
        if (path === "genesis") throw new Error("404");
        return { slot: 50, time: 1_700_000_000 };
      },
    };
    const network = await resolveNetwork(yaciEnv, provider as never);
    expect(network).toMatchObject({ name: "devnet", networkId: 0 });
  });

  it("throws when the devnet returns no latest block", async () => {
    const yaciEnv: GuardianEnv = {
      ...blockfrostEnv,
      provider: { kind: "yaci", url: "http://localhost:8080" },
    };
    const provider = { get: async () => ({}) };
    await expect(resolveNetwork(yaciEnv, provider as never)).rejects.toThrow(
      /no latest block/,
    );
  });
});

describe("deployment persistence", () => {
  it("loadDeployment returns null when the file is missing", () => {
    expect(loadDeployment(join(tmpdir(), "no-such-settings.json"))).toBeNull();
  });

  it("saveDeployment / loadDeployment round-trips a deployment", () => {
    const dir = mkdtempSync(join(tmpdir(), "fgw-test-"));
    try {
      const deployment: SettingsDeployment = {
        seedUtxo: { txHash: "00".repeat(32), outputIndex: 0 },
        authKeyHash: "aa".repeat(28),
        applyDelay: 0,
      };
      const path = join(dir, "settings.json");
      saveDeployment(deployment, path);
      expect(loadDeployment(path)).toEqual(deployment);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("createProvider", () => {
  it("builds a Blockfrost provider for a blockfrost config", () => {
    const provider = createProvider({
      kind: "blockfrost",
      url: "https://example.invalid",
    });
    expect(provider).toBeInstanceOf(BlockfrostProvider);
  });

  it("builds a Yaci provider for a yaci config", () => {
    const provider = createProvider({ kind: "yaci", url: "http://localhost:8080" });
    expect(provider).toBeInstanceOf(YaciProvider);
  });
});
