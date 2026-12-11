import type { View } from "../lib";

const VIEWS: View[] = ["guardian", "child", "grandma", "agent"];

/** Bottom tab bar — the only view switcher, so each view has one button. */
export default function ViewTabs({
  view,
  onView,
}: {
  view: View;
  onView: (v: View) => void;
}) {
  return (
    <nav className="kg-tabs" aria-label="Views">
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          className="kg-tab"
          aria-current={view === v ? "page" : undefined}
          onClick={() => onView(v)}
        >
          {v}
        </button>
      ))}
    </nav>
  );
}
