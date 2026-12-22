import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { InstallHintView } from "./InstallHint";
import { installOffer } from "./install";
import type { Device } from "./install";

const device = (userAgent: string, over: Partial<Device> = {}): Device => ({
  userAgent,
  maxTouchPoints: 0,
  standalone: false,
  ...over,
});
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const ANDROID = "Mozilla/5.0 (Linux; Android 16) Chrome/143.0 Mobile";

describe("installOffer", () => {
  test("the browser's own prompt when it gave one", () => {
    expect(installOffer(true, device(ANDROID))).toBe("prompt");
    expect(installOffer(false, device(ANDROID))).toBe("none");
  });

  test("the menu to use on iPhones and iPads, which look like Macs with a touch screen", () => {
    expect(installOffer(false, device(IPHONE, { maxTouchPoints: 5 }))).toBe("ios");
    expect(installOffer(false, device(MAC, { maxTouchPoints: 5 }))).toBe("ios");
    expect(installOffer(false, device(MAC))).toBe("none");
  });

  test("nothing once it runs as an installed app", () => {
    expect(installOffer(true, device(ANDROID, { standalone: true }))).toBe("none");
    expect(installOffer(false, device(IPHONE, { standalone: true }))).toBe("none");
  });
});

test("the hint is a button, a sentence, or nothing", () => {
  expect(renderToStaticMarkup(<InstallHintView offer="prompt" />)).toContain("Install Baize");
  expect(renderToStaticMarkup(<InstallHintView offer="ios" />)).toContain("Add to Home");
  expect(renderToStaticMarkup(<InstallHintView offer="none" />)).toBe("");
});
