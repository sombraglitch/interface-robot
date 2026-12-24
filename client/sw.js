/* Interface Robot service worker (Tier-1 installable app shell).
 *
 * Strategy, deliberately conservative so server-side updates land
 * immediately (the server serves fresh bundles from dist/):
 *   - Navigations: network-first, cache fallback for offline.
 *   - Hashed static assets (/assets/*) and icons: cache-first
 *     (they are content-addressed; a new build ships new names).
 *   - API traffic (/actions, /events/*, /health, /blobs/*, /sidecar/*)
 *     and any non-GET: never intercepted.
 */
const CACHE = "interface-robot-v38";
const BYPASS_PREFIXES = [
  "/actions",
  "/events/",
  "/health",
  "/blobs/",
  "/sidecar",
];

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PREFIXES.some((p) => url.pathname.startsWith(p))) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        }),
    ),
  );
});
