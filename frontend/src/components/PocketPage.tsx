import { SHIELD_DELAY_MS } from "kinguard-off-chain";

import BalanceBar from "./BalanceBar";
import { ADA, pocketBalance, TIER_NAMES, type View } from "../lib";
import type { PocketRow } from "../App";

/** Single-pocket view (child / grandma / agent): balance, left-today bar, curfew, panic freeze, spend. */
export default function PocketPage({
  view,
  pockets,
  onPanicFreeze,
  onSpend,
  onRefill,
}: {
  view: View;
  pockets: PocketRow[];
  onPanicFreeze: (row: PocketRow) => void;
  onSpend: (row: PocketRow) => void;
  onRefill: (row: PocketRow) => void;
}) {
  const photo =
    view === "child"
      ? { src: "/assets/child.jpg", alt: "A boy with a laptop" }
      : view === "grandma"
        ? { src: "/assets/grandma.jpg", alt: "An older woman with a phone" }
        : { src: "/assets/agent.jpg", alt: "A man with a phone" };
  return (
    <section className={`kg-card${view === "grandma" ? " kg-view-grandma" : ""}`}>
      <img className="kg-photo kg-pocket-photo" src={photo.src} alt={photo.alt} />
      <h2>
        {view === "child" ? "My pocket money" : view === "grandma" ? "My pocket" : "Agent pocket"}
      </h2>
      {pockets.length === 0 && <p>No pocket yet. Ask the guardian to create one.</p>}
      {pockets.map(({ utxo, datum }) => {
        const balance = pocketBalance(utxo);
        const leftToday = datum.dailyCap - datum.spentToday;
        return (
          <div key={utxo.input.txHash} className="kg-pocket">
            <p className="kg-balance">{ADA(balance)} ADA</p>
            <BalanceBar leftToday={leftToday} dailyCap={datum.dailyCap} />
            <p className="kg-muted">
              Left today: {ADA(leftToday)} ADA, per tx max: {ADA(datum.perTxCap)} ADA
              {datum.frozen && <span className="kg-badge kg-badge-frozen">FROZEN</span>}
            </p>
            <p className="kg-muted">
              Clean spends: {datum.cleanSpends}/10, Curfew:{" "}
              {datum.tier === 0 ? "07:00 to 21:00 UTC" : datum.tier === 2 ? "Mon to Fri" : "none"}
              {datum.pending
                ? `. New recipient unlocks ${new Date(datum.pending.addedAt + SHIELD_DELAY_MS).toLocaleString()}`
                : ""}
            </p>
            <p className="kg-muted">Allowlist: {datum.allowlist.length} addresses</p>
            <div className="kg-btn-row">
              <button
                className="kg-btn kg-btn-danger"
                style={{ marginBottom: 8 }}
                onClick={() => onPanicFreeze({ utxo, datum })}
              >
                Panic freeze. Stop my pocket now
              </button>
              <button
                className="kg-btn"
                style={{ marginBottom: 8 }}
                onClick={() => onSpend({ utxo, datum })}
              >
                {view === "agent" ? "Pay bill" : "Spend"}
              </button>
            </div>
            <button className="kg-btn kg-btn-dark" onClick={() => onRefill({ utxo, datum })}>
              Add funds +50 ADA
            </button>
          </div>
        );
      })}
    </section>
  );
}
