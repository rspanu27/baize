import { importPhoto } from "@baize/vision";
import type { ImportOptions, ImportResult, PhotoImage, TableCorners } from "@baize/vision";
import type { BallSetSpec, TableSpec } from "@baize/tables";
import { afterPaint } from "./decode";
import type { DetectorBackend } from "./detector";
import { tableCorners } from "./tableCorners";

/** Messages to the import worker. */
export type WorkerRequest =
  | {
      type: "image";
      image: PhotoImage;
      /** Where to run the ball detector: WebAssembly unless WebGPU is asked for. */
      detector?: DetectorBackend;
    }
  | { type: "drop" }
  | {
      type: "run";
      id: number;
      table: TableSpec;
      ballSet: BallSetSpec;
      options: RunOptions;
    }
  /** Only the table of a frame of a clip; no photo needs to have been handed over. */
  | { type: "findTable"; id: number; image: PhotoImage; table: TableSpec };

/** Replies from the import worker. */
export type WorkerReply =
  | { id: number; result: ImportResult }
  | { id: number; corners: TableCorners | undefined }
  | { id: number; error: string };

export type RunOptions = Pick<ImportOptions, "corners" | "cropped">;

/** Runs the photo import for one photo under review. */
export interface PhotoAnalyser {
  run(table: TableSpec, ballSet: BallSetSpec, options?: RunOptions): Promise<ImportResult>;
  /** Drops the photo and ends the worker. Runs still waiting are rejected. */
  dispose(): void;
}

/** The import on the main thread: used where workers are not available (and in unit tests). */
export function mainThreadAnalyser(image: PhotoImage): PhotoAnalyser {
  let disposed = false;
  return {
    async run(table, ballSet, options = {}) {
      if (disposed) throw new Error("The photo has been closed.");
      // Let the busy message show before the page is blocked.
      await afterPaint();
      return importPhoto(image, table, ballSet, { ...options, now: () => performance.now() });
    },
    dispose() {
      disposed = true;
    },
  };
}

/**
 * The import in a worker, so that the page stays responsive. The photo's pixels are handed
 * over to the worker (not copied: after this call `image.data` is empty on the page, which
 * keeps only one copy of a large photo in memory); each run then sends only the table, the
 * ball set and any corners. Falls back to the main thread, with the pixels left in place,
 * when a worker cannot be started or the pixels cannot be handed over.
 */
/**
 * WebGPU for the ball detector only when the page's address asks for it (`?detector=webgpu`),
 * for measuring it; the default is WebAssembly (see detector.ts).
 */
export function detectorWanted(search: string | undefined): DetectorBackend | undefined {
  return new URLSearchParams(search ?? "").get("detector") === "webgpu" ? "webgpu" : undefined;
}

export function createAnalyser(image: PhotoImage): PhotoAnalyser {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./importWorker.ts", import.meta.url), { type: "module" });
  } catch {
    return mainThreadAnalyser(image);
  }
  try {
    const wanted = detectorWanted(globalThis.location?.search);
    const request: WorkerRequest = {
      type: "image",
      image,
      ...(wanted ? { detector: wanted } : {}),
    };
    worker.postMessage(request, [image.data.buffer]);
  } catch {
    // Nothing was handed over (the pixels are still here): end the worker and work on the page.
    worker.terminate();
    return mainThreadAnalyser(image);
  }
  let nextId = 0;
  const waiting = new Map<
    number,
    { resolve: (r: ImportResult) => void; reject: (e: Error) => void }
  >();
  let failed: Error | undefined;
  const failAll = (error: Error) => {
    failed = error;
    for (const w of waiting.values()) w.reject(error);
    waiting.clear();
  };
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    const w = waiting.get(reply.id);
    if (!w) return;
    waiting.delete(reply.id);
    if ("result" in reply) w.resolve(reply.result);
    else w.reject(new Error("error" in reply ? reply.error : "The photo could not be analysed."));
  };
  worker.onerror = (event) => {
    event.preventDefault();
    failAll(new Error("The photo could not be analysed."));
  };
  return {
    run(table, ballSet, options = {}) {
      if (failed) return Promise.reject(failed);
      const id = ++nextId;
      return new Promise<ImportResult>((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        const run: WorkerRequest = { type: "run", id, table, ballSet, options };
        worker.postMessage(run);
      });
    },
    dispose() {
      const drop: WorkerRequest = { type: "drop" };
      worker.postMessage(drop);
      worker.terminate();
      failAll(new Error("The photo has been closed."));
    },
  };
}

/**
 * `tableCorners` in a worker of its own, which ends with the answer; the ball detector is not
 * loaded. The pixels are handed over as in `createAnalyser`, with the same fall-back.
 */
export async function findTableApart(
  image: PhotoImage,
  table: TableSpec,
): Promise<TableCorners | undefined> {
  let worker: Worker | undefined;
  try {
    const started = new Worker(new URL("./importWorker.ts", import.meta.url), { type: "module" });
    worker = started;
    return await new Promise<TableCorners | undefined>((resolve, reject) => {
      started.onmessage = (event: MessageEvent<WorkerReply>) => {
        const reply = event.data;
        if ("corners" in reply) resolve(reply.corners);
        else reject(new Error("error" in reply ? reply.error : "The frame could not be analysed."));
      };
      started.onerror = (event) => {
        event.preventDefault();
        reject(new Error("The frame could not be analysed."));
      };
      const request: WorkerRequest = { type: "findTable", id: 1, image, table };
      started.postMessage(request, [image.data.buffer]);
    });
  } catch (e) {
    // The pixels are still here only when the worker never got them.
    if (image.data.length === 0) throw e;
    await afterPaint();
    return tableCorners(image, table);
  } finally {
    worker?.terminate();
  }
}
