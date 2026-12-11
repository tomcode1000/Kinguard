import { CLEAN_SPENDS_FOR_RAISE, type GuardianContract } from "kinguard-off-chain";

import { TIER_NAMES } from "../lib";
import type { PocketRow, RunFn } from "../App";

/** Per-pocket guardian actions: freeze/unfreeze, refill, add recipient, cap raise. */
export default function PocketActions({
  row,
  guardian,
  run,
  newRecipient,
  onNewRecipient,
  newCap,
  onNewCap,
}: {
  row: PocketRow;
  guardian: GuardianContract | null;
  run: RunFn;
  newRecipient: string;
  onNewRecipient: (value: string) => void;
  newCap: string;
  onNewCap: (value: string) => void;
}) {
  const { utxo, datum } = row;
  const tierName = TIER_NAMES[datum.tier];
  return (
    <div>
      <div className="kg-btn-row">
        <button
          className="kg-btn kg-btn-danger"
          onClick={() =>
            run(datum.frozen ? "Unfreeze" : "Freeze", tierName, undefined, () =>
              datum.frozen
                ? guardian!.unfreezePocket(utxo)
                : guardian!.freezePocket(utxo),
            )
          }
        >
          {datum.frozen ? "Unfreeze" : "Freeze"}
        </button>
        <button
          className="kg-btn"
          onClick={() => run("Refill +50 ADA", tierName, 50, () => guardian!.refillPocket(utxo, 50_000_000n))}
        >
          Refill +50
        </button>
      </div>
      <p className="kg-note">
        Clean spends: {datum.cleanSpends}/{CLEAN_SPENDS_FOR_RAISE},{" "}
        {datum.pending ? "Recipient pending. Unlocks in 24 hours." : "No pending recipient"},{" "}
        {datum.capRaiseRequestedAt ? "Cap raise requested" : "No cap raise open"}
      </p>
      <input
        className="kg-input"
        placeholder="New recipient key hash (unlocks in 24 hours)"
        value={newRecipient}
        onChange={(e) => onNewRecipient(e.target.value)}
      />
      <button
        className="kg-btn kg-btn-dark"
        style={{ marginBottom: 8 }}
        onClick={() =>
          run("Add recipient", tierName, undefined, () =>
            guardian!.allowRecipientPocket(utxo, newRecipient.trim()),
          )
        }
      >
        Add recipient
      </button>
      <div className="kg-btn-row">
        <button
          className="kg-btn kg-btn-dark"
          onClick={() => run("Request cap raise", tierName, undefined, () => guardian!.requestCapRaisePocket(utxo))}
        >
          Request cap raise
        </button>
        <button
          className="kg-btn kg-btn-dark"
          onClick={() =>
            run("Apply cap raise", tierName, undefined, () =>
              guardian!.applyCapRaisePocket(utxo, Math.round(Number(newCap) * 1_000_000)),
            )
          }
        >
          Apply {newCap} ADA cap
        </button>
        <input
          className="kg-input kg-input-short"
          placeholder="60"
          value={newCap}
          onChange={(e) => onNewCap(e.target.value)}
        />
      </div>
      <p className="kg-note">Large spends over 20 ADA need guardian co-sign, or a 2 of 3 family vote.</p>
    </div>
  );
}
