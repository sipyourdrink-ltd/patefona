#!/usr/bin/env node
// Regression lock for broadcast-receipt link resolution (`node app/site/test_receipt_links.mjs`):
//   1. `resolveBroadcastReceiptLinks` extracts `latest.verify_url` & `scopes[scope].verify_url` + `receipt_url`
//      from `patefona.broadcast-receipts/1` (`latest.json`).
//   2. Strictly pins `VERIFY_URL_RE` to `^https://mcp\.bernstein\.run/verify/[0-9a-f]{64}(?:\?[^\s]*)?$`.
//   3. NEVER falls back to `/data/schedule/receipts/latest.json` (the index) even on missing/malformed docs.
//   4. Rejects HTTP, alternate/spoofed hosts, userinfo, ports, extra path segments, non-64-hex digests,
//      uppercase hex, fragments, whitespace, `javascript:` URLs, and index URLs.
//   5. Static scan of `app/site/` (`app.js`, `js/*.js`, `index.html`) confirms zero `href` pointing to `latest.json`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { resolveBroadcastReceiptLinks } = await import(path.join(HERE, "js/receipt-links.js"));

const VALID_HEX = "7de6dfec6b0af19fc9750564ae0d3e417d62e225bf9ba0cfc9679bc18a1fca33";
const SAMPLE_INDEX = {
  jwks_url: "https://patefona.com/.well-known/bernstein-keys.json",
  latest: {
    date: "2026-12-01",
    receipt_path: "/data/schedule/receipts/eu/2026-12-01.receipt.json",
    receipt_sha256: VALID_HEX,
    receipt_url: "https://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
    run_id: "patefona-eu-2026-12-01",
    scope: "eu",
    verify_url:
      `https://mcp.bernstein.run/verify/${VALID_HEX}?from=https%3A%2F%2Fpatefona.com%2Fdata%2Fschedule%2Freceipts%2Feu%2F2026-12-01.receipt.json`,
  },
  schema: "patefona.broadcast-receipts/1",
  scopes: {
    eu: {
      date: "2026-12-01",
      receipt_path: "/data/schedule/receipts/eu/2026-12-01.receipt.json",
      receipt_sha256: VALID_HEX,
      receipt_url: "https://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
      scope: "eu",
      verify_url:
        `https://mcp.bernstein.run/verify/${VALID_HEX}?from=https%3A%2F%2Fpatefona.com%2Fdata%2Fschedule%2Freceipts%2Feu%2F2026-12-01.receipt.json`,
    },
    world: {
      date: "2026-12-01",
      receipt_path: "/data/schedule/receipts/world/2026-12-01.receipt.json",
      receipt_sha256: "47d5ddf7275d026bc46636263a548d5ea48ffdb3cf48076fdc471652f9cf5be0",
      receipt_url: "https://patefona.com/data/schedule/receipts/world/2026-12-01.receipt.json",
      scope: "world",
      verify_url:
        "https://mcp.bernstein.run/verify/47d5ddf7275d026bc46636263a548d5ea48ffdb3cf48076fdc471652f9cf5be0?from=https%3A%2F%2Fpatefona.com%2Fdata%2Fschedule%2Freceipts%2Fworld%2F2026-12-01.receipt.json",
    },
  },
};

