import { deserializeAddress } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./guardian.js";
import {
  createGuardianContractFromEnv,
  createWalletFromEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
} from "./node.js";
import { launchSettings } from "./settings.js";

// Devnet end-to-end: Settings launch, pocket create, spend, freeze, refill,
// and the paused-protocol attack (spend while paused must fail on chain).
// Runs only when a local devnet is up (INDEXER_URL in ../.env) and the
// blueprint is bundled; otherwise the whole suite is skipped.
const envResult = loadEnv();
const devnet =
  envResult.ok &&
  envResult.env.provider.kind === "yaci" &&
  hasBundledBlueprint();

describe.runIf(devnet)("Guardian pocket on devnet", () => {
  it("creates a pocket, spends within caps, freezes and refills", async () => {
    const env = envResult.ok ? envResult.env : null!;
    const { wallet, provider } = await createWalletFromEnv(env);
    const address = await wallet.getChangeAddress();
    await topupOnDevnet(provider, address, "10000");

    let deployment = loadDeployment();
    if (deployment === null) {
      const launched = await launchSettings({
        provider,
        wallet,
        network: await resolveNetwork(env, provider),
        applyDelay: 0,
      });
      await launched.built.sign();
      await launched.built.submit();
      await waitForTx(provider, launched.built.txHash, address);
      deployment = launched.deployment;
      saveDeployment(deployment);
    }

    const { contract, settings } = await createGuardianContractFromEnv({ env, deployment });
    const keyHash = deserializeAddress(address).pubKeyHash;

    // Child pocket: 100 ADA locked, owner = guardian wallet (solo demo).
    // Allowlist seeded with the owner/guardian key hash, so the spend
    // below (to the wallet itself) is a normal allowlisted spend.
    const created = await contract.createPocket(
      {
        owner: keyHash,
        guardian: keyHash,
        tier: 0,
        perTxCap: 50_000_000,
        dailyCap: 200_000_000,
        allowlist: [keyHash],
        family: [keyHash],
      },
      100_000_000n,
    );
    await created.sign();
    await created.submit();
    await waitForTx(provider, created.txHash, contract.pocketAddress());
    const createTx = created.txHash;

    const pockets = await contract.findPocketUtxos();
    const pocket = pockets.find((u) => u.input.txHash === createTx);
    expect(pocket).toBeDefined();

    // Success: child spends 10 ADA to an allowlisted shop (the wallet itself).
    const spend = await contract.spendPocket(pocket!, address, 10_000_000n);
    await spend.sign();
    await spend.submit();
    await waitForTx(provider, spend.txHash, address);

    // Attack: 500 ADA over the per-tx cap — rejected before building.
    const afterSpend = (await contract.findPocketUtxos()).find(
      (u) => u.input.txHash === spend.txHash,
    );
    expect(afterSpend).toBeDefined();
    await expect(
      contract.spendPocket(afterSpend!, address, 500_000_000n),
    ).rejects.toThrow(/per-tx cap/);

    // Guardian freezes the pocket; a spend is refused while frozen.
    const freeze = await contract.freezePocket(afterSpend!);
    await freeze.sign();
    await freeze.submit();
    await waitForTx(provider, freeze.txHash, contract.pocketAddress());
    const frozen = (await contract.findPocketUtxos()).find(
      (u) => u.input.txHash === freeze.txHash,
    );
    expect(frozen).toBeDefined();
    await expect(
      contract.spendPocket(frozen!, address, 10_000_000n),
    ).rejects.toThrow(/frozen/);

    // Unfreeze, then refill by 50 ADA.
    const unfreeze = await contract.unfreezePocket(frozen!);
    await unfreeze.sign();
    await unfreeze.submit();
    await waitForTx(provider, unfreeze.txHash, contract.pocketAddress());
    const unfrozen = (await contract.findPocketUtxos()).find(
      (u) => u.input.txHash === unfreeze.txHash,
    );
    expect(unfrozen).toBeDefined();
    const refill = await contract.refillPocket(unfrozen!, 50_000_000n);
    await refill.sign();
    await refill.submit();
    await waitForTx(provider, refill.txHash, contract.pocketAddress());

    // Attack: pause the protocol globally; a pocket spend must fail on chain.
    const state = await settings.read();
    expect(state.paused).toBe(false);
    const proposal = await settings.proposePaused(true);
    await proposal.built.sign();
    await proposal.built.submit();
    await waitForTx(provider, proposal.built.txHash, address);
    const apply = await settings.apply();
    await apply.sign();
    await apply.submit();
    await waitForTx(provider, apply.txHash, address);
    const refilled = (await contract.findPocketUtxos()).find(
      (u) => u.input.txHash === refill.txHash,
    );
    expect(refilled).toBeDefined();
    const pausedSpend = await contract.spendPocket(refilled!, address, 10_000_000n);
    await pausedSpend.sign();
    await expect(pausedSpend.submit()).rejects.toThrow();
    // Restore: unpause for the next run.
    const unpauseProposal = await settings.proposePaused(false);
    await unpauseProposal.built.sign();
    await unpauseProposal.built.submit();
    await waitForTx(provider, unpauseProposal.built.txHash, address);
    const unpauseApply = await settings.apply();
    await unpauseApply.sign();
    await unpauseApply.submit();
    await waitForTx(provider, unpauseApply.txHash, address);
    expect((await settings.read()).paused).toBe(false);
  }, 300_000);
});
