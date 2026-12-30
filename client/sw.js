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
const CACHE = "interface-robot-v41";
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


// ---- Standard Web Push (VAPID) ----
// Every push must show a notification (Chrome/Safari require it). Tapping the
// notification or any action ONLY opens the same-origin deep link: this worker
// never approves, denies, or replies to anything itself.
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameOriginPath(raw) {
  return typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//")
    ? raw
    : "/";
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    try {
      payload = { body: event.data ? event.data.text() : "" };
    } catch {}
  }
  const title =
    typeof payload.title === "string" && payload.title
      ? payload.title
      : "Interface Robot";
  const deepLink = sameOriginPath(payload.deepLink || "/");
  const actions = Array.isArray(payload.actions)
    ? payload.actions
        .filter(
          (a) =>
            a &&
            typeof a.action === "string" &&
            typeof a.title === "string",
        )
        .slice(0, 2)
        .map((a) => ({
          action: a.action.slice(0, 24),
          title: a.title.slice(0, 30),
        }))
    : [];
  const options = {
    body: typeof payload.body === "string" ? payload.body : "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag:
      typeof payload.tag === "string" && payload.tag
        ? payload.tag
        : "interface-robot",
    renotify: true,
    requireInteraction: payload.category === "opencode.approval",
    data: { url: deepLink, category: payload.category ?? null },
    actions,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = sameOriginPath(typeof data.url === "string" ? data.url : "/");
  const targetUrl = new URL(target, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        try {
          if (new URL(client.url).origin === self.location.origin) {
            const focused = await client.focus();
            if (focused && typeof focused.navigate === "function") {
              await focused.navigate(targetUrl);
            } else if (focused) {
              focused.postMessage({
                type: "interface-robot:open-url",
                url: target,
              });
            }
            return;
          }
        } catch {}
      }
      await clients.openWindow(targetUrl);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch("/actions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "getPushPublicKey",
            args: {},
          }),
        });
        const cfg = await res.json();
        if (!cfg || typeof cfg.publicKey !== "string" || !cfg.publicKey) {
          return;
        }
        const sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
        });
        const json = sub.toJSON();
        if (!json.keys) return;
        await fetch("/actions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "subscribePush",
            args: {
              endpoint: sub.endpoint,
              expirationTime: sub.expirationTime,
              keys: {
                p256dh: json.keys.p256dh,
                auth: json.keys.auth,
              },
              label: "resubscribed",
            },
          }),
        });
      } catch {}
    })(),
  );
});
