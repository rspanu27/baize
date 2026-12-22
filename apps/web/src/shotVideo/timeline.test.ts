import { describe, expect, test } from "vitest";
import {
  HOLD_AFTER_S,
  HOLD_BEFORE_S,
  VIDEO_FPS,
  curveBetween,
  frameCount,
  piecesUntil,
  shotTime,
  videoLayout,
} from "./timeline";

describe("videoLayout", () => {
  test("wide: the diagram fills the frame, in even pixels", () => {
    const l = videoLayout("wide", { width: 2.84, height: 1.57 });
    expect(l.widthPx).toBe(1920);
    expect(l.heightPx % 2).toBe(0);
    expect(Math.abs(l.heightPx - 1.57 * l.scale)).toBeLessThanOrEqual(1);
    expect([l.x, l.y]).toEqual([0, 0]);
  });

  test("tall: 9:16 with the whole diagram inside, in the middle, whatever its shape", () => {
    for (const box of [
      { width: 1.57, height: 2.84 },
      { width: 2.1, height: 3.9 },
      { width: 1, height: 1 },
      { width: 0.5, height: 3 },
    ]) {
      const l = videoLayout("tall", box);
      expect([l.widthPx, l.heightPx]).toEqual([1080, 1920]);
      expect(l.x).toBeGreaterThan(0);
      expect(l.y).toBeGreaterThan(0);
      expect(l.x * 2 + box.width * l.scale).toBeCloseTo(1080, 6);
      expect(l.y * 2 + box.height * l.scale).toBeCloseTo(1920, 6);
    }
  });
});

describe("times", () => {
  test("the setup is held, the shot plays at the rate, and the result is held", () => {
    const n = frameCount(4, 0.5);
    expect(n).toBe(Math.ceil((HOLD_BEFORE_S + 8 + HOLD_AFTER_S) * VIDEO_FPS));
    expect(shotTime(0, 4, 0.5)).toBe(0);
    expect(shotTime(HOLD_BEFORE_S * VIDEO_FPS, 4, 0.5)).toBeCloseTo(0, 9);
    expect(shotTime((HOLD_BEFORE_S + 1) * VIDEO_FPS, 4, 0.5)).toBeCloseTo(0.5, 9);
    expect(shotTime(n - 1, 4, 0.5)).toBe(4);
  });
});

describe("curveBetween", () => {
  // A ball slowing down: x = 4t - t², y = 2t over two seconds.
  const at = (t: number) => ({ x: 4 * t - t * t, y: 2 * t });
  const piece = { from: at(0), control: { x: 4, y: 2 }, to: at(2), t0: 1, t1: 3 };

  test("ends where the ball is at the two times, and passes where it is between them", () => {
    const part = curveBetween(piece, 1.5, 2.5);
    if (!part) throw new Error("no part");
    expect(part.from.x).toBeCloseTo(at(0.5).x, 12);
    expect(part.to.x).toBeCloseTo(at(1.5).x, 12);
    const middle = {
      x: (part.from.x + 2 * part.control.x + part.to.x) / 4,
      y: (part.from.y + 2 * part.control.y + part.to.y) / 4,
    };
    expect(middle.x).toBeCloseTo(at(1).x, 12);
    expect(middle.y).toBeCloseTo(at(1).y, 12);
  });

  test("nothing before it starts, after it ends, or for no time at all", () => {
    expect(curveBetween(piece, 0, 1)).toBeUndefined();
    expect(curveBetween(piece, 3, 9)).toBeUndefined();
    expect(curveBetween(piece, 2, 2)).toBeUndefined();
    expect(curveBetween(piece, 0, 9)).toEqual(piece);
  });
});

test("piecesUntil: the whole pieces gone by, and the one under way cut where the ball is", () => {
  const line = (t0: number) => ({
    from: { x: t0, y: 0 },
    control: { x: t0 + 0.5, y: 0 },
    to: { x: t0 + 1, y: 0 },
    t0,
    t1: t0 + 1,
    sliding: t0 === 0,
  });
  const pieces = [line(0), line(1), line(2)];
  expect(piecesUntil(pieces, 0)).toEqual([]);
  expect(piecesUntil(pieces, 1)).toEqual([pieces[0]]);
  const half = piecesUntil(pieces, 1.5);
  expect(half).toHaveLength(2);
  expect(half[1]).toMatchObject({ from: { x: 1 }, to: { x: 1.5 }, t1: 1.5, sliding: false });
  expect(piecesUntil(pieces, 9)).toEqual(pieces);
});
