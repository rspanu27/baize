import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, test } from "vitest";

/**
 * The lint rules that guard the video screen (Phase 7 review findings 10 and 12): Mediabunny
 * (MPL-2.0) is reached only through `src/video/media.ts`, however it is imported, and the video
 * screen never touches browser storage, so a clip is never kept.
 */

const eslint = new ESLint({ cwd: fileURLToPath(new URL("../../..", import.meta.url)) });

async function errors(source: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.message);
}

describe("Mediabunny only through media.ts", () => {
  const imports: [string, string][] = [
    ["a static import", 'import { Input } from "mediabunny";\nexport const a = Input;\n'],
    [
      "a file inside it",
      'import { Input } from "mediabunny/dist/modules/src/index.js";\nexport const a = Input;\n',
    ],
    ["a dynamic import", 'export const a = import("mediabunny");\n'],
    ["a dynamic import of a file inside it", 'export const a = import("mediabunny/dist/x.js");\n'],
    ["a dynamic import with a template", "export const a = import(`mediabunny`);\n"],
  ];

  test.each(imports)("rejects %s elsewhere in the app", async (_name, source) => {
    for (const path of [
      "apps/web/src/video/__guard__.ts",
      "apps/web/src/components/__guard__.tsx",
    ]) {
      expect((await errors(source, path)).join("\n")).toMatch(/media\.ts/);
    }
  });

  test.each(imports)("allows %s in media.ts", async (_name, source) => {
    expect(await errors(source, "apps/web/src/video/media.ts")).toEqual([]);
  });
});

describe("the video screen stores nothing", () => {
  const banned: [string, string][] = [
    ["indexedDB", 'export const a = indexedDB.open("clips");\n'],
    ["window.indexedDB", 'export const a = window.indexedDB.open("clips");\n'],
    ["caches", 'export const a = caches.open("clips");\n'],
    ["self.caches", 'export const a = self.caches.open("clips");\n'],
    ["localStorage", 'export const a = localStorage.setItem("clip", "x");\n'],
    ["globalThis.localStorage", 'export const a = globalThis.localStorage.getItem("clip");\n'],
    ["sessionStorage", "export const a = sessionStorage.length;\n"],
    ["navigator.storage", "export const a = navigator.storage.getDirectory();\n"],
    ["window.navigator.storage", "export const a = window.navigator.storage.persist();\n"],
  ];

  test.each(banned)("rejects %s", async (_name, source) => {
    expect((await errors(source, "apps/web/src/video/__guard__.ts")).length).toBeGreaterThan(0);
    expect(
      (await errors(source, "apps/web/src/video/overlay/__guard__.tsx")).length,
    ).toBeGreaterThan(0);
  });

  test("the rest of the editor may keep its preferences", async () => {
    const source = 'export const a = localStorage.getItem("units");\n';
    expect(await errors(source, "apps/web/src/units/__guard__.ts")).toEqual([]);
  });

  test("the video screen may still use the page and its own memory", async () => {
    const source =
      'export const a = document.createElement("canvas");\nexport const b = new Map<string, number>();\nexport const c = navigator.userAgent;\n';
    expect(await errors(source, "apps/web/src/video/__guard__.ts")).toEqual([]);
  });
});

describe("ONNX Runtime and the network only through detector.ts in the photo import", () => {
  const imports: [string, string][] = [
    ["a static import", 'import * as ort from "onnxruntime-web";\nexport const a = ort;\n'],
    ["a build of it", 'import * as ort from "onnxruntime-web/wasm";\nexport const a = ort;\n'],
    ["a dynamic import", 'export const a = import("onnxruntime-web/jspi");\n'],
    ["a dynamic import with a template", "export const a = import(`onnxruntime-web`);\n"],
  ];

  test.each(imports)("rejects %s elsewhere in the app", async (_name, source) => {
    for (const path of [
      "apps/web/src/photo/__guard__.ts",
      "apps/web/src/components/__guard__.tsx",
    ]) {
      expect((await errors(source, path)).join("\n")).toMatch(/detector\.ts/);
    }
  });

  test.each(imports)("allows %s in detector.ts", async (_name, source) => {
    expect(await errors(source, "apps/web/src/photo/detector.ts")).toEqual([]);
  });

  const network: [string, string][] = [
    ["fetch", 'export const a = fetch("/upload", { method: "POST" });\n'],
    ["self.fetch", 'export const a = self.fetch("/upload");\n'],
    ["XMLHttpRequest", "export const a = new XMLHttpRequest();\n"],
    ["WebSocket", 'export const a = new WebSocket("wss://example.test");\n'],
    ["navigator.sendBeacon", 'export const a = navigator.sendBeacon("/x");\n'],
    ["importScripts", 'importScripts("https://example.test/x.js");\nexport const a = 1;\n'],
    ["new Request", 'export const a = new Request("/upload");\n'],
    ["new Image", "export const a = new Image();\n"],
    [
      "setting an image's address",
      'export function f(img: HTMLImageElement) {\n  img.src = "https://example.test/x";\n}\n',
    ],
    [
      "setAttribute of an address",
      'export function f(el: Element) {\n  el.setAttribute("src", "https://example.test/x");\n}\n',
    ],
    ['globalThis["fetch"]', 'export const a = globalThis["fetch"]("/upload");\n'],
    [
      "a computed name on self",
      'const name = "fe" + "tch";\nexport const a = (self as never)[name];\n',
    ],
    ["a dynamic import of a package", 'export const a = import("some-package");\n'],
    ["a dynamic import of an address", 'export const a = import("https://example.test/x.js");\n'],
    ["a dynamic import of a computed name", 'const m = "./x";\nexport const a = import(m);\n'],
    ["WebTransport", 'export const a = new WebTransport("https://example.test");\n'],
    ["RTCPeerConnection", "export const a = new RTCPeerConnection();\n"],
    ["window.open", 'export const a = window.open("https://example.test/?photo=x");\n'],
    ["self.open", 'export const a = (self as unknown as Window).open("https://example.test");\n'],
    ["a bare open", 'export const a = open("https://example.test/?photo=x");\n'],
    ["location.assign", 'location.assign("https://example.test/?photo=x");\n'],
    ["location.replace", 'location.replace("https://example.test/?photo=x");\n'],
  ];

  test.each(network)("rejects %s in the photo import", async (_name, source) => {
    expect((await errors(source, "apps/web/src/photo/__guard__.ts")).length).toBeGreaterThan(0);
  });

  test("relative dynamic imports stay allowed in the photo import", async () => {
    expect(
      await errors('export const a = import("./decode");\n', "apps/web/src/photo/__guard__.ts"),
    ).toEqual([]);
    expect(
      await errors('export const a = import("../video/x");\n', "apps/web/src/photo/__guard__.ts"),
    ).toEqual([]);
  });

  test("detector.ts may fetch the model, and still not import Mediabunny", async () => {
    expect(
      await errors('export const a = fetch("/models/x.onnx");\n', "apps/web/src/photo/detector.ts"),
    ).toEqual([]);
    expect(
      (
        await errors('export const a = import("mediabunny");\n', "apps/web/src/photo/detector.ts")
      ).join("\n"),
    ).toMatch(/media\.ts/);
  });
});
