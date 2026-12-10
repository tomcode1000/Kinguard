import { useEffect, useMemo, useState } from "react";
import { BrowserWallet, deserializeAddress } from "@meshsdk/core";

import {
  GuardianContract,
  ProtocolSettings,
  type PocketDatum,
  type SettingsDeployment,
} from "kinguard-off-chain";
import { ADA, demeterProvider, TIERS, type View } from "./lib";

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

const card: React.CSSProperties = {
  background: "#1e293b",
  borderRadius: 12,
  padding: 16,
  marginBottom: 12,
};
const bigBtn: React.CSSProperties = {
  fontSize: 18,
  padding: "14px 20px",
  borderRadius: 12,
  border: "none",
  background: "#22c55e",
  color: "#052e16",
  fontWeight: 700,
  cursor: "pointer",
  width: "100%",
};
const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: 10,
  borderRadius: 8,
  border: "1px solid #475569",
  background: "#0f172a",
  color: "#f1f5f9",
  marginBottom: 8,
  boxSizing: "border-box",
};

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

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: 16 }}>
      <h1 style={{ fontSize: 26, marginBottom: 4 }}>KinGuard</h1>
      <p style={{ color: "#94a3b8", marginTop: 0 }}>
        One wallet, four pockets. Kids use crypto safely, grandma is protected from scams, the
        guardian approves the big stuff, and the family agent pays the bills — all within caps.
      </p>

      {!connected ? (
        <button style={bigBtn} onClick={connectWallet}>
          Connect wallet (Eternl)
        </button>
      ) : (
        <button
          style={{ ...bigBtn, background: "#334155", color: "#f1f5f9" }}
          onClick={() => setWallet(null)}
        >
          Disconnect
        </button>
      )}

      <div style={{ display: "flex", gap: 8, margin: "16px 0", flexWrap: "wrap" }}>
        {(["guardian", "child", "grandma", "agent"] as View[]).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            style={{
              padding: "10px 14px",
              borderRadius: 999,
              border: "none",
              cursor: "pointer",
              background: view === v ? "#22c55e" : "#334155",
              color: view === v ? "#052e16" : "#f1f5f9",
              fontWeight: 700,
              textTransform: "capitalize",
            }}
          >
            {v}
          </button>
        ))}
      </div>

      {!provider && <p style={{ color: "#f87171" }}>Set VITE_DEMETER_API_KEY in .env.local first.</p>}
      {provider && !deployment && (
        <p style={{ color: "#fbbf24" }}>
          No Settings deployment in .env.local — run `just settings-init` in off-chain, then copy
          the seed tx hash and auth key hash into .env.local.
        </p>
      )}
      {paused !== null && <p>Protocol {paused ? "PAUSED — all pocket spends blocked" : "not paused"}</p>}
      {status && <p style={{ wordBreak: "break-all" }}>{status}</p>}

      {view === "guardian" && contract && (
        <>
          <div style={card}>
            <h2 style={{ marginTop: 0 }}>Create a pocket</h2>
            <select
              value={newTier}
              onChange={(e) => setNewTier(e.target.value as "0" | "1" | "2")}
              style={inputStyle}
            >
              <option value="0">Child</option>
              <option value="1">Elderly parent</option>
              <option value="2">Agent helper</option>
            </select>
            <input
              style={inputStyle}
              placeholder="Owner payment key hash (hex)"
              value={newOwner}
              onChange={(e) => setNewOwner(e.target.value)}
            />
            <input
              style={inputStyle}
              placeholder="Amount in ADA"
              value={newAmount}
              onChange={(e) => setNewAmount(e.target.value)}
            />
            <button
              style={bigBtn}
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
            <p style={{ color: "#94a3b8", fontSize: 13 }}>
              Caps: 50 ADA per tx, 200 ADA per day. Spends over 20 ADA need the guardian to co-sign.
            </p>
          </div>

          <div style={card}>
            <h2 style={{ marginTop: 0 }}>Global freeze</h2>
            <button
              style={{ ...bigBtn, background: "#ef4444", color: "#fff" }}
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
          </div>
        </>
      )}

      {(view === "child" || view === "grandma" || view === "agent") && (
        <div style={card}>
          <h2 style={{ marginTop: 0 }}>
            {view === "child" ? "My pocket money" : view === "grandma" ? "My pocket" : "Agent pocket"}
          </h2>
          {visiblePockets.length === 0 && <p>No pocket yet. Ask the guardian to create one.</p>}
          {visiblePockets.map(({ utxo, datum }) => {
            const balance = Number(
              utxo.output.amount.find((a: any) => a.unit === "lovelace")?.quantity ?? "0",
            );
            const leftToday = datum.dailyCap - datum.spentToday;
            return (
              <div key={utxo.input.txHash} style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 28, margin: "4px 0" }}>{ADA(balance)} ADA</p>
                <p style={{ color: "#94a3b8", margin: "4px 0" }}>
                  Left today: {ADA(leftToday)} ADA · per tx max: {ADA(datum.perTxCap)} ADA
                  {datum.frozen ? " · FROZEN" : ""}
                </p>
                <p style={{ color: "#94a3b8", margin: "4px 0", fontSize: 13 }}>
                  Clean spends: {datum.cleanSpends}/10 · Curfew:{" "}
                  {datum.tier === 0 ? "07:00–21:00 UTC" : datum.tier === 2 ? "Mon–Fri" : "none"}
                  {datum.pending
                    ? ` · New recipient unlocks ${new Date(datum.pending.addedAt + 86_400_000).toLocaleString()}`
                    : ""}
                </p>
                <button
                  style={{ ...bigBtn, background: "#ef4444", color: "#fff", marginBottom: 8 }}
                  onClick={() =>
                    run("Panic freeze", () => contract!.guardian.panicFreezePocket(utxo))
                  }
                >
                  Panic freeze — stop my pocket now
                </button>
                <input
                  style={inputStyle}
                  placeholder="Pay to address (allowlisted shop/seller)"
                  value={payout}
                  onChange={(e) => setPayout(e.target.value)}
                />
                <input
                  style={inputStyle}
                  placeholder="Amount in ADA"
                  value={amountAda}
                  onChange={(e) => setAmountAda(e.target.value)}
                />
                <button
                  style={bigBtn}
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
        </div>
      )}

      {view === "guardian" && (
        <div style={card}>
          <h2 style={{ marginTop: 0 }}>All pockets</h2>
          {pockets.length === 0 && <p>No pockets yet.</p>}
          {pockets.map(({ utxo, datum }) => {
            const balance = Number(
              utxo.output.amount.find((a: any) => a.unit === "lovelace")?.quantity ?? "0",
            );
            const tierName = ["Child", "Elderly parent", "Agent helper"][datum.tier];
            return (
              <div key={utxo.input.txHash} style={{ borderTop: "1px solid #334155", paddingTop: 8 }}>
                <p>
                  <strong>{tierName}</strong> — {ADA(balance)} ADA · left today{" "}
                  {ADA(datum.dailyCap - datum.spentToday)} ADA {datum.frozen ? "· FROZEN" : ""}
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    style={{ ...bigBtn, background: "#ef4444", color: "#fff" }}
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
                    style={bigBtn}
                    onClick={() =>
                      run("Refill +50 ADA", () => contract!.guardian.refillPocket(utxo, 50_000_000n))
                    }
                  >
                    Refill +50
                  </button>
                </div>
                <p style={{ color: "#94a3b8", fontSize: 13, margin: "8px 0 4px" }}>
                  Clean spends: {datum.cleanSpends}/10 · Allowlist: {datum.allowlist.length} ·{" "}
                  {datum.pending ? "Recipient pending 24h unlock" : "No pending recipient"} ·{" "}
                  {datum.capRaiseRequestedAt ? "Cap raise requested" : "No cap raise open"}
                </p>
                <input
                  style={inputStyle}
                  placeholder="New recipient key hash (unlocks in 24h)"
                  value={newRecipient}
                  onChange={(e) => setNewRecipient(e.target.value)}
                />
                <button
                  style={{ ...bigBtn, background: "#334155", color: "#f1f5f9", marginBottom: 8 }}
                  onClick={() =>
                    run("Add recipient", () =>
                      contract!.guardian.allowRecipientPocket(utxo, newRecipient.trim()),
                    )
                  }
                >
                  Add recipient
                </button>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    style={{ ...bigBtn, background: "#334155", color: "#f1f5f9" }}
                    onClick={() =>
                      run("Request cap raise", () =>
                        contract!.guardian.requestCapRaisePocket(utxo),
                      )
                    }
                  >
                    Request cap raise
                  </button>
                  <button
                    style={{ ...bigBtn, background: "#334155", color: "#f1f5f9" }}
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
                    style={{ ...inputStyle, width: 90, marginBottom: 0 }}
                    placeholder="60"
                    value={newCap}
                    onChange={(e) => setNewCap(e.target.value)}
                  />
                </div>
                <p style={{ color: "#94a3b8", fontSize: 13 }}>
                  Large spends (&gt;20 ADA): guardian co-sign, or a 2-of-3 family vote.
                </p>
              </div>
            );
          })}
          <div style={{ borderTop: "1px solid #334155", paddingTop: 8, marginTop: 12 }}>
            <h3 style={{ margin: "4px 0" }}>Inheritance</h3>
            <p style={{ color: "#94a3b8", fontSize: 13, margin: "4px 0" }}>
              Heir: <code>64448317…</code> · Register:{" "}
              <code>addr_test1wz8ydgr2qtvasu9mesk89wn8gvw0hrzlr0a7yjqrqfuvqngr53au2</code>
            </p>
            <p style={{ color: "#94a3b8", fontSize: 13, margin: "4px 0" }}>
              If the guardian is quiet for 90 days, the heir can claim the vault after a
              30-day wait (10-minute demo wait on the demo vault). Any family member can
              veto during the wait. Proven on Preprod — see the run file.
            </p>
          </div>
          <button style={{ ...bigBtn, background: "#334155", color: "#f1f5f9", marginTop: 12 }} onClick={refresh}>
            Refresh
          </button>
        </div>
      )}
    </div>
  );
}
