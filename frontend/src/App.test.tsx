import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import App, { largeSpendMessage, needsGuardianApproval } from "./App";

// The app imports the off-chain package (MeshJS) and @meshsdk/core.
// Smoke tests must not need a wallet, a chain, or Demeter: stub both.
vi.mock("family-guardian-wallet-off-chain", () => ({
  GuardianContract: class {},
  ProtocolSettings: class {},
}));
vi.mock("@meshsdk/core", () => ({
  BrowserWallet: { enable: vi.fn() },
  deserializeAddress: () => ({ pubKeyHash: "aa".repeat(28) }),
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
    expect(screen.getByText("Family Guardian Wallet")).toBeTruthy();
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
