import { describe, expect, test } from "vitest";
import { docFromHash, docToHash } from "../doc/codec";
import { simulationFor } from "../sim/useSimulation";
import { exampleDoc } from "./example";

describe("the example shot", () => {
  test("pots the 3 and brings the cue ball back off two cushions for the 9", () => {
    const { outcome, problems, scene } = simulationFor(exampleDoc());
    expect(problems).toEqual([]);
    const result = outcome.result;
    if (!result || !scene) throw new Error("the example did not run");
    const potted = result.events.flatMap((e) => (e.type === "pocket" ? [e.ballId] : []));
    expect(potted).toEqual(["b2"]);
    const cushions = result.events.filter(
      (e) => "ballId" in e && e.ballId === "b1" && /cushion/.test(e.type),
    );
    expect(cushions).toHaveLength(2);
    // The 9 is not touched, and the cue ball stops on the far side of it from the middle
    // pocket, at about its height, so the 9 is a short, nearly straight pot.
    expect(result.events.filter((e) => e.type === "ball-ball")).toHaveLength(1);
    const stop = result.tracks.find((t) => t.id === "b1")?.segments.at(-1)?.r0;
    if (!stop) throw new Error("no cue ball track");
    expect(stop.x).toBeGreaterThan(0.6);
    expect(Math.abs(stop.y - 1.29)).toBeLessThan(0.15);
  });

  test("survives being shared", async () => {
    const back = await docFromHash(await docToHash(exampleDoc()));
    expect(back?.ok && back.doc).toEqual(exampleDoc());
  });
});
