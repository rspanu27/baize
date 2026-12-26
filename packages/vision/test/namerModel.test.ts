import { getBallSet } from "@baize/tables";
import type { BallSetSpec } from "@baize/tables";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { NAMER_SIDE, namesFrom } from "../src/index";

/**
 * The model the site serves (apps/web/public/models/ball-namer.onnx) run on a few rendered balls:
 * that it loads, takes the input this package makes and answers in the order it reads.
 */
const MODEL = new URL("../../../apps/web/public/models/ball-namer.onnx", import.meta.url);
const { balls } = JSON.parse(
  readFileSync(new URL("./fixtures/namer-balls.json", import.meta.url), "utf8"),
) as { balls: { kind: string; rgb: string }[] };

test("the shipped namer names rendered balls, and refuses a square without one", async () => {
  const ort = await import("onnxruntime-web");
  ort.env.logLevel = "error";
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(MODEL)));
  const plane = NAMER_SIDE * NAMER_SIDE;
  const data = new Float32Array(balls.length * 3 * plane);
  balls.forEach((ball, b) => {
    const rgb = Buffer.from(ball.rgb, "base64");
    for (let i = 0; i < plane; i++) {
      for (let c = 0; c < 3; c++) {
        data[(b * 3 + c) * plane + i] = (rgb[i * 3 + c] as number) / 255;
      }
    }
  });
  const input = new ort.Tensor("float32", data, [balls.length, 3, NAMER_SIDE, NAMER_SIDE]);
  const output = (await session.run({ balls: input })).kinds?.data as Float32Array;
  const names = namesFrom(output, balls.length, getBallSet("pool-57@1") as BallSetSpec);
  expect(names.map((n) => n.kind ?? "none")).toEqual(balls.map((b) => b.kind));
  for (const n of names) expect(n.sure).toBeGreaterThan(0.6);
});
