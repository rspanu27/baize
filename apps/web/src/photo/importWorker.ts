import { importPhotoWithDetector } from "@baize/vision";
import type { PhotoImage } from "@baize/vision";
import type { WorkerReply, WorkerRequest } from "./analyser";
import { loadDetector } from "./detector";
import type { LoadedDetector } from "./detector";

/**
 * The photo import, run off the main thread so that the page stays responsive while a photo
 * is analysed (it takes seconds on a slow phone). The worker keeps the one photo under
 * review in memory, and nothing else; it is dropped when the review closes, and the worker
 * itself is ended then. Nothing here sends or stores anything: the only requests are for the
 * ball detector's model and runtime, from this site (detector.ts).
 */

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerReply) => void;
}

const scope = self as unknown as WorkerScope;
let image: PhotoImage | undefined;

// Started as soon as the worker is, so that the download overlaps the search for the table.
// A detector that cannot be loaded leaves the hand-written ball finder.
const detector: Promise<LoadedDetector | { problem: string }> = loadDetector(
  import.meta.env.BASE_URL,
).catch((e: unknown) => ({
  problem: e instanceof Error && e.message ? e.message : "the detector could not be loaded",
}));

async function run(message: Extract<WorkerRequest, { type: "run" }>, photo: PhotoImage) {
  const waitStart = performance.now();
  const loaded = await detector;
  const waitedMs = performance.now() - waitStart;
  const result = await importPhotoWithDetector(
    photo,
    message.table,
    message.ballSet,
    "detector" in loaded ? loaded.detector : undefined,
    { ...message.options, now: () => performance.now() },
  );
  result.diagnostics.timingsMs.detectorLoad = waitedMs;
  if ("detector" in loaded) result.diagnostics.detectorBackend = loaded.backend;
  else result.diagnostics.detectorProblem = loaded.problem;
  return result;
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "image") {
    image = message.image;
    return;
  }
  if (message.type === "drop") {
    image = undefined;
    return;
  }
  if (!image) {
    scope.postMessage({ id: message.id, error: "No photo to analyse." });
    return;
  }
  run(message, image).then(
    (result) => scope.postMessage({ id: message.id, result }),
    (e: unknown) =>
      scope.postMessage({
        id: message.id,
        error: e instanceof Error ? e.message : "The photo could not be analysed.",
      }),
  );
};
