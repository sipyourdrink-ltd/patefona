/**
 * Paths the web server answers with the React shell (index.html).
 *
 * Keep this in step with the SPA-route block in app/deploy/nginx.conf:
 *   location ~ ^/(air|shelf(?:/[^/.]+)?|find|...)/?$ { try_files /index.html =404; }
 * src/test/spaRoutes.test.ts fails when the two drift apart.
 *
 * The service worker uses it as the allowlist for its navigation fallback, so a document
 * request for anything else (host-owned pages such as /press/, /tavrem/, /SKILL.md,
 * /llms.txt, /sitemap.xml, /hanukkah/index.html, and unknown paths) reaches the network
 * and gets the server's real answer instead of the precached shell.
 */
export const SPA_ROUTE_ALTERNATION =
  "air|shelf(?:/[^/.]+)?|find|studio|showcase|hanukkah|about|pricing|streams|mcp|terms|privacy|credits";

export const MCP_GUIDE_PATH = "/about?tab=mcp";

/** Matches `pathname + search`, which is what the service worker's NavigationRoute tests. */
export const SPA_ROUTES = new RegExp(`^/(?:(?:${SPA_ROUTE_ALTERNATION})/?)?(?:\\?.*)?$`);
