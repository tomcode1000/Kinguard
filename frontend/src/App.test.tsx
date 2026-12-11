import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";

import App, { largeSpendMessage, needsGuardianApproval } from "./App";
import { GuardianContract } from "kinguard-off-chain";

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
    spentToday: 45_000_000,
    frozen: false,
    cleanSpends: 10,
    allowlist: ["aa".repeat(28), "bb".repeat(28)],
    family: ["bb".repeat(28), "cc".repeat(28), "dd".repeat(28)],
    pending: { hash: "ee".repeat(28), addedAt: Date.now() - 1000 },
    capRaiseRequestedAt: Date.now() - 1000,
  };
  const datumAgent = { ...datumChild, tier: 2, cleanSpends: 3, pending: null, capRaiseRequestedAt: null, frozen: true };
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

describe("large-spend gate boundaries (pure logic)", () => {
  it("needs no approval for 0 ADA", () => {
    expect(needsGuardianApproval(0)).toBe(false);
    expect(largeSpendMessage("child", 0)).toBeNull();
    expect(largeSpendMessage("grandma", 0)).toBeNull();
  });

  it("needs no approval for negative amounts", () => {
    expect(needsGuardianApproval(-5)).toBe(false);
    expect(needsGuardianApproval(-0.01)).toBe(false);
    expect(largeSpendMessage("agent", -5)).toBeNull();
  });

  it("needs approval for a huge 1000 ADA spend", () => {
    expect(needsGuardianApproval(1000)).toBe(true);
    expect(largeSpendMessage("child", 1000)).toBe(
      "Over 20 ADA — the guardian needs to approve this.",
    );
    expect(largeSpendMessage("grandma", 1000)).toBe(
      "Over 20 ADA — ask your son or daughter to approve this.",
    );
  });

  it("asks the guardian in the guardian view too", () => {
    expect(largeSpendMessage("guardian", 30)).toBe(
      "Over 20 ADA — the guardian needs to approve this.",
    );
  });

  it("needs no approval just under 20 ADA", () => {
    expect(needsGuardianApproval(19.99)).toBe(false);
    expect(largeSpendMessage("child", 19.99)).toBeNull();
  });

  it("needs no approval at exactly 20 ADA in every view", () => {
    for (const view of ["guardian", "child", "grandma", "agent"] as const) {
      expect(needsGuardianApproval(20)).toBe(false);
      expect(largeSpendMessage(view, 20)).toBeNull();
    }
  });
});

describe("empty states and view switching (no wallet)", () => {
  it("shows the grandma empty state", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(screen.getByText("My pocket")).toBeTruthy();
    expect(screen.getByText("No pocket yet. Ask the guardian to create one.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Panic freeze/ })).toBeNull();
  });

  it("shows the agent empty state", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(screen.getByText("Agent pocket")).toBeTruthy();
    expect(screen.getByText("No pocket yet. Ask the guardian to create one.")).toBeTruthy();
  });

  it("connects the wallet, then disconnects again", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet (Eternl)" }));
    expect(await screen.findByText("Wallet connected.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByRole("button", { name: "Connect wallet (Eternl)" })).toBeTruthy();
  });

  it("switching views back and forth keeps the guardian view state", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(screen.getByText("My pocket money")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(screen.getByText("My pocket")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(screen.getByText("Agent pocket")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "guardian" }));
    expect(screen.getByText("All pockets")).toBeTruthy();
    expect(screen.getByText("No pockets yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect wallet (Eternl)" })).toBeTruthy();
  });
});

