import { ADA, shortenHash } from "../lib";
import type { Receipt } from "../App";

/** Transaction receipt: real tx hash, copy button, View in Activity Log. */
export default function ReceiptCard({
  receipt,
  onCopy,
  onViewActivity,
  onBackDashboard,
}: {
  receipt: Receipt;
  onCopy: (text: string, label: string) => void;
  onViewActivity: () => void;
  onBackDashboard: () => void;
}) {
  return (
    <section className="kg-card kg-center">
      <img
        className="kg-photo kg-shield-photo"
        src="/assets/shield-3d.jpg"
        alt="KinGuard shield"
      />
      <div className="kg-success-mark">✓</div>
      <h1>Transaction Successful!</h1>
      <p className="kg-lede">Your transaction has been processed.</p>
      <p>Amount Sent: <strong>{ADA(Math.round(receipt.amountAda * 1_000_000))} ADA</strong></p>
      <p>
        Transaction Hash: <code>{shortenHash(receipt.txHash)}</code>{" "}
        <button type="button" className="kg-copy-btn" onClick={() => onCopy(receipt.txHash, "Transaction hash")}>
          Copy
        </button>
      </p>
      <p className="kg-muted">Pocket: {receipt.pocket} · Network: Cardano Preprod</p>
      <button type="button" className="kg-btn" onClick={onViewActivity}>
        View in Activity Log
      </button>
      <button type="button" className="kg-btn kg-btn-outline" style={{ marginTop: 8 }} onClick={onBackDashboard}>
        Back to Dashboard
      </button>
    </section>
  );
}
