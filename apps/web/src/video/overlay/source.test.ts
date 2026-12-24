import type { TrackedBall, TrackedFrame } from "@baize/vision";
import { describe, expect, test } from "vitest";
import type { ClipAnalysis } from "../types";
import { prepare } from "./prepare";
import type { PathSamples } from "./prepare";
import { ballsAt, contactOf, followsTracks } from "./source";
import { fittedShot, testAnalysis } from "./testAnalysis";
import { slowSpans } from "./timeline";

const analysis = testAnalysis({ fps: 60 });
const shot = fittedShot(analysis);

/** The analysis with a poor fit or with other tracked balls. */
function changed(
  ball: (b: TrackedBall, f: TrackedFrame, k: number) => TrackedBall,
  rmsM = 0,
): ClipAnalysis {
  return {
    ...analysis,
    frames: analysis.frames.map((f, k) => ({ ...f, balls: f.balls.map((b) => ball(b, f, k)) })),
    shots: [{ ...shot, rmsM }],
  };
}
const same = (b: TrackedBall) => b;

/** The longest straight piece of a path in table metres, gaps left out. */
function longestPiece(s: PathSamples): number {
  let longest = 0;
  for (let i = 1; i < s.n; i++) {
    const d = Math.hypot(
      (s.x[i] as number) - (s.x[i - 1] as number),
      (s.y[i] as number) - (s.y[i - 1] as number),
    );
    if (d > longest) longest = d;
  }
  return longest;
}

describe("fit or tracks", () => {
  test("a fit that is what the clip shows is used; one that is off as a whole is not", () => {
    expect(followsTracks(analysis, shot)).toBe(false);
    const poor = changed(same, 0.03);
    expect(followsTracks(poor, fittedShot(poor))).toBe(true);
  });

  test("one ball in the wrong place at the end is enough, whatever the average says", () => {
    // Ball "c" lies still in the fit; the clip shows it rolling 30 cm.
    const rolled = changed((b, f) =>
      b.id === "c" && f.timeS > shot.strikeS + 1 ? { ...b, x: b.x + 0.3 } : b,
    );
    expect(followsTracks(rolled, fittedShot(rolled))).toBe(true);
    const c = ballsAt(rolled, fittedShot(rolled), 2).find((b) => b.id === "c");
    expect(c?.x).toBeCloseTo((shot.balls.find((b) => b.id === "c")?.x ?? 0) + 0.3, 9);
    const potted = changed((b, f) =>
      b.id === "c" && f.timeS > shot.strikeS + 1 ? { ...b, state: "pocketed" } : b,
    );
    expect(followsTracks(potted, fittedShot(potted))).toBe(true);
    // Not seen any more is not somewhere else.
    const lost = changed((b, f) =>
      b.id === "c" && f.timeS > shot.strikeS + 1 ? { ...b, state: "lost" } : b,
    );
    expect(followsTracks(lost, fittedShot(lost))).toBe(false);
  });
});

test("with a poor fit the contact, the ghost ball and the slow motion come from the tracks", () => {
  const truth = contactOf(analysis, shot);
  // The same clip, whose fit says something else: a strike at half the speed.
  const slower = fittedShot(testAnalysis({ fps: 60, speedMps: 1.5 }));
  const poor: ClipAnalysis = {
    ...analysis,
    shots: [{ ...shot, result: slower.result, shot: slower.shot, rmsM: 0.3 }],
  };
  const seen = contactOf(poor, fittedShot(poor));
  expect(seen?.objectId).toBe(truth?.objectId);
  expect(Math.abs((seen?.simS ?? 9) - (truth?.simS ?? 0))).toBeLessThan(0.02);
  const apart = Math.hypot(
    (seen?.cue?.x ?? 9) - (truth?.cue?.x ?? 0),
    (seen?.cue?.y ?? 9) - (truth?.cue?.y ?? 0),
  );
  expect(apart).toBeLessThan(0.005);
  const ghost = prepare(poor).shots[0]?.ghost;
  expect(ghost?.x).toBe(seen?.cue?.x);
  expect(slowSpans(poor)[0]?.startS).toBeCloseTo(slowSpans(analysis)[0]?.startS ?? 0, 1);
  const roles = prepare(poor).shots[0]?.trails.map((t) => [t.id, t.role]);
  expect(roles).toContainEqual([truth?.objectId, "first-object"]);
});

describe("a ball that is not seen for a while", () => {
  const from = shot.strikeS + 0.6;

  test("lost and found again: its path has a gap, not a line across it", () => {
    const a = changed(
      (b, f) =>
        b.id === "cue" && f.timeS >= from && f.timeS < from + 0.3 ? { ...b, state: "lost" } : b,
      0.03,
    );
    const cue = prepare(a).shots[0]?.trails.find((t) => t.id === "cue");
    if (!cue) throw new Error("no trail");
    expect([...cue.table.x].some(Number.isNaN)).toBe(true);
    // It goes on after the gap, to where the ball stops.
    expect(cue.table.t.at(-1)).toBeGreaterThan(0.95);
    expect(longestPiece(cue.table)).toBeLessThan(0.05);
  });

  test("places guessed before it was given up are not drawn; those before it was seen are", () => {
    const hiddenThen = (after: TrackedBall["state"]) =>
      changed((b, f) => {
        if (b.id !== "cue" || f.timeS < from) return b;
        return {
          ...b,
          state: f.timeS < from + 0.3 ? "hidden" : after === "lost" ? after : b.state,
        };
      }, 0.03);
    const at = (a: ClipAnalysis) =>
      ballsAt(a, fittedShot(a), from + 0.1 - shot.strikeS).find((b) => b.id === "cue")?.gone;
    expect(at(hiddenThen("lost"))).toBe(true);
    expect(at(hiddenThen("moving"))).toBe(false);
  });
});
