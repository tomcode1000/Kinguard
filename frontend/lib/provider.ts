// Family Guardian Wallet - Demeter / Blockfrost provider (preprod)
// Mesh sends no key header, so the key goes in the host.
// This is the Authenticated Endpoint URL from the Demeter console:
// `https://<your-key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`
// Demeter docs: https://demeter.run/docs/blockfrost
// Do not paste the real authenticated URL here. The key comes from .env.local.

import { BlockfrostProvider } from "@meshsdk/core";

export const provider = new BlockfrostProvider(
  `https://${process.env.NEXT_PUBLIC_DEMETER_API_KEY}.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`,
);
