import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";

import App, { largeSpendMessage, needsGuardianApproval } from "./App";
import { GuardianContract } from "kinguard-off-chain";
import { shortenAddress, shortenHash } from "./lib";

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
  const built = (txHash: string) => ({ txHash, sign: async () => {}, submit: async () => {} });
  return {
    PER_TX_CAP: 50_000_000,
    DAILY_CAP: 200_000_000,
    MAX_FEE: 5_000_000,
    LARGE_SPEND_THRESHOLD: 20_000_000,
    SHIELD_DELAY_MS: 86_400_000,
    CLEAN_SPENDS_FOR_RAISE: 10,
    MAX_PER_TX_CAP: 100_000_000,
    withinCurfew: () => true,
    payoutKeyHash: () => "aa".repeat(28),
    isShieldedPayout: (d: { allowlist: string[] }, h: string) => d.allowlist.includes(h),
    GuardianContract: class {
      async findPocketUtxos() {
        return [childUtxo, agentUtxo];
      }
      pocketDatumOf(utxo: { input: { txHash: string } }) {
        return utxo.input.txHash === agentUtxo.input.txHash ? datumAgent : datumChild;
      }
      async panicFreezePocket() {
        return built("ff".repeat(32));
      }
      async spendPocket() {
        return built("cc".repeat(32));
      }
      async freezePocket() {
        return built("11".repeat(32));
      }
      async unfreezePocket() {
        return built("22".repeat(32));
      }
      async refillPocket() {
        return built("33".repeat(32));
      }
      async allowRecipientPocket() {
        return built("44".repeat(32));
      }
      async requestCapRaisePocket() {
        return built("55".repeat(32));
      }
      async applyCapRaisePocket() {
        return built("66".repeat(32));
      }
      async createPocket() {
        return built("77".repeat(32));
      }
    },
    ProtocolSettings: class {
      ref = { policyId: "00".repeat(28), tokenName: "73657474696e6773", address: "addr_test1qfake" };
      async read() {
        return { paused: false };
      }
      async proposePaused() {
        return { built: { sign: async () => {}, submit: async () => {} } };
      }
      async apply() {
        return built("88".repeat(32));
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

function stubEnv() {
  vi.stubEnv("VITE_DEMETER_API_KEY", "testkey");
  vi.stubEnv("VITE_SETTINGS_SEED_TX", "aa".repeat(32));
  vi.stubEnv("VITE_SETTINGS_SEED_INDEX", "0");
  vi.stubEnv("VITE_SETTINGS_AUTH_KEY_HASH", "bb".repeat(28));
}


function clickSection(name: string) {
  const nav = screen.getByRole("navigation", { name: "Sections" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

/** Landing -> Connect -> Welcome -> Dashboard. */
async function enterApp() {
  stubEnv();
  render(<App />);
  fireEvent.click(screen.getAllByRole("button", { name: "Connect Wallet" })[0]);
  fireEvent.click(screen.getByRole("button", { name: /Eternl/ }));
  await screen.findByText(/Welcome/);
  fireEvent.click(screen.getByRole("button", { name: "Go to Dashboard" }));
  await screen.findByText("All pockets");
  await screen.findByText(/Clean spends: 10\/10/);
}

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
      "Over 20 ADA. The guardian needs to approve this.",
    );
    expect(largeSpendMessage("agent", 30)).toBe(
      "Over 20 ADA. The guardian needs to approve this.",
    );
  });

  it("asks family for the grandma view", () => {
    expect(largeSpendMessage("grandma", 30)).toBe(
      "Over 20 ADA. Ask your son or daughter to approve this.",
    );
  });

  it("returns no message for small spends in every view", () => {
    for (const view of ["guardian", "child", "grandma", "agent"] as const) {
      expect(largeSpendMessage(view, 10)).toBeNull();
    }
  });
});

describe("shorten helpers (pure)", () => {
  it("shortens an address to first 10 + last 6", () => {
    expect(shortenAddress("addr_test1qfake")).toBe("addr_test1…1qfake");
    expect(shortenAddress("short")).toBe("short");
  });

  it("shortens a tx hash", () => {
    expect(shortenHash("cc".repeat(32))).toBe("#cccccccc…cccc");
    expect(shortenHash("abc")).toBe("abc");
  });
});

describe("landing page (default, no wallet)", () => {
  it("renders the hero and the real proof numbers, no AI slop", () => {
    const { container } = render(<App />);
    expect(screen.getByText(/One wallet\. Four pockets\./)).toBeTruthy();
    expect(screen.getByText(/Everyone protected\./)).toBeTruthy();
    expect(screen.getByText(/Child, grandma, guardian, and agent/)).toBeTruthy();
    expect(screen.getByText(/Parents ban crypto\. Kids use it anyway\./)).toBeTruthy();
    expect(screen.getByAltText("A family looking at a laptop together")).toBeTruthy();
    expect(screen.getByAltText("Cardano coin")).toBeTruthy();
    expect(screen.getByText("360")).toBeTruthy();
    expect(screen.getByText(/Tests \(Aiken 111, off-chain 191, frontend 58\)/)).toBeTruthy();
    expect(screen.getByText("Pockets in one wallet")).toBeTruthy();
    expect(screen.queryByText(/8\.4K/)).toBeNull();
    expect(screen.queryByText(/100% Success Rate/)).toBeNull();
    expect(container.textContent).not.toContain("$");
    expect(screen.queryByText(/Monthly Limit/)).toBeNull();
  });

  it("pocket cards go to connect when no wallet is connected", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Child/ }));
    expect(screen.getByText("Choose Your Wallet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Eternl/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Nami/ })).toBeTruthy();
  });

  it("warns when Demeter is not configured", () => {
    render(<App />);
    expect(screen.getByText("Set VITE_DEMETER_API_KEY in .env.local first.")).toBeTruthy();
  });
});

