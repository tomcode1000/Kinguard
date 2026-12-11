import { SECTIONS, type Section } from "../lib";

/** Desktop sidebar: the five dashboard sections. Hidden on mobile (chips instead). */
export default function Sidebar({
  section,
  onSection,
}: {
  section: Section;
  onSection: (s: Section) => void;
}) {
  return (
    <aside className="kg-sidebar" aria-label="Sections">
      {SECTIONS.map((s) => (
        <button
          key={s.id}
          type="button"
          className="kg-side-btn"
          aria-current={section === s.id ? "page" : undefined}
          onClick={() => onSection(s.id)}
        >
          {s.label}
        </button>
      ))}
      <div className="kg-side-foot">Family protected on Cardano</div>
    </aside>
  );
}
