import { BlockfrostProvider } from "@meshsdk/core";

// Preprod via Demeter's Blockfrost-compatible API. Mesh sends no key header,
// so the key goes in the hostname (authenticated endpoint). The key comes
// from VITE_DEMETER_API_KEY in .env.local — never hardcode it.
export function demeterProvider(): BlockfrostProvider {
  const key = import.meta.env.VITE_DEMETER_API_KEY as string | undefined;
  if (!key) {
    throw new Error(
      "VITE_DEMETER_API_KEY is not set. Copy .env.example to .env.local and add your Demeter preprod key.",
    );
  }
  return new BlockfrostProvider(
    `https://${key}.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`,
  );
}

export const ADA = (lovelace: number | bigint): string =>
  (Number(lovelace) / 1_000_000).toFixed(2);

export type View = "guardian" | "child" | "grandma" | "agent";

export const TIERS: Record<Exclude<View, "guardian">, { label: string; tier: 0 | 1 | 2 }> = {
  child: { label: "Child", tier: 0 },
  grandma: { label: "Grandma", tier: 1 },
  agent: { label: "Agent helper", tier: 2 },
};

/** Pocket display names, indexed by datum tier (0 = child, 1 = grandma, 2 = agent). */
export const TIER_NAMES = ["Child", "Elderly parent", "Agent helper"];

/** Named inheritance heir (key hash, shortened) and the on-chain register address. */
export const HEIR_HASH = "64448317…";
export const INHERITANCE_REGISTER =
  "addr_test1wz8ydgr2qtvasu9mesk89wn8gvw0hrzlr0a7yjqrqfuvqngr53au2";

/** Lovelace balance of a pocket UTxO. */
export function pocketBalance(utxo: {
  output: { amount: { unit: string; quantity: string }[] };
}): number {
  return Number(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
}

/** App pages. "landing" is the public entry; the rest need a connected wallet. */
export type Page =
  | "landing"
  | "connect"
  | "welcome"
  | "overview"
  | "pockets"
  | "security"
  | "activity"
  | "settings"
  | "pocket"
  | "send"
  | "approve"
  | "receipt"
  | "create";

/** Dashboard sections shown in the sidebar (desktop) / chips (mobile). */
export type Section = "overview" | "pockets" | "security" | "activity" | "settings";

export const SECTIONS: { id: Section; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "pockets", label: "Pockets" },
  { id: "security", label: "Security" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" },
];

/** Light is the default theme; dark matches the Figma design. Persisted. */
export type Theme = "light" | "dark";

export function initialTheme(): Theme {
  try {
    return window.localStorage.getItem("kinguard-theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    window.localStorage.setItem("kinguard-theme", theme);
  } catch {
    // Private mode: theme just doesn't persist.
  }
}

/** "addr_test1qpx4a4h…" + last 6 chars. Pure, so it is unit-testable. */
export function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 10)}…${address.slice(-6)}`;
}

/** "#7f3a9e2c…4d7e" for a 64-char tx hash. */
export function shortenHash(hash: string): string {
  if (hash.length <= 14) return hash;
  return `#${hash.slice(0, 8)}…${hash.slice(-4)}`;
}
