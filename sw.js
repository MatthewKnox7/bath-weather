/* Bath Weather service worker: offline support and the morning summary. */
importScripts("shared.js");

const VERSION = "bw-v2";
const SHELL = [
  "./", "index.html", "styles.css", "app.js", "shared.js", "manifest.webmanifest",
  "data/events.json", "icons/favicon.svg", "icons/icon-192.png", "icons/badge-96.png"
];
const API_HOSTS = [
  "api.open-meteo.com", "air-quality-api.open-meteo.com", "geocoding-api.open-meteo.com",
  "environment.data.gov.uk", "en.wikipedia.org", "commons.wikimedia.org"
];
const ASSET_HOSTS = ["upload.wikimedia.org", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(`${VERSION}-shell`).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    event.respondWith(networkFirst(req, `${VERSION}-shell`, { ignoreSearch: true }));
  } else if (API_HOSTS.includes(url.hostname)) {
    event.respondWith(networkFirst(req, `${VERSION}-data`, { mark: true, limit: 40 }));
  } else if (ASSET_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(req, `${VERSION}-assets`, 40));
  }
});

// Fresh from the network when possible; the last good copy when offline.
// API responses served from the cache carry an "sw-cache" header so the page
// can say it's showing saved data.
async function networkFirst(req, cacheName, { ignoreSearch = false, mark = false, limit = 0 } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) {
      if (mark) {
        const headers = new Headers(res.headers);
        headers.set("sw-cached-at", new Date().toISOString());
        const copy = new Response(await res.clone().blob(), { status: res.status, statusText: res.statusText, headers });
        await cache.put(req, copy);
        if (limit) trim(cache, limit);
      } else {
        await cache.put(req, res.clone());
      }
    }
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch });
    if (!hit) throw err;
    if (!mark) return hit;
    const headers = new Headers(hit.headers);
    headers.set("sw-cache", "1");
    return new Response(await hit.blob(), { status: 200, headers });
  }
}

async function cacheFirst(req, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") {
    await cache.put(req, res.clone());
    trim(cache, limit);
  }
  return res;
}

async function trim(cache, limit) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
}

/* ---------- Morning summary ---------- */

self.addEventListener("periodicsync", event => {
  if (event.tag === "morning-summary") event.waitUntil(morning());
});
self.addEventListener("message", event => {
  if (event.data === "morning-check") event.waitUntil(morning());
});

async function morning() {
  const prefs = await BW.KV.get("notify");
  if (!prefs || !prefs.enabled || Notification.permission !== "granted") return;

  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: prefs.timezone || "Europe/London",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date()).map(p => [p.type, p.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const now = `${parts.hour}:${parts.minute}`;
  if (prefs.lastSent === today || now < prefs.time || now >= "12:00") return;

  const res = await fetch(BW.forecastUrl(prefs.lat, prefs.lon));
  if (!res.ok) return;
  const summary = BW.buildSummary(await res.json(), { name: prefs.name, unit: prefs.unit });
  await self.registration.showNotification(summary.title, {
    body: summary.body,
    icon: "icons/icon-192.png",
    badge: "icons/badge-96.png",
    tag: "morning-summary",
    data: { url: prefs.url || "./" }
  });
  prefs.lastSent = today;
  await BW.KV.set("notify", prefs);
}

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => "focus" in c);
    return open ? open.focus() : self.clients.openWindow(target);
  }));
});
