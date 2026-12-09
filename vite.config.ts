import { defineConfig, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Agent as HttpsAgent } from "node:https";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// These are public, generated resources, not files to copy into or overwrite in git.
// The proxy exists only in Vite dev/preview; a production build keeps same-origin URLs.
const publicResources = /^\/(?:radio(?:-[a-z]+)*\.mp3(?:\?|$)|nowplaying[^/]*\.json(?:\?|$)|status-json\.xsl(?:\?|$)|media\/|idents\/|jingles\/|covers\/|\.well-known\/|data\/schedule\/receipts\/)/;
const proxy: Record<string, ProxyOptions> = {
  ["^" + publicResources.source.slice(1)]: {
    target: process.env.PATEFONA_PREVIEW_ORIGIN || "https://patefona.com",
    changeOrigin: true,
    // Respect a managed HTTPS_PROXY/NO_PROXY environment as well as normal direct access.
    ...(process.env.HTTPS_PROXY && !process.env.PATEFONA_PREVIEW_ORIGIN ? { agent: new HttpsAgent({ proxyEnv: process.env }) } : {}),
    configure(server) {
      server.on("proxyRes", (response) => { delete response.headers["set-cookie"]; });
    },
  },
};

function readOnlyPublicResources(): Plugin {
  const install = (server: { middlewares: { use: (handler: (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse, next: () => void) => void) => void } }) => {
    server.middlewares.use((request, response, next) => {
      if (publicResources.test(request.url || "")) {
        // Strip credentials before http-proxy constructs or sends its request.
        delete request.headers.cookie;
        delete request.headers.authorization;
      }
      if (publicResources.test(request.url || "") && !["GET", "HEAD"].includes(request.method || "GET")) {
        response.writeHead(405, { Allow: "GET, HEAD" });
        response.end();
        return;
      }
      next();
    });
  };
  return { name: "read-only-public-preview", configureServer: install, configurePreviewServer: install };
}

export default defineConfig({
  root: ".",
  publicDir: "public",
  plugins: [
    readOnlyPublicResources(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["img/icon.svg", "robots.txt", "manifest.webmanifest"],
      manifest: false,
      workbox: {
        globPatterns: ["**/*.{js,css,html,woff2,svg,png}"],
        navigateFallbackDenylist: [/^\/(?:radio|nowplaying|status-json|media\/|idents\/|jingles\/|data\/|api\/|tv-proxy\/|\.well-known\/)/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/(radio|idents\/|status-json\.xsl|nowplaying|api\/|tv-proxy\/)/.test(url.pathname) || /\.(mp3|mp4|m3u8?|ts|wav)$/i.test(url.pathname),
            handler: "NetworkOnly",
          },
          {
            urlPattern: ({ url }) => /\.(json|html)$/i.test(url.pathname),
            handler: "NetworkFirst",
            options: { cacheName: "patefona-data" },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@app": path.resolve(__dirname, "./app/site"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: false,
    proxy,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
    proxy,
  },
});
