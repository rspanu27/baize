import { getBallSet, getTablePreset } from "@baize/tables";
import type { BallSetSpec, TableSpec } from "@baize/tables";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  NAMER_KINDS,
  NAMER_SIDE,
  cameraFromCorners,
  cheapestChoice,
  detectorInput,
  homographyFromCorners,
  importPhotoWithDetector,
  namerInput,
  namerKnows,
  namesFrom,
  tableCrop,
} from "../src/index";
import type { BallDetector, BallNamer, PhotoImage } from "../src/index";
import { renderPhoto } from "./render";
import { cameraOf, seeded } from "./synthetic";

/** The trained namer's side of the photo import, with stand-ins for the models. */

const POOL = getBallSet("pool-57@1") as BallSetSpec;
const OUTPUTS = NAMER_KINDS.length + 1;

/** The model's answer for balls it is sure of ("none": no ball), or holds for several kinds. */
function answer(...balls: (string | Record<string, number>)[]): Float32Array {
  const out = new Float32Array(balls.length * OUTPUTS).fill(-20);
  balls.forEach((ball, i) => {
    const likely = typeof ball === "string" ? { [ball]: 1 } : ball;
    for (const [kind, p] of Object.entries(likely)) {
      const at = kind === "none" ? OUTPUTS - 1 : NAMER_KINDS.indexOf(kind as "cue");
      out[i * OUTPUTS + at] = Math.log(p);
    }
  });
  return out;
}

describe("the namer's input", () => {
  const golden = JSON.parse(
    readFileSync(new URL("./fixtures/namer-input-golden.json", import.meta.url), "utf8"),
  ) as { w: number; h: number; side: number; balls: [number, number, number][]; rgb: string[] };
  const data = new Uint8ClampedArray(golden.w * golden.h * 4);
  for (let y = 0; y < golden.h; y++) {
    for (let x = 0; x < golden.w; x++) {
      const r = Math.floor((x * 255) / (golden.w - 1));
      const g = ((Math.floor(x / 7) + Math.floor(y / 5)) % 2) * 180 + 40;
      const b = Math.floor((x * x + y * y) / 97) % 256;
      data.set([r, g, b, 255], (y * golden.w + x) * 4);
    }
  }
  const image: PhotoImage = { widthPx: golden.w, heightPx: golden.h, data };

  test("is what the training pictures were: a small ball, a large one, one at the edge", () => {
    expect(golden.side).toBe(NAMER_SIDE);
    const balls = golden.balls.map(([u, v, diameterPx]) => ({ u, v, diameterPx }));
    const input = namerInput(image, balls);
    expect(input).toMatchObject({ count: 3, side: NAMER_SIDE });
    const plane = NAMER_SIDE * NAMER_SIDE;
    golden.rgb.forEach((text, b) => {
      const want = Buffer.from(text, "base64");
      let worst = 0;
      for (let i = 0; i < plane; i++) {
        for (let c = 0; c < 3; c++) {
          const got = 255 * (input.data[(b * 3 + c) * plane + i] as number);
          worst = Math.max(worst, Math.abs(got - (want[i * 3 + c] as number)));
        }
      }
      // One level: a half can round either way.
      expect(worst).toBeLessThan(1.01);
    });
  });
});

