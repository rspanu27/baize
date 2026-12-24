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
 * Clips 0 to 47 and 100 to 147 were looked at while the tracker was written; 200 to 247 were
 * not (docs/PROGRESS.md, task 7.13).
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
    lines.push(
      `moving balls within two radii: ${((100 * right) / moving).toFixed(1)} % of frames`,
      `exactly one shot: ${count((s) => s.shots === 1)}`,
      `start within 2 frames: ${count((s) => Math.abs(s.startOff ?? 99) <= 2)}`,
      `speed within 10 %: ${count((s) => Math.abs(s.speedOff ?? 9) <= 0.1)}`,
    );
    const report = lines.join("\n");
    console.log(report);
    if (process.env.BAIZE_EVAL_REPORT) writeFileSync(process.env.BAIZE_EVAL_REPORT, report);
    expect(right / moving).toBeGreaterThan(0.8);
  }, 86_400_000);
});

/** The first frames of two of those clips, each of which goes wrong without one rule. */
describe("the start of two drawn clips", () => {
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
});
