import {
  PER_TX_CAP,
  DAILY_CAP,
  CLEAN_SPENDS_FOR_RAISE,
  MAX_PER_TX_CAP,
  SHIELD_DELAY_MS,
  type GuardianContract,
} from "kinguard-off-chain";

import { ADA, HEIR_HASH, shortenHash, TIER_NAMES } from "../lib";
import type { PocketRow, RunFn } from "../App";

const TABS = [
  { id: "caps", label: "Spending Caps" },
  { id: "allowlist", label: "Allowlist" },
  { id: "curfew", label: "Curfew" },
  { id: "inheritance", label: "Inheritance" },
  { id: "vote", label: "Family Voting" },
];

/** Spending-rules settings tabs: caps / allowlist / curfew / inheritance / family voting. */
export default function SettingsPanel({
  settingsTab,
  onTab,
  pockets,
  guardian,
  run,
  newRecipient,
  onNewRecipient,
  newCap,
  onNewCap,
}: {
  settingsTab: string;
  onTab: (tab: string) => void;
  pockets: PocketRow[];
  guardian: GuardianContract | null;
  run: RunFn;
  newRecipient: string;
  onNewRecipient: (value: string) => void;
  newCap: string;
  onNewCap: (value: string) => void;
}) {
  return (
    <div>
      <h1>Spending Rules</h1>
      <p className="kg-lede">Set limits and controls for your family.</p>
      <div className="kg-settings-tabs" role="tablist" aria-label="Spending rules">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="kg-settings-tab"
            role="tab"
            aria-current={settingsTab === t.id ? "page" : undefined}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {settingsTab === "caps" && (
        <section className="kg-card">
          <h2>Cap per transaction: {ADA(PER_TX_CAP)} ADA</h2>
          <p className="kg-muted">Per-day cap: {ADA(DAILY_CAP)} ADA. Caps are set in the validator.</p>
          <p className="kg-muted">
            After {CLEAN_SPENDS_FOR_RAISE} clean small spends, the guardian can raise a
            pocket&apos;s cap per transaction. Hard max: {ADA(MAX_PER_TX_CAP)} ADA.
          </p>
          {pockets.length === 0 && <p>No pockets yet.</p>}
          {pockets.map((row) => (
            <div key={row.utxo.input.txHash} className="kg-pocket">
              <p>
                <strong>{TIER_NAMES[row.datum.tier]}</strong>. Per tx {ADA(row.datum.perTxCap)} ADA,
                clean spends {row.datum.cleanSpends}/{CLEAN_SPENDS_FOR_RAISE},{" "}
                {row.datum.capRaiseRequestedAt ? "Cap raise requested" : "No cap raise open"}
              </p>
              {guardian && (
                <div className="kg-btn-row">
                  <button
                    className="kg-btn kg-btn-dark"
                    onClick={() => run("Request cap raise", TIER_NAMES[row.datum.tier], undefined, () => guardian.requestCapRaisePocket(row.utxo))}
                  >
                    Request cap raise
                  </button>
                  <button
                    className="kg-btn kg-btn-dark"
                    onClick={() =>
                      run("Apply cap raise", TIER_NAMES[row.datum.tier], undefined, () =>
                        guardian.applyCapRaisePocket(row.utxo, Math.round(Number(newCap) * 1_000_000)),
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
              )}
            </div>
          ))}
        </section>
      )}

      {settingsTab === "allowlist" && (
        <section className="kg-card">
          <h2>Allowlist</h2>
          <p className="kg-muted">Only allowlisted addresses can be paid without guardian approval. New recipients unlock after 24 hours.</p>
          {pockets.length === 0 && <p>No pockets yet.</p>}
          {pockets.map((row) => (
            <div key={row.utxo.input.txHash} className="kg-pocket">
              <p><strong>{TIER_NAMES[row.datum.tier]}</strong>. {row.datum.allowlist.length} addresses</p>
              {row.datum.allowlist.map((h) => (
                <p key={h} className="kg-muted"><code>{shortenHash(h)}</code></p>
              ))}
              {row.datum.pending && (
                <p className="kg-muted">
                  New recipient unlocks:{" "}
                  {new Date(row.datum.pending.addedAt + SHIELD_DELAY_MS).toLocaleString()}
                </p>
              )}
              {guardian && (
                <div>
                  <input
                    className="kg-input"
                    placeholder="New recipient key hash (unlocks in 24 hours)"
                    value={newRecipient}
                    onChange={(e) => onNewRecipient(e.target.value)}
                  />
                  <button
                    className="kg-btn kg-btn-dark"
                    onClick={() =>
                      run("Add recipient", TIER_NAMES[row.datum.tier], undefined, () =>
                        guardian.allowRecipientPocket(row.utxo, newRecipient.trim()),
                      )
                    }
                  >
                    Add recipient
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {settingsTab === "curfew" && (
        <section className="kg-card">
          <h2>Curfew</h2>
          <p className="kg-muted">Enforced on chain. These rules cannot be switched off in the UI.</p>
          <p>Child: 07:00 to 21:00 UTC</p>
          <p>Agent: Monday to Friday</p>
          <p>Grandma: no curfew</p>
        </section>
      )}

      {settingsTab === "inheritance" && (
        <section className="kg-card">
          <h2>Inheritance</h2>
          <p className="kg-muted">Named heir: <code>{HEIR_HASH}</code></p>
          <p>Guardian inactive for 90 days, then a wait of 30 days before the heir can claim.</p>
          <p>Any family member can veto during the wait.</p>
        </section>
      )}

      {settingsTab === "vote" && (
        <section className="kg-card">
          <h2>Family Voting</h2>
          <p className="kg-muted">Large spends over 20 ADA can be approved by 2 of 3 family members instead of the guardian alone. Each member counts once.</p>
          {pockets.length === 0 && <p>No pockets yet. Family members come from a pocket&apos;s datum.</p>}
          {pockets.slice(0, 1).map((row) => (
            <div key={row.utxo.input.txHash}>
              {row.datum.family.map((h) => (
                <p key={h} className="kg-muted"><code>{shortenHash(h)}</code></p>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
