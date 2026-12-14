/*
 * Gang Clash service worker.
 *
 * 1. Raid notifications: the Edge Function `verify-battle` sends {title, body, url, tag}.
 * 2. Faster loads on phones: files that never change are kept on the phone.
 *    - /_next/static/… (the app's code, incl. the ~310 KB Phaser engine; names change with every
 *      version) → cache first: after the first visit they load instantly, even on a bad signal.
 *    - /assets/… (hero pictures, voice clips) → from the cache at once, refreshed in the
 *      background (a re-recorded voice shows up on the next visit).
 *    Pages, /api/… and all game data (Supabase) are NEVER cached: always fresh from the network.
 */
const CODE = "gc-code-v1";
const ASSETS = "gc-assets-v1";
const KEEP = [CODE, ASSETS];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("gc-") && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

/** Old code files pile up across versions: keep the newest 150. */
async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(CODE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) {
          await cache.put(req, res.clone());
          void trim(cache, 150);
        }
        return res;
      }),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/") && !req.headers.has("range")) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req, { ignoreSearch: true });
        const fresh = fetch(req)
          .then((res) => {
            if (res.ok && res.status === 200) void cache.put(req, res.clone());
            return res;
          })
          .catch(() => hit);
        if (hit) {
          event.waitUntil(fresh.then(() => undefined));
          return hit;
        }
        return fresh;
      }),
    );
  }
});

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(d.title || "Gang Clash", {
      body: d.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: d.tag || "gang-clash",
      data: { url: d.url || "/village?log=1" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/village?log=1", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          return c.focus().then((w) => (w && "navigate" in w ? w.navigate(url) : w));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
