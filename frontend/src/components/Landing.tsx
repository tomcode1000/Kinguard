import Logo from "./Logo";
import type { View } from "../lib";

/** Public landing page. Every number here is real: 360 tests (Aiken 111,
 * off-chain 191, frontend 58), four pockets in one wallet, proven on Cardano Preprod.
 * No invented totals, no USD conversions, no photos. */
export default function Landing({
  onConnect,
  onOpenApp,
  onPocket,
}: {
  onConnect: () => void;
  onOpenApp: () => void;
  onPocket: (view: View) => void;
}) {
  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div>
      <section className="kg-hero">
        <div className="kg-hero-grid">
          <div>
            <span className="kg-eyebrow">Family Guardian Wallet on Cardano</span>
            <h1>
              One wallet. Four pockets.{" "}
              <span className="kg-accent">Everyone protected.</span>
            </h1>
            <p className="kg-lede">
              You don't have to ban your kids, worry about grandma, or leave your agent
              unsupervised, because one wallet gives each of them their own pocket with
              spending caps, allowlists, and guardian approval built in.
            </p>
            <div className="kg-hero-actions">
              <button type="button" className="kg-btn" onClick={onConnect}>
                Connect Wallet
              </button>
              <button type="button" className="kg-btn kg-btn-outline" onClick={() => scrollTo("problem")}>
                Learn More
              </button>
            </div>
          </div>
          <div className="kg-hero-photo-wrap">
            <img
              className="kg-photo kg-hero-photo"
              src="/assets/hero-family.jpg"
              alt="A family looking at a laptop together"
            />
          </div>
        </div>
      </section>

      <section className="kg-section" id="problem">
        <span className="kg-eyebrow">The Problem</span>
        <h2>Parents ban crypto. Kids use it anyway.</h2>
        <p className="kg-lede">From unsupervised spends to scam risks, crypto can be dangerous without control.</p>
        <div className="kg-steps">
          <div className="kg-step">
            <span className="kg-step-num">1</span>
            <h3>Parents ban crypto</h3>
            <p className="kg-muted">Banning makes kids hide it better.</p>
          </div>
          <div className="kg-step">
            <span className="kg-step-num">2</span>
            <h3>Kids use it anyway</h3>
            <p className="kg-muted">Unsupervised, and one scam link can lose the money.</p>
          </div>
          <div className="kg-step">
            <span className="kg-step-num">3</span>
            <h3>KinGuard gives a supervised pocket</h3>
            <p className="kg-muted">Limits you set, activity you can see.</p>
          </div>
        </div>
      </section>

      <section className="kg-section" id="pockets">
        <span className="kg-eyebrow">Four Family Pockets</span>
        <h2>One wallet. For everyone.</h2>
        <p className="kg-lede">Crypto for your whole family, with limits.</p>
        <div className="kg-grid-4">
          {(
            [
              { view: "guardian" as View, name: "Guardian", text: "Set limits, approve large spends." },
              { view: "child" as View, name: "Child", text: "Learn and spend with limits." },
              { view: "grandma" as View, name: "Grandma", text: "Simple and safe spending." },
              { view: "agent" as View, name: "Agent", text: "Pay bills and handle tasks." },
            ]
          ).map((p) => (
            <button key={p.view} type="button" className="kg-card" onClick={() => onPocket(p.view)} style={{ cursor: "pointer", textAlign: "left" }}>
              <h3>{p.name}</h3>
              <p className="kg-muted">{p.text}</p>
            </button>
          ))}
        </div>
      </section>

      <section className="kg-section" id="rules">
        <span className="kg-eyebrow">Rules at a Glance</span>
        <h2>Safety for every scenario.</h2>
        <p className="kg-lede">Clear rules. Real protection.</p>
        <div className="kg-grid-2">
          <div className="kg-rule"><span className="kg-rule-icon">✓</span><div><strong>Spending Caps</strong><p className="kg-muted">50 ADA per transaction, 200 ADA per day.</p></div></div>
          <div className="kg-rule"><span className="kg-rule-icon">◷</span><div><strong>Curfew</strong><p className="kg-muted">07:00 to 21:00 UTC (Child). Mon to Fri (Agent).</p></div></div>
          <div className="kg-rule"><span className="kg-rule-icon">✓</span><div><strong>Large Spends</strong><p className="kg-muted">Over 20 ADA needs approval.</p></div></div>
          <div className="kg-rule"><span className="kg-rule-icon">❄</span><div><strong>Freeze</strong><p className="kg-muted">Pause any pocket instantly.</p></div></div>
          <div className="kg-rule"><span className="kg-rule-icon">✓</span><div><strong>Allowlist Only</strong><p className="kg-muted">Approved addresses only. New ones unlock after 24 hours.</p></div></div>
          <div className="kg-rule"><span className="kg-rule-icon">♛</span><div><strong>Inheritance</strong><p className="kg-muted">Safety even if you&apos;re away. 90 days, then a 30-day wait.</p></div></div>
        </div>
      </section>

      <section className="kg-section" id="proof">
        <div className="kg-proof-grid">
          <div>
            <span className="kg-eyebrow">Verified on Cardano</span>
            <h2>Built on Cardano. Proven &amp; Verifiable.</h2>
            <p className="kg-lede">KinGuard is deployed on Cardano Preprod. Every claim has a transaction hash in the repo.</p>
        <div className="kg-proof-strip">
          <div className="kg-proof"><div className="kg-proof-num">360</div><div className="kg-proof-label">Tests (Aiken 111, off-chain 191, frontend 58)</div></div>
          <div className="kg-proof"><div className="kg-proof-num">4</div><div className="kg-proof-label">Pockets in one wallet</div></div>
          <div className="kg-proof"><div className="kg-proof-num">Preprod</div><div className="kg-proof-label">Cardano testnet, live proofs</div></div>
        </div>
        <div className="kg-hero-actions">
          <a className="kg-btn kg-btn-outline" href="https://github.com/tomcode1000/Kinguard" target="_blank" rel="noreferrer" style={{ textDecoration: "none", textAlign: "center", lineHeight: "52px", padding: 0 }}>
            View on GitHub
          </a>
          <button type="button" className="kg-btn" onClick={onOpenApp}>Get Started</button>
        </div>
          </div>
          <img
            className="kg-photo kg-coin-photo"
            src="/assets/cardano-coin.jpg"
            alt="Cardano coin"
          />
        </div>
      </section>

      <footer className="kg-footer">
        <div className="kg-footer-cols">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, color: "var(--text)" }}>
              <Logo size={28} />
              <strong>KinGuard</strong>
            </div>
            <p>Family. Control. Peace of Mind.</p>
            <p>One wallet, four pockets. Family rules enforced on chain, not on trust.</p>
          </div>
          <div>
            <strong style={{ color: "var(--text)" }}>Quick Links</strong>
            <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>Home</button>
            <button type="button" onClick={() => scrollTo("pockets")}>Features</button>
            <button type="button" onClick={() => scrollTo("rules")}>Security</button>
            <button type="button" onClick={() => scrollTo("proof")}>About</button>
          </div>
          <div>
            <strong style={{ color: "var(--text)" }}>Resources</strong>
            <a href="https://github.com/tomcode1000/Kinguard" target="_blank" rel="noreferrer">GitHub</a>
            <a href="https://cardano.org" target="_blank" rel="noreferrer">Cardano</a>
            <a href="https://github.com/tomcode1000/Kinguard/blob/master/README.md" target="_blank" rel="noreferrer">Documentation</a>
            <a href="https://github.com/tomcode1000/Kinguard/issues" target="_blank" rel="noreferrer">Support</a>
          </div>
        </div>
        <p>Built on Cardano. KinGuard © 2026. All rights reserved.</p>
      </footer>
    </div>
  );
}
