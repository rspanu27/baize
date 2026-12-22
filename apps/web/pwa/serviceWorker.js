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

/**
 * True for the site's page. The host answers a file it does not have with the page, status 200,
 * so a file that arrives as a page is a file that is missing.
 */
const isPage = (response) => (response.headers.get("content-type") ?? "").includes("text/html");

/** Something stored, or undefined; storage that fails must not stop the network being used. */
async function stored(cacheName, url) {
  try {
    return await (await caches.open(cacheName)).match(url);
  } catch {
    return undefined;
  }
}

/** True for the page that goes with the files in the lists: during a deploy it may be another. */
async function isThisVersion(page) {
  const files = (await page.text()).match(/assets\/[\w.-]+\.(?:js|css)/g) ?? [];
  return files.length > 0 && files.every((f) => SHELL_URLS.has(new URL(f, PAGE).href));
}

/** Fetches and stores one file of the shell; throws unless it is that file. */
async function storeFile(cache, url) {
  const response = await fetch(new Request(url, { cache: "reload" }));
  if (!response.ok || (url !== PAGE && isPage(response))) throw new Error(`could not get ${url}`);
  if (url === PAGE && !(await isThisVersion(response.clone()))) throw new Error("another version");
  await cache.put(url, response);
}

self.addEventListener("install", (event) => {
  // All or nothing: a file that cannot be had fails the install, and the browser tries again on
  // a later visit. Until then the page works from the network, or from the previous version.
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.all([...SHELL_URLS].map((url) => storeFile(cache, url)))),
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
  const fresh = fetch(request).then((response) => {
    // The host is in trouble: as good as no network, if there is a stored page.
    if (response.status >= 500) throw new ServerTrouble(response);
    return response;
  });
  // Handled here so that a late failure, after the stored page was shown, is not an error.
  fresh.catch(() => undefined);
  const wait = new Promise((resolve) => {
    setTimeout(resolve, NAVIGATION_WAIT_MS);
  });
  try {
    const first = await Promise.race([fresh, wait]);
    return first ?? (await stored(SHELL_CACHE, PAGE)) ?? (await fresh);
  } catch (error) {
    const page = await stored(SHELL_CACHE, PAGE);
    if (page) return page;
    if (error instanceof ServerTrouble) return error.response;
    throw error;
  }
}

class ServerTrouble extends Error {
  constructor(response) {
    super("server trouble");
    this.response = response;
  }
}

async function fromShell(request) {
  const file = await stored(SHELL_CACHE, request.url);
  // Never a page in place of a file, however it got there.
  return file && (request.url === PAGE || !isPage(file)) ? file : fetch(request);
}

async function fromLarge(request) {
  const file = await stored(LARGE_CACHE, request.url);
  if (file) return file;
  const response = await fetch(request);
  if (response.status === 200 && !isPage(response)) {
    const copy = response.clone();
    // A full disk must not stop the page getting its file.
    await caches
      .open(LARGE_CACHE)
      .then((cache) => cache.put(request.url, copy))
      .catch(() => undefined);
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
