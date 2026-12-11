import { useEffect, useMemo, useState } from "react";
import { BrowserWallet, deserializeAddress } from "@meshsdk/core";

import {
  GuardianContract,
  ProtocolSettings,
  type PocketDatum,
  type SettingsDeployment,
} from "kinguard-off-chain";
import { ADA, demeterProvider, TIERS, type View } from "./lib";
import ViewTabs from "./components/ViewTabs";
import BalanceBar from "./components/BalanceBar";

const PER_TX_CAP = 50_000_000;
const DAILY_CAP = 200_000_000;

/** Spends over 20 ADA inside a pocket need the guardian to co-sign (see on-chain guardian_gate, large_spend_threshold = 20 ADA). */
export function needsGuardianApproval(amountAda: number): boolean {
  return amountAda > 20;
}

/** Message shown instead of submitting a large spend. Pure, so it is unit-testable without a wallet. */
export function largeSpendMessage(view: View, amountAda: number): string | null {
  if (!needsGuardianApproval(amountAda)) return null;
  return view === "grandma"
    ? "Over 20 ADA — ask your son or daughter to approve this."
    : "Over 20 ADA — the guardian needs to approve this.";
}

function settingsDeployment(): SettingsDeployment | null {
  const seedTxHash = import.meta.env.VITE_SETTINGS_SEED_TX as string | undefined;
  const seedIndex = Number(import.meta.env.VITE_SETTINGS_SEED_INDEX ?? "0");
  const authKeyHash = import.meta.env.VITE_SETTINGS_AUTH_KEY_HASH as string | undefined;
  const applyDelay = Number(import.meta.env.VITE_SETTINGS_APPLY_DELAY_MS ?? "0");
  if (!seedTxHash || !authKeyHash) return null;
  return { seedUtxo: { txHash: seedTxHash, outputIndex: seedIndex }, authKeyHash, applyDelay };
}

