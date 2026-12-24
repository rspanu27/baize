import { writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { scoreClip } from "./clipSet";
import type { SetScore } from "./clipSet";

/**
 * Tracking, shot timing and the fit measured on the drawn clips of `clipSet.ts`. A clip takes
 * from ten seconds to several minutes to draw, so this runs only when asked:
 *
 *   BAIZE_CLIP_SET      numbers of the clips, for example "200-247"
 *   BAIZE_EVAL_REPORT   file to write the report to (one line per clip, then the totals)
 *
 * Clips 0 to 47, 100 to 147 and, since task 7.14, 200 to 247 were looked at while the tracker
 * was written; 300 to 323 were not (docs/PROGRESS.md).
 */
const [FROM, TO] = (process.env.BAIZE_CLIP_SET ?? "").split("-").map(Number);

const share = (s: SetScore): number => (s.moving > 0 ? s.right / s.moving : 1);

describe.runIf(FROM !== undefined && TO !== undefined && TO >= FROM)("drawn clips", () => {
  test("balls followed, shots found and timed, speeds right", () => {
    const scores: SetScore[] = [];
    const lines: string[] = [];
    for (let n = FROM as number; n <= (TO as number); n++) {
      const s = scoreClip(n);
      scores.push(s);
      lines.push(
        `${String(n)} ${s.about}: ${String(s.shots)} shots, start ${String(s.startOff)} frames, ` +
          `end ${s.endOffS?.toFixed(2) ?? "-"} s, followed ${(100 * share(s)).toFixed(0)} %, ` +
          `speed ${s.speedOff === undefined ? "-" : (100 * s.speedOff).toFixed(1)} %, ` +
          `${String(s.wrongEnd)} balls wrong at the end`,
      );
    }
    const count = (ok: (s: SetScore) => boolean) =>
      `${String(scores.filter(ok).length)} of ${String(scores.length)}`;
    const moving = scores.reduce((a, s) => a + s.moving, 0);
    const right = scores.reduce((a, s) => a + s.right, 0);
    const timed = scores.filter((s) => s.shots === 1 && s.endOffS !== undefined);
    lines.push(
      `moving balls within two radii: ${((100 * right) / moving).toFixed(1)} % of frames`,
      `exactly one shot: ${count((s) => s.shots === 1)}`,
      `start within 2 frames: ${count((s) => Math.abs(s.startOff ?? 99) <= 2)}`,
      `end within 0.5 s, where every ball stays in the picture: ${String(
        timed.filter((s) => Math.abs(s.endOffS ?? 9) <= 0.5).length,
      )} of ${String(timed.length)}`,
      `speed within 10 %: ${count((s) => Math.abs(s.speedOff ?? 9) <= 0.1)}`,
      `cue ball named rightly and kept: ${count((s) => s.cueKept)}`,
      `other balls named as the cue ball and put right: ${String(
        scores.reduce((a, s) => a + s.putRight, 0),
      )} of ${String(scores.reduce((a, s) => a + s.misnamed, 0))}`,
    );
    const report = lines.join("\n");
    console.log(report);
    if (process.env.BAIZE_EVAL_REPORT) writeFileSync(process.env.BAIZE_EVAL_REPORT, report);
    expect(right / moving).toBeGreaterThan(0.8);
  }, 86_400_000);
});

/** The first frames of a few of those clips, each of which goes wrong without one rule. */
describe("the start of a few drawn clips", () => {
  test("a ball at rest is not taken to have moved towards the ball that hit it", () => {
    // The cue ball stops and the striped ball it hit rolls on: pale both, and side by side.
    const s = scoreClip(126, { fit: false, frames: 26 });
    expect(s.moving).toBeGreaterThan(20);
    expect(s.right).toBe(s.moving);
  }, 120_000);

  test("a thin thing beside a ball is not the ball", () => {
    const s = scoreClip(145, { fit: false, frames: 70 });
    expect(s.shots).toBe(1);
    expect(s.moving).toBeGreaterThan(20);
    expect(s.right).toBe(s.moving);
  }, 120_000);

  // Right in so many of the frames; without the rule in as many as the comment says.
  test.each([
    // 8: the cue ball is followed as something else.
    ["what is brighter than cloth ever is belongs to a ball", 32, 30, 19],
    // 4: a dark ball on dark cloth shows only in part.
    ["a ball that shows only in part is known by the part that shows", 7, 30, 31],
    // 71 without the first, 76 without the second.
    ["a place counts as empty only once it is seen empty, and colours are kept up", 5, 40, 80],
    // 4.
    ["the colours of rail and pockets are not a ball's", 11, 30, 14],
    // 51.
    ["a ball's streak is not longer than its way since the last frame", 110, 50, 62],
    // 64: the camera is taken to have jumped.
    ["a camera held by hand does not jump", 106, 65, 74],
    // 14: seen from low down, a pixel is centimetres along the line of sight.
    ["a ball far off in metres may be near in the picture", 241, 40, 33],
    // 16.
    ["the camera is followed by the table, not by what lies on the bed", 47, 50, 23],
    // 96.
    ["a ball seen some frames after it left has the speed it took to get there", 24, 80, 135],
    // 49.
    ["a hidden ball found again has the speed it had since it was last seen", 116, 60, 61],
  ] as const)(
    "%s",
    (_rule, n, frames, atLeast) => {
      expect(scoreClip(n, { fit: false, frames }).right).toBeGreaterThanOrEqual(atLeast);
    },
    240_000,
  );
});
