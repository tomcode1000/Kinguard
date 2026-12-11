import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";

import App, { largeSpendMessage, needsGuardianApproval } from "./App";

// The app imports the off-chain package (MeshJS) and @meshsdk/core.
// Smoke tests must not need a wallet, a chain, or Demeter: stub both.
// (Fake data lives inside the mock factory: vi.mock is hoisted, so the
// factory cannot read top-level consts.)
vi.mock("kinguard-off-chain", () => {
  const datumChild = {
    owner: "aa".repeat(28),
    guardian: "bb".repeat(28),
    tier: 0,
    perTxCap: 50_000_000,
    dailyCap: 200_000_000,
    spentToday: 0,
    frozen: false,
    cleanSpends: 10,
    allowlist: ["aa".repeat(28), "bb".repeat(28)],
    family: ["bb".repeat(28), "cc".repeat(28), "dd".repeat(28)],
    pending: { hash: "ee".repeat(28), addedAt: Date.now() - 1000 },
    capRaiseRequestedAt: Date.now() - 1000,
  };
  const datumAgent = { ...datumChild, tier: 2, cleanSpends: 3, pending: null, capRaiseRequestedAt: null };
  const fakeUtxo = (txHash: string) => ({
    input: { txHash, outputIndex: 0 },
    output: {
      address: "addr_test1qfake",
      amount: [{ unit: "lovelace", quantity: "100000000" }],
      plutusData: "d87980",
    },
  });
  const childUtxo = fakeUtxo("aa".repeat(32));
  const agentUtxo = fakeUtxo("bb".repeat(32));
  return {
    GuardianContract: class {
      async findPocketUtxos() {
        return [childUtxo, agentUtxo];
      }
      pocketDatumOf(utxo: { input: { txHash: string } }) {
        return utxo.input.txHash === agentUtxo.input.txHash ? datumAgent : datumChild;
      }
      async panicFreezePocket() {
        return { txHash: "ff".repeat(32), sign: async () => {}, submit: async () => {} };
      }
    },
    ProtocolSettings: class {
      ref = { policyId: "00".repeat(28), tokenName: "73657474696e6773", address: "addr_test1qfake" };
      async read() {
        return { paused: false };
      }
    },
  };
});
vi.mock("@meshsdk/core", () => ({
  BrowserWallet: { enable: vi.fn(async () => ({ getChangeAddress: async () => "addr_test1qfake" })) },
  deserializeAddress: () => ({ pubKeyHash: "aa".repeat(28) }),
  BlockfrostProvider: class {
    constructor(_url: string) {}
  },
}));

describe("large-spend gate (pure logic, mirrors on-chain large_spend_threshold = 20 ADA)", () => {
  it("does not need approval at exactly 20 ADA", () => {
    expect(needsGuardianApproval(20)).toBe(false);
    expect(largeSpendMessage("child", 20)).toBeNull();
  });

  it("needs approval just over 20 ADA", () => {
    expect(needsGuardianApproval(20.01)).toBe(true);
    expect(needsGuardianApproval(21)).toBe(true);
    expect(needsGuardianApproval(500)).toBe(true);
  });

  it("asks the guardian for child and agent views", () => {
    expect(largeSpendMessage("child", 30)).toBe(
      "Over 20 ADA — the guardian needs to approve this.",
    );
    expect(largeSpendMessage("agent", 30)).toBe(
      "Over 20 ADA — the guardian needs to approve this.",
    );
  });

  it("asks family for the grandma view", () => {
    expect(largeSpendMessage("grandma", 30)).toBe(
      "Over 20 ADA — ask your son or daughter to approve this.",
    );
  });

  it("returns no message for small spends in every view", () => {
    for (const view of ["guardian", "child", "grandma", "agent"] as const) {
      expect(largeSpendMessage(view, 10)).toBeNull();
    }
  });
});

describe("four views render", () => {
  it("renders the guardian view first, with connect and all pockets", () => {
    render(<App />);
    expect(screen.getByText("KinGuard")).toBeTruthy();
    expect(screen.getByText("Connect wallet (Eternl)")).toBeTruthy();
    for (const label of ["guardian", "child", "grandma", "agent"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(screen.getByText("All pockets")).toBeTruthy();
    expect(screen.getByText("No pockets yet.")).toBeTruthy();
  });

  it("switches to the child view", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(screen.getByText("My pocket money")).toBeTruthy();
    expect(screen.getByText("No pocket yet. Ask the guardian to create one.")).toBeTruthy();
  });

  it("switches to the grandma view", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(screen.getByText("My pocket")).toBeTruthy();
  });

  it("switches to the agent view", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(screen.getByText("Agent pocket")).toBeTruthy();
  });

  it("warns when Demeter is not configured", () => {
    render(<App />);
    expect(screen.getByText("Set VITE_DEMETER_API_KEY in .env.local first.")).toBeTruthy();
  });
});

describe("Day 4 controls (connected, with stubbed pockets)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function connectAndLoad() {
    vi.stubEnv("VITE_DEMETER_API_KEY", "testkey");
    vi.stubEnv("VITE_SETTINGS_SEED_TX", "aa".repeat(32));
    vi.stubEnv("VITE_SETTINGS_SEED_INDEX", "0");
    vi.stubEnv("VITE_SETTINGS_AUTH_KEY_HASH", "bb".repeat(28));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet (Eternl)" }));
    // The guardian view loads the stubbed pockets after connect.
    await screen.findByText("All pockets");
    await screen.findByText(/Clean spends: 10\/10/);
  }

  it("shows the panic freeze button and curfew in the child view", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(await screen.findByRole("button", { name: /Panic freeze/ })).toBeTruthy();
    expect(screen.getByText(/Curfew: 07:00–21:00 UTC/)).toBeTruthy();
    expect(screen.getByText(/Clean spends: 10\/10/)).toBeTruthy();
    expect(screen.getByText(/New recipient unlocks/)).toBeTruthy();
  });

  it("shows the weekday curfew and Pay bill in the agent view", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(await screen.findByText(/Curfew: Mon–Fri/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay bill" })).toBeTruthy();
    expect(screen.getByText(/Clean spends: 3\/10/)).toBeTruthy();
  });

  it("shows cap-raise, add-recipient, family-vote and inheritance in the guardian view", async () => {
    await connectAndLoad();
    // One per stubbed pocket (child + agent).
    expect(await screen.findAllByRole("button", { name: "Request cap raise" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /Apply 60 ADA cap/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Add recipient" })).toHaveLength(2);
    expect(screen.getByText(/Recipient pending 24h unlock/)).toBeTruthy();
    expect(screen.getByText(/Cap raise requested/)).toBeTruthy();
    expect(screen.getAllByText(/2-of-3 family vote/)).toHaveLength(2);
    expect(screen.getByText("Inheritance")).toBeTruthy();
    expect(screen.getByText(/Protocol not paused/)).toBeTruthy();
  });
});
