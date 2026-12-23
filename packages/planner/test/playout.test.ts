import { getTablePreset } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { getPlayerLevel } from "../src/levels";
import { positionValue } from "../src/position";
import { DEFAULT_SEARCH_OPTIONS, planRoute } from "../src/search";
import { makeContext } from "../src/shots";
import { MEDIUM, must, runnerFor } from "./helpers";
import { humanErrors, randomLayout, seeded, valueOfAdvice } from "./playout";
import type { Game } from "./playout";

/**
 * The planner's advice followed by a simulated player whose errors are written on their own
 * (`playout.ts`). The comparison with an earlier planner needs many minutes and is in
 * docs/PROGRESS.md; this keeps a small part of it: what the planner promises is what happens.
 */
const GAMES: readonly (readonly [Game, string])[] = [
  ["nine-ball", "pool-9@1"],
  ["eight-ball", "blackball-7@1"],
  ["snooker", "snooker-12@1"],
];

describe("a player who follows the planner", () => {
  test.each(GAMES)("makes the pots about as often as promised at %s", (game, tableId) => {
    const table = must(getTablePreset(tableId), tableId);
    let made = 0;
    let promised = 0;
    let n = 0;
    for (const levelId of ["club", "strong"]) {
      const level = must(getPlayerLevel(levelId), levelId);
      for (let seed = 1; seed <= 6; seed++) {
        // A layout with something to pot, so that the shots are of all kinds but the hopeless.
        const rand = seeded(seed);
        let start = randomLayout(table, game, rand);
        for (let k = 0; k < 200; k++) {
          const pos = { ...start, cueBallId: "cue" };
          const input = { table, ...pos, level, cloth: MEDIUM, run: runnerFor(table) };
          if (positionValue(makeContext(input), pos) >= 0.5) break;
          start = randomLayout(table, game, rand);
        }
        const v = valueOfAdvice(
          table,
          start,
          level,
          (input) => planRoute(input, { ...DEFAULT_SEARCH_OPTIONS, maxDepth: 1 }).best,
          humanErrors,
          seeded(seed + 1000),
          1,
        );
        made += v.made;
        promised += v.promised;
        n++;
      }
    }
    expect(made / n).toBeGreaterThan(0.4);
    expect(Math.abs(made - promised) / n).toBeLessThan(0.1);
  });
});
