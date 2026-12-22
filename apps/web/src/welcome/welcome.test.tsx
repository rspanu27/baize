import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { WelcomeCardView } from "./WelcomeCard";
import { WELCOMED_KEY, rememberWelcome, shouldWelcome } from "./useWelcome";
import type { WelcomeStorage } from "./useWelcome";

function memory(start: Record<string, string> = {}): WelcomeStorage {
  const data = new Map(Object.entries(start));
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("who is welcomed", () => {
  test("a first visit, once", () => {
    const s = memory();
    expect(shouldWelcome(s, "")).toBe(true);
    rememberWelcome(s);
    expect(shouldWelcome(s, "")).toBe(false);
    expect(s.getItem(WELCOMED_KEY)).toBe("1");
  });

  test("not over a shared link, and not someone who has used the editor before", () => {
    expect(shouldWelcome(memory(), "#v3.c.AAA")).toBe(false);
    expect(shouldWelcome(memory({ "baize.panelTab": "shot" }), "")).toBe(false);
    expect(shouldWelcome(memory({ "baize.units": "metric" }), "")).toBe(false);
  });

  test("not when it could not be remembered", () => {
    expect(shouldWelcome(undefined, "")).toBe(false);
    const blocked: WelcomeStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(shouldWelcome(blocked, "")).toBe(false);
    expect(() => {
      rememberWelcome(blocked);
    }).not.toThrow();
  });
});

test("the card offers the example first and the tips once it is on the table", () => {
  const view = (loaded: boolean) =>
    renderToStaticMarkup(<WelcomeCardView loaded={loaded} onExample={vi.fn()} onClose={vi.fn()} />);
  expect(view(false)).toContain("Show me an example");
  expect(view(false)).not.toContain("<li>");
  expect(view(true)).not.toContain("Show me an example");
  expect(view(true).match(/<li>/g)).toHaveLength(5);
});