describe("connected views: balances, freeze, scam shield, gates", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function connectAndLoad() {
    vi.stubEnv("VITE_DEMETER_API_KEY", "testkey");
    vi.stubEnv("VITE_SETTINGS_SEED_TX", "aa".repeat(32));
    vi.stubEnv("VITE_SETTINGS_SEED_INDEX", "0");
    vi.stubEnv("VITE_SETTINGS_AUTH_KEY_HASH", "bb".repeat(28));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet (Eternl)" }));
    await screen.findByText("All pockets");
    await screen.findByText(/Clean spends: 10\/10/);
  }

  it("grandma view shows the empty state (no tier-1 pocket in the stub)", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(screen.getByText("My pocket")).toBeTruthy();
    expect(screen.getByText("No pocket yet. Ask the guardian to create one.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Panic freeze/ })).toBeNull();
  });

  it("child view panic freeze calls the contract and reports the tx hash", async () => {
    const spy = vi.spyOn(GuardianContract.prototype, "panicFreezePocket");
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: /Panic freeze/ }));
    expect(await screen.findByText(/^Panic freeze: f{64}$/)).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("agent view also has a panic freeze button that calls the contract", async () => {
    const spy = vi.spyOn(GuardianContract.prototype, "panicFreezePocket");
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    fireEvent.click(await screen.findByRole("button", { name: /Panic freeze/ }));
    expect(await screen.findByText(/^Panic freeze: f{64}$/)).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("child view blocks a 30 ADA spend at the UI gate", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.change(screen.getByPlaceholderText("Amount in ADA"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Spend" }));
    expect(
      await screen.findByText("Over 20 ADA — the guardian needs to approve this."),
    ).toBeTruthy();
  });

  it("agent view blocks a 25 ADA bill at the UI gate", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    fireEvent.change(screen.getByPlaceholderText("Amount in ADA"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Pay bill" }));
    expect(
      await screen.findByText("Over 20 ADA — the guardian needs to approve this."),
    ).toBeTruthy();
  });

  it("child view shows balance and caps left after 45 ADA spent today", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(await screen.findByText("100.00 ADA")).toBeTruthy();
    expect(
      screen.getByText(/Left today: 155\.00 ADA · per tx max: 50\.00 ADA/),
    ).toBeTruthy();
  });

  it("agent view shows the frozen pocket state", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(await screen.findByText(/FROZEN/)).toBeTruthy();
    expect(screen.getByText(/Left today: 155\.00 ADA/)).toBeTruthy();
  });

  it("guardian view shows Freeze for the child pocket and Unfreeze for the frozen agent pocket", async () => {
    await connectAndLoad();
    expect(await screen.findAllByRole("button", { name: "Freeze" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Unfreeze" })).toHaveLength(1);
    expect(screen.getAllByText(/FROZEN/)).toHaveLength(1);
  });

  it("guardian view shows scam-shield state per pocket", async () => {
    await connectAndLoad();
    expect(await screen.findByText(/Recipient pending 24h unlock/)).toBeTruthy();
    expect(screen.getAllByText(/No pending recipient/)).toHaveLength(1);
    expect(screen.getAllByText(/Allowlist: 2/)).toHaveLength(2);
  });

  it("guardian view shows cap-raise state per pocket", async () => {
    await connectAndLoad();
    expect(await screen.findByText(/Clean spends: 3\/10/)).toBeTruthy();
    expect(screen.getAllByText(/No cap raise open/)).toHaveLength(1);
    expect(screen.getByText(/Cap raise requested/)).toBeTruthy();
  });

  it("protocol pause state is visible in the child view too", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(await screen.findByText(/Protocol not paused/)).toBeTruthy();
  });

  it("switching views back and forth keeps loaded pockets and typed amounts", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    await screen.findByText(/Clean spends: 10\/10/);
    fireEvent.change(screen.getByPlaceholderText("Amount in ADA"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    await screen.findByText(/Clean spends: 3\/10/);
    expect((screen.getByPlaceholderText("Amount in ADA") as HTMLInputElement).value).toBe("15");
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect((screen.getByPlaceholderText("Amount in ADA") as HTMLInputElement).value).toBe("15");
    expect(screen.getByText(/Clean spends: 10\/10/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "guardian" }));
    expect(screen.getByText("All pockets")).toBeTruthy();
    expect(screen.getByText(/Clean spends: 10\/10/)).toBeTruthy();
    expect(screen.getByText(/Clean spends: 3\/10/)).toBeTruthy();
  });

  it("child view shows the 24h scam-shield unlock time for the pending recipient", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    const unlock = await screen.findByText(/New recipient unlocks/);
    expect(unlock.textContent).toMatch(/New recipient unlocks .+/);
  });
});

describe("redesigned layout (black + lime, bottom tabs)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function connectAndLoad() {
    vi.stubEnv("VITE_DEMETER_API_KEY", "testkey");
    vi.stubEnv("VITE_SETTINGS_SEED_TX", "aa".repeat(32));
    vi.stubEnv("VITE_SETTINGS_SEED_INDEX", "0");
    vi.stubEnv("VITE_SETTINGS_AUTH_KEY_HASH", "bb".repeat(28));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet (Eternl)" }));
    await screen.findByText("All pockets");
    await screen.findByText(/Clean spends: 10\/10/);
  }

  it("has one bottom tab bar with aria-current on the active view", () => {
    const { container } = render(<App />);
    expect(container.querySelector("nav[aria-label='Views']")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(screen.getByRole("button", { name: "child" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("button", { name: "guardian" }).getAttribute("aria-current")).toBeNull();
  });

  it("guardian overview totals the stubbed pockets", async () => {
    await connectAndLoad();
    expect(screen.getByText("Total in pockets")).toBeTruthy();
    expect(screen.getByText("200.00 ADA")).toBeTruthy();
  });

  it("child view shows a left-today progress bar", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    const bar = await screen.findByRole("progressbar", { name: "Left today" });
    expect(bar.getAttribute("aria-valuenow")).toBe("78");
  });

  it("frozen badge is a text badge, not colour alone", async () => {
    await connectAndLoad();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    const badge = await screen.findByText("FROZEN");
    expect(badge.className).toContain("kg-badge-frozen");
  });

  it("grandma view uses the large-text layout", () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(container.querySelector(".kg-view-grandma")).toBeTruthy();
  });
});
