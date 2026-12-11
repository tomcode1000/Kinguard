import type { ReactNode } from "react";
import { ADA } from "../lib";
import BalanceBar from "./BalanceBar";

/** One pocket summary card: balance, left today, caps, clean spends, actions. */
export default function PocketCard({
  name,
  subtitle,
  balance,
  leftToday,
  dailyCap,
  perTxCap,
  cleanSpends,
  frozen,
  allowlistCount,
  onOpen,
  actions,
}: {
  name: string;
  subtitle: string;
  balance: number;
  leftToday: number;
  dailyCap: number;
  perTxCap: number;
  cleanSpends: number | null;
  frozen: boolean;
  allowlistCount: number;
  onOpen?: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className="kg-card">
      <div className="kg-row">
        <div>
          <h3 style={{ margin: 0 }}>
            {name}
            {frozen && <span className="kg-badge kg-badge-frozen">FROZEN</span>}
            {!frozen && <span className="kg-badge kg-badge-ok">Active</span>}
          </h3>
          <p className="kg-muted" style={{ margin: "4px 0 0" }}>{subtitle}</p>
        </div>
        {onOpen && (
          <button type="button" className="kg-btn kg-btn-outline" style={{ width: "auto", minHeight: 40, fontSize: 14 }} onClick={onOpen}>
            Open
          </button>
        )}
      </div>
      <p className="kg-balance kg-balance-sm">{ADA(balance)} ADA</p>
      <BalanceBar leftToday={leftToday} dailyCap={dailyCap} />
      <p className="kg-muted">
        Left today: {ADA(leftToday)} ADA · per tx max: {ADA(perTxCap)} ADA · daily cap:{" "}
        {ADA(dailyCap)} ADA
      </p>
      <p className="kg-muted">
        Clean spends: {cleanSpends === null ? "—" : `${cleanSpends}/10`} · Allowlist: {allowlistCount}
      </p>
      {actions}
    </div>
  );
}
