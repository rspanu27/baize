import { createRequire } from "node:module";

/**
 * The only files besides the page's own code that the photo import may fetch: the ball
 * detector's and namer's models and ONNX Runtime's WebAssembly, from this site (src/photo/detector.ts).
 * The "nothing is sent" tests allow exactly these paths, nothing looser.
 *
 * The dev server that the end-to-end tests run serves the WebAssembly from the package itself,
 * at "/@fs/" and its real path; a built site serves it as a hashed asset.
 */

const MODEL_PATHNAME = "/models/ball-detector.onnx";
const NAMER_PATHNAME = "/models/ball-namer.onnx";

const require = createRequire(import.meta.url);
const DEV_WASM = [
  "onnxruntime-web/ort-wasm-simd-threaded.wasm",
  "onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm",
].map((name) => `/@fs/${require.resolve(name).replaceAll("\\", "/").replace(/^\//, "")}`);
const BUILT_WASM = /^\/assets\/ort-wasm-simd-threaded(\.jspi)?-[\w-]{8}\.wasm$/;

/** True for the pathname of a model or of ONNX Runtime's WebAssembly. */
export function isDetectorFile(pathname: string): boolean {
  return (
    pathname === MODEL_PATHNAME ||
    pathname === NAMER_PATHNAME ||
    DEV_WASM.includes(decodeURI(pathname)) ||
    BUILT_WASM.test(pathname)
  );
}

export { MODEL_PATHNAME };
