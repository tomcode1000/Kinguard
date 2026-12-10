import { deserializeAddress } from "@meshsdk/core";

import {
  createGuardianContractFromEnv,
  createWalletFromEnv,
  DEPLOYMENT_FILE,
  type GuardianEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import {
  getBundledValidator,
  hasBundledBlueprint,
  type PocketDatum,
  type Tier,
} from "./guardian.js";
import { launchSettings, ProtocolSettings } from "./settings.js";

// Runnable entry point for `just dev` / `npm start` and the Settings and pocket
// commands. It submits real transactions when the blueprint is bundled and the
// required environment variables are present, and degrades to guidance
// otherwise. The blueprint is bundled from ../blueprint/plutus.json before this
// runs (the npm "pre" hooks call scripts/bundle-blueprint.mjs).
//
//   npm start                                       # status
//   npx tsx src/cli.ts settings-init [delayMs]       # launch the Settings instance
//   npx tsx src/cli.ts pause | unpause               # global freeze via Settings
//   npx tsx src/cli.ts pocket-create <tier> <ownerKeyHash> <lovelace>
//   npx tsx src/cli.ts pocket-spend <pocketTxHash> <payoutAddress> <lovelace>
//   npx tsx src/cli.ts pocket-freeze <pocketTxHash>  # guardian, instant
//   npx tsx src/cli.ts pocket-unfreeze <pocketTxHash>
//   npx tsx src/cli.ts pocket-refill <pocketTxHash> <lovelace>
//
// Tiers: 0 = child, 1 = elderly parent, 2 = agent helper.

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log(
      "Build the on-chain component first:  just -f ../on-chain/Justfile build",
    );
    return;
  }

  console.log("Bundled on-chain blueprint:");
  console.log(`  guardian_gate (spend): ${getBundledValidator().length} hex chars`);
  console.log("");

  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const deployment = loadDeployment();
  if (deployment === null) {
    console.log("Environment ready. No Settings instance yet; launch one with:");
    console.log("  npx tsx src/cli.ts settings-init");
    return;
  }
  const { settings } = await createGuardianContractFromEnv({ env: env.env, deployment });
  try {
    const state = await settings.read();
    console.log(`Settings: pause_protocol = ${state.paused}`);
    if (state.pending !== null) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(`  pending: pause_protocol = ${state.pending.paused} (apply after ${at})`);
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

function requireEnv(): GuardianEnv {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See .env.example.",
    );
  }
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init",
    );
  }
  return createGuardianContractFromEnv({ env, deployment });
}

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);

  // On a local devnet, top the wallet up from the faucet so a fresh wallet has
  // funds + collateral. Amount is in ADA. No-op (and not needed) on Blockfrost.
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    applyDelay,
  });
  await built.sign();
  await built.submit();
  const txHash = built.txHash;
  await waitForTx(provider, txHash, address);
  saveDeployment(deployment);

  console.log("Settings launched with pause_protocol = false.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to ${DEPLOYMENT_FILE}; pockets are bound to it.`);
}

