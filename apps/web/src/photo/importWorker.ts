import { importPhotoWithDetector } from "@baize/vision";
import type { BallDetector, PhotoImage } from "@baize/vision";
import type { WorkerReply, WorkerRequest } from "./analyser";
import { loadDetector } from "./detector";
import type { DetectorBackend, LoadedDetector } from "./detector";

/**
 * The photo import, run off the main thread so that the page stays responsive while a photo
 * is analysed (it takes seconds on a slow phone). The worker keeps the one photo under
 * review in memory, and nothing else; it is dropped when the review closes, and the worker
 * itself is ended then. Nothing here sends or stores anything: the only requests are for the
 * ball detector's model and runtime, from this site (detector.ts).
 */

/**
 * How long a run waits for the detector to load (counted from the start of the run, while the
 * table is being found) before using the hand-written finder. A later run (after a corner is
 * moved) uses the detector if it has arrived by then.
 */
export const DETECTOR_LOAD_LIMIT_MS = 12_000;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerReply) => void;
}

const scope = self as unknown as WorkerScope;
let image: PhotoImage | undefined;
let loading: Promise<LoadedDetector> | undefined;
let loaded: LoadedDetector | undefined;
/** Runs one at a time, so that two never use one ONNX Runtime session at once. */
let queue: Promise<void> = Promise.resolve();
/** The id of the newest run asked for: an older run still waiting is not done. */
let newest = 0;

/** Starts loading the detector, once: when the photo arrives, so that it overlaps the rest. */
function startLoading(wanted: DetectorBackend | undefined): void {
  if (loading) return;
  loading = loadDetector(import.meta.env.BASE_URL, wanted);
  loading.then(
    (d) => {
      loaded = d;
    },
    () => undefined,
  );
}

/** The detector, or a rejection saying why not, within the time limit. */
function detectorWithin(limitMs: number): Promise<BallDetector> {
  const pending = loading;
  if (!pending) return Promise.reject(new Error("the detector was not loaded"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("the detector took too long to load"));
    }, limitMs);
  });
  return Promise.race([pending.then((d) => d.detector), late]).finally(() => {
    clearTimeout(timer);
  });
}

async function run(message: Extract<WorkerRequest, { type: "run" }>, photo: PhotoImage) {
  const result = await importPhotoWithDetector(
    photo,
    message.table,
    message.ballSet,
    detectorWithin(DETECTOR_LOAD_LIMIT_MS),
    { ...message.options, now: () => performance.now() },
  );
  if (result.diagnostics.ballFinder === "detector" && loaded) {
    result.diagnostics.detectorBackend = loaded.backend;
  }
  return result;
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "image") {
    image = message.image;
    startLoading(message.detector);
    return;
  }
  if (message.type === "drop") {
    image = undefined;
    return;
  }
  newest = Math.max(newest, message.id);
  queue = queue.then(async () => {
    // A newer run has been asked for while this one waited: its answer would be out of date.
    if (message.id < newest) {
      scope.postMessage({ id: message.id, error: "A newer analysis replaced this one." });
      return;
    }
    if (!image) {
      scope.postMessage({ id: message.id, error: "No photo to analyse." });
      return;
    }
    try {
      scope.postMessage({ id: message.id, result: await run(message, image) });
    } catch (e) {
      scope.postMessage({
        id: message.id,
        error: e instanceof Error ? e.message : "The photo could not be analysed.",
      });
    }
  });
};
