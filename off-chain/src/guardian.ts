import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeDatum,
  guard,
  type IFetcher,
  type ISubmitter,
  mConStr,
  mConStr0,
  mConStr1,
  type NetworkInput,
  output,
  referenceInput,
  resolveScriptHash,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import { TxBuilder as MeshTxBuilder } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

/**
 * KinGuard — pocket contract (own Aiken validator
 * `guardian_gate`, see on-chain/validators/guardian.ak).
 *
 * A pocket is one UTxO per person, locked at the guardian_gate address.
 * The family vault is a ContractsLibrary smart_wallet (see ./vault.ts);
 * the vault funds pockets, a pocket is spent through this contract.
 *
 * Caps are in lovelace. Defaults: 50 ADA per tx, 200 ADA per day.
 * Spends over 20 ADA inside a pocket need the guardian to co-sign.
 * The fee cap is a validator parameter: 2 ADA.
 */

export const LANGUAGE_VERSION = "V3" as const;
export const PER_TX_CAP = 50_000_000;
export const DAILY_CAP = 200_000_000;
export const WEEKLY_CAP = 500_000_000;
export const LARGE_SPEND_THRESHOLD = 20_000_000;
/**
 * The fee cap the pocket validator enforces (a validator parameter, so it
 * is part of the pocket script address). 5 ADA, not 2: Mesh builds the tx
 * for evaluation with placeholder max execution budgets (17.5M mem /
 * 10B steps), which prices the fee at ~2.02 ADA before evaluation can
 * lower it to the real ~0.3 ADA. A 2 ADA cap therefore makes every spend
 * fail evaluation on a real chain (found on preprod, 2026-12-10) even
 * though the fee actually paid is far below the cap. The cap still
 * bounds runaway fees; it must simply exceed Mesh's pre-evaluation
 * estimate. The Aiken boundary tests still use a 2 ADA cap as a
 * parameter, so the validator logic itself is unchanged.
 */
export const MAX_FEE = 5_000_000;

/** Pocket owner tier: 0 = child, 1 = elderly parent, 2 = agent helper. */
export type Tier = 0 | 1 | 2;

export type PocketDatum = {
  owner: string;
  guardian: string;
  tier: Tier;
  perTxCap: number;
  dailyCap: number;
  spentToday: number;
  frozen: boolean;
};

export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

export function getGuardianValidator(blueprint: Blueprint): string {
  return findValidator(blueprint, "guardian_gate.spend");
}

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function getBundledValidator(): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain " +
        "component (its `just build` writes ../blueprint/plutus.json), " +
        "then run the off-chain `just build`.",
    );
  }
  return getGuardianValidator(bundledBlueprint);
}

