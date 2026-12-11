import { DAILY_CAP, PER_TX_CAP } from "kinguard-off-chain";

import { ADA } from "../lib";

/** Create pocket: tier cards, owner, amount, caps shown. */
export default function CreatePocketForm({
  tier,
  owner,
  amount,
  disabled,
  onTierChange,
  onOwnerChange,
  onAmountChange,
  onBack,
  onCreate,
}: {
  tier: "0" | "1" | "2";
  owner: string;
  amount: string;
  disabled: boolean;
  onTierChange: (tier: "0" | "1" | "2") => void;
  onOwnerChange: (value: string) => void;
  onAmountChange: (value: string) => void;
  onBack: () => void;
  onCreate: () => void;
}) {
  return (
    <section className="kg-card">
      <h1>Create a Pocket</h1>
      <p className="kg-lede">Set up a new pocket for a family member.</p>
      <div className="kg-grid-4" role="group" aria-label="Pocket tier">
        {(
          [
            { tier: "0" as const, name: "Child", text: "Learning & Growth" },
            { tier: "1" as const, name: "Grandma", text: "Simple & Peaceful" },
            { tier: "2" as const, name: "Agent", text: "Bills & Services" },
          ]
        ).map((t) => (
          <button
            key={t.tier}
            type="button"
            className="kg-card"
            style={{
              cursor: "pointer",
              borderColor: tier === t.tier ? "var(--green)" : undefined,
              textAlign: "left",
            }}
            aria-pressed={tier === t.tier}
            onClick={() => onTierChange(t.tier)}
          >
            <h3>{t.name}</h3>
            <p className="kg-muted">{t.text}</p>
          </button>
        ))}
      </div>
      <label className="kg-label" htmlFor="create-owner">Pocket Owner</label>
      <input
        id="create-owner"
        className="kg-input"
        placeholder="Owner payment key hash (hex)"
        value={owner}
        onChange={(e) => onOwnerChange(e.target.value)}
      />
      <label className="kg-label" htmlFor="create-amount">Initial Amount (ADA)</label>
      <input
        id="create-amount"
        className="kg-input"
        placeholder="Amount in ADA"
        value={amount}
        onChange={(e) => onAmountChange(e.target.value)}
      />
      <div className="kg-quick-row">
        {["25", "50", "100"].map((v) => (
          <button key={v} type="button" className="kg-btn kg-btn-outline" onClick={() => onAmountChange(v)}>
            {v}
          </button>
        ))}
      </div>
      <p className="kg-note">
        Spending Limit (Daily): {ADA(DAILY_CAP)} ADA · Per transaction: {ADA(PER_TX_CAP)} ADA
      </p>
      <div className="kg-btn-row">
        <button type="button" className="kg-btn kg-btn-outline" onClick={onBack}>
          ← Back
        </button>
        <button className="kg-btn" disabled={disabled} onClick={onCreate}>
          Create Pocket
        </button>
      </div>
    </section>
  );
}
