import { getBallSet, getTablePreset } from "@baize/tables";
import type { BallKind, BallSetSpec, TableSpec } from "@baize/tables";
import { describe, expect, test } from "vitest";
import { projectPoint } from "../src/index";
import type { PhotoImage } from "../src/index";
import { findShots } from "../src/video/shotTiming";
import { createTracker } from "../src/video/track";
import type { TrackedBall, TrackedFrame } from "../src/video/track";
import { renderPixels } from "./render";
import { cameraOf } from "./synthetic";

/**
 * Balls that go out of sight: covered for longer than the tracker carries them on, put down
 * somewhere else, potted, or seen again in the jaws. Drawn from places chosen by hand, one
 * picture per frame, since no simulated shot does these things on cue.
 */
const table = getTablePreset("pool-9@1") as TableSpec;
const ballSet = getBallSet(table.defaultBallSetId) as BallSetSpec;
const { widthM: W, lengthM: L } = table.playingArea;
const R = ballSet.object.diameterM / 2;
const LOOK = { cloth: "#2f7fc4", noise: 2, seed: 9 };
const FPS = 30;
const CAMERA = cameraOf({
  position: { x: -0.55 * W, y: L / 2, z: 0.75 * L },
  target: { x: W / 2, y: L / 2 },
  rollRad: 0,
  focalPx: 470,
  widthPx: 640,
  heightPx: 360,
});

interface Place {
  x: number;
  y: number;
}
type At = (k: number) => Place | undefined;
type Paint = (k: number) => { x: number; y: number; radiusM: number; rgb: number[] } | undefined;

const EIGHT: Place = { x: 0.95, y: 0.5 };

/** Tracks \`frames\` pictures of the cue ball where \`cue\` says (not drawn when undefined). */
function track(frames: number, cue: At, paint?: Paint): TrackedFrame[] {
  const pictures = new Map<string, PhotoImage>();
  const pictureOf = (k: number): PhotoImage => {
    const at = cue(k);
    const thing = paint?.(k);
    const key = JSON.stringify([at, thing]);
    let image = pictures.get(key);
    if (image) return image;
    const balls: { kind: BallKind; x: number; y: number; confidence: number }[] = [
      { kind: "8", ...EIGHT, confidence: 1 },
    ];
    if (at) balls.push({ kind: "cue", ...at, confidence: 1 });
    image = renderPixels(CAMERA, table, ballSet, { balls }, LOOK);
    if (thing) {
      const c = projectPoint(CAMERA, { x: thing.x, y: thing.y, z: R });
      const edge = projectPoint(CAMERA, { x: thing.x, y: thing.y + thing.radiusM, z: R });
      if (!c || !edge) throw new Error("not in the picture");
      const r = Math.hypot(edge.u - c.u, edge.v - c.v);
      for (let j = Math.floor(c.v - r); j <= c.v + r; j++) {
        for (let i = Math.floor(c.u - r); i <= c.u + r; i++) {
          if (Math.hypot(i + 0.5 - c.u, j + 0.5 - c.v) > r) continue;
          thing.rgb.forEach((v, n) => (image.data[4 * (j * image.widthPx + i) + n] = v));
        }
      }
    }
    pictures.set(key, image);
    return image;
  };
  const start = cue(0);
  if (!start) throw new Error("the cue ball starts on the table");
  const tracker = createTracker(table, ballSet, CAMERA, [
    { id: "cue", kind: "cue", ...start },
    { id: "eight", kind: "8", ...EIGHT },
  ]);
  return Array.from({ length: frames }, (_, k) => tracker.push(pictureOf(k), k / FPS));
}
const cueIn = (f: TrackedFrame | undefined): TrackedBall =>
  f?.balls.find((b) => b.id === "cue") as TrackedBall;
const off = (b: TrackedBall, p: Place) => Math.hypot(b.x - p.x, b.y - p.y);

