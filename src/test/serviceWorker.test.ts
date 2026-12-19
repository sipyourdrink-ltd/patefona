import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPA_ROUTES } from "../lib/spaRoutes";

interface CapturedOptions {
  precacheOptions: {
    navigateFallback: string;
    navigateFallbackAllowlist: RegExp[];
    navigateFallbackDenylist: RegExp[];
  };
}

const captured = vi.hoisted(() => ({ options: undefined as unknown }));

vi.mock("serwist", () => ({
  Serwist: class {
    constructor(options: unknown) { captured.options = options; }
    addEventListeners() {}
  },
  NetworkFirst: class {},
  NetworkOnly: class {},
  setCacheNameDetails: () => {},
}));

// Same decision as Serwist's NavigationRoute: the denylist wins, then the allowlist must match pathname + search.
function usesShell(options: CapturedOptions, path: string) {
  const { navigateFallbackAllowlist, navigateFallbackDenylist } = options.precacheOptions;
  if (navigateFallbackDenylist.some((pattern) => pattern.test(path))) return false;
  return navigateFallbackAllowlist.some((pattern) => pattern.test(path));
}

describe("service worker", () => {
  let activate: ((event: Event) => void) | undefined;

  beforeEach(async () => {
    vi.resetModules();
    captured.options = undefined;
    activate = undefined;
    (self as unknown as { __SW_MANIFEST: unknown[] }).__SW_MANIFEST = [];
    vi.spyOn(self, "addEventListener").mockImplementation(((type: string, listener: (event: Event) => void) => {
      if (type === "activate") activate = listener;
    }) as typeof self.addEventListener);
    await import("../sw");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("falls back to the shell only for SPA routes", () => {
    const options = captured.options as CapturedOptions;
    expect(options.precacheOptions.navigateFallback).toBe("/index.html");
    expect(options.precacheOptions.navigateFallbackAllowlist).toEqual([SPA_ROUTES]);
    for (const path of ["/air", "/air?lang=en", "/shelf/OST1", "/find", "/studio", "/showcase", "/hanukkah", "/about", "/about?tab=mcp", "/credits"]) {
      expect(usesShell(options, path), path).toBe(true);
    }
    for (const path of ["/press/", "/tavrem/", "/tavrem/en/", "/SKILL.md", "/llms.txt", "/sitemap.xml", "/hanukkah/index.html", "/nope", "/data/catalog.json", "/radio.mp3",
      "/mcp", "/mcp/", "/mcp?client=1", "/mcp/?client=1", "/api/mcp", "/.well-known/mcp.json"]) {
      expect(usesShell(options, path), path).toBe(false);
    }
  });

  it("never caches /version.json: network only, not precached, no shell fallback", () => {
    const options = captured.options as CapturedOptions & { runtimeCaching: { matcher: (ctx: { sameOrigin: boolean; url: URL }) => boolean; handler: object }[] };
    const url = new URL("https://patefona.com/version.json?x=1");
    expect(options.runtimeCaching[0].matcher({ sameOrigin: true, url })).toBe(true);
    expect(usesShell(options, "/version.json")).toBe(false);
    expect((options as unknown as { precacheEntries: unknown[] }).precacheEntries).toEqual([]);
  });

  it("drops the previous worker's shell cache on activate and leaves the other caches alone", async () => {
    const caches = {
      keys: vi.fn().mockResolvedValue(["patefona-shell-v3-20261204a", "workbox-precache-v2-https://patefona.com/", "patefona-data"]),
      delete: vi.fn().mockResolvedValue(true),
    };
    vi.stubGlobal("caches", caches);
    let pending: Promise<unknown> | undefined;
    expect(activate).toBeTypeOf("function");
    activate?.(Object.assign(new Event("activate"), { waitUntil: (promise: Promise<unknown>) => { pending = promise; } }));
    await pending;
    expect(caches.delete).toHaveBeenCalledTimes(1);
    expect(caches.delete).toHaveBeenCalledWith("patefona-shell-v3-20261204a");
  });
});
