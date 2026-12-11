import type { Theme } from "../lib";

/** Light/dark switch in the top bar. The theme itself lives in App state. */
export default function ThemeToggle({
  theme,
  onToggle,
}: {
  theme: Theme;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="kg-theme-toggle"
      aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
      onClick={onToggle}
    >
      {theme === "light" ? "☾ Dark" : "☀ Light"}
    </button>
  );
}
