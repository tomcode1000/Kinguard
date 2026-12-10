import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeAddress,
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
  validity,
} from "@meshsdk/core";
import { TxBuilder as MeshTxBuilder } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

/**
 * KinGuard — pocket contract (own Aiken validator
 * `guardian_gate`, see on-chain/validators/guardian.ak), v2.
 *
 * A pocket is one UTxO per person, locked at the guardian_gate address.
 * The family vault is a ContractsLibrary smart_wallet (see ./vault.ts);
 * the vault funds pockets, a pocket is spent through this contract.
 *
 * Caps are in lovelace. Defaults: 50 ADA per tx, 200 ADA per day.
 * Spends over 20 ADA inside a pocket need the guardian to co-sign, or a
 * 2-of-3 vote of the family members in the pocket datum.
 * The fee cap is a validator parameter: 5 ADA (see MAX_FEE below).
 *
 * Day 4 features (all enforced on chain by guardian_gate v2):
 * - Panic freeze: the owner freezes their own pocket; only the guardian
 *   unfreezes.
 * - Scam shield: a payout outside the pocket allowlist needs the
 *   guardian's live signature; an address the guardian adds is pending
 *   until SHIELD_DELAY_MS (24h) has passed.
 * - Curfew: child pockets 07:00-21:00 UTC, agent pockets Mon-Fri UTC,
 *   enforced on chain from the tx validity range.
 * - Growing caps: 10 clean small spends earn a cap raise; the raise is
 *   requested, then applied after CAP_RAISE_DELAY_MS, max 100 ADA/tx.
 * - Family vote: large spends by any 2 of 3 family members.
 */

export const LANGUAGE_VERSION = "V3" as const;
export const PER_TX_CAP = 50_000_000;
export const DAILY_CAP = 200_000_000;
export const WEEKLY_CAP = 500_000_000;
export const LARGE_SPEND_THRESHOLD = 20_000_000;
/** Hard maximum for a raised per-tx cap (100 ADA). */
export const MAX_PER_TX_CAP = 100_000_000;
/** Clean small spends that earn a cap raise. */
export const CLEAN_SPENDS_FOR_RAISE = 10;
/// Preprod Shelley slot clock (Mesh SLOT_CONFIG_NETWORK, verified
/// against the live chain: slot 141246742 == 2026-12-10 19:12:22 UTC):
/// time_ms = SYSTEM_START_MS + slot * 1000, where SYSTEM_START_MS is
/// zeroTime 2022-06-21 00:00:00 UTC minus zeroSlot 86400 seconds. */
export const SYSTEM_START_MS = 1_655_683_200_000;
/** Scam shield: an added address unlocks after 24h. */
export const SHIELD_DELAY_MS = 86_400_000;
/**
 * Cap-raise delay, demo value 10 minutes: the wait is enforced on chain
 * and must be provable inside a hackathon session. Production value is
 * 24h (86_400_000), same as the scam shield.
 */
export const CAP_RAISE_DELAY_MS = 600_000;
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

/** An address the guardian added, with the time it was added (POSIX ms). */
export type PendingRecipient = {
  hash: string;
  addedAt: number;
};

