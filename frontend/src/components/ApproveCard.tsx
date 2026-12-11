import { ADA, shortenAddress, TIER_NAMES } from "../lib";
import type { PendingSpend } from "../App";

/** Approve-transaction page: requested-by, amount, recipient, Approve/Reject. */
export default function ApproveCard({
  pendingSpend,
  onReject,
  onApprove,
}: {
  pendingSpend: PendingSpend;
  onReject: () => void;
  onApprove: () => void;
}) {
  return (
    <section className="kg-card">
      <h1>Approve Transaction</h1>
      <p className="kg-lede">Review and confirm this transaction request.</p>
      <p className="kg-muted">
        Requested by: <strong>{TIER_NAMES[pendingSpend.row.datum.tier]} Pocket</strong>
      </p>
      <p>Amount: {ADA(Math.round(pendingSpend.amountAda * 1_000_000))} ADA</p>
      <p>Recipient: <code style={{ wordBreak: "break-all" }}>{shortenAddress(pendingSpend.recipient)}</code></p>
      <p>Purpose: {pendingSpend.row.datum.tier === 2 ? "Bill Payment" : "Spend"}</p>
      <p className="kg-muted">
        This transaction follows all security rules. Approving signs it with the guardian
        wallet.
      </p>
      <div className="kg-btn-row">
        <button className="kg-btn kg-btn-outline" onClick={onReject}>
          ✕ Reject
        </button>
        <button className="kg-btn" onClick={onApprove}>
          ✓ Approve
        </button>
      </div>
    </section>
  );
}