/** Rolls at 1 m/s from frame 3 to frame 12, then is out of sight. */
const FROM: Place = { x: 0.5, y: 0.6 };
const rolls: At = (k) => ({ x: FROM.x, y: FROM.y + Math.max(0, k - 2) / FPS });
const LAST = 12;
/** Out of sight for 1.7 s: longer than a ball is carried on. */
const AGAIN = LAST + 51;

describe("a ball covered for long", () => {
  /** Far from where it was last seen, and from where it would have rolled to by then. */
  const FAR: Place = { x: 0.95, y: 1.2 };
  const cue: At = (k) => (k <= LAST ? rolls(k) : k < AGAIN ? undefined : FAR);

  test("is given up, and found again anywhere on the table, lying still", () => {
    const frames = track(AGAIN + 20, cue);
    const lost = cueIn(frames[AGAIN - 1]);
    expect(lost.state).toBe("lost");
    // Nothing is known of it after it was last seen; its shot ends then.
    expect(lost.stoppedAtS).toBeCloseTo(LAST / FPS, 6);
    const [shot] = findShots(frames.slice(0, AGAIN), "cue");
    expect(shot?.endIndex).toBeLessThanOrEqual(LAST + 1);
    // It is where it is seen from the first frame on: it did not fly there.
    for (const f of frames.slice(AGAIN + 1)) {
      const b = cueIn(f);
      expect(["moving", "rest"]).toContain(b.state);
      expect(off(b, FAR)).toBeLessThan(R / 2);
      expect(Math.hypot(b.vx, b.vy)).toBeLessThan(0.3);
    }
    expect(cueIn(frames.at(-1)).state).toBe("rest");
  });

  test.each([
    ["something its size of another colour", { radiusM: R, rgb: [214, 150, 140] }],
    ["something of its colour, but large", { radiusM: 4 * R, rgb: [236, 234, 226] }],
  ])("is not taken to be %s", (_name, thing) => {
    const frames = track(AGAIN + 12, cue, (k) =>
      k > LAST + 48 && k < AGAIN + 12 ? { x: 0.35, y: 1.5, ...thing } : undefined,
    );
    for (const f of frames.slice(LAST + 49, AGAIN)) expect(cueIn(f).state).toBe("lost");
    expect(off(cueIn(frames.at(-1)), FAR)).toBeLessThan(R / 2);
  });
});

describe("a ball at a pocket", () => {
  /** Into the corner at (0, L), seen last where it goes in. */
  const speed = 1.2 / FPS;
  const inward: At = (k) => {
    const s = Math.max(0, k - 2) * speed;
    const p = { x: 0.35 - s * Math.SQRT1_2, y: L - 0.35 + s * Math.SQRT1_2 };
    return p.x > 0.02 ? p : undefined;
  };
  const gone = Array.from({ length: 40 }, (_, k) => k).find((k) => !inward(k)) ?? 0;

  test("is potted when it was last seen, and its shot ends then", () => {
    const frames = track(gone + 15, inward);
    const last = cueIn(frames.at(-1));
    expect(last.state).toBe("pocketed");
    expect(last.stoppedAtS).toBeCloseTo((gone - 1) / FPS, 6);
    const [shot] = findShots(frames, "cue");
    expect(shot?.complete).toBe(true);
    expect(Math.abs((shot?.endIndex ?? 0) - gone)).toBeLessThanOrEqual(1);
  });

  test("is not potted after all when it comes out of the jaws again", () => {
    // Out of sight for five frames, then rolling away from the pocket.
    const back: At = (k) => {
      if (k < gone + 5) return inward(k);
      const s = 0.06 + ((k - gone - 5) * 0.6) / FPS;
      return { x: s, y: L - 0.05 - s };
    };
    const frames = track(gone + 20, back);
    expect(cueIn(frames[gone + 3]).state).toBe("pocketed");
    for (let k = gone + 7; k < gone + 20; k++) {
      const b = cueIn(frames[k]);
      expect(b.state).toBe("moving");
      expect(off(b, back(k) as Place)).toBeLessThan(R);
    }
  });
});
