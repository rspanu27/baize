import { describe, expect, test } from "vitest";
import { localPaint } from "./exportDiagram";

describe("localPaint", () => {
  test("gradient references read from the page point at the file's own gradient", () => {
    expect(localPaint('url("http://localhost:5173/#baize-r0-cloth")')).toBe("url(#baize-r0-cloth)");
    expect(localPaint("url(https://example.org/editor?x=1#g)")).toBe("url(#g)");
    expect(localPaint('url("#baize-r0-pocket")')).toBe("url(#baize-r0-pocket)");
    expect(localPaint("url(#a) none")).toBe("url(#a) none");
  });

  test("plain colours and other values are left alone", () => {
    expect(localPaint("rgb(31, 122, 95)")).toBe("rgb(31, 122, 95)");
    expect(localPaint("none")).toBe("none");
    expect(localPaint("#ffffff")).toBe("#ffffff");
  });
});