describe("the names", () => {
  const kinds = (out: Float32Array, set = POOL) =>
    namesFrom(out, out.length / OUTPUTS, set).map((n) => n.kind);

  test("each ball gets its likeliest name, with how likely it is", () => {
    const names = namesFrom(answer("cue", { "3": 0.7, "5": 0.3 }), 2, POOL);
    expect(names.map((n) => n.kind)).toEqual(["cue", "3"]);
    expect(names[0]?.sure).toBeCloseTo(1, 3);
    expect(names[1]?.sure).toBeCloseTo(0.7, 3);
  });

  test("no ball twice: the names are chosen together, not one after the other", () => {
    // The first is a little more a 3 than the second, which can hardly be anything else.
    expect(kinds(answer({ "3": 0.6, "5": 0.4 }, { "3": 0.55, "5": 0.01, "7": 0.01 }))).toEqual([
      "5",
      "3",
    ]);
  });

  test("a hand is no ball", () => {
    expect(kinds(answer("cue", "none"))).toEqual(["cue", undefined]);
    expect(kinds(answer({ none: 0.6, "3": 0.4 }))).toEqual([undefined]);
  });

  test("what is likelier a ball is never thrown out: it gets an uncertain name", () => {
    const some = { "15": 0.2, "11": 0.19, "13": 0.15, "9": 0.15, "14": 0.1, none: 0.21 };
    const [ball] = namesFrom(answer(some), 1, POOL);
    expect(ball?.kind).toBe("15");
    expect(ball?.sure).toBeCloseTo(0.2, 3);
    // Two that look like the 8: the second cannot be it, and is a ball all the same.
    const [first, second] = namesFrom(answer("8", { "8": 0.9, "4": 0.05, none: 0.05 }), 2, POOL);
    expect(first?.kind).toBe("8");
    expect(second?.kind).toBe("4");
    expect(second?.sure).toBeCloseTo(0.05, 3);
  });

  test("more balls than the set has: the last ones are left out, not the import", () => {
    const one: BallSetSpec = { ...POOL, kinds: [{ kind: "cue", count: 1 }] };
    expect(kinds(answer("cue", { cue: 0.7, "3": 0.3 }), one)).toEqual(["cue", undefined]);
  });

  test("a set with several of one kind can have it as often", () => {
    const twins: BallSetSpec = {
      ...POOL,
      kinds: [
        { kind: "cue", count: 1 },
        { kind: "3", count: 2 },
      ],
    };
    expect(kinds(answer("3", "3", "cue"), twins)).toEqual(["3", "3", "cue"]);
  });

  test("a name the set does not have is not given", () => {
    const nine: BallSetSpec = { ...POOL, kinds: POOL.kinds.filter((k) => Number(k.kind) < 10) };
    const [ball] = namesFrom(answer({ "11": 0.9, "3": 0.1 }), 1, nine);
    expect(ball?.kind).toBe("3");
    // It looks like no ball of this set: the name is a guess, and says so.
    expect(ball?.sure).toBeCloseTo(0.1, 3);
  });

  test("it knows the numbered pool balls and no other set", () => {
    expect(namerKnows(POOL)).toBe(true);
    expect(namerKnows(getBallSet("snooker-52@1") as BallSetSpec)).toBe(false);
    expect(namerKnows(getBallSet("blackball-51@1") as BallSetSpec)).toBe(false);
  });

  test("an output of another shape, or of no numbers, is refused", () => {
    expect(() => namesFrom(new Float32Array(16), 1, POOL)).toThrow("shape");
    expect(() => namesFrom(new Float32Array(OUTPUTS).fill(Number.NaN), 1, POOL)).toThrow("numbers");
  });

  test("the cheapest choice is the cheapest of all, on random costs", () => {
    const rand = seeded(5);
    for (let round = 0; round < 200; round++) {
      const rows = 1 + Math.floor(rand() * 4);
      const columns = rows + Math.floor(rand() * 3);
      const cost = Array.from({ length: rows }, () =>
        Array.from({ length: columns }, () => rand() * 10 - 3),
      );
      const total = (c: readonly number[]) =>
        c.reduce((sum, j, i) => sum + ((cost[i] as number[])[j] as number), 0);
      let best = Number.POSITIVE_INFINITY;
      const walk = (taken: number[]) => {
        if (taken.length === rows) best = Math.min(best, total(taken));
        else for (let j = 0; j < columns; j++) if (!taken.includes(j)) walk([...taken, j]);
      };
      walk([]);
      const choice = cheapestChoice(cost);
      expect(new Set(choice).size).toBe(rows);
      expect(total(choice)).toBeCloseTo(best, 9);
    }
  });
});