describe("theme toggle (light is the default)", () => {
  afterEach(() => {
    window.localStorage.clear();
    document.documentElement.dataset.theme = "light";
  });

  it("starts light and switches to dark, then back", () => {
    render(<App />);
    expect(document.documentElement.dataset.theme).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("kinguard-theme")).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Switch to light theme" }));
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("connect flow", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Eternl connect leads to Welcome Back, then the dashboard", async () => {
    await enterApp();
    expect(screen.getByText("Family overview")).toBeTruthy();
    expect(screen.getByText("Total in pockets")).toBeTruthy();
    expect(screen.getByText("200.00 ADA")).toBeTruthy();
  });

  it("disconnect returns to the landing page", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: /addr_test1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByText(/One wallet\. Four pockets\./)).toBeTruthy();
    expect(screen.getByText(/Everyone protected\./)).toBeTruthy();
  });
});

describe("four views render (connected)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("has one bottom tab bar with aria-current on the active view", async () => {
    await enterApp();
    expect(document.querySelector("nav[aria-label='Views']")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(screen.getByRole("button", { name: "child" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "guardian" }).getAttribute("aria-current")).toBeNull();
  });

  it("switches to the child view", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(screen.getByText("My pocket money")).toBeTruthy();
  });

  it("switches to the grandma view with large text", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(screen.getByText("My pocket")).toBeTruthy();
    expect(screen.getByText("No pocket yet. Ask the guardian to create one.")).toBeTruthy();
    expect(document.querySelector(".kg-view-grandma")).toBeTruthy();
  });

  it("switches to the agent view", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(screen.getByText("Agent pocket")).toBeTruthy();
  });
});

