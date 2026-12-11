import { ADA } from "../lib";

/** Family overview totals: total in pockets, pocket count, spent today. */
export default function OverviewStats({
  totalInPockets,
  pocketCount,
  spentTodayTotal,
}: {
  totalInPockets: number;
  pocketCount: number;
  spentTodayTotal: number;
}) {
  return (
    <div className="kg-overview" aria-label="Family overview">
      <div className="kg-stat">
        <div className="kg-stat-num">{ADA(totalInPockets)} ADA</div>
        <div className="kg-stat-label">Total in pockets</div>
      </div>
      <div className="kg-stat">
        <div className="kg-stat-num">{pocketCount}</div>
        <div className="kg-stat-label">Pockets</div>
      </div>
      <div className="kg-stat">
        <div className="kg-stat-num">{ADA(spentTodayTotal)} ADA</div>
        <div className="kg-stat-label">Spent today (all pockets)</div>
      </div>
    </div>
  );
}
