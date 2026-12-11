/** Left-today progress bar. Text stays the source of truth; the bar is visual only. */
export default function BalanceBar({
  leftToday,
  dailyCap,
}: {
  leftToday: number;
  dailyCap: number;
}) {
  const pct = dailyCap > 0 ? Math.max(0, Math.min(100, (leftToday / dailyCap) * 100)) : 0;
  return (
    <div
      className="kg-bar"
      role="progressbar"
      aria-label="Left today"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={`kg-bar-fill${pct <= 25 ? " kg-bar-fill-low" : ""}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