async function setPaused(paused: boolean): Promise<void> {
  const { settings, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();

  // The settings validator rejects a proposal that doesn't change the value.
  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    await proposal.built.submit();
    const proposeTx = proposal.built.txHash;
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposeTx}`);
    await waitForTx(provider, proposeTx, address);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it…`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  const applyTx = apply.txHash;
  await waitForTx(provider, applyTx, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${applyTx}`);
}

function parseTier(raw: string): Tier {
  const n = Number(raw);
  if (n !== 0 && n !== 1 && n !== 2) {
    throw new Error("tier must be 0 (child), 1 (elderly parent) or 2 (agent helper)");
  }
  return n as Tier;
}

async function pocketCreate(tierRaw: string, ownerKeyHash: string, lovelaceRaw: string): Promise<void> {
  const { contract, wallet, provider } = await connect();
  const address = await wallet.getChangeAddress();
  const topped = await topupOnDevnet(provider, address, "10000");
  if (topped) console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);

  const guardianKeyHash = deserializeAddress(address).pubKeyHash;
  const datum: Omit<
    PocketDatum,
    "spentToday" | "frozen" | "cleanSpends" | "pending" | "capRaiseRequestedAt"
  > = {
    owner: ownerKeyHash,
    guardian: guardianKeyHash,
    tier: parseTier(tierRaw),
    perTxCap: 50_000_000,
    dailyCap: 200_000_000,
    allowlist: [ownerKeyHash, guardianKeyHash],
    family: [guardianKeyHash],
  };
  const built = await contract.createPocket(datum, BigInt(lovelaceRaw));
  await built.sign();
  await built.submit();
  const txHash = built.txHash;
  await waitForTx(provider, txHash, address);

  console.log(`Pocket created (tier ${datum.tier}, ${lovelaceRaw} lovelace).`);
  console.log(`  tx: ${txHash}`);
  console.log("Spend from it with:");
  console.log(`  npx tsx src/cli.ts pocket-spend ${txHash} <payoutAddress> <lovelace>`);
}

async function findPocketUtxo(
  contract: Awaited<ReturnType<typeof connect>>["contract"],
  txHash: string,
) {
  const utxos = await contract.findPocketUtxos();
  const utxo = utxos.find((u) => u.input.txHash === txHash);
  if (utxo === undefined) {
    throw new Error(`No pocket UTxO found for tx ${txHash}.`);
  }
  return utxo;
}

async function pocketSpend(txHash: string, payoutAddress: string, lovelaceRaw: string): Promise<void> {
  const { contract, provider, wallet } = await connect();
  const utxo = await findPocketUtxo(contract, txHash);
  const built = await contract.spendPocket(utxo, payoutAddress, BigInt(lovelaceRaw));
  await built.sign();
  await built.submit();
  const hash = built.txHash;
  await waitForTx(provider, hash, await wallet.getChangeAddress());
  console.log(`Pocket spent ${lovelaceRaw} lovelace to ${payoutAddress}.`);
  console.log(`  tx: ${hash}`);
}

async function pocketAdmin(action: "freeze" | "unfreeze" | "refill" | "panic-freeze", txHash: string, lovelaceRaw?: string): Promise<void> {
  const { contract, provider, wallet } = await connect();
  const utxo = await findPocketUtxo(contract, txHash);
  let built;
  if (action === "freeze") built = await contract.freezePocket(utxo);
  else if (action === "unfreeze") built = await contract.unfreezePocket(utxo);
  else if (action === "panic-freeze") built = await contract.panicFreezePocket(utxo);
  else built = await contract.refillPocket(utxo, BigInt(lovelaceRaw ?? ""));
  await built.sign();
  await built.submit();
  const hash = built.txHash;
  await waitForTx(provider, hash, await wallet.getChangeAddress());
  console.log(`Pocket ${action}: ${hash}`);
}

async function pocketAllow(txHash: string, recipientHash: string): Promise<void> {
  const { contract, provider, wallet } = await connect();
  const utxo = await findPocketUtxo(contract, txHash);
  const built = await contract.allowRecipientPocket(utxo, recipientHash);
  await built.sign();
  await built.submit();
  const hash = built.txHash;
  await waitForTx(provider, hash, await wallet.getChangeAddress());
  console.log(`Pocket allow-recipient ${recipientHash}: ${hash}`);
}

async function pocketCap(action: "request" | "apply", txHash: string, capRaw?: string): Promise<void> {
  const { contract, provider, wallet } = await connect();
  const utxo = await findPocketUtxo(contract, txHash);
  const built =
    action === "request"
      ? await contract.requestCapRaisePocket(utxo)
      : await contract.applyCapRaisePocket(utxo, Number(capRaw));
  await built.sign();
  await built.submit();
  const hash = built.txHash;
  await waitForTx(provider, hash, await wallet.getChangeAddress());
  console.log(`Pocket cap-${action}: ${hash}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) {
        throw new Error("usage: settings-init [applyDelayMs]");
      }
      await settingsInit(delay);
      break;
    }
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "pocket-create":
      if (args.length < 3) {
        throw new Error("usage: pocket-create <tier 0|1|2> <ownerKeyHash> <lovelace>");
      }
      await pocketCreate(args[0]!, args[1]!, args[2]!);
      break;
    case "pocket-spend":
      if (args.length < 3) {
        throw new Error("usage: pocket-spend <pocketTxHash> <payoutAddress> <lovelace>");
      }
      await pocketSpend(args[0]!, args[1]!, args[2]!);
      break;
    case "pocket-freeze":
      if (args.length < 1) throw new Error("usage: pocket-freeze <pocketTxHash>");
      await pocketAdmin("freeze", args[0]!);
      break;
    case "pocket-panic-freeze":
      if (args.length < 1) throw new Error("usage: pocket-panic-freeze <pocketTxHash>");
      await pocketAdmin("panic-freeze", args[0]!);
      break;
    case "pocket-unfreeze":
      if (args.length < 1) throw new Error("usage: pocket-unfreeze <pocketTxHash>");
      await pocketAdmin("unfreeze", args[0]!);
      break;
    case "pocket-refill":
      if (args.length < 2) throw new Error("usage: pocket-refill <pocketTxHash> <lovelace>");
      await pocketAdmin("refill", args[0]!, args[1]!);
      break;
    case "pocket-allow":
      if (args.length < 2) throw new Error("usage: pocket-allow <pocketTxHash> <recipientKeyHash>");
      await pocketAllow(args[0]!, args[1]!);
      break;
    case "pocket-cap-request":
      if (args.length < 1) throw new Error("usage: pocket-cap-request <pocketTxHash>");
      await pocketCap("request", args[0]!);
      break;
    case "pocket-cap-apply":
      if (args.length < 2) throw new Error("usage: pocket-cap-apply <pocketTxHash> <newCapLovelace>");
      await pocketCap("apply", args[0]!, args[1]!);
      break;
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Use: status | settings-init | pause | unpause | pocket-create | pocket-spend | pocket-freeze | pocket-panic-freeze | pocket-unfreeze | pocket-refill | pocket-allow | pocket-cap-request | pocket-cap-apply",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
