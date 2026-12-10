import {
  type Asset,
  type BuiltTx,
  type IFetcher,
  type ISubmitter,
  type NetworkInput,
  resolveScriptHash,
  type PlutusScript,
  type TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import { TxBuilder as MeshTxBuilder } from "@meshsdk/core";
import {
  assetAllowListScript,
  feeCapScript,
  fullRecipientAllowListScript,
  lovelaceSpendingLimitScript,
  lovelaceSpendingPeriodLimitScript,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  walletCloseParts,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
  walletUpdatePermissionsParts,
  type WalletConfig,
  type WalletDatum,
  type WalletParams,
} from "@contracts-library/meshjs";
import {
  applyParts,
  launchParts,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
  walletConfigToData,
} from "@contracts-library/meshjs";

/**
 * KinGuard — vault contract (ContractsLibrary smart_wallet).
 *
 * The vault holds the family savings. It is a library smart_wallet:
 * one-shot mint creates its NFT, the base M-of-N floor is read from a
 * Settings UTxO holding a WalletConfig { members, threshold }, and every
 * spend must also pass the delegated withdrawal scripts below.
 *
 * Default restrictions (guardian-settable at creation):
 * - lovelace_spending_limit: 500 ADA per vault tx
 * - lovelace_spending_period_limit: 2000 ADA per week
 * - full_recipient_allow_list: pocket addresses + guardian address only
 * - fee_cap: 5 ADA per vault spend
 * - asset_allow_list: ADA only
 *
 * The vault config Settings instance is separate from the pocket-freeze
 * Settings instance (see ./settings.ts, which holds pause_protocol).
 * Changing vault members / threshold is propose + apply, with the
 * apply delay set at launch (use 24h in production; 0 for devnet demos).
 */

// Asset names are hex: "family-vault" in UTF-8 hex.
export const VAULT_TOKEN_NAME = "66616d696c792d7661756c74";
export const VAULT_PER_TX_CAP = 500_000_000;
export const VAULT_WEEKLY_CAP = 2_000_000_000;
export const VAULT_WEEK_INTERVAL_MS = 604_800_000;
// 5 ADA, not 2: same Mesh pre-evaluation fee-estimate reason as the
// pocket MAX_FEE (see guardian.ts) — the tx Mesh sends for evaluation
// prices its fee at ~2.02 ADA from placeholder max execution budgets,
// so a 2 ADA fee cap makes every vault spend fail evaluation even
// though the fee actually paid is ~0.3 ADA.
export const VAULT_FEE_CAP = 5_000_000;
/** Lovelace on a newly minted vault's wallet output. The library's
 * walletMintParts hardcodes 1,500,000, but the wallet datum needs
 * ~1,805,890 min-UTxO on preprod (Day 1 deploy), so mintParts raises it. */
export const VAULT_MIN_UTXO_LOVELACE = 2_000_000;
/** How many of the five delegated spender scripts a vault deploys.
 * All five do not fit in one mint transaction (16,384-byte max); the
 * deployed set is per-tx limit, weekly period limit, recipient
 * allowlist. Fee cap and asset allowlist are omitted (see
 * deployedSpenderScripts); restoring them needs reference scripts. */
export const DEPLOYED_SPENDER_COUNT = 3;

export type VaultProvider = IFetcher & ISubmitter;

export type VaultConfigInput = {
  /** Payment key hashes of the M-of-N members (guardian + family member). */
  members: string[];
  threshold: number;
  /** Key hash of the admin who may update permissions / close the vault. */
  adminKeyHash: string;
  /** Addresses the vault may pay (pocket addresses + guardian address). */
  allowedRecipients: string[];
  applyDelayMs?: number;
};

export type VaultDeployment = {
  seedUtxo: { txHash: string; outputIndex: number };
  /** Settings deployment holding the WalletConfig (members/threshold). */
  configDeployment: {
    seedUtxo: { txHash: string; outputIndex: number };
    authKeyHash: string;
    applyDelay: number;
  };
  walletTokenName: string;
  adminKeyHash: string;
};

export function vaultConfigParams(
  deployment: VaultDeployment,
): SettingsParams {
  const auth = { kind: "key", hash: deployment.configDeployment.authKeyHash } as const;
  return {
    seedUtxo: deployment.configDeployment.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: deployment.configDeployment.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

export function vaultConfigScript(deployment: VaultDeployment) {
  // The REFERENCE settings validator, not the typed fork: the typed fork
  // only accepts values shaped `Constr(0, [_])` (single field), while
  // `WalletConfig` is `Constr(0, [members, threshold])` (two fields).
  // Launching the config under the typed fork fails script evaluation
  // on chain (found on preprod, 2026-12-10). The reference validator's
  // validate_datum accepts any value; the shape is still enforced where
  // it matters — the smart_wallet casts `current` to WalletConfig on
  // every spend, so a malformed config rejects the spend, not the launch.
  return settingsScript(vaultConfigParams(deployment));
}

export class VaultContract {
  private readonly provider: VaultProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;
  private readonly network: NetworkInput;
  readonly deployment: VaultDeployment;
  readonly config: WalletConfig;

  constructor(input: {
    provider: VaultProvider;
    network: NetworkInput;
    wallet: TxWallet;
    deployment: VaultDeployment;
    config: WalletConfig;
  }) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.network = input.network;
    this.deployment = input.deployment;
    this.config = input.config;
    this.builder = new MeshTxBuilder({ network: input.network, provider: input.provider });
  }

  /** The parameterised smart_wallet script for this vault. */
  walletScript(): PlutusScript {
    const params: WalletParams = {
      seedUtxo: {
        txHash: this.deployment.seedUtxo.txHash,
        outputIndex: this.deployment.seedUtxo.outputIndex,
      } as never,
      settingsPolicy: this.configPolicyId(),
      settingsTokenName: SETTINGS_TOKEN_NAME,
      walletTokenName: this.deployment.walletTokenName,
      admin: { kind: "key", hash: this.deployment.adminKeyHash },
    };
    return smartWalletScript(params);
  }

  configPolicyId(): string {
    const script = vaultConfigScript(this.deployment);
    return resolveScriptHash(script.code, script.version);
  }

  vaultAddress(networkId: 0 | 1 = 0): string {
    return smartWalletScriptAddress(this.walletScript(), networkId);
  }

  /**
   * The delegated spender scripts for this vault, parameterised by the
   * vault's own payment credential. The full policy is five scripts, but
   * only the first three are deployed (see deployedSpenderScripts): a
   * mint registering all five builds to 18,379 bytes on preprod, over the
   * 16,384-byte max tx size (seen on the Day 4 inheritance demo mint,
   * 2026-12-10). The last two — fee cap and asset allowlist — are the
   * documented omission; restoring them needs reference-script invocation.
   */
  spenderScripts(allowedRecipients: string[]): PlutusScript[] {
    const wallet = {
      kind: "script",
      hash: this.walletHash(),
    } as const;
    const tokenName = this.deployment.walletTokenName;
    return [
      lovelaceSpendingLimitScript({ wallet, walletTokenName: tokenName, bound: VAULT_PER_TX_CAP }),
      lovelaceSpendingPeriodLimitScript({
        wallet,
        walletTokenName: tokenName,
        interval: VAULT_WEEK_INTERVAL_MS,
        maxSpend: VAULT_WEEKLY_CAP,
      }),
      fullRecipientAllowListScript({ wallet, walletTokenName: tokenName, allowed: allowedRecipients }),
      feeCapScript({ wallet, walletTokenName: tokenName, maxFee: VAULT_FEE_CAP }),
      assetAllowListScript({ wallet, walletTokenName: tokenName, allowed: [["", []]] }),
    ];
  }

  /**
   * The spender scripts actually deployed on a vault: per-tx limit,
   * weekly period limit, recipient allowlist. The fee-cap and asset
   * allowlist scripts are omitted because a mint registering all five
   * exceeds the 16,384-byte max tx size (18,379 bytes on preprod).
   */
  deployedSpenderScripts(allowedRecipients: string[]): PlutusScript[] {
    return this.spenderScripts(allowedRecipients).slice(0, DEPLOYED_SPENDER_COUNT);
  }

  walletHash(): string {
    const script = this.walletScript();
    return resolveScriptHash(script.code, script.version);
  }

  /** Initial wallet datum for a given script set: the period-limit script
   * (index 1) carries state, the rest store the canonical marker 0. */
  datumForScripts(scripts: PlutusScript[]): WalletDatum {
    return {
      spenders: scripts.map((s, i) => ({
        scriptHash: resolveScriptHash(s.code, s.version),
        data: i === 1 ? spendingPeriodStateToData({ period: 0, accSpend: 0 }) : 0,
      })),
      depositors: [],
    };
  }

  /** Initial wallet datum: the spender scripts above, no depositors. */
  walletDatum(allowedRecipients: string[]): WalletDatum {
    return this.datumForScripts(this.spenderScripts(allowedRecipients));
  }

  /** Build the mint (create vault) transaction parts. */
  mintParts(
    seedUtxo: UTxO,
    allowedRecipients: string[],
    networkId: 0 | 1 = 0,
  ): ReturnType<typeof walletMintParts> {
    const script = this.walletScript();
    // Only the deployed three scripts are registered and carried in the
    // datum: registering all five exceeds the max tx size (see
    // deployedSpenderScripts). The production vault was minted the same
    // way on Day 1; its on-chain datum holds three spenders.
    const scripts = this.deployedSpenderScripts(allowedRecipients);
    const parts = walletMintParts({
      script,
      walletTokenName: this.deployment.walletTokenName,
      seedUtxo,
      datum: this.datumForScripts(scripts),
      admin: { kind: "key", hash: this.deployment.adminKeyHash },
      registerScripts: scripts,
      networkId,
    });
    // The library hardcodes the wallet output at 1,500,000 lovelace with
    // no override, but the 3-script wallet datum needs ~1,805,890
    // min-UTxO on preprod (found on the Day 1 deploy), so a mint built
    // from these parts fails the min-coin check. Raise the wallet output
    // to VAULT_MIN_UTXO_LOVELACE; the parts are frozen, so rebuild the
    // output part instead of mutating it.
    const bump = (entry: unknown): unknown => {
      if (Array.isArray(entry)) return entry.map(bump);
      const p = entry as {
        kind?: string;
        output?: { amount?: { coin?: string } };
      };
      if (p?.kind === "output" && p.output?.amount) {
        return {
          ...p,
          output: {
            ...p.output,
            amount: {
              ...p.output.amount,
              coin: String(VAULT_MIN_UTXO_LOVELACE),
            },
          },
        };
      }
      return entry;
    };
    return parts.map(bump) as ReturnType<typeof walletMintParts>;
  }

  /** Build a vault spend (e.g. fund a pocket) — returns parts, not a tx. */
  spendParts(input: {
    walletUtxo: UTxO;
    settingsUtxo: UTxO;
    datum: WalletDatum;
    payoutAddress: string;
    payoutAmount: Asset[];
    changeAmount: Asset[];
    signers: string[];
    spenderScripts: PlutusScript[];
    validFrom?: number;
    validUntil?: number;
  }): ReturnType<typeof walletSpendParts> {
    return walletSpendParts({
      script: this.walletScript(),
      walletUtxo: input.walletUtxo,
      settingsUtxo: input.settingsUtxo,
      datum: input.datum,
      payoutAddress: input.payoutAddress,
      payoutAmount: input.payoutAmount,
      changeAmount: input.changeAmount,
      signers: input.signers,
      spenderScripts: input.spenderScripts,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
    });
  }

  depositParts(input: {
    walletUtxo: UTxO;
    datum: WalletDatum;
    deposit: Asset[];
  }): ReturnType<typeof walletDepositParts> {
    return walletDepositParts({
      script: this.walletScript(),
      walletUtxo: input.walletUtxo,
      datum: input.datum,
      deposit: input.deposit,
      depositorScripts: [],
    });
  }

  updatePermissionsParts(input: {
    walletUtxo: UTxO;
    newDatum: WalletDatum;
    registerScripts?: PlutusScript[];
    deregisterScripts?: PlutusScript[];
    topUpLovelace?: bigint;
  }): ReturnType<typeof walletUpdatePermissionsParts> {
    return walletUpdatePermissionsParts({
      script: this.walletScript(),
      walletUtxo: input.walletUtxo,
      newDatum: input.newDatum,
      admin: { kind: "key", hash: this.deployment.adminKeyHash },
      registerScripts: input.registerScripts,
      deregisterScripts: input.deregisterScripts,
      topUpLovelace: input.topUpLovelace,
    });
  }

  closeParts(input: {
    walletUtxo: UTxO;
    deregisterScripts?: PlutusScript[];
  }): ReturnType<typeof walletCloseParts> {
    return walletCloseParts({
      script: this.walletScript(),
      walletTokenName: this.deployment.walletTokenName,
      walletUtxo: input.walletUtxo,
      admin: { kind: "key", hash: this.deployment.adminKeyHash },
      deregisterScripts: input.deregisterScripts,
    });
  }

  /** Build a full spend transaction (parts + TxBuilder). */
  buildSpend = async (
    input: Parameters<VaultContract["spendParts"]>[0],
  ): Promise<BuiltTx> => {
    return this.builder.build(this.spendParts(input), { payer: this.wallet });
  };
}

/** Launch the vault's WalletConfig Settings instance (propose/apply). */
export function vaultConfigDatum(config: WalletConfig): SettingsDatum {
  return {
    current: walletConfigToData(config),
    next: null,
    nextApply: null,
  };
}

export function vaultConfigAddress(deployment: VaultDeployment, networkId: number): string {
  return settingsScriptAddress(vaultConfigScript(deployment), networkId);
}

export { applyParts, launchParts, proposeParts };
