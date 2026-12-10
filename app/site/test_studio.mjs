#!/usr/bin/env node
// Verification suite for Open Control Room (`#studio`), Kids 0+ and TV-mode isolation,
// Wording invariants and in-browser WebCrypto Ed25519 + SHA-256 `run-receipt/v1` verification.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

globalThis.window = globalThis.window || {
  location: { search: "", hash: "", pathname: "/", hostname: "patefona.com", origin: "https://patefona.com" },
  matchMedia: () => ({ matches: false }),
};
globalThis.location = globalThis.window.location;
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0", hardwareConcurrency: 8, deviceMemory: 8 },
  configurable: true,
});
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { I18N } = await import("./js/i18n.js");
const { renderSharedFooter } = await import("./js/pages.js");
const {
  CLOCKWHEEL_24H,
  canonJson,
  buildDssePae,
  verifyRunReceiptPayload,
  renderStudioHtml,
} = await import("./js/studio.js");

// 1. 24-hour clockwheel covers all 12 two-hour broadcast windows
assert.equal(CLOCKWHEEL_24H.length, 12, "Expected 12 two-hour daypart wedges");
assert.equal(CLOCKWHEEL_24H[0].from, "00:00");
assert.equal(CLOCKWHEEL_24H[11].to, "24:00");
const station = JSON.parse(fs.readFileSync(new URL("../radio/station.json", import.meta.url), "utf8"));
for (const { idx, prog, clock } of CLOCKWHEEL_24H) {
  const expected = station.programs[prog].clock;
  assert.equal(clock, expected, `Clock type for ${prog} must match the radio schedule`);
  for (const lang of ["ru", "en"]) {
    const html = renderStudioHtml(lang, I18N[lang], { selectedSlotIdx: idx, liveSlotIdx: idx });
    const steps = Array.from(html.matchAll(/<li class="cw-step"><code>([^<]+)<\/code><\/li>/g), (m) => m[1]);
    assert.deepEqual(steps, station.clocks[expected], `Studio steps for ${prog} (${lang})`);
  }
}

// 2. Studio HTML renders cleanly in both RU and EN with all 4 contribution doors, PDD 2027,
//    plain rel="noopener noreferrer" external links, and zero forbidden/private/overclaim terms
for (const lang of ["ru", "en"]) {
  const html = renderStudioHtml(lang, I18N[lang], { selectedSlotIdx: 6, liveSlotIdx: 6 });
  assert.match(html, /id="h-studio"/);
  assert.match(html, /template=scene\.yml/);
  assert.match(html, /template=record-78\.yml/);
  assert.match(html, /template=clock\.yml/);
  assert.match(html, /template=voice-id\.yml/);
  assert.match(html, /public-domain-day-2027\.md/);
  assert.doesNotMatch(html, /ghcr\.io/i, "No package-registry claims");
  assert.doesNotMatch(html, /policy\.json/i, "No references to unpublished policy files");
  assert.doesNotMatch(html, /latest\.json/i, "No direct href to latest.json");
  assert.doesNotMatch(html, /\b(cleared|everywhere)\b/i, "No overbroad rights claims");
  // Every target="_blank" link carries rel="noopener noreferrer"
  const blankTags = [...html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)].map((m) => m[0]);
  assert.ok(blankTags.length >= 9, "Expected external links with target=_blank");
  for (const tag of blankTags) {
    assert.match(tag, /rel="noopener noreferrer"/, `Missing rel="noopener noreferrer" on ${tag}`);
  }
}
console.log("PASS 1: #studio renders 12-wedge clockwheel, 4 contribution doors, PDD 2027 & compliant RU/EN copy");

// 3. Kids 0+ and TV-mode footer hide #studio while adult desktop footer shows #studio; top nav keeps exact 4 tabs
const fakeFooterAdult = { innerHTML: "" };
renderSharedFooter(fakeFooterAdult, { lang: "ru", t: I18N.ru, isKids: false, isTv: false });
assert.match(fakeFooterAdult.innerHTML, /href="#studio"/);
assert.match(fakeFooterAdult.innerHTML, /href="#showcase"/);