describe("Day 4 controls (connected, with stubbed pockets)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shows the panic freeze button and curfew in the child view", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(await screen.findByRole("button", { name: /Panic freeze/ })).toBeTruthy();
    expect(screen.getByText(/Curfew: 07:00 to 21:00 UTC/)).toBeTruthy();
    expect(screen.getByText(/Clean spends: 10\/10/)).toBeTruthy();
    expect(screen.getByText(/New recipient unlocks/)).toBeTruthy();
  });

  it("shows the weekday curfew and Pay bill in the agent view", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(await screen.findByText(/Curfew: Mon to Fri/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay bill" })).toBeTruthy();
    expect(screen.getByText(/Clean spends: 3\/10/)).toBeTruthy();
  });

  it("shows cap-raise, add-recipient, family-vote and inheritance in the guardian view", async () => {
    await enterApp();
    clickSection("Pockets");
    expect(await screen.findAllByRole("button", { name: "Request cap raise" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /Apply 60 ADA cap/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Add recipient" })).toHaveLength(2);
    expect(screen.getByText(/Recipient pending\. Unlocks in 24 hours\./)).toBeTruthy();
    expect(screen.getByText(/Cap raise requested/)).toBeTruthy();
    expect(screen.getAllByText(/2 of 3 family vote/)).toHaveLength(2);
    clickSection("Security");
    expect(screen.getByText("Inheritance")).toBeTruthy();
    expect(screen.getByText(/Protocol not paused/)).toBeTruthy();
  });
});

describe("send, approve and receipt flow", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function openSend(amount: string) {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: "Spend" }));
    expect(await screen.findByText("Send ADA")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Pay to address (allowlisted shop/seller)"), {
      target: { value: "addr_test1qfake" },
    });
    fireEvent.change(screen.getByPlaceholderText("Amount in ADA"), { target: { value: amount } });
  }

  it("a 10 ADA spend goes straight to a receipt with the real tx hash", async () => {
    await openSend("10");
    fireEvent.click(screen.getByRole("button", { name: "Review & Send" }));
    expect(await screen.findByText("Transaction Successful!")).toBeTruthy();
    expect(screen.getByText("#cccccccc…cccc")).toBeTruthy();
    expect(screen.getByRole("button", { name: "View in Activity Log" })).toBeTruthy();
  });

  it("a 30 ADA spend goes to the approve page first, then the receipt", async () => {
    await openSend("30");
    fireEvent.click(screen.getByRole("button", { name: "Review & Send" }));
    expect(await screen.findByText("Approve Transaction")).toBeTruthy();
    expect(screen.getByText(/30\.00 ADA/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Approve/ }));
    expect(await screen.findByText("Transaction Successful!")).toBeTruthy();
  });

  it("rejecting on the approve page returns to send and logs it", async () => {
    await openSend("30");
    fireEvent.click(screen.getByRole("button", { name: "Review & Send" }));
    await screen.findByText("Approve Transaction");
    fireEvent.click(screen.getByRole("button", { name: /Reject/ }));
    expect(await screen.findByText("Send ADA")).toBeTruthy();
    clickSection("Activity");
    expect(await screen.findByText("Approve spend")).toBeTruthy();
  });

  it("a completed spend appears in the activity log", async () => {
    await openSend("10");
    fireEvent.click(screen.getByRole("button", { name: "Review & Send" }));
    await screen.findByText("Transaction Successful!");
    fireEvent.click(screen.getByRole("button", { name: "View in Activity Log" }));
    expect(await screen.findByText("Spend")).toBeTruthy();
    expect(screen.queryByText("No activity yet")).toBeNull();
  });

  it("the activity page is empty before any transaction", async () => {
    await enterApp();
    clickSection("Activity");
    expect(await screen.findByText("No activity yet")).toBeTruthy();
  });
});

