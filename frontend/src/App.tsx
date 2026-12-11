import { useEffect, useMemo, useState } from "react";
import { BrowserWallet, deserializeAddress } from "@meshsdk/core";

import {
  GuardianContract,
  ProtocolSettings,
  PER_TX_CAP,
  DAILY_CAP,
  MAX_FEE,
  LARGE_SPEND_THRESHOLD,
  SHIELD_DELAY_MS,
  CLEAN_SPENDS_FOR_RAISE,
  MAX_PER_TX_CAP,
  withinCurfew,
  payoutKeyHash,
  isShieldedPayout,
  type PocketDatum,
  type SettingsDeployment,
} from "kinguard-off-chain";
import {
  ADA,
  demeterProvider,
  TIERS,
  SECTIONS,
  applyTheme,
  initialTheme,
  shortenAddress,
  shortenHash,
  type Page,
  type Section,
  type Theme,
  type View,
} from "./lib";
import ViewTabs from "./components/ViewTabs";
import BalanceBar from "./components/BalanceBar";
import Logo from "./components/Logo";
import Sidebar from "./components/Sidebar";
import Landing from "./components/Landing";
import Connect from "./components/Connect";
import PocketCard from "./components/PocketCard";

/** Spends over 20 ADA inside a pocket need the guardian to co-sign (see on-chain guardian_gate, large_spend_threshold = 20 ADA). */
export function needsGuardianApproval(amountAda: number): boolean {
  return amountAda > LARGE_SPEND_THRESHOLD / 1_000_000;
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

type PocketRow = { utxo: any; datum: PocketDatum };

export type ActivityEntry = {
  id: number;
  time: number;
  label: string;
  pocket: string;
  amountAda?: number;
  txHash?: string;
  status: "Recorded" | "Pending" | "Rejected";
};

type PendingSpend = { row: PocketRow; recipient: string; amountAda: number };
type Receipt = { txHash: string; amountAda: number; pocket: string; recipient: string };

const TIER_NAMES = ["Child", "Elderly parent", "Agent helper"];
const HEIR_HASH = "64448317…";
const INHERITANCE_REGISTER =
  "addr_test1wz8ydgr2qtvasu9mesk89wn8gvw0hrzlr0a7yjqrqfuvqngr53au2";

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [page, setPage] = useState<Page>("landing");
  const [view, setView] = useState<View>("guardian");
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [walletAddress, setWalletAddress] = useState("");
  const [connectError, setConnectError] = useState("");
  const [pockets, setPockets] = useState<PocketRow[]>([]);
  const [paused, setPaused] = useState<boolean | null>(null);
  const [status, setStatus] = useState("");
  const [activities, setActivities] = useState<ActivityEntry[]>([]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [pendingSpend, setPendingSpend] = useState<PendingSpend | null>(null);
  const [sendTxHash, setSendTxHash] = useState("");
  const [selectedActivity, setSelectedActivity] = useState<ActivityEntry | null>(null);
  const [settingsTab, setSettingsTab] = useState("caps");
  const [activityPocket, setActivityPocket] = useState("All");
  const [activityQuery, setActivityQuery] = useState("");
  const [payout, setPayout] = useState("");
  const [amountAda, setAmountAda] = useState("10");
  const [newOwner, setNewOwner] = useState("");
  const [newTier, setNewTier] = useState<"0" | "1" | "2">("0");
  const [newAmount, setNewAmount] = useState("100");
  const [newRecipient, setNewRecipient] = useState("");
  const [newCap, setNewCap] = useState("60");

  const connected = wallet !== null;
  const deployment = useMemo(settingsDeployment, []);
  const provider = useMemo(() => {
    try {
      return demeterProvider();
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const contract = useMemo(() => {
    if (!connected || !provider || !deployment) return null;
    const settings = new ProtocolSettings({ provider, wallet, network: "preprod", deployment });
    return {
      settings,
      guardian: new GuardianContract({ provider, network: "preprod", wallet, settings: settings.ref }),
    };
  }, [connected, provider, deployment, wallet]);

  function pushActivity(entry: Omit<ActivityEntry, "id" | "time">) {
    setActivities((prev) => [
      { ...entry, id: prev.length + 1, time: Date.now() },
      ...prev,
    ]);
  }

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

  async function connectWallet(name: "eternl" | "nami") {
    setConnectError("");
    try {
      const w = await BrowserWallet.enable(name);
      setWallet(w);
      try {
        setWalletAddress(await w.getChangeAddress());
      } catch {
        setWalletAddress("");
      }
      setStatus("Wallet connected.");
      setPage("welcome");
    } catch (err) {
      setConnectError(`Connect failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function disconnect() {
    setWallet(null);
    setWalletAddress("");
    setPockets([]);
    setPaused(null);
    setPage("landing");
  }

  /** Run a contract call, sign + submit, log it in this session's activity. Returns the tx hash or null. */
  async function run(
    label: string,
    pocketName: string,
    amountAda: number | undefined,
    fn: () => Promise<{ txHash: string } | any>,
  ): Promise<string | null> {
    setStatus(`${label}…`);
    try {
      const built = await fn();
      await built.sign();
      await built.submit();
      const txHash = built.txHash as string;
      setStatus(`${label}: ${txHash}`);
      pushActivity({ label, pocket: pocketName, amountAda, txHash, status: "Recorded" });
      await refresh();
      return txHash;
    } catch (err) {
      setStatus(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  const visiblePockets =
    view === "guardian"
      ? pockets
      : pockets.filter((p) => p.datum.tier === TIERS[view as keyof typeof TIERS].tier);

  const totalInPockets = pockets.reduce((sum, p) => sum + pocketBalance(p.utxo), 0);
  const spentTodayTotal = pockets.reduce((sum, p) => sum + p.datum.spentToday, 0);
  const isAppPage = page !== "landing" && page !== "connect" && page !== "welcome";
  const section: Section = (
    page === "overview" || page === "pockets" || page === "security" || page === "activity" || page === "settings"
      ? page
      : "overview"
  ) as Section;

  function goSection(s: Section) {
    setPage(s);
  }

  function goView(v: View) {
    setView(v);
    setPage(v === "guardian" ? "overview" : "pocket");
  }

  function goLanding(anchor?: string) {
    setPage("landing");
    if (anchor) {
      setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  }

  function openApp() {
    setPage(connected ? "overview" : "connect");
  }

  async function doSpend(row: PocketRow, recipient: string, ada: number): Promise<string | null> {
    if (!contract) return null;
    const txHash = await run("Spend", TIER_NAMES[row.datum.tier], ada, () =>
      contract.guardian.spendPocket(
        row.utxo,
        recipient.trim(),
        BigInt(Math.round(ada * 1_000_000)),
      ),
    );
    if (txHash) {
      setReceipt({ txHash, amountAda: ada, pocket: TIER_NAMES[row.datum.tier], recipient: recipient.trim() });
      setPendingSpend(null);
      setPage("receipt");
    }
    return txHash;
  }

  function reviewSpend() {
    const ada = Number(amountAda);
    const row = pockets.find((p) => p.utxo.input.txHash === sendTxHash) ?? visiblePockets[0];
    if (!row) {
      setStatus("No pocket yet. Ask the guardian to create one.");
      return;
    }
    if (!payout.trim()) {
      setStatus("Enter a recipient address first.");
      return;
    }
    if (!(ada > 0)) {
      setStatus("Enter an amount over 0 ADA.");
      return;
    }
    if (needsGuardianApproval(ada)) {
      setPendingSpend({ row, recipient: payout.trim(), amountAda: ada });
      setPage("approve");
      return;
    }
    void doSpend(row, payout.trim(), ada);
  }

  function maxSpendable(row: PocketRow): number {
    const balanceAda = pocketBalance(row.utxo) / 1_000_000;
    return Math.max(
      0,
      Math.min(
        row.datum.perTxCap / 1_000_000,
        (row.datum.dailyCap - row.datum.spentToday) / 1_000_000,
        balanceAda - 1,
      ),
    );
  }

  function copyText(text: string, label: string) {
    try {
      void navigator.clipboard?.writeText(text);
      setStatus(`${label} copied.`);
    } catch {
      setStatus(`${label}: ${text}`);
    }
  }

  function exportReport() {
    try {
      const blob = new Blob([JSON.stringify(activities, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kinguard-activity.json";
      a.click();
      URL.revokeObjectURL(url);
      setStatus("Activity report downloaded.");
    } catch {
      setStatus("Export is not available in this browser.");
    }
  }

  const filteredActivities = activities.filter((a) => {
    if (activityPocket !== "All" && a.pocket !== activityPocket) return false;
    if (activityQuery && !`${a.label} ${a.pocket} ${a.txHash ?? ""}`.toLowerCase().includes(activityQuery.toLowerCase())) return false;
    return true;
  });
  const totalSpent = activities
    .filter((a) => a.label === "Spend" && a.status === "Recorded")
    .reduce((s, a) => s + (a.amountAda ?? 0), 0);
  const approvals = activities.filter((a) => a.label === "Approve spend").length;
  const alerts = activities.filter((a) => a.status === "Rejected").length;

  function pocketActions(row: PocketRow) {
    const { utxo, datum } = row;
    const tierName = TIER_NAMES[datum.tier];
    return (
      <div>
        <div className="kg-btn-row">
          <button
            className="kg-btn kg-btn-danger"
            onClick={() =>
              run(datum.frozen ? "Unfreeze" : "Freeze", tierName, undefined, () =>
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
            onClick={() => run("Refill +50 ADA", tierName, 50, () => contract!.guardian.refillPocket(utxo, 50_000_000n))}
          >
            Refill +50
          </button>
        </div>
        <p className="kg-note">
          Clean spends: {datum.cleanSpends}/{CLEAN_SPENDS_FOR_RAISE} · Allowlist: {datum.allowlist.length} ·{" "}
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
            run("Add recipient", tierName, undefined, () =>
              contract!.guardian.allowRecipientPocket(utxo, newRecipient.trim()),
            )
          }
        >
          Add recipient
        </button>
        <div className="kg-btn-row">
          <button
            className="kg-btn kg-btn-dark"
            onClick={() => run("Request cap raise", tierName, undefined, () => contract!.guardian.requestCapRaisePocket(utxo))}
          >
            Request cap raise
          </button>
          <button
            className="kg-btn kg-btn-dark"
            onClick={() =>
              run("Apply cap raise", tierName, undefined, () =>
                contract!.guardian.applyCapRaisePocket(utxo, Math.round(Number(newCap) * 1_000_000)),
              )
            }
          >
            Apply {newCap} ADA cap
          </button>
          <input
            className="kg-input kg-input-short"
            placeholder="60"
            value={newCap}
            onChange={(e) => setNewCap(e.target.value)}
          />
        </div>
        <p className="kg-note">Large spends (&gt;20 ADA): guardian co-sign, or a 2-of-3 family vote.</p>
      </div>
    );
  }

  const sendRow =
    pockets.find((p) => p.utxo.input.txHash === sendTxHash) ?? visiblePockets[0] ?? pockets[0];

  return (
    <div className="kg-shell">
      <header className="kg-topbar">
        <button type="button" className="kg-brand" onClick={() => goLanding()} aria-label="KinGuard home">
          <Logo size={32} />
          <span className="kg-wordmark">
            Kin<em>Guard</em>
          </span>
        </button>
        <div className="kg-topbar-spacer" />
        {page === "landing" && (
          <nav className="kg-nav-links" aria-label="Landing">
            <button type="button" onClick={() => goLanding()}>Home</button>
            <button type="button" onClick={() => goLanding("pockets")}>Features</button>
            <button type="button" onClick={() => goLanding("rules")}>Security</button>
            <button type="button" onClick={() => goLanding("proof")}>About</button>
          </nav>
        )}
        <button
          type="button"
          className="kg-theme-toggle"
          aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          onClick={() => setTheme(theme === "light" ? "dark" : "light")}
        >
          {theme === "light" ? "☾ Dark" : "☀ Light"}
        </button>
        {!connected ? (
          <button className="kg-btn kg-connect" onClick={() => setPage("connect")}>
            Connect Wallet
          </button>
        ) : (
          <button type="button" className="kg-wallet-chip" onClick={() => setPage("welcome")} title={walletAddress}>
            {walletAddress ? shortenAddress(walletAddress) : "Wallet"}
          </button>
        )}
      </header>

      {!provider && <p className="kg-alert">Set VITE_DEMETER_API_KEY in .env.local first.</p>}
      {provider && !deployment && (
        <p className="kg-warn">
          No Settings deployment in .env.local — run `just settings-init` in off-chain, then copy
          the seed tx hash and auth key hash into .env.local.
        </p>
      )}
      {paused !== null && isAppPage && (
        <p>
          Protocol {paused ? "PAUSED — all pocket spends blocked" : "not paused"}
          {paused && <span className="kg-badge kg-badge-paused">PAUSED</span>}
        </p>
      )}
      {status && <p className="kg-status">{status}</p>}

      {page === "landing" && (
        <Landing
          onConnect={() => setPage("connect")}
          onOpenApp={openApp}
          onPocket={(v) => {
            setView(v);
            setPage(connected ? (v === "guardian" ? "overview" : "pocket") : "connect");
          }}
        />
      )}

      {page === "connect" && (
        <Connect error={connectError} onSelect={(name) => void connectWallet(name)} onBack={() => setPage("landing")} />
      )}

      {page === "welcome" && (
        <div className="kg-center">
          <span className="kg-eyebrow">✓ Wallet Connected</span>
          <h1>
            Welcome <span className="kg-accent">Back!</span>
          </h1>
          <p className="kg-lede">Your KinGuard wallet is ready to use.</p>
          <section className="kg-card" style={{ maxWidth: 480, margin: "0 auto 12px", textAlign: "left" }}>
            <p className="kg-muted" style={{ margin: "0 0 4px" }}>Wallet Address</p>
            <div className="kg-row">
              <strong>{walletAddress ? shortenAddress(walletAddress) : "Connected"}</strong>
              <span className="kg-badge kg-badge-ok">Connected</span>
            </div>
            {walletAddress && (
              <button type="button" className="kg-copy-btn" style={{ marginTop: 8 }} onClick={() => copyText(walletAddress, "Wallet address")}>
                Copy address
              </button>
            )}
          </section>
          <button type="button" className="kg-btn" style={{ maxWidth: 480 }} onClick={() => setPage("overview")}>
            Go to Dashboard
          </button>
          <button type="button" className="kg-btn kg-btn-outline" style={{ maxWidth: 480, marginTop: 8 }} onClick={disconnect}>
            Disconnect
          </button>
        </div>
      )}

      {isAppPage && (
        <div className="kg-layout">
          <Sidebar section={section} onSection={goSection} />
          <div className="kg-content">
            <div className="kg-chips" role="navigation" aria-label="Sections">
              {SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="kg-chip"
                  aria-current={section === s.id ? "page" : undefined}
                  onClick={() => goSection(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {page === "overview" && (
              <div>
                <h1>Family overview</h1>
                <p className="kg-lede">One wallet. Four pockets. Complete control.</p>
                <div className="kg-overview" aria-label="Family overview">
                  <div className="kg-stat">
                    <div className="kg-stat-num">{ADA(totalInPockets)} ADA</div>
                    <div className="kg-stat-label">Total in pockets</div>
                  </div>
                  <div className="kg-stat">
                    <div className="kg-stat-num">{pockets.length}</div>
                    <div className="kg-stat-label">Pockets</div>
                  </div>
                  <div className="kg-stat">
                    <div className="kg-stat-num">{ADA(spentTodayTotal)} ADA</div>
                    <div className="kg-stat-label">Spent today (all pockets)</div>
                  </div>
                </div>
                {contract && (
                  <button type="button" className="kg-btn" style={{ marginBottom: 12 }} onClick={() => setPage("create")}>
                    Create a pocket +
                  </button>
                )}
                {pockets.length === 0 && <p>No pockets yet.</p>}
                {pockets.map((row) => (
                  <PocketCard
                    key={row.utxo.input.txHash}
                    name={TIER_NAMES[row.datum.tier]}
                    subtitle={["Family Owner", "Spending Pocket", "Protected Pocket", "Helper Pocket"][row.datum.tier] ?? "Pocket"}
                    balance={pocketBalance(row.utxo)}
                    leftToday={row.datum.dailyCap - row.datum.spentToday}
                    dailyCap={row.datum.dailyCap}
                    perTxCap={row.datum.perTxCap}
                    cleanSpends={row.datum.tier === 1 ? null : row.datum.cleanSpends}
                    frozen={row.datum.frozen}
                    allowlistCount={row.datum.allowlist.length}
                    onOpen={() => {
                      setView(row.datum.tier === 0 ? "child" : row.datum.tier === 1 ? "grandma" : "agent");
                      setPage("pocket");
                    }}
                  />
                ))}
                <section className="kg-card">
                  <h2>All pockets</h2>
                  {pockets.length === 0 && <p>No pockets yet.</p>}
                  {pockets.map((row) => (
                    <div key={row.utxo.input.txHash} className="kg-pocket">
                      <p>
                        <strong>{TIER_NAMES[row.datum.tier]}</strong> — {ADA(pocketBalance(row.utxo))} ADA · left
                        today {ADA(row.datum.dailyCap - row.datum.spentToday)} ADA{" "}
                        {row.datum.frozen && <span className="kg-badge kg-badge-frozen">FROZEN</span>}
                      </p>
                    </div>
                  ))}
                  <button className="kg-btn kg-btn-dark" style={{ marginTop: 12 }} onClick={refresh}>
                    Refresh
                  </button>
                </section>
              </div>
            )}

            {page === "pockets" && (
              <div>
                <h1>Pocket Management</h1>
                <p className="kg-lede">Manage each pocket&apos;s rules and actions.</p>
                {pockets.length === 0 && <p>No pockets yet.</p>}
                {pockets.map((row) => (
                  <PocketCard
                    key={row.utxo.input.txHash}
                    name={TIER_NAMES[row.datum.tier]}
                    subtitle={["Family Owner", "Spending Pocket", "Protected Pocket", "Helper Pocket"][row.datum.tier] ?? "Pocket"}
                    balance={pocketBalance(row.utxo)}
                    leftToday={row.datum.dailyCap - row.datum.spentToday}
                    dailyCap={row.datum.dailyCap}
                    perTxCap={row.datum.perTxCap}
                    cleanSpends={row.datum.tier === 1 ? null : row.datum.cleanSpends}
                    frozen={row.datum.frozen}
                    allowlistCount={row.datum.allowlist.length}
                    onOpen={() => {
                      setView(row.datum.tier === 0 ? "child" : row.datum.tier === 1 ? "grandma" : "agent");
                      setPage("pocket");
                    }}
                    actions={contract ? pocketActions(row) : undefined}
                  />
                ))}
                {contract && (
                  <button type="button" className="kg-btn" onClick={() => setPage("create")}>
                    Create a pocket +
                  </button>
                )}
              </div>
            )}

            {page === "security" && (
              <div>
                <h1>Security &amp; Safety</h1>
                <p className="kg-lede">Set rules, enable protection and manage inheritance.</p>
                <section className="kg-card">
                  <h2>{paused ? "Unpause all pockets" : "Pause all pockets"}</h2>
                  <p className="kg-muted">Freezes all pockets at once.</p>
                  <button
                    className="kg-btn kg-btn-danger"
                    disabled={!contract}
                    onClick={() =>
                      run(paused ? "Unpause" : "Pause", "Guardian", undefined, async () => {
                        const p = await contract!.settings.proposePaused(!paused);
                        await p.built.sign();
                        await p.built.submit();
                        return contract!.settings.apply();
                      })
                    }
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
            )}

            {page === "activity" && (
              <div>
                <h1>Activity Overview</h1>
                <p className="kg-lede">Track your family&apos;s activity and spending trends.</p>
                <div className="kg-overview">
                  <div className="kg-stat"><div className="kg-stat-num">{activities.length}</div><div className="kg-stat-label">Transactions (this session)</div></div>
                  <div className="kg-stat"><div className="kg-stat-num">{ADA(Math.round(totalSpent * 1_000_000))} ADA</div><div className="kg-stat-label">Total Spent</div></div>
                  <div className="kg-stat"><div className="kg-stat-num">{approvals}</div><div className="kg-stat-label">Approvals</div></div>
                  <div className="kg-stat"><div className="kg-stat-num">{alerts}</div><div className="kg-stat-label">Alerts</div></div>
                </div>
                <section className="kg-card">
                  <div className="kg-row">
                    <h2>Transaction History</h2>
                    <button type="button" className="kg-btn kg-btn-outline" style={{ width: "auto", minHeight: 40, fontSize: 14 }} onClick={exportReport}>
                      Export Report
                    </button>
                  </div>
                  <input
                    className="kg-input"
                    placeholder="Search transactions…"
                    value={activityQuery}
                    onChange={(e) => setActivityQuery(e.target.value)}
                  />
                  <select
                    className="kg-input"
                    value={activityPocket}
                    onChange={(e) => setActivityPocket(e.target.value)}
                    aria-label="Filter by pocket"
                  >
                    <option value="All">All Pockets</option>
                    {TIER_NAMES.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                  {filteredActivities.length === 0 ? (
                    <div className="kg-empty">
                      <p><strong>No activity yet</strong></p>
                      <p>Transactions will appear here.</p>
                    </div>
                  ) : (
                    <div className="kg-table-wrap">
                      <table className="kg-table">
                        <thead>
                          <tr><th>Date &amp; Time</th><th>Pocket</th><th>Event</th><th>Amount</th><th>Status</th></tr>
                        </thead>
                        <tbody>
                          {filteredActivities.map((a) => (
                            <tr key={a.id} data-clickable="true" onClick={() => setSelectedActivity(a)}>
                              <td>{new Date(a.time).toLocaleString()}</td>
                              <td>{a.pocket}</td>
                              <td>{a.label}</td>
                              <td>{a.amountAda === undefined ? "—" : `${ADA(Math.round(a.amountAda * 1_000_000))} ADA`}</td>
                              <td>{a.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
                {selectedActivity && (
                  <section className="kg-card">
                    <h2>Audit Details</h2>
                    <p className="kg-muted">
                      {selectedActivity.label} · {selectedActivity.pocket} ·{" "}
                      {new Date(selectedActivity.time).toLocaleString()}
                    </p>
                    <p>Amount: {selectedActivity.amountAda === undefined ? "—" : `${ADA(Math.round(selectedActivity.amountAda * 1_000_000))} ADA`}</p>
                    <p>Fee cap: {ADA(MAX_FEE)} ADA · Network: Cardano Preprod</p>
                    {selectedActivity.txHash && (
                      <p>
                        Transaction Hash: <code>{shortenHash(selectedActivity.txHash)}</code>{" "}
                        <button type="button" className="kg-copy-btn" onClick={() => copyText(selectedActivity.txHash!, "Transaction hash")}>
                          Copy
                        </button>
                      </p>
                    )}
                    <p>Status: {selectedActivity.status}</p>
                    <button type="button" className="kg-btn kg-btn-outline" onClick={() => setSelectedActivity(null)}>
                      Close details
                    </button>
                  </section>
                )}
                <section className="kg-card">
                  <h2>Spent by Pocket</h2>
                  {activities.filter((a) => a.label === "Spend").length === 0 ? (
                    <p className="kg-muted">No spends yet this session. Bars appear here from real activity.</p>
                  ) : (
                    TIER_NAMES.map((name) => {
                      const spent = activities
                        .filter((a) => a.label === "Spend" && a.pocket === name)
                        .reduce((s, a) => s + (a.amountAda ?? 0), 0);
                      if (spent === 0) return null;
                      return (
                        <p key={name} className="kg-muted">
                          {name}: {ADA(Math.round(spent * 1_000_000))} ADA
                        </p>
                      );
                    })
                  )}
                </section>
              </div>
            )}

            {page === "settings" && (
              <div>
                <h1>Spending Rules</h1>
                <p className="kg-lede">Set limits and controls for your family.</p>
                <div className="kg-settings-tabs" role="tablist" aria-label="Spending rules">
                  {[
                    { id: "caps", label: "Spending Caps" },
                    { id: "allowlist", label: "Allowlist" },
                    { id: "curfew", label: "Curfew" },
                    { id: "inheritance", label: "Inheritance" },
                    { id: "vote", label: "Family Voting" },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="kg-settings-tab"
                      role="tab"
                      aria-current={settingsTab === t.id ? "page" : undefined}
                      onClick={() => setSettingsTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {settingsTab === "caps" && (
                  <section className="kg-card">
                    <h2>Per-transaction cap: {ADA(PER_TX_CAP)} ADA</h2>
                    <p className="kg-muted">Per-day cap: {ADA(DAILY_CAP)} ADA. Caps are set in the validator.</p>
                    <p className="kg-muted">
                      After {CLEAN_SPENDS_FOR_RAISE} clean small spends, the guardian can raise a
                      pocket&apos;s per-transaction cap. Hard max: {ADA(MAX_PER_TX_CAP)} ADA.
                    </p>
                    {pockets.length === 0 && <p>No pockets yet.</p>}
                    {pockets.map((row) => (
                      <div key={row.utxo.input.txHash} className="kg-pocket">
                        <p>
                          <strong>{TIER_NAMES[row.datum.tier]}</strong> — per tx {ADA(row.datum.perTxCap)} ADA ·
                          clean spends {row.datum.cleanSpends}/{CLEAN_SPENDS_FOR_RAISE} ·{" "}
                          {row.datum.capRaiseRequestedAt ? "Cap raise requested" : "No cap raise open"}
                        </p>
                        {contract && (
                          <div className="kg-btn-row">
                            <button
                              className="kg-btn kg-btn-dark"
                              onClick={() => run("Request cap raise", TIER_NAMES[row.datum.tier], undefined, () => contract.guardian.requestCapRaisePocket(row.utxo))}
                            >
                              Request cap raise
                            </button>
                            <button
                              className="kg-btn kg-btn-dark"
                              onClick={() =>
                                run("Apply cap raise", TIER_NAMES[row.datum.tier], undefined, () =>
                                  contract.guardian.applyCapRaisePocket(row.utxo, Math.round(Number(newCap) * 1_000_000)),
                                )
                              }
                            >
                              Apply {newCap} ADA cap
                            </button>
                            <input
                              className="kg-input kg-input-short"
                              placeholder="60"
                              value={newCap}
                              onChange={(e) => setNewCap(e.target.value)}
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
                    <p className="kg-muted">Only allowlisted addresses can be paid without guardian approval. New recipients unlock after 24h.</p>
                    {pockets.length === 0 && <p>No pockets yet.</p>}
                    {pockets.map((row) => (
                      <div key={row.utxo.input.txHash} className="kg-pocket">
                        <p><strong>{TIER_NAMES[row.datum.tier]}</strong> — {row.datum.allowlist.length} addresses</p>
                        {row.datum.allowlist.map((h) => (
                          <p key={h} className="kg-muted"><code>{shortenHash(h)}</code></p>
                        ))}
                        {row.datum.pending && (
                          <p className="kg-muted">
                            Recipient pending 24h unlock:{" "}
                            {new Date(row.datum.pending.addedAt + SHIELD_DELAY_MS).toLocaleString()}
                          </p>
                        )}
                        {contract && (
                          <div>
                            <input
                              className="kg-input"
                              placeholder="New recipient key hash (unlocks in 24h)"
                              value={newRecipient}
                              onChange={(e) => setNewRecipient(e.target.value)}
                            />
                            <button
                              className="kg-btn kg-btn-dark"
                              onClick={() =>
                                run("Add recipient", TIER_NAMES[row.datum.tier], undefined, () =>
                                  contract.guardian.allowRecipientPocket(row.utxo, newRecipient.trim()),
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
                    <p>Child: 07:00–21:00 UTC</p>
                    <p>Agent: Monday–Friday</p>
                    <p>Grandma: no curfew</p>
                  </section>
                )}

                {settingsTab === "inheritance" && (
                  <section className="kg-card">
                    <h2>Inheritance</h2>
                    <p className="kg-muted">Named heir: <code>{HEIR_HASH}</code></p>
                    <p>Guardian inactive for 90 days, then a 30-day wait before the heir can claim.</p>
                    <p>Any family member can veto during the wait.</p>
                  </section>
                )}

                {settingsTab === "vote" && (
                  <section className="kg-card">
                    <h2>Family Voting</h2>
                    <p className="kg-muted">Large spends over 20 ADA can be approved by 2-of-3 family members instead of the guardian alone. Each member counts once.</p>
                    {pockets.length === 0 && <p>No pockets yet — family members come from a pocket&apos;s datum.</p>}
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
            )}

            {(view === "child" || view === "grandma" || view === "agent") && page === "pocket" && (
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
                          ? ` · New recipient unlocks ${new Date(datum.pending.addedAt + SHIELD_DELAY_MS).toLocaleString()}`
                          : ""}
                      </p>
                      <p className="kg-muted">Allowlist: {datum.allowlist.length} addresses</p>
                      <div className="kg-btn-row">
                        <button
                          className="kg-btn kg-btn-danger"
                          style={{ marginBottom: 8 }}
                          onClick={() =>
                            run("Panic freeze", TIER_NAMES[datum.tier], undefined, () => contract!.guardian.panicFreezePocket(utxo))
                          }
                        >
                          Panic freeze — stop my pocket now
                        </button>
                        <button
                          className="kg-btn"
                          style={{ marginBottom: 8 }}
                          onClick={() => {
                            setSendTxHash(utxo.input.txHash);
                            setPage("send");
                          }}
                        >
                          {view === "agent" ? "Pay bill" : "Spend"}
                        </button>
                      </div>
                      <button
                        className="kg-btn kg-btn-dark"
                        onClick={() => run("Refill +50 ADA", TIER_NAMES[datum.tier], 50, () => contract!.guardian.refillPocket(utxo, 50_000_000n))}
                      >
                        Add funds +50 ADA
                      </button>
                    </div>
                  );
                })}
              </section>
            )}

            {page === "send" && (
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
                      onChange={(e) => setSendTxHash(e.target.value)}
                    >
                      {pockets.map((p) => (
                        <option key={p.utxo.input.txHash} value={p.utxo.input.txHash}>
                          {TIER_NAMES[p.datum.tier]} — {ADA(pocketBalance(p.utxo))} ADA
                        </option>
                      ))}
                    </select>
                    <label className="kg-label" htmlFor="send-recipient">Recipient Address</label>
                    <input
                      id="send-recipient"
                      className="kg-input"
                      placeholder="Pay to address (allowlisted shop/seller)"
                      value={payout}
                      onChange={(e) => setPayout(e.target.value)}
                    />
                    <label className="kg-label" htmlFor="send-amount">Amount (ADA)</label>
                    <input
                      id="send-amount"
                      className="kg-input"
                      placeholder="Amount in ADA"
                      value={amountAda}
                      onChange={(e) => setAmountAda(e.target.value)}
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
                            setAmountAda(v.toFixed(2));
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
                        {Number(amountAda) <= sendRow.datum.perTxCap / 1_000_000 ? "✓" : "✗"} Per-transaction cap {ADA(sendRow.datum.perTxCap)} ADA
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
                              : "New recipient — needs guardian co-sign, unlocks after 24h.";
                          } catch {
                            return "Recipient: enter an address to check the allowlist.";
                          }
                        })()}
                      </p>
                      <p className={withinCurfew(sendRow.datum.tier, Date.now()) ? "kg-check" : "kg-check-bad"}>
                        {withinCurfew(sendRow.datum.tier, Date.now()) ? "✓" : "✗"} Curfew:{" "}
                        {sendRow.datum.tier === 0 ? "07:00–21:00 UTC" : sendRow.datum.tier === 2 ? "Mon–Fri" : "none"}
                      </p>
                    </div>
                    <button className="kg-btn" onClick={reviewSpend}>
                      Review &amp; Send
                    </button>
                  </div>
                )}
              </section>
            )}

            {page === "approve" && pendingSpend && (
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
                  <button
                    className="kg-btn kg-btn-outline"
                    onClick={() => {
                      pushActivity({ label: "Approve spend", pocket: TIER_NAMES[pendingSpend.row.datum.tier], amountAda: pendingSpend.amountAda, status: "Rejected" });
                      setPendingSpend(null);
                      setPage("send");
                      setStatus("Spend rejected by guardian.");
                    }}
                  >
                    ✕ Reject
                  </button>
                  <button
                    className="kg-btn"
                    onClick={async () => {
                      pushActivity({ label: "Approve spend", pocket: TIER_NAMES[pendingSpend.row.datum.tier], amountAda: pendingSpend.amountAda, status: "Recorded" });
                      await doSpend(pendingSpend.row, pendingSpend.recipient, pendingSpend.amountAda);
                    }}
                  >
                    ✓ Approve
                  </button>
                </div>
              </section>
            )}

            {page === "receipt" && receipt && (
              <section className="kg-card kg-center">
                <div className="kg-success-mark">✓</div>
                <h1>Transaction Successful!</h1>
                <p className="kg-lede">Your transaction has been processed.</p>
                <p>Amount Sent: <strong>{ADA(Math.round(receipt.amountAda * 1_000_000))} ADA</strong></p>
                <p>
                  Transaction Hash: <code>{shortenHash(receipt.txHash)}</code>{" "}
                  <button type="button" className="kg-copy-btn" onClick={() => copyText(receipt.txHash, "Transaction hash")}>
                    Copy
                  </button>
                </p>
                <p className="kg-muted">Pocket: {receipt.pocket} · Network: Cardano Preprod</p>
                <button type="button" className="kg-btn" onClick={() => setPage("activity")}>
                  View in Activity Log
                </button>
                <button type="button" className="kg-btn kg-btn-outline" style={{ marginTop: 8 }} onClick={() => setPage("overview")}>
                  Back to Dashboard
                </button>
              </section>
            )}

            {page === "create" && (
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
                        borderColor: newTier === t.tier ? "var(--green)" : undefined,
                        textAlign: "left",
                      }}
                      aria-pressed={newTier === t.tier}
                      onClick={() => setNewTier(t.tier)}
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
                  value={newOwner}
                  onChange={(e) => setNewOwner(e.target.value)}
                />
                <label className="kg-label" htmlFor="create-amount">Initial Amount (ADA)</label>
                <input
                  id="create-amount"
                  className="kg-input"
                  placeholder="Amount in ADA"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                />
                <div className="kg-quick-row">
                  {["25", "50", "100"].map((v) => (
                    <button key={v} type="button" className="kg-btn kg-btn-outline" onClick={() => setNewAmount(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                <p className="kg-note">
                  Spending Limit (Daily): {ADA(DAILY_CAP)} ADA · Per transaction: {ADA(PER_TX_CAP)} ADA
                </p>
                <div className="kg-btn-row">
                  <button type="button" className="kg-btn kg-btn-outline" onClick={() => setPage("pockets")}>
                    ← Back
                  </button>
                  <button
                    className="kg-btn"
                    disabled={!contract}
                    onClick={() =>
                      run("Create pocket", TIER_NAMES[Number(newTier)], Number(newAmount), async () => {
                        const changeAddress = await wallet!.getChangeAddress();
                        const guardianKeyHash = deserializeAddress(changeAddress).pubKeyHash;
                        return contract!.guardian.createPocket(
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
                    Create Pocket
                  </button>
                </div>
              </section>
            )}

            {view === "guardian" && page === "pocket" && setPage && (
              <div>
                <h1>Guardian</h1>
                <p className="kg-lede">Family Owner. See the overview for all pockets.</p>
                <button type="button" className="kg-btn" onClick={() => setPage("overview")}>
                  Go to Overview
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {isAppPage && <ViewTabs view={view} onView={goView} />}
    </div>
  );
}