function pocketBalance(utxo: { output: { amount: { unit: string; quantity: string }[] } }): number {
  return Number(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
}

export default function App() {
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const connected = wallet !== null;

  async function connectWallet() {
    try {
      const w = await BrowserWallet.enable("eternl");
      setWallet(w);
      setStatus("Wallet connected.");
    } catch (err) {
      setStatus(`Connect failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const [view, setView] = useState<View>("guardian");
  const [pockets, setPockets] = useState<{ utxo: any; datum: PocketDatum }[]>([]);
  const [paused, setPaused] = useState<boolean | null>(null);
  const [status, setStatus] = useState("");
  const [payout, setPayout] = useState("");
  const [amountAda, setAmountAda] = useState("10");
  const [newOwner, setNewOwner] = useState("");
  const [newTier, setNewTier] = useState<"0" | "1" | "2">("0");
  const [newAmount, setNewAmount] = useState("100");
  const [newRecipient, setNewRecipient] = useState("");
  const [newCap, setNewCap] = useState("60");

  const deployment = useMemo(settingsDeployment, []);
  const provider = useMemo(() => {
    try {
      return demeterProvider();
    } catch {
      return null;
    }
  }, []);

  const contract = useMemo(() => {
    if (!connected || !provider || !deployment) return null;
    const settings = new ProtocolSettings({ provider, wallet, network: "preprod", deployment });
    return {
      settings,
      guardian: new GuardianContract({ provider, network: "preprod", wallet, settings: settings.ref }),
    };
  }, [connected, provider, deployment, wallet]);

  async function refresh() {
    if (!contract) return;
    try {
      const state = await contract.settings.read();
      setPaused(state.paused);
      const utxos = await contract.guardian.findPocketUtxos();
      setPockets(
        utxos
          .filter((u) => u.output.plutusData)
          .map((u) => ({ utxo: u, datum: contract.guardian.pocketDatumOf(u) })),
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contract]);

  async function run(label: string, fn: () => Promise<{ txHash: string } | any>) {
    setStatus(`${label}…`);
    try {
      const built = await fn();
      await built.sign();
      await built.submit();
      setStatus(`${label}: ${built.txHash}`);
      await refresh();
    } catch (err) {
      setStatus(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const visiblePockets =
    view === "guardian"
      ? pockets
      : pockets.filter((p) => p.datum.tier === TIERS[view as keyof typeof TIERS].tier);

  const totalInPockets = pockets.reduce((sum, p) => sum + pocketBalance(p.utxo), 0);

  return (
    <div className="kg-shell">
      <header className="kg-topbar">
        <h1 className="kg-wordmark">KinGuard</h1>
        {!connected ? (
          <button className="kg-btn kg-btn-dark kg-connect" onClick={connectWallet}>
            Connect wallet (Eternl)
          </button>
        ) : (
          <button className="kg-btn kg-btn-dark kg-connect" onClick={() => setWallet(null)}>
            Disconnect
          </button>
        )}
      </header>

      <p className="kg-tagline">
        One wallet, four pockets. Caps on chain, not on trust.
      </p>

      {!provider && <p className="kg-alert">Set VITE_DEMETER_API_KEY in .env.local first.</p>}
      {provider && !deployment && (
        <p className="kg-warn">
          No Settings deployment in .env.local — run `just settings-init` in off-chain, then copy
          the seed tx hash and auth key hash into .env.local.
        </p>
      )}
      {paused !== null && (
        <p>
          Protocol {paused ? "PAUSED — all pocket spends blocked" : "not paused"}
          {paused && <span className="kg-badge kg-badge-paused">PAUSED</span>}
        </p>
      )}
      {status && <p className="kg-status">{status}</p>}

      {view === "guardian" && (
        <div className="kg-overview" aria-label="Family overview">
          <div className="kg-stat">
            <div className="kg-stat-num">{ADA(totalInPockets)} ADA</div>
            <div className="kg-stat-label">Total in pockets</div>
          </div>
          <div className="kg-stat">
            <div className="kg-stat-num">{pockets.length}</div>
            <div className="kg-stat-label">Pockets</div>
          </div>
        </div>
      )}

      {view === "guardian" && contract && (
        <>
          <section className="kg-card">
            <h2>Create a pocket</h2>
            <select
              value={newTier}
              onChange={(e) => setNewTier(e.target.value as "0" | "1" | "2")}
              className="kg-input"
              aria-label="Pocket tier"
            >
              <option value="0">Child</option>
              <option value="1">Elderly parent</option>
              <option value="2">Agent helper</option>
            </select>
            <input
              className="kg-input"
              placeholder="Owner payment key hash (hex)"
              value={newOwner}
              onChange={(e) => setNewOwner(e.target.value)}
            />
            <input
              className="kg-input"
              placeholder="Amount in ADA"
              value={newAmount}
              onChange={(e) => setNewAmount(e.target.value)}
            />
            <button
              className="kg-btn"
              onClick={() =>
                run("Create pocket", async () => {
                  const changeAddress = await wallet!.getChangeAddress();
                  const guardianKeyHash = deserializeAddress(changeAddress).pubKeyHash;
                  return contract.guardian.createPocket(
                    {
                      owner: newOwner.trim(),
                      guardian: guardianKeyHash,
                      tier: Number(newTier) as 0 | 1 | 2,
                      perTxCap: PER_TX_CAP,
                      dailyCap: DAILY_CAP,
                      allowlist: [newOwner.trim(), guardianKeyHash],
                      family: [guardianKeyHash],
                    },
                    BigInt(Math.round(Number(newAmount) * 1_000_000)),
                  );
                })
              }
            >
              Create pocket
            </button>
            <p className="kg-note">
              Caps: 50 ADA per tx, 200 ADA per day. Spends over 20 ADA need the guardian to co-sign.
            </p>
          </section>

          <section className="kg-card">
            <h2>Global freeze</h2>
            <button
              className="kg-btn kg-btn-danger"
              onClick={() =>
                run("Pause", async () => {
                  const p = await contract.settings.proposePaused(true);
                  await p.built.sign();
                  await p.built.submit();
                  return contract.settings.apply();
                })
              }
            >
              Pause all pockets
            </button>
          </section>
        </>
      )}

      {(view === "child" || view === "grandma" || view === "agent") && (
        <section className={`kg-card${view === "grandma" ? " kg-view-grandma" : ""}`}>
          <h2>
            {view === "child" ? "My pocket money" : view === "grandma" ? "My pocket" : "Agent pocket"}
          </h2>
          {visiblePockets.length === 0 && <p>No pocket yet. Ask the guardian to create one.</p>}
          {visiblePockets.map(({ utxo, datum }) => {
            const balance = pocketBalance(utxo);
            const leftToday = datum.dailyCap - datum.spentToday;
            return (
              <div key={utxo.input.txHash} className="kg-pocket">
                <p className="kg-balance">{ADA(balance)} ADA</p>
                <BalanceBar leftToday={leftToday} dailyCap={datum.dailyCap} />
                <p className="kg-muted">
                  Left today: {ADA(leftToday)} ADA · per tx max: {ADA(datum.perTxCap)} ADA
                  {datum.frozen && <span className="kg-badge kg-badge-frozen">FROZEN</span>}
                </p>
                <p className="kg-muted">
                  Clean spends: {datum.cleanSpends}/10 · Curfew:{" "}
                  {datum.tier === 0 ? "07:00–21:00 UTC" : datum.tier === 2 ? "Mon–Fri" : "none"}
                  {datum.pending
                    ? ` · New recipient unlocks ${new Date(datum.pending.addedAt + 86_400_000).toLocaleString()}`
                    : ""}
                </p>
                <button
                  className="kg-btn kg-btn-danger"
                  style={{ marginBottom: 8 }}
                  onClick={() =>
                    run("Panic freeze", () => contract!.guardian.panicFreezePocket(utxo))
                  }
                >
                  Panic freeze — stop my pocket now
                </button>
                <input
                  className="kg-input"
                  placeholder="Pay to address (allowlisted shop/seller)"
                  value={payout}
                  onChange={(e) => setPayout(e.target.value)}
                />
                <input
                  className="kg-input"
                  placeholder="Amount in ADA"
                  value={amountAda}
                  onChange={(e) => setAmountAda(e.target.value)}
                />
                <button
                  className="kg-btn"
                  onClick={() => {
                    const ada = Number(amountAda);
                    const message = largeSpendMessage(view, ada);
                    if (message !== null) {
                      setStatus(message);
                      return;
                    }
                    run("Spend", () =>
                      contract!.guardian.spendPocket(
                        utxo,
                        payout.trim(),
                        BigInt(Math.round(ada * 1_000_000)),
                      ),
                    );
                  }}
                >
                  {view === "agent" ? "Pay bill" : "Spend"}
                </button>
              </div>
            );
          })}
        </section>
      )}

      {view === "guardian" && (
        <section className="kg-card">
          <h2>All pockets</h2>
          {pockets.length === 0 && <p>No pockets yet.</p>}
          {pockets.map(({ utxo, datum }) => {
            const balance = pocketBalance(utxo);
            const tierName = ["Child", "Elderly parent", "Agent helper"][datum.tier];
            const leftToday = datum.dailyCap - datum.spentToday;
            return (
              <div key={utxo.input.txHash} className="kg-pocket">
                <p>
                  <strong>{tierName}</strong> — {ADA(balance)} ADA · left today{" "}
                  {ADA(leftToday)} ADA{" "}
                  {datum.frozen && <span className="kg-badge kg-badge-frozen">FROZEN</span>}
                </p>
                <BalanceBar leftToday={leftToday} dailyCap={datum.dailyCap} />
                <div className="kg-btn-row">
                  <button
                    className="kg-btn kg-btn-danger"
                    onClick={() =>
                      run(datum.frozen ? "Unfreeze" : "Freeze", () =>
                        datum.frozen
                          ? contract!.guardian.unfreezePocket(utxo)
                          : contract!.guardian.freezePocket(utxo),
                      )
                    }
                  >
                    {datum.frozen ? "Unfreeze" : "Freeze"}
                  </button>
                  <button
                    className="kg-btn"
                    onClick={() =>
                      run("Refill +50 ADA", () => contract!.guardian.refillPocket(utxo, 50_000_000n))
                    }
                  >
                    Refill +50
                  </button>
                </div>
                <p className="kg-note">
                  Clean spends: {datum.cleanSpends}/10 · Allowlist: {datum.allowlist.length} ·{" "}
                  {datum.pending ? "Recipient pending 24h unlock" : "No pending recipient"} ·{" "}
                  {datum.capRaiseRequestedAt ? "Cap raise requested" : "No cap raise open"}
                </p>
                <input
                  className="kg-input"
                  placeholder="New recipient key hash (unlocks in 24h)"
                  value={newRecipient}
                  onChange={(e) => setNewRecipient(e.target.value)}
                />
                <button
                  className="kg-btn kg-btn-dark"
                  style={{ marginBottom: 8 }}
                  onClick={() =>
                    run("Add recipient", () =>
                      contract!.guardian.allowRecipientPocket(utxo, newRecipient.trim()),
                    )
                  }
                >
                  Add recipient
                </button>
                <div className="kg-btn-row">
                  <button
                    className="kg-btn kg-btn-dark"
                    onClick={() =>
                      run("Request cap raise", () =>
                        contract!.guardian.requestCapRaisePocket(utxo),
                      )
                    }
                  >
                    Request cap raise
                  </button>
                  <button
                    className="kg-btn kg-btn-dark"
                    onClick={() =>
                      run("Apply cap raise", () =>
                        contract!.guardian.applyCapRaisePocket(
                          utxo,
                          Math.round(Number(newCap) * 1_000_000),
                        ),
                      )
                    }
                  >
                    Apply {newCap} ADA cap
                  </button>
                  <input
                    className="kg-input"
                    style={{ width: 90, marginBottom: 0 }}
                    placeholder="60"
                    value={newCap}
                    onChange={(e) => setNewCap(e.target.value)}
                  />
                </div>
                <p className="kg-note">
                  Large spends (&gt;20 ADA): guardian co-sign, or a 2-of-3 family vote.
                </p>
              </div>
            );
          })}
          <div className="kg-pocket">
            <h3>Inheritance</h3>
            <p className="kg-note">
              Heir: <code>64448317…</code> · Register:{" "}
              <code>addr_test1wz8ydgr2qtvasu9mesk89wn8gvw0hrzlr0a7yjqrqfuvqngr53au2</code>
            </p>
            <p className="kg-note">
              If the guardian is quiet for 90 days, the heir can claim the vault after a
              30-day wait (10-minute demo wait on the demo vault). Any family member can
              veto during the wait. Proven on Preprod — see the run file.
            </p>
          </div>
          <button className="kg-btn kg-btn-dark" style={{ marginTop: 12 }} onClick={refresh}>
            Refresh
          </button>
        </section>
      )}

      <ViewTabs view={view} onView={setView} />
    </div>
  );
}
