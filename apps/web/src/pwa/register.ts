/**
 * Starts the service worker, which keeps the editor usable offline. Only in a built site: the
 * dev server has no sw.js, and stored files would hide edits. Without it (an old browser, private
 * browsing, blocked storage) the editor works as before, online only.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const start = () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  };
  // After the page has loaded, so that storing files does not compete with showing it.
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
