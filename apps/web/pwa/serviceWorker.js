/*
 * Baize's service worker: the editor opens and works with no network. Written into the build as
 * sw.js by pwa/vitePlugin.ts, which fills in the three constants below.
 *
 * It keeps only the site's own files. It never sees a photo or a clip: those are read from the
 * device by the page and are never requested over the network, and only GET requests for files
 * named in the two lists are ever stored.
 */
const SHELL_CACHE = "__SHELL_CACHE__";
const LARGE_CACHE = "__LARGE_CACHE__";
/** Stored when the worker is installed: the page, its scripts, styles, fonts and icons. */
const SHELL = __SHELL__;
/** Stored the first time each is used: the ball finder's model and its runtime (megabytes). */
const LARGE = __LARGE__;

/** How long opening the page waits for the network before the stored copy is shown. */
const NAVIGATION_WAIT_MS = 4000;

const address = (path) => new URL(path, self.registration.scope).href;
const SHELL_URLS = new Set(SHELL.map(address));
const LARGE_URLS = new Set(LARGE.map(address));
const PAGE = address("./");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        cache.addAll(SHELL.map((p) => new Request(address(p), { cache: "reload" }))),
      ),
  );
  // No skipWaiting: an open page keeps the scripts it was built with until it is closed.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n.startsWith("baize-") && n !== SHELL_CACHE && n !== LARGE_CACHE)
            .map((n) => caches.delete(n)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** The page itself: the newest from the network, or the stored one when that fails or stalls. */
async function openPage(request) {
  const stored = () => caches.match(PAGE, { cacheName: SHELL_CACHE });
  const fresh = fetch(request);
  // Handled here so that a late failure, after the stored page was shown, is not an error.
  fresh.catch(() => undefined);
  const wait = new Promise((resolve) => {
    setTimeout(resolve, NAVIGATION_WAIT_MS);
  });
  try {
    const first = await Promise.race([fresh, wait]);
    if (first) return first;
    return (await stored()) ?? (await fresh);
  } catch (error) {
    const page = await stored();
    if (page) return page;
    throw error;
  }
}

async function fromShell(request) {
  return (await caches.match(request.url, { cacheName: SHELL_CACHE })) ?? fetch(request);
}

async function fromLarge(request) {
  const cache = await caches.open(LARGE_CACHE);
  const stored = await cache.match(request.url);
  if (stored) return stored;
  const response = await fetch(request);
  // A missing file is answered with the page (status 200), which must not be kept as a model.
  const isPage = (response.headers.get("content-type") ?? "").includes("text/html");
  if (response.status === 200 && !isPage) {
    // A full disk must not stop the page getting its file.
    await cache.put(request.url, response.clone()).catch(() => undefined);
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;
  if (request.mode === "navigate") {
    const url = new URL(request.url);
    // Only the editor's own page; the notices and other files open as they are.
    if (url.origin + url.pathname === PAGE) event.respondWith(openPage(request));
    return;
  }
  if (SHELL_URLS.has(request.url)) event.respondWith(fromShell(request));
  else if (LARGE_URLS.has(request.url)) event.respondWith(fromLarge(request));
});
