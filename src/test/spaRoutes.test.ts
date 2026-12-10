import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SPA_ROUTES, SPA_ROUTE_ALTERNATION } from "../lib/spaRoutes";

describe("routes that the service worker may answer with the precached shell", () => {
  it.each([
    "/", "/air", "/air/", "/air?lang=en&channel=kids", "/shelf", "/shelf/OST1", "/shelf/OST1/", "/shelf?lang=en", "/find?q=chekhov",
    "/studio", "/showcase", "/hanukkah", "/hanukkah/", "/about", "/pricing", "/streams", "/mcp", "/terms", "/privacy", "/credits",
  ])("accepts %s", (path) => {
    expect(SPA_ROUTES.test(path)).toBe(true);
  });

  it.each([
    // Host-owned pages and files: the server answers these, never the shell.
    "/press", "/press/", "/tavrem/", "/tavrem/en/", "/SKILL.md", "/llms.txt", "/sitemap.xml", "/robots.txt", "/THIRD_PARTY.md",
    "/hanukkah/index.html", "/index.html", "/404", "/404.html",
    // Not a route: nginx answers these with the static 404 page.
    "/nope", "/airplane", "/air/extra", "/shelf/a.b", "/shelf/a/b", "/assets/main.js", "/data/catalog.json", "/radio.mp3", "/api/subscribe",
  ])("rejects %s", (path) => {
    expect(SPA_ROUTES.test(path)).toBe(false);
  });

  it("lists the same routes as the SPA block in app/deploy/nginx.conf", () => {
    // jsdom replaces URL, so resolve from the repository root (where `pnpm test` runs) instead of import.meta.url.
    const conf = readFileSync(resolve(process.cwd(), "app/deploy/nginx.conf"), "utf8");
    const block = /location ~ \^\/\((.+)\)\/\?\$ \{\s*try_files \/index\.html =404;/.exec(conf);
    expect(block, "SPA route block not found in app/deploy/nginx.conf").not.toBeNull();
    expect(block?.[1]).toBe(SPA_ROUTE_ALTERNATION);
  });
});
