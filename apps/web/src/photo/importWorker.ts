import { importPhotoWithDetector } from "@baize/vision";
import type { BallDetector, BallNamer, PhotoImage } from "@baize/vision";
import type { WorkerReply, WorkerRequest } from "./analyser";
import { loadDetector, loadNamer } from "./detector";
import type { DetectorBackend, LoadedDetector } from "./detector";
import { tableCorners } from "./tableCorners";
import { detectorWithin, limitedDetector, serialQueue, withinTime } from "./workerQueue";

/**
 * The photo import, run off the main thread so that the page stays responsive while a photo
 * is analysed (it takes seconds on a slow phone). The worker keeps the one photo under
 * review in memory, and nothing else; it is dropped when the review closes, and the worker
 * itself is ended then. Nothing here sends or stores anything: the only requests are for the
 * two models that find and name the balls and their runtime, from this site (detector.ts).
 */

/**
 * How long a run waits for the detector to load (counted from the start of the run, while the
 * table is being found) before using the hand-written finder. A later run (after a corner is
 * moved) uses the detector if it has arrived by then.
 */
export const DETECTOR_LOAD_LIMIT_MS = 12_000;
/**
 * How long one run of the model may take before it is given up, with the detector, for the
 * hand-written finder. The model takes under a second on a laptop and a few seconds on a slow
 * phone; a run that has not finished in this time is not going to. On the CPU a run blocks the
 * worker, so this limit only catches a run left pending (a lost GPU device). Once given up, the
 * detector stays given up until this photo's review closes and its worker ends.
 */
export const DETECTOR_RUN_LIMIT_MS = 30_000;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerReply) => void;
}

const scope = self as unknown as WorkerScope;
let image: PhotoImage | undefined;
/** The detector being loaded, each run held to DETECTOR_RUN_LIMIT_MS. */
let loading: Promise<BallDetector> | undefined;
let loaded: LoadedDetector | undefined;
/** The model that names the balls, being loaded. */
let naming: Promise<BallNamer> | undefined;
/** Runs one at a time, so that two never use one ONNX Runtime session at once. */
const enqueue = serialQueue();
/** The id of the newest run asked for: an older run still waiting is not done. */
let newest = 0;

/** Starts loading the detector, once: when the photo arrives, so that it overlaps the rest. */
function startLoading(wanted: DetectorBackend | undefined): void {
  if (loading) return;
  loading = loadDetector(import.meta.env.BASE_URL, wanted).then((d) => {
    loaded = d;
    return limitedDetector(d.detector, DETECTOR_RUN_LIMIT_MS);
  });
  // A failed load is reported by each run that waits for it.
  loading.catch(() => undefined);
  naming = loadNamer(import.meta.env.BASE_URL);
  naming.catch(() => undefined);
}

/**
 * The namer; without it in time, the balls are named from their colours. The limit counts from
 * when it is needed, after the detector's run, which on a slow phone takes seconds itself.
 */
const namer: BallNamer = async (input) => {
  if (!naming) throw new Error("the namer was not loaded");
  const late = "the namer took too long to load";
  return (await withinTime(naming, DETECTOR_LOAD_LIMIT_MS, late))(input);
};

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : "The photo could not be analysed.";

async function run(message: Extract<WorkerRequest, { type: "run" }>, photo: PhotoImage) {
  const result = await importPhotoWithDetector(
    photo,
    message.table,
    message.ballSet,
    detectorWithin(loading, DETECTOR_LOAD_LIMIT_MS),
    { ...message.options, now: () => performance.now(), namer },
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
  if (message.type === "findTable") {
    try {
      const corners = tableCorners(message.image, message.table);
      scope.postMessage({ id: message.id, corners });
    } catch (e) {
      scope.postMessage({ id: message.id, error: errorText(e) });
    }
    return;
  }
  newest = Math.max(newest, message.id);
  void enqueue(async () => {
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
        error: errorText(e),
      });
    }
  });
};
