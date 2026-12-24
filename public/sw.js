// Registered only when a person asks to keep the page for offline use (src/ui/offline.ts, which also fills the cache).
// Nothing is written here: a kept copy changes only as a whole, when that is asked for again.
const KEPT = "skyfall-offline";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);
  const home = new URL(self.registration.scope).pathname;
  if (request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(home)) return;
  const kept = (what, how) => caches.open(KEPT).then((c) => c.match(what, { ignoreVary: true, ...how }));
  // a world file's address carries the hash of what is in it: a kept one can never be an old one
  if (url.pathname.startsWith(`${home}world/`) && url.search) return e.respondWith(kept(request).then((r) => r ?? fetch(request)));
  // all else from the network first, so that a new version is never held back by an old copy
  e.respondWith(
    fetch(request).catch(async () => {
      const page = request.mode === "navigate" && (url.pathname === home || url.pathname === `${home}index.html`);
      return (await kept(page ? home : request)) ?? Response.error();
    }),
  );
});
