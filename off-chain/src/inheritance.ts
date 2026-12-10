import {
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  type IFetcher,
  mConStr0,
  type NetworkInput,
  networkConfig,
  resolveScriptHash,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  applyParts,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
} from "@contracts-library/meshjs";

import { chainTime, PROPOSE_TTL_MS } from "./settings.js";
import type { GuardianProvider, SettingsRef } from "./guardian.js";

/**
 * KinGuard — inheritance register.
 *
 * A second Settings instance (the ContractsLibrary reference validator,
 * which accepts any value) that names the vault's heir and records when
 * the guardian was last seen alive. It is the on-chain record the family
 * reads to decide whether a claim is due — it does NOT by itself move
 * the vault. The claim itself is a proposal on the vault-config Settings
 * instance (see ./vault.ts): propose { members: [heir], threshold: 1 },
 * wait out the config's apply delay, apply. During the wait any proposal
 * overwrites the pending one (the library's validate_propose does not
 * require next == None), so a veto proposes a config that keeps the
 * guardian in control with another family member added — proposing the
 * exact current config would fail validate_propose's `next_data !=
 * current` check (contracts_library/settings/spend.ak).
 *
 * Timers (production): the guardian is inactive after INACTIVITY_MS
 * (90 days) without a heartbeat; the claim then waits WAIT_MS (30 days)
 * — the vault config's apply delay — before it can be applied.
 * Demo timers: the demo vault config is launched with applyDelay
 * INHERITANCE_DEMO_APPLY_DELAY_MS (10 minutes) so the wait is provable
 * inside a session, and the register is seeded with a lastSeen 91 days
 * in the past to simulate a guardian who went quiet (a real heartbeat
 * always writes the current time; the backdate is the simulation step
 * and is labelled as such in the run file).
 *
 * Honest limit: the library's Settings auth is a single key, so the
 * claim proposal is signed by the config admin key (the guardian's key,
 * held by the demo) — the heir cannot propose with the current auth
 * model. A production claim needs the config auth to be an
 * inheritance-aware script that lets the heir propose once the register
 * shows inactivity. That validator is not built; it is the next step.
 * What IS proven here: the register, the heartbeat, the claim proposal,
 * the veto by overwriting the pending proposal, the delayed apply, and
 * the heir then spending from the vault.
 */

/** Guardian inactive after 90 days without a heartbeat. */
export const INACTIVITY_MS = 90 * 24 * 60 * 60 * 1000;
/** Claim wait after the proposal (production vault-config apply delay). */
export const WAIT_MS = 30 * 24 * 60 * 60 * 1000;
/** Demo claim wait: the demo vault config's apply delay (10 minutes). */
export const INHERITANCE_DEMO_APPLY_DELAY_MS = 600_000;
/**
 * Lovelace on a newly launched register's Settings output. The library's
 * launchParts default is 1,500,000, but proposeParts copies the input
 * UTxO's value into the continuation, and the pending-proposal datum
 * needs 1,611,940 min-UTxO on preprod (a backdate propose failed on
 * 2026-12-10 with the 1,500,000 default). 2,000,000 covers it.
 */
export const REGISTER_MIN_UTXO_LOVELACE = 2_000_000n;

export type InheritanceRecord = {
  /** Payment key hash of the named heir. */
  heir: string;
  /** POSIX ms of the guardian's last heartbeat. */
  guardianLastSeen: number;
  /** POSIX ms from which a claim may be proposed (lastSeen + 90 days). */
  claimableAfter: number;
};

