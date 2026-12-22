import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";

/**
 * The service worker run in a sandbox, against a store and a host made for the test. The host
 * behaves as the real one does: a file it does not have is answered with the page, status 200.
 */

const SITE = "https://baize.example/";
const MODEL = "models/ball-detector.onnx?v=1";
const source = readFileSync(new URL("./serviceWorker.js", import.meta.url), "utf8")
  .replace("__SHELL_CACHE__", "baize-shell-new")
  .replace("__LARGE_CACHE__", "baize-large-1")
  .replace("__SHELL__", JSON.stringify(["assets/index-a.js", "./"]))
  .replace("__LARGE__", JSON.stringify([MODEL]));

const HTML = `<html><script src="./assets/index-a.js"></script>`;
const page = (html = HTML) => new Response(html, { headers: { "content-type": "text/html" } });
const script = (text = "js") =>
  new Response(text, { headers: { "content-type": "text/javascript" } });

type Host = (url: string) => Response | Promise<Response>;

function start(host: Host, stores = new Map<string, Map<string, Response>>()) {
  const handlers = new Map<string, (event: unknown) => void>();
  const caches = {
    broken: false,
    open(name: string) {
      if (caches.broken) return Promise.reject(new Error("storage failed"));
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return Promise.resolve({
        match: (url: string) => Promise.resolve(store.get(url)?.clone()),
        put: (url: string, r: Response) => {
          store.set(url, r);
          return Promise.resolve();
        },
      });
    },
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name: string) => Promise.resolve(stores.delete(name)),
  };
  const asked: string[] = [];
  runInNewContext(source, {
    self: {
      registration: { scope: SITE },
      clients: { claim: () => Promise.resolve() },
      addEventListener: (type: string, f: (event: unknown) => void) => handlers.set(type, f),
    },
    caches,
    fetch: async (r: Request | string) => {
      const url = typeof r === "string" ? r : r.url;
      asked.push(url);
      return await host(url);
    },
    Request,
    URL,
    // Looked up when called, so that fake timers work.
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
  });
  const run = async (type: string): Promise<void> => {
    let work: Promise<unknown> = Promise.resolve();
    handlers.get(type)?.({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  /** What the page gets, or undefined when the worker leaves the request alone. */
  const get = (path: string, over: { mode?: string; method?: string } = {}) => {
    let answer: Promise<Response> | undefined;
    handlers.get("fetch")?.({
      request: {
        url: new URL(path, SITE).href.split("#")[0],
        method: over.method ?? "GET",
        mode: over.mode ?? "cors",
        headers: new Headers(),
      },
      respondWith: (p: Promise<Response>) => (answer = p),
    });
    return answer;
  };
  return { stores, caches, asked, run, get };
}

const healthy: Host = (url) => (new URL(url).pathname === "/" ? page() : script());
const text = async (r: Promise<Response> | undefined) => (await r)?.text();
const keptIn = (stores: Map<string, Map<string, Response>>, name: string) => [
  ...(stores.get(name)?.keys() ?? []),
];

describe("installing", () => {
  test("stores the page and its files, and not the large ones", async () => {
    const sw = start(healthy);
    await sw.run("install");
    expect(keptIn(sw.stores, "baize-shell-new").sort()).toEqual([SITE, `${SITE}assets/index-a.js`]);
  });

  test("fails when a file is answered with the page, a missing file on this host", async () => {
    const sw = start(() => page());
    await expect(sw.run("install")).rejects.toThrow(/index-a\.js/);
    expect(keptIn(sw.stores, "baize-shell-new")).not.toContain(`${SITE}assets/index-a.js`);
  });

  test("fails when the page is of another version, or names no script at all", async () => {
    for (const html of [HTML.replace("index-a", "index-b"), "<html>Back soon"]) {
      const sw = start((url) => (url === SITE ? page(html) : script()));
      await expect(sw.run("install")).rejects.toThrow("another version");
      expect(keptIn(sw.stores, "baize-shell-new")).not.toContain(SITE);
    }
  });

  test("fails on an error answer", async () => {
    const sw = start((url) => (url === SITE ? page() : new Response("", { status: 503 })));
    await expect(sw.run("install")).rejects.toThrow();
  });

  test("starting removes older versions, and only this site's", async () => {
    const stores = new Map(
      ["baize-shell-old", "baize-large-1", "other"].map((n) => [n, new Map()]),
    );
    const sw = start(healthy, stores);
    await sw.run("activate");
    expect([...stores.keys()].sort()).toEqual(["baize-large-1", "other"]);
  });
});

describe("files", () => {
  test("a page stored in place of a script is never handed out", async () => {
    const stores = new Map([["baize-shell-new", new Map([[`${SITE}assets/index-a.js`, page()]])]]);
    const sw = start(healthy, stores);
    expect(await text(sw.get("assets/index-a.js"))).toBe("js");
  });

  test("a large file is stored once it is used, but not a page in its place", async () => {
    let missing = true;
    const sw = start((url) => (missing || url === SITE ? page() : script("model")));
    await sw.get(MODEL);
    expect(keptIn(sw.stores, "baize-large-1")).toEqual([]);
    missing = false;
    expect(await text(sw.get(MODEL))).toBe("model");
    missing = true;
    expect(await text(sw.get(MODEL))).toBe("model");
  });

  test("another version of the model goes to the network", () => {
    expect(start(healthy).get("models/ball-detector.onnx?v=2")).toBeUndefined();
  });

  test("storage that fails leaves the network in use", async () => {
    const sw = start(healthy);
    sw.caches.broken = true;
    expect(await text(sw.get("assets/index-a.js"))).toBe("js");
    expect(await text(sw.get(MODEL))).toBe("js");
    expect(await text(sw.get("./", { mode: "navigate" }))).toBe(HTML);
  });

  test("anything not in the lists, or not a GET, is left alone", () => {
    const sw = start(healthy);
    expect(sw.get("third-party-notices.txt")).toBeUndefined();
    expect(sw.get("third-party-notices.txt", { mode: "navigate" })).toBeUndefined();
    expect(sw.get("assets/index-a.js", { method: "POST" })).toBeUndefined();
  });
});

describe("opening the page", () => {
  const open = (sw: ReturnType<typeof start>) => sw.get("./?playground", { mode: "navigate" });
  const withStored = () => new Map([["baize-shell-new", new Map([[SITE, script("stored page")]])]]);

  test("the network's answer when it comes", async () => {
    expect(await text(open(start(healthy, withStored())))).toBe(HTML);
  });

  test("the stored page with no network, or when the host is in trouble", async () => {
    const offline: Host = () => Promise.reject(new TypeError("offline"));
    expect(await text(open(start(offline, withStored())))).toBe("stored page");
    const down: Host = () => new Response("down", { status: 502 });
    expect(await text(open(start(down, withStored())))).toBe("stored page");
    // With nothing stored, the host's own answer is better than none.
    expect(await text(open(start(down)))).toBe("down");
    await expect(open(start(offline))).rejects.toThrow("offline");
  });

  test("the stored page when the network stalls", async () => {
    vi.useFakeTimers();
    try {
      const answer = open(start(() => new Promise<Response>(() => undefined), withStored()));
      await vi.advanceTimersByTimeAsync(4000);
      expect(await text(answer)).toBe("stored page");
    } finally {
      vi.useRealTimers();
    }
  });
});
