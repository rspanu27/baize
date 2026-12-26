import type { BallDetector, DetectorInput } from "@baize/vision";
import { describe, expect, test, vi } from "vitest";
import { detectorWanted } from "./analyser";
import {
  MODEL_PATH,
  NAMER_PATH,
  fetchModel,
  loadDetector,
  namerOf,
  webGpuUsable,
} from "./detector";
import type { Runtimes } from "./detector";

const PAGE = "https://baize.example/assets/importWorker-abc.js";

function response(bytes: Uint8Array, status = 200): Response {
  return new Response(bytes as unknown as BodyInit, { status });
}

/** Something shaped like a model: protobuf starts with a field tag such as 0x08. */
const MODEL = new Uint8Array(4096).fill(7);
MODEL[0] = 0x08;

describe("fetching the model", () => {
  test("from this site's base, with the site's own credentials only", async () => {
    const get = vi.fn(() => Promise.resolve(response(MODEL)));
    const bytes = await fetchModel("/", PAGE, get as unknown as typeof fetch);
    expect(bytes.length).toBe(MODEL.length);
    const [url, init] = get.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe(`https://baize.example/${MODEL_PATH}`);
    expect(init.credentials).toBe("same-origin");
    await fetchModel("/", PAGE, get as unknown as typeof fetch, NAMER_PATH);
    const [namer] = get.mock.calls[1] as unknown as [URL];
    expect(namer.href).toBe(`https://baize.example/${NAMER_PATH}`);
  });

  test("never from another site", async () => {
    const get = vi.fn(() => Promise.resolve(response(MODEL)));
    await expect(
      fetchModel("https://elsewhere.example/", PAGE, get as unknown as typeof fetch),
    ).rejects.toThrow(/this site/);
    expect(get).not.toHaveBeenCalled();
  });

  test("a missing file, the site's page in its place, or a tiny file is no model", async () => {
    const html = new TextEncoder().encode(`\n  <!doctype html><html>${"x".repeat(5000)}</html>`);
    for (const [res, why] of [
      [response(MODEL, 404), /404/],
      [response(html), /no model/],
      [response(new Uint8Array(100).fill(8)), /no model/],
    ] as const) {
      const get = () => Promise.resolve(res);
      await expect(fetchModel("/", PAGE, get as unknown as typeof fetch)).rejects.toThrow(why);
    }
  });
});

describe("whether WebGPU can be used", () => {
  const scope = (wasm: object, navigator: object) =>
    ({ WebAssembly: wasm, navigator }) as unknown as typeof globalThis;
  const jspi = { Suspending: function Suspending() {} };

  test("needs JSPI, a GPU and an adapter", async () => {
    const adapter = { requestAdapter: () => Promise.resolve({}) };
    expect(await webGpuUsable(scope({}, { gpu: adapter }))).toBe(false);
    expect(await webGpuUsable(scope(jspi, {}))).toBe(false);
    expect(
      await webGpuUsable(scope(jspi, { gpu: { requestAdapter: () => Promise.resolve(null) } })),
    ).toBe(false);
    expect(
      await webGpuUsable(
        scope(jspi, { gpu: { requestAdapter: () => Promise.reject(new Error("no")) } }),
      ),
    ).toBe(false);
    expect(await webGpuUsable(scope(jspi, { gpu: adapter }))).toBe(true);
  });
});