describe("settings, security and create pocket", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("settings tabs switch and caps are labelled correctly", async () => {
    await enterApp();
    clickSection("Settings");
    expect(await screen.findByText("Spending Rules")).toBeTruthy();
    expect(screen.getByText(/Cap per transaction: 50\.00 ADA/)).toBeTruthy();
    expect(screen.getByText(/Per-day cap: 200\.00 ADA/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Curfew" }));
    expect(screen.getByText(/Child: 07:00 to 21:00 UTC/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Inheritance" }));
    expect(screen.getByText(/90 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Family Voting" }));
    expect(screen.getByText(/2 of 3/)).toBeTruthy();
  });

  it("security page has pause all and the real rules", async () => {
    await enterApp();
    clickSection("Security");
    expect(await screen.findByText("Security & Safety")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pause all pockets" })).toBeTruthy();
    expect(screen.getByText(/Max transaction fee: 5\.00 ADA/)).toBeTruthy();
  });

  it("create pocket shows the real daily cap, not 10 ADA", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: /Create a pocket/ }));
    expect(await screen.findByText("Create a Pocket")).toBeTruthy();
    expect(screen.getByText(/Spending limit per day: 200\.00 ADA/)).toBeTruthy();
  });

  it("child view panic freeze calls the contract and reports the tx hash", async () => {
    const spy = vi.spyOn(GuardianContract.prototype, "panicFreezePocket");
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: /Panic freeze/ }));
    expect(await screen.findByText(/^Panic freeze: f{64}$/)).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("child view shows balance and caps left after 45 ADA spent today", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(await screen.findByText("100.00 ADA")).toBeTruthy();
    expect(screen.getByText(/Left today: 155\.00 ADA, per tx max: 50\.00 ADA/)).toBeTruthy();
  });

  it("agent view shows the frozen pocket state", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(await screen.findByText(/FROZEN/)).toBeTruthy();
    expect(screen.getByText(/Left today: 155\.00 ADA/)).toBeTruthy();
  });

  it("guardian view shows Freeze for the child pocket and Unfreeze for the frozen agent pocket", async () => {
    await enterApp();
    clickSection("Pockets");
    expect(await screen.findAllByRole("button", { name: "Freeze" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Unfreeze" })).toHaveLength(1);
    expect(screen.getAllByText(/FROZEN/)).toHaveLength(1);
  });

  it("guardian view shows scam-shield state per pocket", async () => {
    await enterApp();
    clickSection("Pockets");
    expect(await screen.findByText(/Recipient pending\. Unlocks in 24 hours\./)).toBeTruthy();
    expect(screen.getAllByText(/No pending recipient/)).toHaveLength(1);
    expect(screen.getAllByText(/Allowlist: 2/)).toHaveLength(2);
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
      "Over 20 ADA. The guardian needs to approve this.",
    );
    expect(largeSpendMessage("grandma", 1000)).toBe(
      "Over 20 ADA. Ask your son or daughter to approve this.",
    );
  });

  it("asks the guardian in the guardian view too", () => {
    expect(largeSpendMessage("guardian", 30)).toBe(
      "Over 20 ADA. The guardian needs to approve this.",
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

describe("redesigned layout (light default, bottom tabs)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("guardian overview totals the stubbed pockets", async () => {
    await enterApp();
    expect(screen.getByText("Total in pockets")).toBeTruthy();
    expect(screen.getByText("200.00 ADA")).toBeTruthy();
  });

  it("child view shows a left-today progress bar", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    const bar = await screen.findByRole("progressbar", { name: "Left today" });
    expect(bar.getAttribute("aria-valuenow")).toBe("78");
  });

  it("frozen badge is a text badge, not colour alone", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    const badge = await screen.findByText("FROZEN");
    expect(badge.className).toContain("kg-badge-frozen");
  });
});

describe("theme toggle persists across remounts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    window.localStorage.clear();
  });

  it("remembers dark after the app is remounted", () => {
    window.localStorage.clear();
    stubEnv();
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));
    expect(window.localStorage.getItem("kinguard-theme")).toBe("dark");
    unmount();
    render(<App />);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeTruthy();
  });
});

describe("curfew lines per pocket view", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("child shows 07:00 to 21:00 and agent shows Mon to Fri", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(await screen.findByText(/Curfew: 07:00 to 21:00 UTC/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "agent" }));
    expect(await screen.findByText(/Curfew: Mon to Fri/)).toBeTruthy();
  });

  it("grandma view has no pocket yet", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "grandma" }));
    expect(await screen.findByText(/No pocket yet/)).toBeTruthy();
  });
});

describe("send quick amounts (Max / 25% / 50%)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function openSendForm() {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: "Spend" }));
    await screen.findByText("Send ADA");
  }

  it("Max fills the smallest of per-tx cap, daily left, and balance minus 1 ADA", async () => {
    await openSendForm();
    fireEvent.click(screen.getByRole("button", { name: "Max" }));
    expect((screen.getByPlaceholderText("Amount in ADA") as HTMLInputElement).value).toBe("50.00");
  });

  it("25% fills a quarter of the max", async () => {
    await openSendForm();
    fireEvent.click(screen.getByRole("button", { name: "25%" }));
    expect((screen.getByPlaceholderText("Amount in ADA") as HTMLInputElement).value).toBe("12.50");
  });
});

