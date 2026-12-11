import { MAX_FEE } from "kinguard-off-chain";

import { ADA, HEIR_HASH, INHERITANCE_REGISTER } from "../lib";

/** Security page: pause all, inheritance card, key rules. */
export default function SecurityPanel({
  paused,
  hasContract,
  onTogglePause,
}: {
  paused: boolean | null;
  hasContract: boolean;
  onTogglePause: () => void;
}) {
  return (
    <div>
      <h1>Security &amp; Safety</h1>
      <p className="kg-lede">Set rules, enable protection and manage inheritance.</p>
      <section className="kg-card">
        <h2>{paused ? "Unpause all pockets" : "Pause all pockets"}</h2>
        <p className="kg-muted">Freezes all pockets at once.</p>
        <button
          className="kg-btn kg-btn-danger"
          disabled={!hasContract}
          onClick={onTogglePause}
        >
          {paused ? "Unpause all pockets" : "Pause all pockets"}
        </button>
      </section>
      <section className="kg-card">
        <h2>Inheritance</h2>
        <p className="kg-muted">Named heir: <code>{HEIR_HASH}</code></p>
        <p className="kg-muted">Guardian inactive for 90 days · 30-day wait before claim · Any family member can veto</p>
        <p className="kg-note">
          Register: <code style={{ wordBreak: "break-all" }}>{INHERITANCE_REGISTER}</code>
        </p>
        <p className="kg-note">
          If the guardian is quiet for 90 days, the heir can claim the vault after a
          30-day wait (10-minute demo wait on the demo vault). Any family member can
          veto during the wait. Proven on Preprod — see the run file.
        </p>
      </section>
      <section className="kg-card">
        <h2>Key Rules at a Glance</h2>
        <div className="kg-grid-2">
          <p className="kg-muted">Large spends &gt; 20 ADA require guardian co-sign</p>
          <p className="kg-muted">New recipients unlock after 24 hours</p>
          <p className="kg-muted">Max transaction fee: {ADA(MAX_FEE)} ADA</p>
          <p className="kg-muted">Child curfew 07:00–21:00 UTC</p>
          <p className="kg-muted">Agent spending Mon–Fri</p>
          <p className="kg-muted">Grandma: no curfew</p>
        </div>
      </section>
    </div>
  );
}