describe("the photo import with a namer", () => {
  const table = getTablePreset("pool-9@1") as TableSpec;
  const { widthM, lengthM } = table.playingArea;
  const cam = cameraOf({
    position: { x: 0.1, y: -1, z: 1.6 },
    target: { x: widthM / 2, y: 0.45 * lengthM },
    rollRad: 0,
    focalPx: 520,
    widthPx: 800,
    heightPx: 600,
  });
  const layout = {
    balls: [
      { kind: "cue" as const, x: 0.4, y: 0.5 },
      { kind: "1" as const, x: 0.8, y: 1.2 },
    ],
  };
  const photo = renderPhoto(cam, table, POOL, layout, { cloth: "#1f6b3a" });
  const options = { corners: photo.corners, cornerHeightM: 0 };
  /** Stands in for the detector: the drawn balls, in the model's own terms, with these scores. */
  const detecting =
    (scores: readonly number[]): BallDetector =>
    () => {
      const h = homographyFromCorners(photo.corners, widthM, lengthM);
      const camera = h && cameraFromCorners(h, 800, 600, 0);
      if (!camera) throw new Error("no camera");
      const crop = tableCrop(photo.image, table, camera, 0);
      const { scale } = detectorInput(photo.image, crop);
      const rows = photo.balls.flatMap(({ centre: c, radiusPx }, i) => {
        const size = 2 * radiusPx * scale;
        return [(c.u - crop.u0) * scale, (c.v - crop.v0) * scale, size, size, scores[i] ?? 0.9, 1];
      });
      return Promise.resolve(Float32Array.from(rows));
    };
  const detector = detecting([0.99, 0.98]);

  test("names the balls it found, and leaves out what is none", async () => {
    const seen: number[] = [];
    const namer: BallNamer = (input) => {
      seen.push(input.count);
      // Cut at the size of the detector's box: the ball fills 1 / 1.6 of the square, and beside
      // it, on the middle row, there is cloth.
      const red = (x: number) =>
        input.data[(NAMER_SIDE / 2) * NAMER_SIDE + Math.floor(x * NAMER_SIDE)] as number;
      expect(red(0.25)).toBeGreaterThan(0.5);
      expect(red(0.75)).toBeGreaterThan(0.5);
      expect(red(0.1)).toBeLessThan(0.3);
      expect(red(0.9)).toBeLessThan(0.3);
      return Promise.resolve(answer({ "11": 0.7, "3": 0.3 }, "none"));
    };
    const result = await importPhotoWithDetector(photo.image, table, POOL, detector, {
      ...options,
      namer,
    });
    expect(seen).toEqual([2]);
    expect(result.layout.balls.map((b) => b.kind)).toEqual(["11"]);
    expect(result.layout.balls[0]?.x).toBeCloseTo(0.4, 1);
    expect(result.layout.balls[0]?.confidence).toBeCloseTo(0.7, 2);
    expect(result.diagnostics).toMatchObject({ ballFinder: "detector", namedBy: "namer" });
  });

  test("a sure name does not make a weak detection sure", async () => {
    const result = await importPhotoWithDetector(photo.image, table, POOL, detecting([0.99, 0.4]), {
      ...options,
      namer: () => Promise.resolve(answer("cue", "1")),
    });
    expect(result.layout.balls.map((b) => b.confidence)).toEqual([1, 0.5]);
  });

  test("when it fails or is missing, the balls are named from their colours", async () => {
    for (const [namer, why] of [
      [() => () => Promise.reject(new Error("no memory")), "no memory"],
      [() => Promise.reject(new Error("too slow")), "too slow"],
      [() => Promise.resolve(undefined), "no namer"],
    ] as const) {
      const result = await importPhotoWithDetector(photo.image, table, POOL, detector, {
        ...options,
        namer: namer() as BallNamer | PromiseLike<BallNamer | undefined>,
      });
      expect(result.layout.balls.map((b) => b.kind)).toEqual(["cue", "1"]);
      expect(result.diagnostics).toMatchObject({ namedBy: "colours", namerProblem: why });
    }
  });

  test("a set it does not know is never put to it", async () => {
    const other: BallSetSpec = {
      ...POOL,
      kinds: [...POOL.kinds, { kind: "red", count: 1 }],
    };
    const result = await importPhotoWithDetector(photo.image, table, other, detector, {
      ...options,
      namer: () => Promise.reject(new Error("asked")),
    });
    expect(result.diagnostics.namerProblem).toBeUndefined();
    expect(result.diagnostics.namedBy).toBe("colours");
  });
});