describe("running the namer", () => {
  const disposed = vi.fn();
  class Tensor {
    dispose = disposed;
    constructor(
      readonly type: string,
      readonly data: unknown,
      readonly dims: number[],
    ) {}
  }
  const ort = { Tensor } as unknown as Parameters<typeof namerOf>[0];
  const session = (data: unknown) => {
    const run = vi.fn(() => Promise.resolve({ kinds: { data } }));
    const s = { inputNames: ["balls"], outputNames: ["kinds"], run };
    return { run, session: s as unknown as Parameters<typeof namerOf>[1] };
  };
  const input = { data: new Float32Array(2 * 3 * 4 * 4), count: 2, side: 4 };

  test("all the balls go in together, and the tensor is let go", async () => {
    const out = new Float32Array(34);
    const { run, session: s } = session(out);
    expect(await namerOf(ort, s)(input)).toBe(out);
    const [given] = run.mock.calls[0] as unknown as [{ balls: Tensor }];
    expect(given.balls).toMatchObject({ type: "float32", data: input.data, dims: [2, 3, 4, 4] });
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  test("an answer that is not numbers is an error", async () => {
    await expect(namerOf(ort, session("text").session)(input)).rejects.toThrow("unexpected");
  });
});

describe("choosing where the model runs", () => {
  const input: DetectorInput = { data: new Float32Array(3), side: 1 };
  const answer =
    (v: number): BallDetector =>
    () =>
      Promise.resolve(Float32Array.of(v));

  function runtimes(over: Partial<Runtimes> = {}) {
    const calls = { wasm: 0, webgpu: 0, gpuUsable: 0 };
    const r: Runtimes = {
      fetchModel: () => Promise.resolve(MODEL),
      wasm: () => {
        calls.wasm++;
        return Promise.resolve(answer(1));
      },
      webgpu: () => {
        calls.webgpu++;
        return Promise.resolve(answer(2));
      },
      gpuUsable: () => {
        calls.gpuUsable++;
        return Promise.resolve(true);
      },
      ...over,
    };
    return { r, calls };
  }

  test("WebAssembly by default, without even asking about the GPU", async () => {
    const { r, calls } = runtimes();
    const loaded = await loadDetector("/", undefined, r);
    expect(loaded.backend).toBe("wasm");
    expect(await loaded.detector(input)).toEqual(Float32Array.of(1));
    expect(calls).toEqual({ wasm: 1, webgpu: 0, gpuUsable: 0 });
  });

  test("WebGPU when asked for and usable", async () => {
    const { r, calls } = runtimes();
    const loaded = await loadDetector("/", "webgpu", r);
    expect(loaded.backend).toBe("webgpu");
    expect(await loaded.detector(input)).toEqual(Float32Array.of(2));
    expect(calls.wasm).toBe(0);
  });

  test("asked for but not usable, or failing to load: WebAssembly", async () => {
    const off = runtimes({ gpuUsable: () => Promise.resolve(false) });
    expect((await loadDetector("/", "webgpu", off.r)).backend).toBe("wasm");
    expect(off.calls.webgpu).toBe(0);
    const broken = runtimes({ webgpu: () => Promise.reject(new Error("no device")) });
    const loaded = await loadDetector("/", "webgpu", broken.r);
    expect(loaded.backend).toBe("wasm");
    expect(await loaded.detector(input)).toEqual(Float32Array.of(1));
  });

  test("a GPU run that fails is done again on the CPU, which is then kept", async () => {
    const { r, calls } = runtimes({
      webgpu: () => Promise.resolve(() => Promise.reject(new Error("device lost"))),
    });
    const loaded = await loadDetector("/", "webgpu", r);
    expect(loaded.backend).toBe("webgpu");
    expect(await loaded.detector(input)).toEqual(Float32Array.of(1));
    expect(loaded.backend).toBe("wasm");
    expect(await loaded.detector(input)).toEqual(Float32Array.of(1));
    expect(calls.wasm).toBe(1);
  });

  test("no model, no detector", async () => {
    const { r } = runtimes({ fetchModel: () => Promise.reject(new Error("no model (404)")) });
    await expect(loadDetector("/", undefined, r)).rejects.toThrow("404");
  });

  test("the page asks for WebGPU only with ?detector=webgpu", () => {
    expect(detectorWanted("?detector=webgpu")).toBe("webgpu");
    expect(detectorWanted("?detector=wasm")).toBeUndefined();
    expect(detectorWanted("")).toBeUndefined();
    expect(detectorWanted(undefined)).toBeUndefined();
  });
});
