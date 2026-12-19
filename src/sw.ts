/// <reference lib="webworker" />
import { NetworkFirst, NetworkOnly, Serwist, setCacheNameDetails, type PrecacheEntry } from "serwist";
import { SPA_ROUTES } from "./lib/spaRoutes";

declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] };

// Keep the precache used by clients upgrading from the previous service worker.
setCacheNameDetails({ prefix: "workbox" });

const livePath = /^\/(?:mcp\/?(?:\?|$)|radio|nowplaying|status-json|media\/|idents\/|jingles\/|api\/|version\.json(?:\?|$)|tv-proxy\/|\.well-known\/)/;
const mediaFile = /\.(mp3|mp4|m3u8?|ts|wav)(?:\?|$)/i;

const worker = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  precacheOptions: {
    cleanupOutdatedCaches: true,
    navigateFallback: "/index.html",
    // Only the routes nginx answers with the shell get the precached shell. Host-owned pages
    // (/press/, /tavrem/, /SKILL.md, /llms.txt, /sitemap.xml, /hanukkah/index.html) and unknown
    // paths go to the network, as they did under the previous worker.
    navigateFallbackAllowlist: [SPA_ROUTES],
    navigateFallbackDenylist: [livePath, mediaFile, /^\/data\//],
  },
  runtimeCaching: [
    {
      matcher: ({ url }) => livePath.test(url.pathname) || mediaFile.test(url.pathname),
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ sameOrigin, url }) => sameOrigin && /\.(json|html)$/i.test(url.pathname),
      handler: new NetworkFirst({ cacheName: "patefona-data" }),
    },
  ],
});

// The previous worker kept its shell in `patefona-shell-v*`. Nothing reads it any more and
// `cleanupOutdatedCaches` only prunes precache caches, so drop it once this worker is active.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("patefona-shell-")).map((name) => caches.delete(name)))),
  );
});

async function fetchNotFound(request: Request): Promise<Response> {
  try {
    return await fetch(request);
  } catch (error) {
    const fallback = await worker.matchPrecache("/404.html");
    if (!fallback) throw error;
    return new Response(fallback.body, {
      status: 404,
      headers: { "Content-Type": fallback.headers.get("Content-Type") ?? "text/html; charset=utf-8" },
    });
  }
}

// Claim /404 before Serwist can resolve it as an alias of /404.html.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname === "/404") {
    event.respondWith(fetchNotFound(request));
  }
});

worker.addEventListeners();