const fakeFooterKids = { innerHTML: "" };
renderSharedFooter(fakeFooterKids, { lang: "ru", t: I18N.ru, isKids: true, isTv: false });
assert.doesNotMatch(fakeFooterKids.innerHTML, /href="#studio"/);
assert.doesNotMatch(fakeFooterKids.innerHTML, /href="#showcase"/);

const fakeFooterTv = { innerHTML: "" };
renderSharedFooter(fakeFooterTv, { lang: "en", t: I18N.en, isKids: false, isTv: true });
assert.doesNotMatch(fakeFooterTv.innerHTML, /href="#studio"/);
assert.match(fakeFooterTv.innerHTML, /href="#showcase"/);
{
  const appSrc = (await import("node:fs")).readFileSync(new URL("./app.js", import.meta.url), "utf-8");
  assert.ok(appSrc.includes('name === "showcase" && state.channel === "kids"'), "Showcase route must be guarded for Kids 0+");
  assert.ok(appSrc.includes("!views.showcase?.hidden"), "Switching to Kids must leave the Showcase view");
}

const indexHtml = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const navBlock = indexHtml.match(/<nav class="nav" id="nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || "";
const navTabs = [...navBlock.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
assert.deepEqual(navTabs, ["air", "shelf", "find", "about"]);
console.log("PASS 2: #studio is hidden in Kids 0+ and TV mode footers, and top nav keeps exact 4 tabs");

// 4. Real WebCrypto Ed25519 + SHA-256 `run-receipt/v1` positive verification & tamper rejection
const kp = await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const pubJwk = await globalThis.crypto.subtle.exportKey("jwk", kp.publicKey);
const kid = "test-ed25519-2026";
const jwksDoc = { keys: [{ kty: "OKP", crv: "Ed25519", alg: "EdDSA", use: "sig", kid, x: pubJwk.x }] };

const enc = new TextEncoder();
const shaHex = async (bytes) =>
  Buffer.from(await globalThis.crypto.subtle.digest("SHA-256", bytes)).toString("hex");

// Build 2-event journal chain matching the published run-receipt/v1 format
const ev0Payload = { event: "loaded_extension_set", extension_set_digest: "sha256:ext001" };
const ev0Ph = await shaHex(enc.encode(canonJson(ev0Payload, { ascii: true })));
const ev0Eh = await shaHex(
  enc.encode(canonJson({ event_type: "loaded_extension_set", index: 0, payload_hash: ev0Ph, prev_hash: "" }, { ascii: true })),
);
const ev1Payload = { event: "broadcast_day_opened", date: "2026-12-02", scope: "eu", title: "\u041c\u0438\u0445\u0430\u0438\u043b \u0411\u0443\u043b\u0433\u0430\u043a\u043e\u0432" };
const ev1Ph = await shaHex(enc.encode(canonJson(ev1Payload, { ascii: true })));
const ev1Eh = await shaHex(
  enc.encode(canonJson({ event_type: "broadcast_day_opened", index: 1, payload_hash: ev1Ph, prev_hash: ev0Eh }, { ascii: true })),
);

// Build LineageSpine v2 entry matching the published run-receipt/v1 format
const spFields = {
  actor: "patefona-scheduler",
  artifact_path: "schedule/2026-12-02.json",
  content_hash: "sha256:1111",
  model: "deterministic",
  prev_hash: "",
  step_id: "step-0",
  timestamp: 1796169600,
};
const spDomain = enc.encode("bernstein:lineage:v2");
const spBody = enc.encode(canonJson(spFields, { ascii: false }));
const spConcat = new Uint8Array(spDomain.length + spBody.length);
spConcat.set(spDomain, 0);
spConcat.set(spBody, spDomain.length);
const spHash = "sha256:" + (await shaHex(spConcat));

const runId = "patefona-eu-2026-12-02";
const binding = {
  extension_set_digest: "sha256:ext001",
  journal_event_count: 2,
  journal_head: ev1Eh,
  run_id: runId,
  spine_entry_count: 1,
  spine_head: spHash,
};
const bindingBytes = enc.encode(canonJson(binding, { ascii: true }));
const bindingSha = await shaHex(bindingBytes);
const pae = buildDssePae("application/vnd.bernstein.run-receipt+json", bindingBytes);
const sigBuf = await globalThis.crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, pae);

const validReceipt = {
  receipt_type: "https://bernstein.run/attestations/run-receipt/v1",
  run_id: runId,
  subject: { digest: { sha256: bindingSha } },
  journal: {
    event_count: 2,
    head_hash: ev1Eh,
    events: [
      { event: "loaded_extension_set", index: 0, prev_hash: "", ...ev0Payload, payload_hash: ev0Ph, event_hash: ev0Eh },
      { event: "broadcast_day_opened", index: 1, prev_hash: ev0Eh, ...ev1Payload, payload_hash: ev1Ph, event_hash: ev1Eh },
    ],
  },
  spine: {
    entry_count: 1,
    head_hash: spHash,
    entries: [{ ...spFields, entry_hash: spHash, v: 2 }],
  },
  signing: {
    alg: "EdDSA",
    key_id: kid,
    payload_type: "application/vnd.bernstein.run-receipt+json",
    signature_b64: Buffer.from(sigBuf).toString("base64"),
  },
};

const okRes = await verifyRunReceiptPayload(validReceipt, jwksDoc);
assert.equal(okRes.ok, true, `Expected valid receipt to pass, got: ${JSON.stringify(okRes)}`);
assert.equal(okRes.journalEvents, 2);
assert.equal(okRes.spineEntries, 1);

// Tamper test 1: alter journal title -> caught by journal SHA-256 chain
const tamperedJournal = structuredClone(validReceipt);
tamperedJournal.journal.events[1].title = "Tampered";
const badJ = await verifyRunReceiptPayload(tamperedJournal, jwksDoc);
assert.equal(badJ.ok, false);
assert.match(badJ.reason, /Journal hash mismatch/);

// Tamper test 2: flip 1 bit in Ed25519 signature -> caught by WebCrypto Ed25519 verify
const tamperedSig = structuredClone(validReceipt);
const badBytes = Buffer.from(sigBuf);
badBytes[0] ^= 0xff;
tamperedSig.signing.signature_b64 = badBytes.toString("base64");
const badS = await verifyRunReceiptPayload(tamperedSig, jwksDoc);
assert.equal(badS.ok, false);
assert.match(badS.reason, /Ed25519 DSSE signature invalid/);

// Schema/type fail-closed checks: receipt_type, signing.alg, payload_type, non-object spine entry, non-integer float
for (const [label, mutate, expectRe] of [
  ["wrong receipt_type", (r) => { r.receipt_type = "https://evil.example/v1"; }, /Unsupported receipt_type/],
  ["wrong signing.alg", (r) => { r.signing.alg = "RS256"; }, /Unsupported signing algorithm/],
  ["wrong payload_type", (r) => { r.signing.payload_type = "application/json"; }, /Unsupported signing payload_type/],
  ["null spine entry", (r) => { r.spine.entries[0] = null; }, /Spine link mismatch/],
  ["non-integer float", (r) => { r.journal.events[1].ratio = 1.5; }, /Unsupported non-integer number/],
]) {
  const clone = structuredClone(validReceipt);
  mutate(clone);
  const res = await verifyRunReceiptPayload(clone, jwksDoc);
  assert.equal(res.ok, false, `Expected failure for ${label}`);
  assert.match(res.reason, expectRe, `Unexpected reason for ${label}: ${res.reason}`);
}
console.log("PASS 3: In-browser WebCrypto Ed25519 + SHA-256 run-receipt/v1 verifier passes valid receipts & rejects tampering");
