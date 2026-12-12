import { BLACKBALL_KINDS, POOL_KINDS } from "./presets/balls";
import type { BallKind, BallSetSpec, BallStyle, GameType, PoolNumber } from "./types";

/*
 * Ball styles for pool-type tables (pool and blackball): reds and yellows, or spots and stripes.
 * Any pool-type table can be played with either; the table's game only picks the default. The
 * style changes which kinds a set holds, never the sizes or masses of its balls.
 *
 * Switching a layout from one style to the other maps the groups onto each other: solids (1 to
 * 7) and reds, stripes (9 to 15) and yellows, the 8 and the black. Which solid a red becomes is
 * not recorded anywhere, so reds take the lowest free numbers in the order they appear; going
 * back and forth keeps the groups and positions, not the numbers.
 */

/** The styles, in the order they are offered. */
export const BALL_STYLES: readonly { id: BallStyle; name: string }[] = [
  { id: "reds-yellows", name: "Reds and yellows" },
  { id: "spots-stripes", name: "Spots and stripes" },
];

/** The style a table of this game starts with; snooker has none. */
export function defaultBallStyle(game: GameType): BallStyle | undefined {
  switch (game) {
    case "snooker":
      return undefined;
    case "pool":
      return "spots-stripes";
    case "blackball":
      return "reds-yellows";
  }
}

/** The kinds a set of this style holds, with how many of each. */
export function ballStyleKinds(style: BallStyle): BallSetSpec["kinds"] {
  return style === "reds-yellows" ? BLACKBALL_KINDS : POOL_KINDS;
}

/**
 * The same set in another style: same sizes, masses and restitution, the style's kinds. A set
 * without a style (snooker) and a set already in the style are returned as they are.
 */
export function withBallStyle(set: BallSetSpec, style: BallStyle): BallSetSpec {
  if (set.style === undefined || set.style === style) return set;
  return { ...set, style, kinds: ballStyleKinds(style) };
}

function poolNumber(kind: BallKind): number {
  const n = Number(kind);
  return Number.isInteger(n) && n >= 1 && n <= 15 ? n : 0;
}

/**
 * The balls with their kinds in the given style. Order and every other field are kept; a ball
 * whose kind does not change is returned as the same object.
 *
 * To reds and yellows: 1 to 7 become reds, 8 the black, 9 to 15 yellows. To spots and stripes:
 * reds become the lowest numbers 1 to 7 not already on the table, yellows the lowest of 9 to 15,
 * the black the 8 (if it is free). A ball for which no number is left, and every kind that has
 * no counterpart (the cue ball, snooker colours), keeps its kind; the layout's sanitiser drops
 * what the set cannot hold.
 */
export function restyleBalls<T extends { readonly kind: BallKind }>(
  balls: readonly T[],
  style: BallStyle,
): T[] {
  if (style === "reds-yellows") {
    return balls.map((b) => {
      const n = poolNumber(b.kind);
      if (n === 0) return b;
      const kind: BallKind = n < 8 ? "red" : n === 8 ? "black" : "yellow";
      return { ...b, kind };
    });
  }
  const used = new Set<number>(balls.map((b) => poolNumber(b.kind)).filter((n) => n > 0));
  const take = (from: number, to: number): number => {
    for (let n = from; n <= to; n++) {
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
    return 0;
  };
  return balls.map((b) => {
    let n = 0;
    if (b.kind === "red") n = take(1, 7);
    else if (b.kind === "yellow") n = take(9, 15);
    else if (b.kind === "black") n = take(8, 8);
    return n === 0 ? b : { ...b, kind: String(n) as PoolNumber };
  });
}
