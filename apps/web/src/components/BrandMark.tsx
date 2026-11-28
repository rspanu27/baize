/**
 * Baize's mark: a cue ball seen from above with the tip's contact point on it, as in the shot
 * panel's tip widget. The favicon in index.html is the same drawing.
 */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="10" cy="10" r="8.25" fill="var(--text)" />
      <circle cx="10" cy="10" r="8.25" fill="none" stroke="var(--bg)" strokeOpacity="0.2" />
      <circle cx="7.6" cy="7.4" r="1.9" fill="var(--bg)" />
    </svg>
  );
}
