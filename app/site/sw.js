// Patefona PWA Service Worker — enables Google Chrome «Install Patefona as App…» standalone window mode
// and caches static station shell & Shelf catalog for resilient offline browsing without ever intercepting
// live audio/HLS streams (/radio*.mp3, *.m3u8, *.ts) or third-party YouTube embeds.

const CACHE_NAME = "patefona-shell-v3-20261204a";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/404.html",
  "/manifest.webmanifest",
  "/img/icon.svg",
  "/img/icon-192.png",
  "/img/icon-512.png",
  "/fonts/PT_Serif-Web-Regular.woff2",
  "/fonts/PT_Sans-Narrow-Web-Bold.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never buffer or cache live streams, status endpoints, or API calls
  if (
    /^\/(radio|idents\/|status-json\.xsl|nowplaying(?:-[a-z0-9]+)?\.json|api\/|tv-proxy\/)/.test(url.pathname) ||
    /\.(mp3|mp4|m3u8?|ts|wav)$/i.test(url.pathname)
  ) {
    return;
  }

  // Network-first for HTML, JS, CSS, and JSON schedules so deploys & daily schedules stay fresh;
  // fall back to cache when offline so the standalone Chrome App opens cleanly even without Wi-Fi.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("/index.html") : Response.error())))
  );
});
