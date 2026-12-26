import type { BallDetector, BallNamer } from "@baize/vision";
import jspiWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

/**
 * The trained ball detector (task 5.13) and the small network that names the balls it finds (task
 * 5.19), run with ONNX Runtime Web in the analysis worker.
 *
 * Three things are fetched, all from this site and with nothing sent: the two model files and
 * ONNX Runtime's WebAssembly. Nothing of the photo leaves the worker.
 *
 * The model runs on the CPU in WebAssembly by default. WebGPU (through ONNX Runtime's JSPI
 * build, the only WebGPU build small enough for the host's 25 MiB file limit) is used only
 * when asked for (`?detector=webgpu` on the page, for measuring) and the browser has WebGPU,
 * an adapter and JSPI: on the project's laptop it was slower than WebAssembly for one photo,
 * because every new worker sets up its GPU shaders again (docs/ARCHITECTURE.md). When WebGPU
 * is asked for and fails, at loading or at its first run, the model is loaded again on the CPU,
 * so then both runtimes are downloaded.
 *
 * If anything fails (no model on the server, an old browser), the import uses the
 * hand-written ball finder instead; without the second model, the balls are named by colour.
 */

/**
 * Where the site serves the model (apps/web/public/models), with the version of its contents, so
 * that no cache can hand this page the model of an older one.
 */
export const MODEL_PATH = `models/ball-detector.onnx?v=${import.meta.env.MODEL_VERSION}`;
/** The same for the small model that names the balls (the vision package's balls/namer.ts). */
export const NAMER_PATH = `models/ball-namer.onnx?v=${import.meta.env.MODEL_VERSION}`;
/** A real model is megabytes; anything this small is not one. */
const MIN_MODEL_BYTES = 1024;

export type DetectorBackend = "webgpu" | "wasm";

export interface LoadedDetector {
  detector: BallDetector;
  /** Where the model runs now: "webgpu" may become "wasm" if a GPU run fails. */
  backend: DetectorBackend;
}

type Ort = typeof import("onnxruntime-web");
type Session = import("onnxruntime-web").InferenceSession;

interface GpuNavigator {
  gpu?: { requestAdapter(): Promise<unknown> };
}

