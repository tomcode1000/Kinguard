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