describe("send rule checks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("flags an amount over the per-tx cap and passes a valid amount", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: "Spend" }));
    await screen.findByText("Send ADA");
    const amount = screen.getByPlaceholderText("Amount in ADA");
    fireEvent.change(amount, { target: { value: "60" } });
    expect(screen.getByText(/Cap per transaction 50\.00 ADA/).textContent).toMatch(/^\u2717/);
    fireEvent.change(amount, { target: { value: "10" } });
    expect(screen.getByText(/Cap per transaction 50\.00 ADA/).textContent).toMatch(/^\u2713/);
  });
});

describe("activity search and pocket filter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("search narrows the history and a miss shows the empty state", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: "Spend" }));
    await screen.findByText("Send ADA");
    fireEvent.change(screen.getByPlaceholderText("Pay to address (allowlisted shop/seller)"), {
      target: { value: "addr_test1qfake" },
    });
    fireEvent.change(screen.getByPlaceholderText("Amount in ADA"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Review & Send" }));
    await screen.findByText("Transaction Successful!");
    fireEvent.click(screen.getByRole("button", { name: "View in Activity Log" }));
    expect(await screen.findByText("Spend")).toBeTruthy();
    const search = screen.getByPlaceholderText(/Search transactions/);
    fireEvent.change(search, { target: { value: "zzz-no-match" } });
    expect(await screen.findByText("No activity yet")).toBeTruthy();
    fireEvent.change(search, { target: { value: "Spend" } });
    expect(await screen.findByText("Spend")).toBeTruthy();
  });
});

describe("receipt copy button", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("copies the real tx hash and reports it", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "child" }));
    fireEvent.click(await screen.findByRole("button", { name: "Spend" }));
    await screen.findByText("Send ADA");
    fireEvent.change(screen.getByPlaceholderText("Pay to address (allowlisted shop/seller)"), {
      target: { value: "addr_test1qfake" },
    });
    fireEvent.change(screen.getByPlaceholderText("Amount in ADA"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Review & Send" }));
    await screen.findByText("Transaction Successful!");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Transaction hash copied.")).toBeTruthy();
  });
});

describe("create pocket tier picker", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("selects Grandma and then Agent, one at a time", async () => {
    await enterApp();
    fireEvent.click(screen.getByRole("button", { name: /Create a pocket/ }));
    await screen.findByText("Create a Pocket");
    const grandma = screen.getByRole("button", { name: /Grandma/ });
    fireEvent.click(grandma);
    expect(grandma.getAttribute("aria-pressed")).toBe("true");
    const agent = screen.getByRole("button", { name: /Agent/ });
    fireEvent.click(agent);
    expect(agent.getAttribute("aria-pressed")).toBe("true");
    expect(grandma.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("settings allowlist tab", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shows each pocket with its address count and shortened hashes", async () => {
    await enterApp();
    clickSection("Settings");
    fireEvent.click(screen.getByRole("tab", { name: "Allowlist" }));
    expect(await screen.findByRole("heading", { name: "Allowlist" })).toBeTruthy();
    expect(screen.getAllByText(/2 addresses/)).toHaveLength(2);
    expect(screen.getByText("Only allowlisted addresses can be paid without guardian approval. New recipients unlock after 24 hours.")).toBeTruthy();
  });
});

describe("security inheritance card", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shows the heir, 90-day inactivity, and 30-day wait", async () => {
    await enterApp();
    clickSection("Security");
    expect(await screen.findByText("Inheritance")).toBeTruthy();
    expect(screen.getByText(/Guardian inactive for 90 days/)).toBeTruthy();
    expect(screen.getByText(/Wait of 30 days before claim/)).toBeTruthy();
    expect(screen.getAllByText(/Any family member can veto/)).toHaveLength(2);
  });
});
