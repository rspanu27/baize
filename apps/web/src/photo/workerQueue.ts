import type { BallDetector } from "@baize/vision";

/**
 * Time limits and the run queue of the photo import's worker (importWorker.ts), apart from the
 * worker so that they can be tested with fake timers.
 */

/** `work`, or a rejection with `message` if it has not settled within `limitMs`. */
export function withinTime<T>(work: PromiseLike<T>, limitMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(message));
    }, limitMs);
  });
  return Promise.race([Promise.resolve(work), late]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * The detector once it has loaded, or a rejection saying why not: it failed to load, or it was
 * not there within `limitMs`. `loading` undefined means nothing was started.
 */
export function detectorWithin(
  loading: PromiseLike<BallDetector> | undefined,
  limitMs: number,
): Promise<BallDetector> {
  if (!loading) return Promise.reject(new Error("the detector was not loaded"));
  return withinTime(loading, limitMs, "the detector took too long to load");
}

/**
 * A detector whose every run must settle within `limitMs`. A run that does not (a lost GPU
 * device can leave one pending for good) is given up, and so is the detector: its session may
 * still be busy, so later runs are refused at once and the import uses the hand-written finder,
 * for as long as this detector lives (the worker of one photo's review). A hung GPU run does not
 * fall back to WASM; only a run that fails does (see detector.ts).
 */
export function limitedDetector(detector: BallDetector, limitMs: number): BallDetector {
  let stuck = false;
  return async (input) => {
    if (stuck) throw new Error("the detector stopped responding");
    try {
      return await withinTime(detector(input), limitMs, "the detector stopped responding");
    } catch (e) {
      if (e instanceof Error && e.message === "the detector stopped responding") stuck = true;
      throw e;
    }
  };
}

/**
 * Runs jobs one at a time, in the order they were added. A job that fails does not stop the
 * ones after it. Returns each job's own result.
 */
export function serialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job);
    tail = run.catch(() => undefined);
    return run;
  };
}
