import type { BallDetector, DetectorInput } from "@baize/vision";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { detectorWithin, limitedDetector, serialQueue, withinTime } from "./workerQueue";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const never = <T>() => new Promise<T>(() => undefined);
const input: DetectorInput = { data: new Float32Array(3), side: 1 };

describe("a time limit", () => {
  test("lets work that settles in time through, and clears its timer", async () => {
    const result = withinTime(Promise.resolve(7), 1000, "late");
    await expect(result).resolves.toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("rejects with its message when the work is late", async () => {
    const result = withinTime(never<number>(), 1000, "late");
    const seen = expect(result).rejects.toThrow("late");
    await vi.advanceTimersByTimeAsync(999);
    await vi.advanceTimersByTimeAsync(1);
    await seen;
  });
});

describe("waiting for the detector to load", () => {
  const detector: BallDetector = () => Promise.resolve(new Float32Array(0));

  test("the detector once loaded", async () => {
    await expect(detectorWithin(Promise.resolve(detector), 12_000)).resolves.toBe(detector);
  });

  test("a load that stalls is given up after the limit", async () => {
    const seen = expect(detectorWithin(never<BallDetector>(), 12_000)).rejects.toThrow(
      "the detector took too long to load",
    );
    await vi.advanceTimersByTimeAsync(12_000);
    await seen;
  });

  test("a failed load, or none started, says why", async () => {
    await expect(
      detectorWithin(Promise.reject(new Error("no model (404)")), 12_000),
    ).rejects.toThrow("404");
    await expect(detectorWithin(undefined, 12_000)).rejects.toThrow("not loaded");
  });
});

describe("a time limit on each run of the model", () => {
  test("a run in time gives its answer", async () => {
    const run = limitedDetector(() => Promise.resolve(Float32Array.of(1)), 30_000);
    await expect(run(input)).resolves.toEqual(Float32Array.of(1));
  });

  test("a run that never ends is given up, and the detector with it", async () => {
    const inner = vi.fn(() => never<Float32Array>());
    const run = limitedDetector(inner, 30_000);
    const first = expect(run(input)).rejects.toThrow("stopped responding");
    await vi.advanceTimersByTimeAsync(30_000);
    await first;
    // Its session may still be busy: later runs are refused at once, not queued behind it.
    await expect(run(input)).rejects.toThrow("stopped responding");
    expect(inner).toHaveBeenCalledTimes(1);
  });

  test("a run that fails for another reason does not give up the detector", async () => {
    let calls = 0;
    const run = limitedDetector(() => {
      calls++;
      return calls === 1
        ? Promise.reject(new Error("bad input"))
        : Promise.resolve(Float32Array.of(2));
    }, 30_000);
    await expect(run(input)).rejects.toThrow("bad input");
    await expect(run(input)).resolves.toEqual(Float32Array.of(2));
  });
});

describe("the run queue", () => {
  test("runs jobs one at a time, in order", async () => {
    const enqueue = serialQueue();
    const log: string[] = [];
    const job = (name: string, ms: number) => () =>
      new Promise<string>((resolve) => {
        log.push(`start ${name}`);
        setTimeout(() => {
          log.push(`end ${name}`);
          resolve(name);
        }, ms);
      });
    const a = enqueue(job("a", 300));
    const b = enqueue(job("b", 100));
    await vi.advanceTimersByTimeAsync(400);
    await expect(a).resolves.toBe("a");
    await expect(b).resolves.toBe("b");
    expect(log).toEqual(["start a", "end a", "start b", "end b"]);
  });

  test("a job that fails does not stop the ones after it", async () => {
    const enqueue = serialQueue();
    const failed = enqueue(() => Promise.reject(new Error("broken")));
    const next = enqueue(() => Promise.resolve("next"));
    await expect(failed).rejects.toThrow("broken");
    await expect(next).resolves.toBe("next");
  });

  test("a job behind a model run that never ends still runs, once the run is given up", async () => {
    const enqueue = serialQueue();
    const run = limitedDetector(() => never<Float32Array>(), 30_000);
    const stuck = enqueue(() => run(input));
    const after = enqueue(() => Promise.resolve("after"));
    const seen = expect(stuck).rejects.toThrow("stopped responding");
    await vi.advanceTimersByTimeAsync(30_000);
    await seen;
    await expect(after).resolves.toBe("after");
  });
});