/** The inheritance record as Plutus data: Constr 0 [heir, lastSeen, claimableAfter]. */
export function inheritanceData(record: InheritanceRecord): Data {
  return mConStr0([record.heir, record.guardianLastSeen, record.claimableAfter]);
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

function decodeRecord(value: PlutusJson | undefined): InheritanceRecord {
  if (constrIndex(value) !== 0 || (value?.fields?.length ?? 0) !== 3) {
    throw new Error("Inheritance value is not a record { heir, lastSeen, claimableAfter }");
  }
  const [heir, lastSeen, claimableAfter] = value!.fields!;
  if (typeof heir?.bytes !== "string" || lastSeen?.int === undefined || claimableAfter?.int === undefined) {
    throw new Error("Inheritance record fields have the wrong shape");
  }
  return {
    heir: heir.bytes,
    guardianLastSeen: Number(lastSeen.int),
    claimableAfter: Number(claimableAfter.int),
  };
}

function decodeOption(value: PlutusJson | undefined): PlutusJson | null {
  return constrIndex(value) === 0 ? (value?.fields?.[0] ?? null) : null;
}

/** Decode an inheritance register UTxO's inline datum. */
export function decodeInheritance(datumCbor: string): {
  record: InheritanceRecord;
  pending: { record: InheritanceRecord; applyAfter: number } | null;
  datum: SettingsDatum;
} {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const [current, next, nextApply] = json.fields ?? [];
  const record = decodeRecord(current);
  const nextValue = decodeOption(next);
  const nextApplyValue = decodeOption(nextApply);
  if ((nextValue === null) !== (nextApplyValue === null)) {
    throw new Error("Inheritance datum has a dangling pending proposal");
  }
  const pending =
    nextValue && nextApplyValue?.int !== undefined
      ? { record: decodeRecord(nextValue), applyAfter: Number(nextApplyValue.int) }
      : null;
  return {
    record,
    pending,
    datum: {
      current: inheritanceData(record),
      next: pending ? inheritanceData(pending.record) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

export type InheritanceDeployment = {
  seedUtxo: { txHash: string; outputIndex: number };
  /** Payment key hash allowed to propose and apply changes (the guardian). */
  authKeyHash: string;
  /** Minimum ms between a proposal's validity window and its apply. */
  applyDelay: number;
};

export function inheritanceParams(deployment: InheritanceDeployment): SettingsParams {
  const auth = { kind: "key", hash: deployment.authKeyHash } as const;
  return {
    seedUtxo: deployment.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: deployment.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

/** The reference settings script (accepts any value, unlike the typed fork). */
export function inheritanceScript(deployment: InheritanceDeployment) {
  return settingsScript(inheritanceParams(deployment));
}

export function inheritanceRefFor(deployment: InheritanceDeployment, networkId: number): SettingsRef {
  const script = inheritanceScript(deployment);
  return {
    policyId: resolveScriptHash(script.code, script.version),
    tokenName: SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, networkId),
  };
}

export async function findInheritanceUtxo(
  fetcher: IFetcher,
  ref: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(ref.address, ref.policyId + ref.tokenName);
  return utxos.find((u) => u.output.plutusData !== undefined);
}

export type InheritanceInput = {
  provider: GuardianProvider;
  wallet: TxWallet;
  network: NetworkInput;
};

/**
 * Launch a new inheritance register owned by the wallet's key, seeded
 * with a lastSeen `seedLastSeenMs` (production: now; demo: 91 days ago
 * to simulate a guardian who went quiet). Returns the built, UNSIGNED
 * transaction and the deployment to persist once it is submitted.
 */
export async function launchInheritance(
  input: InheritanceInput & { heir: string; applyDelay?: number; seedLastSeenMs?: number },
): Promise<{ built: BuiltTx; deployment: InheritanceDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");
  const authKeyHash = deserializeAddress(changeAddress).pubKeyHash;
  if (!authKeyHash) throw new Error("The wallet's change address has no payment key");
  const lastSeen = input.seedLastSeenMs ?? (await chainTime(input.provider));
  const deployment: InheritanceDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay: input.applyDelay ?? 0,
  };
  const record: InheritanceRecord = {
    heir: input.heir,
    guardianLastSeen: lastSeen,
    claimableAfter: lastSeen + INACTIVITY_MS,
  };
  const parts = launchParts({
    script: inheritanceScript(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: { current: inheritanceData(record), next: null, nextApply: null },
    applyAuth: { kind: "key", hash: authKeyHash },
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
    // 1,500,000 (the library default) is below the min-UTxO of the
    // propose continuation; see REGISTER_MIN_UTXO_LOVELACE.
    minUtxoLovelace: REGISTER_MIN_UTXO_LOVELACE,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment };
}

/** A launched inheritance register: read it, propose a record, apply it. */
export class InheritanceRegister {
  readonly ref: SettingsRef;
  private readonly input: InheritanceInput;
  private readonly deployment: InheritanceDeployment;
  private readonly builder: TxBuilder;

  constructor(input: InheritanceInput & { deployment: InheritanceDeployment }) {
    this.input = input;
    this.deployment = input.deployment;
    this.ref = inheritanceRefFor(input.deployment, networkConfig(input.network).networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  async fetch(): Promise<{
    utxo: UTxO;
    record: InheritanceRecord;
    pending: { record: InheritanceRecord; applyAfter: number } | null;
    datum: SettingsDatum;
  }> {
    const utxo = await findInheritanceUtxo(this.input.provider, this.ref);
    if (utxo === undefined) {
      throw new Error(`Inheritance register UTxO not found at ${this.ref.address}. Launch it first.`);
    }
    return { utxo, ...decodeInheritance(utxo.output.plutusData!) };
  }

  async read(): Promise<InheritanceRecord> {
    return (await this.fetch()).record;
  }

  /** Whether the guardian has been inactive long enough to claim (off-chain read). */
  async claimable(now?: number): Promise<boolean> {
    const record = await this.read();
    return (now ?? Date.now()) >= record.claimableAfter;
  }

  /** Propose a new record (e.g. a heartbeat with lastSeen = now). */
  async proposeRecord(
    record: InheritanceRecord,
    now?: number,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const timing = {
      validFrom,
      applyDelay: this.deployment.applyDelay,
      ttlMs: PROPOSE_TTL_MS,
    };
    const parts = proposeParts({
      ...timing,
      script: inheritanceScript(this.deployment),
      settingsUtxo: utxo,
      datum,
      newValue: inheritanceData(record),
      proposeAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    const built = await this.builder.build(parts, { payer: this.input.wallet });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  /** Apply the pending record. Fails if there is none or its time has not come. */
  async apply(now?: number): Promise<BuiltTx> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const parts = applyParts({
      script: inheritanceScript(this.deployment),
      settingsUtxo: utxo,
      datum,
      validFrom,
      applyAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}
