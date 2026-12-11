/** KinGuard mark: a shield with a family of three, drawn as SVG (no photo, no stock art). */
export default function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label="KinGuard logo"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M24 3 L42 9 V22 C42 34 34 42 24 45 C14 42 6 34 6 22 V9 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <circle cx="17" cy="20" r="3.4" fill="currentColor" />
      <circle cx="31" cy="20" r="3.4" fill="currentColor" />
      <circle cx="24" cy="26" r="4" fill="currentColor" />
      <path
        d="M11 34 C12 29 15 27 17 27 C19 27 22 29 23 34"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M25 34 C26 29 29 27 31 27 C33 27 36 29 37 34"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
