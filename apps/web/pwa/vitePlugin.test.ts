import { describe, expect, test } from "vitest";
import { previewAddress, sortFiles, withVersion } from "./vitePlugin";

describe("sortFiles", () => {
  test("keeps the page and its parts at once, the large files on first use, the rest never", () => {
    expect(
      sortFiles([
        "third-party-notices.txt",
        "preview.png",
        "sw.js",
        "models/ball-detector.onnx",
        "models/ball-namer.onnx",
        "index.html",
        "assets/ort-a1.wasm",
        "assets/index-b2.js",
        "assets/index-c3.css",
        "icons/icon-192.png",
      ]),
    ).toEqual({
      shell: ["assets/index-b2.js", "assets/index-c3.css", "icons/icon-192.png", "./"],
      large: ["assets/ort-a1.wasm", "models/ball-detector.onnx", "models/ball-namer.onnx"],
    });
  });
});

describe("previewAddress", () => {
  test("is absolute when the site's address is known, with or without a last slash", () => {
    expect(previewAddress("https://baize.example")).toBe("https://baize.example/preview.png");
    expect(previewAddress("https://x.example/baize/")).toBe("https://x.example/baize/preview.png");
  });

  test("is relative without one", () => {
    expect(previewAddress(undefined)).toBe("./preview.png");
    expect(previewAddress("")).toBe("./preview.png");
  });
});

test("only the model's address carries a version", () => {
  expect(withVersion("models/ball-detector.onnx", "abc")).toBe("models/ball-detector.onnx?v=abc");
  expect(withVersion("models/ball-namer.onnx", "abc")).toBe("models/ball-namer.onnx?v=abc");
  expect(withVersion("assets/ort-a1.wasm", "abc")).toBe("assets/ort-a1.wasm");
});
