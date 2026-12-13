import type { BallDetector } from "@baize/vision";
import jspiWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

/**
 * The trained ball detector (task 5.13), run with ONNX Runtime Web in the analysis worker.
 *
 * Two things are fetched, both from this site and with nothing sent: the model file and
 * ONNX Runtime's WebAssembly. Nothing of the photo leaves the worker. WebGPU is used where the
 * browser has it and can suspend WebAssembly for it (JSPI); otherwise the model runs on the
 * CPU in WebAssembly. Only one of the two runtimes is downloaded. ONNX Runtime's own WebGPU
 * build without JSPI is larger than the 25 MiB a file may be on the host, so it is not used.
 *
 * If anything fails (no model on the server, an old browser), the import uses the
 * hand-written ball finder instead.
 */

/** Where the site serves the model (apps/web/public/models). */
export const MODEL_PATH = "models/ball-detector.onnx";

export type DetectorBackend = "webgpu" | "wasm";

export interface LoadedDetector {
  detector: BallDetector;
  backend: DetectorBackend;
}

type Ort = typeof import("onnxruntime-web");

interface GpuNavigator {
  gpu?: { requestAdapter(): Promise<unknown> };
}

/** True when WebGPU can be used by ONNX Runtime's JSPI build here. */
async function webGpuUsable(): Promise<boolean> {
  if (typeof (WebAssembly as unknown as { Suspending?: unknown }).Suspending !== "function") {
    return false;
  }
  const gpu = (globalThis.navigator as GpuNavigator | undefined)?.gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

async function fetchModel(baseUrl: string): Promise<Uint8Array> {
  const url = new URL(`${baseUrl}${MODEL_PATH}`, self.location.href);
  if (url.origin !== self.location.origin) throw new Error("the model must come from this site");
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`no model (${String(res.status)})`);
  // A missing file can come back as the site's own page from a host that serves index.html
  // for any path: a model is binary and starts with a protobuf field, never with "<".
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 1024 || bytes[0] === 0x3c) throw new Error("no model");
  return bytes;
}

function configure(ort: Ort, wasm: string): void {
  ort.env.wasm.wasmPaths = { wasm };
  // Threads need a cross-origin isolated page, which the site is not.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = "error";
}

function runnerOf(ort: Ort, session: import("onnxruntime-web").InferenceSession): BallDetector {
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  if (!inputName || !outputName) throw new Error("the model has no input or output");
  return async (input) => {
    const tensor = new ort.Tensor("float32", input.data, [1, 3, input.side, input.side]);
    const out = await session.run({ [inputName]: tensor });
    const data = out[outputName]?.data;
    tensor.dispose();
    if (!(data instanceof Float32Array)) throw new Error("unexpected output from the model");
    return data;
  };
}

/**
 * Loads the model and a runtime for it. `baseUrl` is the site's base (Vite's BASE_URL).
 * Rejects when the detector cannot be used here.
 */
export async function loadDetector(baseUrl: string): Promise<LoadedDetector> {
  const [model, gpu] = await Promise.all([fetchModel(baseUrl), webGpuUsable()]);
  if (gpu) {
    try {
      const ort = await import("onnxruntime-web/jspi");
      configure(ort, jspiWasmUrl);
      const session = await ort.InferenceSession.create(model, {
        executionProviders: ["webgpu"],
        graphOptimizationLevel: "all",
      });
      return { detector: runnerOf(ort, session), backend: "webgpu" };
    } catch {
      // Fall through to the CPU.
    }
  }
  const ort = await import("onnxruntime-web/wasm");
  configure(ort, wasmUrl);
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  return { detector: runnerOf(ort, session), backend: "wasm" };
}