/** PocketDatum as Plutus data: Constr 0 [owner, guardian, tier, caps…, frozen]. */
export function pocketDatumToData(d: PocketDatum): Data {
  return mConStr0([
    d.owner,
    d.guardian,
    d.tier,
    d.perTxCap,
    d.dailyCap,
    d.spentToday,
    d.frozen ? mConStr1([]) : mConStr0([]),
  ]);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

function intValue(value: PlutusJson | undefined): number {
  return Number(value?.int ?? 0);
}

/** Decode a pocket UTxO's inline datum back to a PocketDatum. */
export function decodePocketDatum(datumCbor: string): PocketDatum {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  if (constrIndex(json) !== 0 || (json.fields ?? []).length !== 7) {
    throw new Error("Pocket datum is not a PocketDatum record");
  }
  const f = json.fields!;
  return {
    owner: f[0]!.bytes ?? "",
    guardian: f[1]!.bytes ?? "",
    tier: intValue(f[2]) as Tier,
    perTxCap: intValue(f[3]),
    dailyCap: intValue(f[4]),
    spentToday: intValue(f[5]),
    frozen: constrIndex(f[6]) === 1,
  };
}

/** Redeemers for guardian_gate: Spend=0, Freeze=1, Unfreeze=2, Refill=3. */
export const redeemers = {
  spend: (): Data => mConStr0([]),
  freeze: (): Data => mConStr1([]),
  unfreeze: (): Data => mConStr(2, []),
  refill: (): Data => mConStr(3, []),
};

export type GuardianProvider = IFetcher & ISubmitter;

export type GuardianContractInput = {
  provider: GuardianProvider;
  network: NetworkInput;
  wallet: TxWallet;
  /** The Settings instance whose pause_protocol is the global freeze. */
  settings: SettingsRef;
};

export class GuardianContract {
  private readonly provider: GuardianProvider;
  private readonly wallet: TxWallet;
  private readonly settings: SettingsRef;
  private readonly builder: TxBuilder;
  private readonly guardianCode: string;

  constructor(input: GuardianContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.builder = new MeshTxBuilder({ network: input.network, provider: input.provider });
    this.guardianCode = getBundledValidator();
  }

  /** Parameterised guardian_gate script for this Settings instance. */
  guardianScript(maxFee: number = MAX_FEE): { code: string; version: "V3" } {
    return {
      code: applyParamsToScript(
        this.guardianCode,
        [this.settings.policyId, this.settings.tokenName, maxFee],
        "Mesh",
      ),
      version: LANGUAGE_VERSION,
    };
  }

  pocketAddress(maxFee: number = MAX_FEE): string {
    const script = this.guardianScript(maxFee);
    return this.builder.scriptAddress({ code: script.code, version: script.version });
  }

  /** Find the Settings UTxO (reference input for every pocket spend). */
  async findSettingsUtxo(): Promise<UTxO | undefined> {
    const utxos = await this.provider.fetchAddressUTxOs(
      this.settings.address,
      this.settings.policyId + this.settings.tokenName,
    );
    return utxos.find((u) => u.output.plutusData !== undefined);
  }

  /** The pocket UTxOs at the pocket address. */
  async findPocketUtxos(maxFee: number = MAX_FEE): Promise<UTxO[]> {
    return this.provider.fetchAddressUTxOs(this.pocketAddress(maxFee));
  }

  /** Decode the datum of a pocket UTxO. */
  pocketDatumOf(utxo: UTxO): PocketDatum {
    if (utxo.output.plutusData === undefined) {
      throw new Error("Pocket UTxO has no inline datum");
    }
    return decodePocketDatum(utxo.output.plutusData);
  }

  /**
   * Lock `lovelace` at the pocket address for one person. Returns the
   * built, UNSIGNED transaction. The pocket datum starts with
   * spent_today = 0, frozen = false.
   */
  createPocket = async (
    datum: Omit<PocketDatum, "spentToday" | "frozen">,
    lovelace: bigint,
    maxFee: number = MAX_FEE,
  ): Promise<BuiltTx> => {
    const full: PocketDatum = { ...datum, spentToday: 0, frozen: false };
    return this.builder.build(
      [
        output({
          address: this.pocketAddress(maxFee),
          value: { lovelace },
          datum: { type: "inline", data: pocketDatumToData(full) },
          label: "pocket",
        }),
      ],
      { payer: this.wallet },
    );
  };

  private async settingsUtxoOrThrow(): Promise<UTxO> {
    const utxo = await this.findSettingsUtxo();
    if (utxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }
    return utxo;
  }

  /**
   * Spend `amountLovelace` from a pocket to `payoutAddress`. Enforces the
   * caps in TypeScript first (the validator enforces them on-chain too):
   * amount <= per-tx cap, spent_today + amount <= daily cap. The
   * continuation pocket keeps the rest, with spent_today advanced.
   * The calling wallet must be the owner (small spend) or the guardian
   * (large spend over 20 ADA) — its signature is the extra signatory the
   * validator checks.
   */
  spendPocket = async (
    pocketUtxo: UTxO,
    payoutAddress: string,
    amountLovelace: bigint,
    maxFee: number = MAX_FEE,
  ): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    const amount = Number(amountLovelace);
    if (amount <= 0) throw new Error("Spend amount must be positive");
    if (amount > datum.perTxCap) {
      throw new Error(
        `Spend ${amount} lovelace exceeds the per-tx cap ${datum.perTxCap}`,
      );
    }
    if (datum.spentToday + amount > datum.dailyCap) {
      throw new Error(
        `Spend ${amount} lovelace exceeds the daily cap ${datum.dailyCap}`,
      );
    }
    if (datum.frozen) throw new Error("Pocket is frozen");
    const settingsUtxo = await this.settingsUtxoOrThrow();
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    if (amountLovelace >= pocketValue) {
      throw new Error("Pocket must survive the spend (continuation required)");
    }
    const script = this.guardianScript(maxFee);
    const newDatum: PocketDatum = { ...datum, spentToday: datum.spentToday + amount };
    // The validator checks tx.extra_signatories for the signer: the owner
    // for small spends, the guardian for spends over the large-spend
    // threshold. Mesh's TxBuilder only writes extra_signatories from
    // `guard` parts, so the spend must carry one — without it the script
    // always fails on chain (found by the first preprod spend attempt,
    // 2026-12-10: evaluation failed with no required signers in the tx).
    const signer = amount > LARGE_SPEND_THRESHOLD ? datum.guardian : datum.owner;
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemers.spend() },
          label: "pocket",
        }),
        guard.pubKey({ keyHash: signer }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        output({
          address: payoutAddress,
          value: { lovelace: amountLovelace },
          label: "payout",
        }),
        output({
          label: "pocket",
          address: pocketUtxo.output.address,
          value: { lovelace: pocketValue - amountLovelace },
          datum: { type: "inline", data: pocketDatumToData(newDatum) },
        }),
      ],
      { payer: this.wallet },
    );
  };

  /** Guardian-only: freeze a pocket instantly (no Settings delay). */
  freezePocket = async (pocketUtxo: UTxO, maxFee: number = MAX_FEE): Promise<BuiltTx> => {
    return this.pocketAdminAction(pocketUtxo, redeemers.freeze(), { frozen: true }, maxFee);
  };

  /** Guardian-only: unfreeze a pocket. */
  unfreezePocket = async (pocketUtxo: UTxO, maxFee: number = MAX_FEE): Promise<BuiltTx> => {
    return this.pocketAdminAction(pocketUtxo, redeemers.unfreeze(), { frozen: false }, maxFee);
  };

  /**
   * Guardian-only: top a pocket up by `topUpLovelace`. The datum is
   * unchanged. The top-up is paid by the calling (guardian) wallet.
   */
  refillPocket = async (
    pocketUtxo: UTxO,
    topUpLovelace: bigint,
    maxFee: number = MAX_FEE,
  ): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    const script = this.guardianScript(maxFee);
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemers.refill() },
          label: "pocket",
        }),
        // Refill is guardian-only: the validator checks extra_signatories.
        guard.pubKey({ keyHash: datum.guardian }),
        output({
          label: "pocket",
          address: pocketUtxo.output.address,
          value: { lovelace: pocketValue + topUpLovelace },
          datum: { type: "inline", data: pocketDatumToData(datum) },
        }),
      ],
      { payer: this.wallet },
    );
  };

  private pocketAdminAction = async (
    pocketUtxo: UTxO,
    redeemer: Data,
    datumPatch: Partial<PocketDatum>,
    maxFee: number,
  ): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    const script = this.guardianScript(maxFee);
    const newDatum: PocketDatum = { ...datum, ...datumPatch };
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemer },
          label: "pocket",
        }),
        // Freeze/Unfreeze are guardian-only: the validator checks
        // extra_signatories (see spendPocket above).
        guard.pubKey({ keyHash: datum.guardian }),
        output({
          label: "pocket",
          address: pocketUtxo.output.address,
          value: { lovelace: pocketValue },
          datum: { type: "inline", data: pocketDatumToData(newDatum) },
        }),
      ],
      { payer: this.wallet },
    );
  };
}
