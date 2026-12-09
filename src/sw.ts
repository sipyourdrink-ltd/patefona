/// <reference lib="webworker" />
import { NetworkFirst, NetworkOnly, Serwist, setCacheNameDetails, type PrecacheEntry } from "serwist";

declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] };

// Keep the precache used by clients upgrading from the previous service worker.
setCacheNameDetails({ prefix: "workbox" });

const livePath = /^\/(?:radio|nowplaying|status-json|media\/|idents\/|jingles\/|api\/|tv-proxy\/|\.well-known\/)/;
const mediaFile = /\.(mp3|mp4|m3u8?|ts|wav)(?:\?|$)/i;

const worker = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  precacheOptions: {
    cleanupOutdatedCaches: true,
    navigateFallback: "/index.html",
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

worker.addEventListeners();
