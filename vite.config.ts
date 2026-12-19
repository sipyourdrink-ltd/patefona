import { defineConfig, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { serwist } from "@serwist/vite";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Agent as HttpsAgent } from "node:https";
import { resolveBuildId, versionJson } from "./src/build/buildId";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ggwaveLicense = readFileSync(path.resolve(__dirname, "licenses/ggwave.txt"), "utf8");

// These are public, generated resources, not files to copy into or overwrite in git.
// The proxy exists only in Vite dev/preview; a production build keeps same-origin URLs.
const publicResources = /^\/(?:radio(?:-[a-z]+)*\.mp3(?:\?|$)|radio-am$|nowplaying[^/]*\.json(?:\?|$)|status-json\.xsl(?:\?|$)|media\/|idents\/|jingles\/|covers\/|\.well-known\/|data\/schedule\/receipts\/)/;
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

// /version.json and <meta name="build"> tell an operator which commit a static deploy came from.
function buildId(): Plugin {
  const id = resolveBuildId(process.env, JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")).version);
  return {
    name: "patefona-build-id",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { name: "build", content: id.sha }, injectTo: "head" }],
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: versionJson(id) });
    },
  };
}

export default defineConfig({
  root: ".",
  publicDir: "public",
  plugins: [
    readOnlyPublicResources(),
    buildId(),
    react(),
    tailwindcss(),
    serwist({
      swSrc: "src/sw.ts",
      swDest: "sw.js",
      globDirectory: "dist",
      globPatterns: ["**/*.{js,css,html,woff2,svg,png}", "robots.txt", "manifest.webmanifest"],
      // The optional acoustic-code codec is fetched only when the listener sends a code.
      globIgnores: ["assets/ggwave-*.js"],
      rollupFormat: "iife",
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
      output: {
        plugins: [{
          name: "ggwave-license-notice",
          renderChunk: {
            order: "post",
            handler(code, chunk) {
              if (chunk.name !== "ggwave") return null;
              // Vite strips legal comments during minification. Append afterward, before hashing,
              // without moving mapped code or adding a path to the release asset contract.
              return { code: `${code}\n/*!\n${ggwaveLicense}*/`, map: null };
            },
          },
        }],
      },
      input: {
        main: path.resolve(__dirname, "index.html"),
        chinese: path.resolve(__dirname, "zh-hans/index.html"),
        hindi: path.resolve(__dirname, "hi/index.html"),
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
