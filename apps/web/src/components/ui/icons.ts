import type { CSSProperties } from "react";

/** Lucide icon sizes (docs/DESIGN.md, section 3): 16 px in buttons, 18 px in tabs. */
export const ICON = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;
export const TAB_ICON = { size: 18, strokeWidth: 1.75, "aria-hidden": true } as const;

/** How far along its range `value` is, in percent from 0 to 100. */
export function fillPercent(value: number, min: number, max: number): number {
  const share = max > min ? (value - min) / (max - min) : 0;
  return Number.isFinite(share) ? Math.min(100, Math.max(0, share * 100)) : 0;
}

/** The style a slider's track fill reads (`--fill` in styles.css). */
export function sliderFill(value: number, min: number, max: number): CSSProperties {
  return { "--fill": `${fillPercent(value, min, max).toFixed(2)}%` } as CSSProperties;
}
