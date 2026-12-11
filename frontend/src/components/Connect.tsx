/** Choose a Cardano CIP-30 wallet. Eternl and Nami are the two the app supports. */
export default function Connect({
  error,
  onSelect,
  onBack,
}: {
  error: string;
  onSelect: (wallet: "eternl" | "nami") => void;
  onBack: () => void;
}) {
  return (
    <div>
      <span className="kg-eyebrow">Get Started</span>
      <h1>
        Connect Your <span className="kg-accent">Wallet</span>
      </h1>
      <p className="kg-lede">
        Link a Cardano wallet to access your family wallet and start managing pockets.
      </p>
      <p className="kg-muted">✓ Secure and non-custodial</p>
      <p className="kg-muted">✓ Works with Eternl and Nami</p>
      <p className="kg-muted">✓ Your keys, your control</p>
      <section className="kg-card">
        <h2>Choose Your Wallet</h2>
        <button type="button" className="kg-wallet-opt" onClick={() => onSelect("eternl")}>
          <span className="kg-wallet-mark">E</span> Eternl <span style={{ marginLeft: "auto" }}>›</span>
        </button>
        <button type="button" className="kg-wallet-opt" onClick={() => onSelect("nami")}>
          <span className="kg-wallet-mark kg-wallet-mark-nami">N</span> Nami <span style={{ marginLeft: "auto" }}>›</span>
        </button>
        <p className="kg-note">Supports CIP-30 wallets.</p>
      </section>
      {error && <p className="kg-alert">{error}</p>}
      <button type="button" className="kg-btn kg-btn-outline" onClick={onBack}>
        Back
      </button>
    </div>
  );
}
