/**
 * Ids for gradients inside one `<svg>`. Several drawings share a page (the table, the ball
 * palette) and an export copies a drawing into a file of its own, so every id carries a prefix
 * made from React's `useId`, with the characters that cannot appear in `url(#...)` removed.
 */
export function svgIdPrefix(reactId: string): string {
  return `baize-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`;
}

/** The paint reference for an id: `url(#id)`. */
export function paint(id: string): string {
  return `url(#${id})`;
}
