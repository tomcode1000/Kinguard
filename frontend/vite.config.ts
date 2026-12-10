import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { defineConfig } from "vite";

// MeshJS 2 pulls in Node built-ins (crypto, stream, buffer) that browsers do
// not have; the polyfill plugin supplies browser versions of them.
//
// The off-chain package is linked in as file:../off-chain, so its own
// node_modules would otherwise supply a second copy of Mesh — outside this
// package's node_modules, where the polyfill shims cannot resolve. Alias both
// Mesh packages to this package's copies so there is exactly one of each.
export default defineConfig({
  plugins: [react(), nodePolyfills({ protocolImports: true })],
  resolve: {
    alias: {
      "@meshsdk/core": resolve(__dirname, "node_modules/@meshsdk/core"),
      "@contracts-library/meshjs": resolve(
        __dirname,
        "node_modules/@contracts-library/meshjs",
      ),
    },
  },
  server: { port: 5173 },
});
