import { MAX_FEE, withinCurfew, payoutKeyHash, isShieldedPayout } from "kinguard-off-chain";

import { ADA, pocketBalance, TIER_NAMES, type View } from "../lib";
import type { PocketRow } from "../App";

/** Send ADA form: pocket picker, recipient, amount, 25%/50%/Max, rule checks, Review & Send. */
export default function SendForm({
  view,
  sendRow,
  pockets,
  payout,
  amountAda,
  onPayoutChange,
  onAmountChange,
  onPocketChange,
  maxSpendable,
  onReview,
}: {
  view: View;
  sendRow: PocketRow | undefined;
  pockets: PocketRow[];
  payout: string;
  amountAda: string;
  onPayoutChange: (value: string) => void;
  onAmountChange: (value: string) => void;
  onPocketChange: (txHash: string) => void;
  maxSpendable: (row: PocketRow) => number;
  onReview: () => void;
}) {
  return (
    <section className="kg-card">
      <h1>{view === "agent" ? "Pay Bill" : "Send ADA"}</h1>
      <p className="kg-lede">Secure and controlled spending.</p>
      {!sendRow && <p>No pocket yet. Ask the guardian to create one.</p>}
      {sendRow && (
        <div>
          <label className="kg-label" htmlFor="send-pocket">Pocket</label>
          <select
            id="send-pocket"
            className="kg-input"
            value={sendRow.utxo.input.txHash}
            onChange={(e) => onPocketChange(e.target.value)}
          >
            {pockets.map((p) => (
              <option key={p.utxo.input.txHash} value={p.utxo.input.txHash}>
                {TIER_NAMES[p.datum.tier]}, {ADA(pocketBalance(p.utxo))} ADA
              </option>
            ))}
          </select>
          <label className="kg-label" htmlFor="send-recipient">Recipient Address</label>
          <input
            id="send-recipient"
            className="kg-input"
            placeholder="Pay to address (allowlisted shop/seller)"
            value={payout}
            onChange={(e) => onPayoutChange(e.target.value)}
          />
          <label className="kg-label" htmlFor="send-amount">Amount (ADA)</label>
          <input
            id="send-amount"
            className="kg-input"
            placeholder="Amount in ADA"
            value={amountAda}
            onChange={(e) => onAmountChange(e.target.value)}
          />
          <div className="kg-quick-row">
            {(["25%", "50%", "Max"] as const).map((q) => (
              <button
                key={q}
                type="button"
                className="kg-btn kg-btn-outline"
                onClick={() => {
                  const max = maxSpendable(sendRow);
                  const v = q === "25%" ? max * 0.25 : q === "50%" ? max * 0.5 : max;
                  onAmountChange(v.toFixed(2));
                }}
              >
                {q}
              </button>
            ))}
          </div>
          <div className="kg-card" style={{ background: "var(--card-2)" }}>
            <h3>Transaction Summary</h3>
            <p className="kg-muted">Amount: {amountAda || "0"} ADA</p>
            <p className="kg-muted">Fee cap: {ADA(MAX_FEE)} ADA (fee paid by your wallet)</p>
            <p><strong>Total: {amountAda || "0"} ADA</strong></p>
          </div>
          <div className="kg-card" style={{ background: "var(--card-2)" }}>
            <h3>Security Rules Applied</h3>
            <p className={Number(amountAda) <= sendRow.datum.perTxCap / 1_000_000 ? "kg-check" : "kg-check-bad"}>
              {Number(amountAda) <= sendRow.datum.perTxCap / 1_000_000 ? "✓" : "✗"} Cap per transaction {ADA(sendRow.datum.perTxCap)} ADA
            </p>
            <p className={sendRow.datum.spentToday + Number(amountAda) * 1_000_000 <= sendRow.datum.dailyCap ? "kg-check" : "kg-check-bad"}>
              {sendRow.datum.spentToday + Number(amountAda) * 1_000_000 <= sendRow.datum.dailyCap ? "✓" : "✗"} Daily cap {ADA(sendRow.datum.dailyCap)} ADA
            </p>
            <p className="kg-muted">
              {(() => {
                try {
                  const hash = payoutKeyHash(payout.trim());
                  if (!hash) return "Recipient: enter an address to check the allowlist.";
                  return isShieldedPayout(sendRow.datum, hash, Date.now())
                    ? "✓ Allowlisted recipient"
                    : "New recipient. Needs guardian co-sign. Unlocks after 24 hours.";
                } catch {
                  return "Recipient: enter an address to check the allowlist.";
                }
              })()}
            </p>
            <p className={withinCurfew(sendRow.datum.tier, Date.now()) ? "kg-check" : "kg-check-bad"}>
              {withinCurfew(sendRow.datum.tier, Date.now()) ? "✓" : "✗"} Curfew:{" "}
              {sendRow.datum.tier === 0 ? "07:00 to 21:00 UTC" : sendRow.datum.tier === 2 ? "Mon to Fri" : "none"}
            </p>
          </div>
          <button className="kg-btn" onClick={onReview}>
            Review &amp; Send
          </button>
        </div>
      )}
    </section>
  );
}