export type PocketDatum = {
  owner: string;
  guardian: string;
  tier: Tier;
  perTxCap: number;
  dailyCap: number;
  spentToday: number;
  frozen: boolean;
  /** Small spends (<= 20 ADA) completed; 10 earn a cap raise. */
  cleanSpends: number;
  /** Recipient payment key hashes payable without extra approval. */
  allowlist: string[];
  /** The 3 family members who may approve large spends 2-of-3. */
  family: string[];
  /** Address the guardian added, unlocking after SHIELD_DELAY_MS. */
  pending: PendingRecipient | null;
  /** When the guardian requested a cap raise (null = none open). */
  capRaiseRequestedAt: number | null;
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

/** PocketDatum as Plutus data: Constr 0 [owner, guardian, tier, caps…, frozen, cleanSpends, allowlist, family, pending, capRaiseRequestedAt]. */
export function pocketDatumToData(d: PocketDatum): Data {
  return mConStr0([
    d.owner,
    d.guardian,
    d.tier,
    d.perTxCap,
    d.dailyCap,
    d.spentToday,
    d.frozen ? mConStr1([]) : mConStr0([]),
    d.cleanSpends,
    d.allowlist,
    d.family,
    d.pending === null
      ? mConStr1([])
      : mConStr0([mConStr0([d.pending.hash, d.pending.addedAt])]),
    d.capRaiseRequestedAt === null
      ? mConStr1([])
      : mConStr0([d.capRaiseRequestedAt]),
  ]);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  list?: PlutusJson[];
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
  if (constrIndex(json) !== 0 || (json.fields ?? []).length !== 12) {
    throw new Error("Pocket datum is not a PocketDatum record");
  }
  const f = json.fields!;
  const pendingJson = f[10]!;
  const pending =
    constrIndex(pendingJson) === 0
      ? {
          hash: pendingJson.fields?.[0]?.fields?.[0]?.bytes ?? "",
          addedAt: intValue(pendingJson.fields?.[0]?.fields?.[1]),
        }
      : null;
  const capRaiseJson = f[11]!;
  return {
    owner: f[0]!.bytes ?? "",
    guardian: f[1]!.bytes ?? "",
    tier: intValue(f[2]) as Tier,
    perTxCap: intValue(f[3]),
    dailyCap: intValue(f[4]),
    spentToday: intValue(f[5]),
    frozen: constrIndex(f[6]) === 1,
    cleanSpends: intValue(f[7]),
    allowlist: (f[8]!.list ?? []).map((x) => x.bytes ?? ""),
    family: (f[9]!.list ?? []).map((x) => x.bytes ?? ""),
    pending,
    capRaiseRequestedAt:
      constrIndex(capRaiseJson) === 0
        ? intValue(capRaiseJson.fields?.[0])
        : null,
  };
}

/** Redeemers for guardian_gate: Spend=0, Freeze=1, Unfreeze=2, Refill=3, PanicFreeze=4, AllowRecipient=5, RequestCapRaise=6, ApplyCapRaise=7. */
export const redeemers = {
  spend: (): Data => mConStr0([]),
  freeze: (): Data => mConStr1([]),
  unfreeze: (): Data => mConStr(2, []),
  refill: (): Data => mConStr(3, []),
  panicFreeze: (): Data => mConStr(4, []),
  allowRecipient: (hash: string): Data => mConStr(5, [hash]),
  requestCapRaise: (): Data => mConStr(6, []),
  applyCapRaise: (newCap: number): Data => mConStr(7, [newCap]),
};

/** The chain's "now": the latest block's time (POSIX ms). */
async function chainTimeMs(provider: GuardianProvider): Promise<number> {
  const block = await provider.get("blocks/latest");
  return Number(block.time) * 1000;
}

/** Hour (0-23) and weekday (0=Sunday .. 6=Saturday) of a POSIX ms time. */
export function hourAndWeekday(timeMs: number): { hour: number; weekday: number } {
  const hour = Math.floor((timeMs % 86_400_000) / 3_600_000);
  const weekday = (Math.floor(timeMs / 86_400_000) + 4) % 7;
  return { hour, weekday };
}

/** Off-chain mirror of the on-chain curfew: child 07:00-21:00 UTC, agent Mon-Fri UTC, elder any time. */
export function withinCurfew(tier: Tier, timeMs: number): boolean {
  const { hour, weekday } = hourAndWeekday(timeMs);
  if (tier === 0) return hour >= 7 && hour < 21;
  if (tier === 1) return true;
  return weekday >= 1 && weekday <= 5;
}

/** Payment key hash of an address, or null when it has none / is not parseable. */
export function payoutKeyHash(address: string): string | null {
  try {
    return deserializeAddress(address).pubKeyHash ?? null;
  } catch {
    return null;
  }
}

/**
 * Pure scam-shield check (mirrors the validator): a payout hash spends
 * normally when it is allowlisted, or when it is the pending recipient
 * and SHIELD_DELAY_MS has passed since it was added.
 */
export function isShieldedPayout(
  datum: PocketDatum,
  hash: string | null,
  nowMs: number,
): boolean {
  return (
    hash !== null &&
    (datum.allowlist.includes(hash) ||
      (datum.pending !== null &&
        datum.pending.hash === hash &&
        nowMs >= datum.pending.addedAt + SHIELD_DELAY_MS))
  );
}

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
        [
          this.settings.policyId,
          this.settings.tokenName,
          maxFee,
          SYSTEM_START_MS,
          SHIELD_DELAY_MS,
          CAP_RAISE_DELAY_MS,
        ],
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
   * spent_today = 0, frozen = false, clean_spends = 0, no pending
   * recipient and no cap-raise request. The allowlist is seeded with the
   * owner and guardian key hashes (plus `trustedRecipients`, e.g. the
   * guardian's own payout address); `family` defaults to [guardian].
   */
  createPocket = async (
    datum: Omit<
      PocketDatum,
      "spentToday" | "frozen" | "cleanSpends" | "pending" | "capRaiseRequestedAt"
    >,
    lovelace: bigint,
    maxFee: number = MAX_FEE,
  ): Promise<BuiltTx> => {
    const full: PocketDatum = {
      ...datum,
      spentToday: 0,
      frozen: false,
      cleanSpends: 0,
      pending: null,
      capRaiseRequestedAt: null,
    };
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
   * continuation pocket keeps the rest, with spent_today advanced and a
   * clean spend earned for small spends. The calling wallet must be the
   * owner (small spend) or the guardian (large spend over 20 ADA) — its
   * signature is the extra signatory the validator checks; a large spend
   * may instead carry 2-of-3 family votes (pass their key hashes as
   * `options.signerHashes` and sign with their wallets).
   *
   * The spend carries a validity range (now → now + 10 min) because the
   * curfew is read from it on chain. A payout outside the allowlist needs
   * the guardian's live signature (scam shield); an added address unlocks
   * after SHIELD_DELAY_MS. `options.bypassPrechecks` skips the TypeScript
   * checks so a raw attempt can be evaluated by the validator itself
   * (used for the on-chain rejection proofs).
   */
  spendPocket = async (
    pocketUtxo: UTxO,
    payoutAddress: string,
    amountLovelace: bigint,
    maxFee: number = MAX_FEE,
    options: {
      validFromMs?: number;
      validUntilMs?: number;
      bypassPrechecks?: boolean;
      signerHashes?: string[];
    } = {},
  ): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    const amount = Number(amountLovelace);
    if (!options.bypassPrechecks) {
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
    }
    const settingsUtxo = await this.settingsUtxoOrThrow();
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    if (amountLovelace >= pocketValue) {
      throw new Error("Pocket must survive the spend (continuation required)");
    }
    const nowMs = options.validFromMs ?? (await chainTimeMs(this.provider));
    const validUntilMs = options.validUntilMs ?? nowMs + 600_000;
    if (!options.bypassPrechecks && !withinCurfew(datum.tier, nowMs)) {
      throw new Error(
        `Spend outside curfew for tier ${datum.tier} at ${new Date(nowMs).toISOString()}`,
      );
    }
    // Scam shield (off-chain mirror): an allowlisted payout, or a pending
    // payout whose delay has passed, spends normally; anything else needs
    // the guardian's live signature.
    const hash = payoutKeyHash(payoutAddress);
    const shieldOk = isShieldedPayout(datum, hash, nowMs);
    const signers = new Set<string>();
    if (options.signerHashes !== undefined) {
      for (const h of options.signerHashes) signers.add(h);
    } else if (amount > LARGE_SPEND_THRESHOLD) {
      signers.add(datum.guardian);
    } else {
      signers.add(datum.owner);
    }
    if (!shieldOk) signers.add(datum.guardian);
    const script = this.guardianScript(maxFee);
    const newDatum: PocketDatum = {
      ...datum,
      spentToday: datum.spentToday + amount,
      cleanSpends:
        amount <= LARGE_SPEND_THRESHOLD ? datum.cleanSpends + 1 : datum.cleanSpends,
    };
    // The validator checks tx.extra_signatories for the signer(s): the
    // owner for small spends, the guardian for spends over the large-spend
    // threshold (or 2-of-3 family votes), plus the guardian for a payout
    // outside the allowlist. Mesh's TxBuilder only writes
    // extra_signatories from `guard` parts, so the spend must carry them.
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemers.spend() },
          label: "pocket",
        }),
        ...[...signers].map((keyHash) => guard.pubKey({ keyHash })),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        validity({ from: nowMs, until: validUntilMs }),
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

  /** Owner-only: freeze your own pocket instantly (panic freeze). */
  panicFreezePocket = async (pocketUtxo: UTxO, maxFee: number = MAX_FEE): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    return this.pocketAdminAction(
      pocketUtxo,
      redeemers.panicFreeze(),
      { frozen: true },
      maxFee,
      datum.owner,
    );
  };

  /**
   * Guardian-only: add a recipient to the pocket. It stays pending until
   * SHIELD_DELAY_MS (24h) has passed, then it spends normally.
   */
  allowRecipientPocket = async (
    pocketUtxo: UTxO,
    recipientHash: string,
    maxFee: number = MAX_FEE,
  ): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    const nowMs = await chainTimeMs(this.provider);
    const script = this.guardianScript(maxFee);
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    const newDatum: PocketDatum = {
      ...datum,
      pending: { hash: recipientHash, addedAt: nowMs },
    };
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemers.allowRecipient(recipientHash) },
          label: "pocket",
        }),
        guard.pubKey({ keyHash: datum.guardian }),
        validity({ from: nowMs, until: nowMs + 600_000 }),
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

  /**
   * Guardian-only: request a cap raise. Needs 10 clean small spends.
   * The request records the time; applying it needs CAP_RAISE_DELAY_MS.
   */
  requestCapRaisePocket = async (pocketUtxo: UTxO, maxFee: number = MAX_FEE): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    if (datum.cleanSpends < CLEAN_SPENDS_FOR_RAISE) {
      throw new Error(
        `Cap raise needs ${CLEAN_SPENDS_FOR_RAISE} clean spends, pocket has ${datum.cleanSpends}`,
      );
    }
    const nowMs = await chainTimeMs(this.provider);
    const script = this.guardianScript(maxFee);
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    const newDatum: PocketDatum = { ...datum, capRaiseRequestedAt: nowMs };
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemers.requestCapRaise() },
          label: "pocket",
        }),
        guard.pubKey({ keyHash: datum.guardian }),
        validity({ from: nowMs, until: nowMs + 600_000 }),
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

  /**
   * Guardian-only: apply a requested cap raise to `newCap` lovelace
   * (at most MAX_PER_TX_CAP). Fails before CAP_RAISE_DELAY_MS has passed
   * since the request; resets clean spends to 0.
   */
  applyCapRaisePocket = async (
    pocketUtxo: UTxO,
    newCap: number,
    maxFee: number = MAX_FEE,
  ): Promise<BuiltTx> => {
    const datum = this.pocketDatumOf(pocketUtxo);
    if (datum.capRaiseRequestedAt === null) {
      throw new Error("No cap-raise request is open for this pocket");
    }
    if (newCap <= datum.perTxCap || newCap > MAX_PER_TX_CAP) {
      throw new Error(
        `New cap ${newCap} must be over ${datum.perTxCap} and at most ${MAX_PER_TX_CAP}`,
      );
    }
    const nowMs = await chainTimeMs(this.provider);
    if (nowMs < datum.capRaiseRequestedAt + CAP_RAISE_DELAY_MS) {
      throw new Error(
        `Cap raise applies after ${new Date(datum.capRaiseRequestedAt + CAP_RAISE_DELAY_MS).toISOString()}`,
      );
    }
    const script = this.guardianScript(maxFee);
    const pocketValue = BigInt(
      pocketUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    const newDatum: PocketDatum = {
      ...datum,
      perTxCap: newCap,
      capRaiseRequestedAt: null,
      cleanSpends: 0,
    };
    return this.builder.build(
      [
        spend.plutus({
          utxo: pocketUtxo,
          script: { code: script.code, version: script.version },
          redeemer: { data: redeemers.applyCapRaise(newCap) },
          label: "pocket",
        }),
        guard.pubKey({ keyHash: datum.guardian }),
        validity({ from: nowMs, until: nowMs + 600_000 }),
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
    signerHash?: string,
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
        // Freeze/Unfreeze are guardian-only (panic freeze is owner-only):
        // the validator checks extra_signatories (see spendPocket above).
        guard.pubKey({ keyHash: signerHash ?? datum.guardian }),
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
