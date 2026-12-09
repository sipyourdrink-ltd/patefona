import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: ".",
  publicDir: "public",
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "robots.txt", "manifest.webmanifest"],
      manifest: false,
      workbox: {
        globPatterns: ["**/*.{js,css,html,woff2,svg,png}"],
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
    port: 5173,
    strictPort: false,
  },
});