/** True when WebGPU can be used by ONNX Runtime's JSPI build here. */
export async function webGpuUsable(scope: typeof globalThis = globalThis): Promise<boolean> {
  const wasm = (scope as unknown as { WebAssembly?: { Suspending?: unknown } }).WebAssembly;
  if (typeof wasm?.Suspending !== "function") return false;
  const gpu = (scope.navigator as GpuNavigator | undefined)?.gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

/**
 * The model's bytes, from this site only. `pageUrl` is where the worker runs (its
 * `location.href`). Rejects for another origin, a failed request, or something that is not a
 * model: a host that serves the site's page for any path answers a missing file with HTML.
 */
export async function fetchModel(
  baseUrl: string,
  pageUrl: string,
  get: typeof fetch = fetch,
  path: string = MODEL_PATH,
): Promise<Uint8Array> {
  const url = new URL(`${baseUrl}${path}`, pageUrl);
  if (url.origin !== new URL(pageUrl).origin) {
    throw new Error("the model must come from this site");
  }
  const res = await get(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`no model (${String(res.status)})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // A model is protobuf, which never starts with "<" (nor with white space before it).
  const first = bytes.find((b) => b !== 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09);
  if (bytes.length < MIN_MODEL_BYTES || first === 0x3c) throw new Error("no model");
  return bytes;
}

function configure(ort: Ort, wasm: string): void {
  ort.env.wasm.wasmPaths = { wasm };
  // Threads need a cross-origin isolated page, which the site is not.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = "error";
}

async function wasmSession(model: Uint8Array): Promise<{ ort: Ort; session: Session }> {
  const ort = await import("onnxruntime-web/wasm");
  configure(ort, wasmUrl);
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  return { ort, session };
}

async function gpuSession(model: Uint8Array): Promise<{ ort: Ort; session: Session }> {
  const ort = await import("onnxruntime-web/jspi");
  configure(ort, jspiWasmUrl);
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["webgpu"],
    graphOptimizationLevel: "all",
  });
  return { ort, session };
}

/** Runs one input through a session. */
export function runnerOf(ort: Ort, session: Session): BallDetector {
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  if (!inputName || !outputName) throw new Error("the model has no input or output");
  return async (input) => {
    const tensor = new ort.Tensor("float32", input.data, [1, 3, input.side, input.side]);
    try {
      const out = await session.run({ [inputName]: tensor });
      const data = out[outputName]?.data;
      if (!(data instanceof Float32Array)) throw new Error("unexpected output from the model");
      return data;
    } finally {
      tensor.dispose();
    }
  };
}

/** Runs the namer's input through a session. */
export function namerOf(ort: Ort, session: Session): BallNamer {
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  if (!inputName || !outputName) throw new Error("the model has no input or output");
  return async ({ data, count, side }) => {
    const tensor = new ort.Tensor("float32", data, [count, 3, side, side]);
    try {
      const out = (await session.run({ [inputName]: tensor }))[outputName]?.data;
      if (!(out instanceof Float32Array)) throw new Error("unexpected output from the model");
      return out;
    } finally {
      tensor.dispose();
    }
  };
}

/** Loads the model that names the balls. It is small: always on the CPU. */
export async function loadNamer(baseUrl: string): Promise<BallNamer> {
  const model = await fetchModel(baseUrl, self.location.href, fetch, NAMER_PATH);
  const { ort, session } = await wasmSession(model);
  return namerOf(ort, session);
}

/** How the sessions are made; replaced in tests. */
export interface Runtimes {
  wasm(model: Uint8Array): Promise<BallDetector>;
  webgpu(model: Uint8Array): Promise<BallDetector>;
  gpuUsable(): Promise<boolean>;
  fetchModel(): Promise<Uint8Array>;
}

function browserRuntimes(baseUrl: string): Runtimes {
  return {
    wasm: async (model) => {
      const { ort, session } = await wasmSession(model);
      return runnerOf(ort, session);
    },
    webgpu: async (model) => {
      const { ort, session } = await gpuSession(model);
      return runnerOf(ort, session);
    },
    gpuUsable: () => webGpuUsable(),
    fetchModel: () => fetchModel(baseUrl, self.location.href),
  };
}

/**
 * Loads the model and a runtime for it. `baseUrl` is the site's base (Vite's BASE_URL).
 * `wanted` is "wasm" unless WebGPU is asked for. Rejects when the detector cannot be used.
 */
export async function loadDetector(
  baseUrl: string,
  wanted: DetectorBackend = "wasm",
  runtimes: Runtimes = browserRuntimes(baseUrl),
): Promise<LoadedDetector> {
  const [model, gpu] = await Promise.all([
    runtimes.fetchModel(),
    wanted === "webgpu" ? runtimes.gpuUsable() : Promise.resolve(false),
  ]);
  if (gpu) {
    let onGpu: BallDetector | undefined;
    try {
      onGpu = await runtimes.webgpu(model);
    } catch {
      // Load it on the CPU instead, below.
    }
    if (onGpu) {
      const gpuRun = onGpu;
      let cpu: Promise<BallDetector> | undefined;
      const loaded: LoadedDetector = {
        backend: "webgpu",
        detector: async (input) => {
          if (cpu) return (await cpu)(input);
          try {
            return await gpuRun(input);
          } catch {
            // A GPU run failed (lost device, an unsupported operation): go on on the CPU,
            // once and for good. A CPU failure then reaches the import, which falls back.
            loaded.backend = "wasm";
            cpu ??= runtimes.wasm(model);
            return (await cpu)(input);
          }
        },
      };
      return loaded;
    }
  }
  return { detector: await runtimes.wasm(model), backend: "wasm" };
}