// 1. EU & World resolution from patefona.broadcast-receipts/1
{
  const eu = resolveBroadcastReceiptLinks(SAMPLE_INDEX, "eu");
  assert.equal(eu.ok, true);
  assert.equal(eu.verifyUrl, SAMPLE_INDEX.latest.verify_url);
  assert.equal(eu.receiptUrl, SAMPLE_INDEX.latest.receipt_url);
  assert.equal(eu.receiptFetchPath, SAMPLE_INDEX.latest.receipt_path);
  assert.ok(!eu.verifyUrl.endsWith("latest.json"));
  assert.ok(!eu.receiptUrl.endsWith("latest.json"));

  const bareVerify = resolveBroadcastReceiptLinks({
    latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX}` },
  }, "eu");
  assert.equal(bareVerify.ok, true);
  assert.equal(bareVerify.verifyUrl, `https://mcp.bernstein.run/verify/${VALID_HEX}`);

  const world = resolveBroadcastReceiptLinks(SAMPLE_INDEX, "world");
  assert.equal(world.ok, true);
  assert.equal(world.verifyUrl, SAMPLE_INDEX.scopes.world.verify_url);
  assert.equal(world.receiptUrl, SAMPLE_INDEX.scopes.world.receipt_url);
  assert.equal(world.scope, "world");

  // Scope missing in `scopes` falls back cleanly to `latest`
  const fallback = resolveBroadcastReceiptLinks({ latest: SAMPLE_INDEX.latest }, "world");
  assert.equal(fallback.ok, true);
  assert.equal(fallback.verifyUrl, SAMPLE_INDEX.latest.verify_url);
  // Fallback to receipt_url when verify_url is absent (never latest.json)
  const receiptOnly = resolveBroadcastReceiptLinks({
    latest: {
      receipt_url: "https://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
    },
  }, "eu");
  assert.equal(receiptOnly.ok, true);
  assert.equal(receiptOnly.href, "https://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json");
  assert.equal(receiptOnly.receiptFetchPath, "/data/schedule/receipts/eu/2026-12-01.receipt.json");
  assert.equal(receiptOnly.verifyUrl, "");
  console.log("PASS 1: resolveBroadcastReceiptLinks resolves scopes[mount].verify_url -> latest.verify_url -> receipt_url");
}

// 2. Fail-closed on missing/malformed/XSS/unpinned-host/extra-path/index URLs (never returns latest.json)
{
  for (const bad of [
    null,
    undefined,
    {},
    { schema: "patefona.broadcast-receipts/1" },
    { latest: { verify_url: "/data/schedule/receipts/latest.json" } },
    { latest: { verify_url: "https://patefona.com/data/schedule/receipts/latest.json" } },
    { latest: { verify_url: "javascript:alert(1)" } },
    { latest: { verify_url: "https://mcp.bernstein.run/verify/not-a-sha256" } },
    { latest: { verify_url: `http://mcp.bernstein.run/verify/${VALID_HEX}` } },
    { latest: { verify_url: `https://evil.example/verify/${VALID_HEX}` } },
    { latest: { verify_url: `https://mcp.bernstein.run.evil.com/verify/${VALID_HEX}` } },
    { latest: { verify_url: `https://user@mcp.bernstein.run/verify/${VALID_HEX}` } },
    { latest: { verify_url: `https://mcp.bernstein.run:8443/verify/${VALID_HEX}` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX}/extra` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX.slice(0, 63)}` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX}a` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX.toUpperCase()}` } },
    { latest: { verify_url: `https://MCP.BERNSTEIN.RUN/verify/${VALID_HEX}` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX}#frag` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX}?from=a b` } },
    { latest: { verify_url: `https://mcp.bernstein.run/verify/${VALID_HEX}?from=https://patefona.com/latest.json` } },
    // RECEIPT_URL_RE host/scheme/path pinning negative cases
    { latest: { receipt_url: "http://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "https://evil.example/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "//evil.example/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "https://patefona.com.evil.com/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "https://user@patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "https://patefona.com:8443/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "https://PATEFONA.COM/data/schedule/receipts/eu/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "https://patefona.com/other/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "/data/schedule/receipts/eu/../2026-12-01.receipt.json" } },
    { latest: { receipt_url: "/data/schedule/receipts/other/2026-12-01.receipt.json" } },
    { latest: { receipt_url: "/data/schedule/receipts/eu/2026-12-01.receipt.json?x=1" } },
    { latest: { receipt_url: "/data/schedule/receipts/eu/2026-12-01.receipt.json#frag" } },
    { latest: { receipt_url: "/data/schedule/receipts/eu/2026-12-01.RECEIPT.JSON" } },
    { latest: { receipt_url: "/data/schedule/receipts/eu/2026-12-01.receipt.json\n" } },
    { latest: { receipt_url: "https://patefona.com\\data\\schedule\\receipts\\eu\\2026-12-01.receipt.json" } },
    { latest: { receipt_url: "/data/schedule/receipts/latest.json" } },
  ]) {
    const res = resolveBroadcastReceiptLinks(bad, "eu");
    assert.equal(res.ok, false, `Expected ok=false for ${JSON.stringify(bad)}`);
    assert.equal(res.verifyUrl, "");
    assert.equal(res.receiptUrl, "");
    assert.equal(res.receiptFetchPath, "");
  }

  // Bad receipt_url is dropped while valid verify_url still works
  const badRaw = resolveBroadcastReceiptLinks({
    latest: {
      verify_url: SAMPLE_INDEX.latest.verify_url,
      receipt_url: "/data/schedule/receipts/latest.json",
    },
  });
  assert.equal(badRaw.ok, true);
  assert.equal(badRaw.receiptUrl, "");
  console.log("PASS 2: Malformed, XSS, unpinned-host, extra-path, and latest.json URLs fail closed");
}

// 3. Static scan: zero href pointing to latest.json anywhere in app/site/
{
  const files = [
    path.join(HERE, "index.html"),
    path.join(HERE, "app.js"),
    ...fs.readdirSync(path.join(HERE, "js")).filter((f) => f.endsWith(".js")).map((f) => path.join(HERE, "js", f)),
  ];
  for (const fp of files) {
    const src = fs.readFileSync(fp, "utf-8");
    assert.ok(
      !/href\s*=\s*["'`][^"'`]*latest\.json/i.test(src),
      `${path.relative(HERE, fp)} must never link href to latest.json`,
    );
  }
  console.log("PASS 3: Static scan confirmed 0 href links to latest.json across app/site/");
}
