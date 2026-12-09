// Open Control Room (`#studio`):
//   1. Live same-origin stream status across EU, World PD, Kids 0+, and TV 1948 (zero cookies, zero third-party calls).
//   2. Interactive 24-hour Program Director clockwheel mapped to declarative Git `app/radio/station.json`.
//   3. In-browser WebCrypto (`crypto.subtle`) Ed25519 + SHA-256 `run-receipt/v1` verifier against `/.well-known/bernstein-keys.json`.
//   4. Four public contribution doors (Scene, 78 rpm, Clockwheel, Human Voice ID), Public Domain Day 2027 brief,
//      and copyable AI contributor prompt.
// Zero hardcoded Cyrillic literals in this module (enforced by test_i18n.mjs; all copy lives in js/i18n.js).

import { esc, icon } from "./cards.js?v=2026-12-04a";
import { PROGRAMS } from "./i18n.js?v=2026-12-09-gp05";
import { resolveBroadcastReceiptLinks } from "./receipt-links.js?v=2026-12-04a";

export const REPO_URL = "https://github.com/sipyourdrink-ltd/patefona";

const RUN_RECEIPT_TYPE = "https://bernstein.run/attestations/run-receipt/v1";
const RUN_RECEIPT_PAYLOAD_TYPE = "application/vnd.bernstein.run-receipt+json";
const EXPECTED_SIGNING_ALG = "EdDSA";
const SPINE_V2_DOMAIN = "bernstein:lineage:v2";
const NON_DETERMINISTIC_JOURNAL_KEYS = new Set([
  "ts",
  "elapsed_s",
  "index",
  "prev_hash",
  "payload_hash",
  "event_hash",
]);

export const CLOCKWHEEL_24H = [
  { idx: 0, from: "00:00", to: "02:00", prog: "watched", clock: "night", lufs: "-20.5 LUFS", line: 335 },
  { idx: 1, from: "02:00", to: "04:00", prog: "spooky", clock: "night", lufs: "-21.0 LUFS", line: 341 },
  { idx: 2, from: "04:00", to: "06:00", prog: "sheep", clock: "night", lufs: "-20.5 LUFS", line: 347 },
  { idx: 3, from: "06:00", to: "08:00", prog: "road", clock: "standard", lufs: "-18.8 LUFS", line: 353 },
  { idx: 4, from: "08:00", to: "10:00", prog: "kommunal", clock: "standard", lufs: "-17.0 LUFS", line: 359 },
  { idx: 5, from: "10:00", to: "12:00", prog: "mountain", clock: "standard", lufs: "-17.0 LUFS", line: 365 },
  { idx: 6, from: "12:00", to: "14:00", prog: "nep", clock: "standard", lufs: "-17.0 LUFS", line: 371 },
  { idx: 7, from: "14:00", to: "16:00", prog: "fools", clock: "talky", lufs: "-17.0 LUFS", line: 377 },
  { idx: 8, from: "16:00", to: "18:00", prog: "murakami", clock: "standard", lufs: "-17.0 LUFS", line: 383 },
  { idx: 9, from: "18:00", to: "20:00", prog: "march", clock: "talky", lufs: "-17.0 LUFS", line: 389 },
  { idx: 10, from: "20:00", to: "22:00", prog: "highway", clock: "standard", lufs: "-17.0 LUFS", line: 395 },
  { idx: 11, from: "22:00", to: "24:00", prog: "jazz", clock: "standard", lufs: "-18.8 LUFS", line: 401 },
];

const CLOCK_SLOTS = {
  standard: ["station_id", "music", "music", "sweeper", "music", "music", "liner", "music", "music"],
  talky: ["station_id", "music", "liner", "music", "music", "sweeper", "music"],
  night: ["station_id", "music", "music", "music", "sweeper", "music", "music"],
};

/* ------------------------------------------------------------------ Canonical JSON & WebCrypto Ed25519 Verifier */

function escapeAsciiJsonString(str) {
  let out = '"';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 0x22) out += '\\"';
    else if (code === 0x5c) out += "\\\\";
    else if (code === 0x08) out += "\\b";
    else if (code === 0x0c) out += "\\f";
    else if (code === 0x0a) out += "\\n";
    else if (code === 0x0d) out += "\\r";
    else if (code === 0x09) out += "\\t";
    else if (code < 0x20 || code > 0x7e) {
      out += "\\u" + code.toString(16).padStart(4, "0");
    } else {
      out += str[i];
    }
  }
  return out + '"';
}

export function canonJson(val, { ascii = false } = {}) {
  if (val === null || typeof val === "boolean") {
    return JSON.stringify(val);
  }
  if (typeof val === "number") {
    if (!Number.isFinite(val) || !Number.isInteger(val)) {
      throw new Error("Unsupported non-integer number in canonical JSON");
    }
    return JSON.stringify(val);
  }
  if (typeof val === "string") {
    return ascii ? escapeAsciiJsonString(val) : JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return "[" + val.map((x) => canonJson(x, { ascii })).join(",") + "]";
  }
  if (typeof val === "object") {
    const keys = Object.keys(val).sort();
    return (
      "{" +
      keys
        .filter((k) => val[k] !== undefined)
        .map((k) => `${ascii ? escapeAsciiJsonString(k) : JSON.stringify(k)}:${canonJson(val[k], { ascii })}`)
        .join(",") +
      "}"
    );
  }
  return "null";
}

function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function bytesToHex(buf) {
  const arr = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < arr.length; i++) s += arr[i].toString(16).padStart(2, "0");
  return s;
}

function base64ToBytes(b64) {
  const clean = String(b64 || "").trim();
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(clean, "base64"));
}

async function sha256Hex(bytes) {
  const dig = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(dig);
}

export function buildDssePae(payloadType, payloadBytes) {
  const ptBytes = utf8Bytes(payloadType);
  const head = utf8Bytes(`DSSEv1 ${ptBytes.length} ${payloadType} ${payloadBytes.length} `);
  return concatBytes(head, payloadBytes);
}

export async function verifyRunReceiptPayload(receiptDoc, jwksDoc) {
  if (!receiptDoc || typeof receiptDoc !== "object" || Array.isArray(receiptDoc)) {
    return { ok: false, reason: "Malformed receipt JSON" };
  }
  const runId = String(receiptDoc.run_id || "");
  if (receiptDoc.receipt_type !== RUN_RECEIPT_TYPE) {
    return { ok: false, runId, keyId: "", reason: `Unsupported receipt_type: ${String(receiptDoc.receipt_type || "none")}` };
  }
  const signing = receiptDoc.signing;
  if (!signing || typeof signing !== "object" || Array.isArray(signing)) {
    return { ok: false, runId, keyId: "", reason: "Missing signing metadata" };
  }
  const keyId = String(signing.key_id || "");
  if (signing.alg !== EXPECTED_SIGNING_ALG) {
    return { ok: false, runId, keyId, reason: `Unsupported signing algorithm: ${String(signing.alg || "none")}` };
  }
  if (signing.payload_type !== RUN_RECEIPT_PAYLOAD_TYPE) {
    return { ok: false, runId, keyId, reason: `Unsupported signing payload_type: ${String(signing.payload_type || "none")}` };
  }
  const keys = Array.isArray(jwksDoc?.keys) ? jwksDoc.keys : [];
  const jwk = keyId ? keys.find((k) => k && k.kid === keyId) : null;
  if (!jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || !jwk.x) {
    return { ok: false, runId, keyId, reason: `Public Ed25519 key not found for kid=${keyId || "none"}` };
  }

  try {
    // 1. Recompute journal SHA-256 hash chain
    const events = receiptDoc.journal?.events;
    if (!Array.isArray(events) || !events.length) {
      return { ok: false, runId, keyId, reason: "Missing journal events" };
    }
    if (typeof receiptDoc.journal?.event_count === "number" && receiptDoc.journal.event_count !== events.length) {
      return { ok: false, runId, keyId, reason: "Journal event_count mismatch" };
    }
    let prevEv = "";
    let extDigest = "";
    for (let idx = 0; idx < events.length; idx++) {
      const ev = events[idx];
      if (!ev || typeof ev !== "object" || Array.isArray(ev) || ev.index !== idx || ev.prev_hash !== prevEv) {
        return { ok: false, runId, keyId, reason: `Journal link mismatch at event #${idx}` };
      }
      const projected = {};
      for (const [k, v] of Object.entries(ev)) {
        if (!NON_DETERMINISTIC_JOURNAL_KEYS.has(k)) {
          projected[k] = v;
        }
      }
      const payloadHash = await sha256Hex(utf8Bytes(canonJson(projected, { ascii: true })));
      const preimage = canonJson(
        {
          event_type: ev.event,
          index: idx,
          payload_hash: payloadHash,
          prev_hash: prevEv,
        },
        { ascii: true },
      );
      const expected = await sha256Hex(utf8Bytes(preimage));
      if (ev.payload_hash !== payloadHash || ev.event_hash !== expected) {
        return { ok: false, runId, keyId, reason: `Journal hash mismatch at event #${idx}` };
      }
      prevEv = expected;
      if (ev.event === "loaded_extension_set") {
        extDigest = String(ev.extension_set_digest || "");
      }
    }
    if (prevEv !== receiptDoc.journal?.head_hash) {
      return { ok: false, runId, keyId, reason: "Journal head_hash mismatch" };
    }

    // 2. Recompute LineageSpine v2 SHA-256 hash chain
    const entries = receiptDoc.spine?.entries;
    if (!Array.isArray(entries) || !entries.length) {
      return { ok: false, runId, keyId, reason: "Missing spine entries" };
    }
    let prevSp = "";
    const domainBytes = utf8Bytes(SPINE_V2_DOMAIN);
    for (let idx = 0; idx < entries.length; idx++) {
      const sp = entries[idx];
      if (!sp || typeof sp !== "object" || Array.isArray(sp) || sp.prev_hash !== prevSp || sp.v !== 2) {
        return { ok: false, runId, keyId, reason: `Spine link mismatch at entry #${idx}` };
      }
      const fields = {
        actor: sp.actor,
        artifact_path: sp.artifact_path,
        content_hash: sp.content_hash,
        model: sp.model,
        prev_hash: sp.prev_hash,
        step_id: sp.step_id,
        timestamp: sp.timestamp,
      };
      const bodyBytes = utf8Bytes(canonJson(fields, { ascii: false }));
      const expectedSp = "sha256:" + (await sha256Hex(concatBytes(domainBytes, bodyBytes)));
      if (sp.entry_hash !== expectedSp) {
        return { ok: false, runId, keyId, reason: `Spine entry_hash mismatch at #${idx}` };
      }
      prevSp = expectedSp;
    }
    if (prevSp !== receiptDoc.spine?.head_hash) {
      return { ok: false, runId, keyId, reason: "Spine head_hash mismatch" };
    }

    // 3. Recompute binding subject digest & verify Ed25519 DSSE signature
    const binding = {
      extension_set_digest: extDigest,
      journal_event_count: events.length,
      journal_head: prevEv,
      run_id: runId,
      spine_entry_count: entries.length,
      spine_head: prevSp,
    };
    const bindingBytes = utf8Bytes(canonJson(binding, { ascii: true }));
    const bindingSha = await sha256Hex(bindingBytes);
    if (receiptDoc.subject?.digest?.sha256 !== bindingSha) {
      return { ok: false, runId, keyId, reason: "Subject binding SHA-256 mismatch" };
    }

    const sigBytes = base64ToBytes(signing.signature_b64 || "");
    const paeBytes = buildDssePae(RUN_RECEIPT_PAYLOAD_TYPE, bindingBytes);
    const cleanJwk = { kty: "OKP", crv: "Ed25519", x: jwk.x, alg: "EdDSA", ext: true };
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      "jwk",
      cleanJwk,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const sigValid = await globalThis.crypto.subtle.verify({ name: "Ed25519" }, cryptoKey, sigBytes, paeBytes);
    if (!sigValid) {
      return { ok: false, runId, keyId, reason: "Ed25519 DSSE signature invalid" };
    }

    return {
      ok: true,
      runId,
      keyId: jwk.kid || keyId,
      journalEvents: events.length,
      spineEntries: entries.length,
      journalHead: prevEv,
      spineHead: prevSp,
      subjectSha256: bindingSha,
    };
  } catch (err) {
    return { ok: false, runId, keyId, reason: err instanceof Error ? err.message : "Canonicalization error" };
  }
}

/* ------------------------------------------------------------------ 24-Hour Clockwheel SVG */

export function currentStationSlotIndex(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Moscow",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hr = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24;
    return Math.min(11, Math.max(0, Math.floor(hr / 2)));
  } catch {
    return Math.floor(now.getUTCHours() / 2);
  }
}

function polarToCartesian(cx, cy, r, deg) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function wedgePath(cx, cy, rInner, rOuter, startDeg, endDeg) {
  const p1 = polarToCartesian(cx, cy, rOuter, startDeg);
  const p2 = polarToCartesian(cx, cy, rOuter, endDeg);
  const p3 = polarToCartesian(cx, cy, rInner, endDeg);
  const p4 = polarToCartesian(cx, cy, rInner, startDeg);
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 0 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function renderClockwheelSvg(selectedIdx, liveIdx, t) {
  const cx = 140, cy = 140, rIn = 52, rOut = 116;
  const wedges = CLOCKWHEEL_24H.map((slot) => {
    const a0 = slot.idx * 30 + 0.8;
    const a1 = (slot.idx + 1) * 30 - 0.8;
    const mid = slot.idx * 30 + 15;
    const lblPos = polarToCartesian(cx, cy, 86, mid);
    const tickPos = polarToCartesian(cx, cy, 127, slot.idx * 30);
    const isSel = slot.idx === selectedIdx;
    const isLive = slot.idx === liveIdx;
    return `<g class="cw-slice${isSel ? " is-selected" : ""}${isLive ? " is-live" : ""}" data-cw-idx="${slot.idx}">
      <path d="${wedgePath(cx, cy, rIn, rOut, a0, a1)}"/>
      <text class="cw-slice__hr" x="${tickPos.x.toFixed(1)}" y="${(tickPos.y + 3).toFixed(1)}" text-anchor="middle">${esc(slot.from.slice(0, 2))}</text>
      <text class="cw-slice__code" x="${lblPos.x.toFixed(1)}" y="${(lblPos.y + 3).toFixed(1)}" text-anchor="middle">${esc(slot.idx + 1)}</text>
    </g>`;
  }).join("");

  const selSlot = CLOCKWHEEL_24H[selectedIdx] || CLOCKWHEEL_24H[0];
  return `<svg class="studio-wheel" viewBox="0 0 280 280" role="img" aria-label="${esc(t.studioWheelAria)}">
    <circle cx="${cx}" cy="${cy}" r="134" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="1"/>
    ${wedges}
    <circle class="studio-wheel__hub" cx="${cx}" cy="${cy}" r="${rIn - 3}"/>
    <text class="studio-wheel__tz" x="${cx}" y="${cy - 6}" text-anchor="middle">${esc(t.studioWheelCenterTz)}</text>
    <text class="studio-wheel__win" x="${cx}" y="${cy + 12}" text-anchor="middle">${esc(selSlot.from)}–${esc(selSlot.to)}</text>
  </svg>`;
}

export function renderClockDetailHtml(slotIdx, lang, t) {
  const slot = CLOCKWHEEL_24H[slotIdx] || CLOCKWHEEL_24H[0];
  const pNames = PROGRAMS[slot.prog] || [slot.prog, slot.prog];
  const title = lang === "ru" ? pNames[0] : pNames[1];
  const pattern = CLOCK_SLOTS[slot.clock] || CLOCK_SLOTS.standard;
  const ghUrl = `${REPO_URL}/blob/main/app/radio/station.json#L${slot.line}`;
  const suggestClockUrl = `${REPO_URL}/issues/new?template=clock.yml&title=${encodeURIComponent(`[Clock] ${slot.from}–${slot.to} ${title}`)}`;

  const pills = pattern
    .map((step) => `<li class="cw-step"><code>${esc(step)}</code></li>`)
    .join("");

  return `<div class="cw-detail" id="studioClockDetail">
    <p class="eyebrow">${esc(slot.from)}–${esc(slot.to)} · ${esc(t.studioClockTypeLabel)}: <code>${esc(slot.clock)}</code> · ${esc(slot.lufs)}</p>
    <h3 class="stream-card__title">${esc(title)}</h3>
    <p class="stream-card__note">${esc(t.studioClockPatternNote)}</p>
    <ol class="cw-steps" aria-label="${esc(t.studioClockPatternAria)}">${pills}</ol>
    <div class="stream-card__btns">
      <a class="btn btn--ghost" href="${esc(ghUrl)}" target="_blank" rel="noopener noreferrer">${icon("ext")}<span>${esc(t.studioOpenStationJson)}</span></a>
      <a class="btn btn--ghost" href="${esc(suggestClockUrl)}" target="_blank" rel="noopener noreferrer">${icon("ext")}<span>${esc(t.studioDoorClockBtn)}</span></a>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ Studio View HTML */

export function renderStudioHtml(lang, t, { selectedSlotIdx, liveSlotIdx, stats = {} } = {}) {
  const liveIdx = typeof liveSlotIdx === "number" ? liveSlotIdx : currentStationSlotIndex();
  const selIdx = typeof selectedSlotIdx === "number" ? selectedSlotIdx : liveIdx;
  const aiPrompt = t.studioAiPromptText;
  const scenesN = (stats.scenes || 720).toLocaleString(lang === "ru" ? "ru-RU" : "en-US");
  const cc0N = (stats.cc0Rows || 2017).toLocaleString(lang === "ru" ? "ru-RU" : "en-US");

  const slotButtons = CLOCKWHEEL_24H.map((slot) => {
    const pNames = PROGRAMS[slot.prog] || [slot.prog, slot.prog];
    const pTitle = lang === "ru" ? pNames[0] : pNames[1];
    const active = slot.idx === selIdx;
    const isNow = slot.idx === liveIdx;
    return `<button type="button" class="btn btn--ghost cw-chip${isNow ? " is-live" : ""}" data-cw-btn="${slot.idx}" aria-pressed="${active}">
      <span class="mono">${esc(slot.from)}</span> <span>${esc(pTitle)}</span>
    </button>`;
  }).join("");

  const doors = [
    {
      title: t.studioDoorSceneTitle,
      desc: t.studioDoorSceneDesc,
      cta: t.studioDoorSceneBtn,
      href: `${REPO_URL}/issues/new?template=scene.yml`,
      badge: "scene.yml",
    },
    {
      title: t.studioDoor78Title,
      desc: t.studioDoor78Desc,
      cta: t.studioDoor78Btn,
      href: `${REPO_URL}/issues/new?template=record-78.yml`,
      badge: "record-78.yml",
    },
    {
      title: t.studioDoorClockTitle,
      desc: t.studioDoorClockDesc,
      cta: t.studioDoorClockBtn,
      href: `${REPO_URL}/issues/new?template=clock.yml`,
      badge: "clock.yml",
    },
    {
      title: t.studioDoorVoiceTitle,
      desc: t.studioDoorVoiceDesc,
      cta: t.studioDoorVoiceBtn,
      href: `${REPO_URL}/issues/new?template=voice-id.yml`,
      badge: "voice-id.yml",
    },
  ];

  const doorsHtml = doors
    .map(
      (d) => `<article class="stream-card studio-door">
      <div class="stream-card__head">
        <h3 class="stream-card__title">${esc(d.title)}</h3>
        <span class="licence-badge"><code>${esc(d.badge)}</code></span>
      </div>
      <p class="stream-card__note">${esc(d.desc)}</p>
      <div class="stream-card__btns">
        <a class="btn btn--ghost" href="${esc(d.href)}" target="_blank" rel="noopener noreferrer">${icon("ext")}<span>${esc(d.cta)}</span></a>
      </div>
    </article>`,
    )
    .join("");

  const craftRows = t.studioCraftRows
    .map(
      ([craft, artifact, learns]) => `<tr>
      <td><strong>${esc(craft)}</strong></td>
      <td><code>${esc(artifact)}</code></td>
      <td>${esc(learns)}</td>
    </tr>`,
    )
    .join("");

  return `<article class="prose studio-page">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    <p class="eyebrow">${esc(t.studioEyebrow)}</p>
    <h1 class="prose__h1" id="h-studio">${esc(t.studioTitle)}</h1>
    <p class="prose__lead">${esc(t.studioLead)}</p>

    <div class="prose__stats" role="list">
      <div class="stat-cell" role="listitem"><b>Apache-2.0</b><span>${esc(t.studioStatEngine)}</span></div>
      <div class="stat-cell" role="listitem"><b>6 + HLS</b><span>${esc(t.studioStatMounts)}</span></div>
      <div class="stat-cell" role="listitem"><b>${esc(cc0N)}</b><span>${esc(t.studioStatCc0)}</span></div>
      <div class="stat-cell" role="listitem"><b>${esc(scenesN)}</b><span>${esc(t.studioStatScenes)}</span></div>
    </div>

    <!-- 1. Live Broadcast Bus (Same-Origin Public Feeds Only) -->
    <section class="prose__sec" aria-labelledby="h-studio-live">
      <div class="studio-sec-head">
        <h2 class="prose__h2" id="h-studio-live">${esc(t.studioLiveTitle)}</h2>
        <button type="button" class="btn btn--ghost" id="studioRefreshFeeds">${esc(t.studioRefreshBtn)}</button>
      </div>
      <p class="prose__p">${esc(t.studioLiveDesc)}</p>
      <div class="studio-feeds" id="studioFeeds" aria-live="polite">
        <p class="meta">${esc(t.studioProbingFeeds)}</p>
      </div>
    </section>

    <!-- 2. Interactive 24-Hour Clockwheel -->
    <section class="prose__sec" aria-labelledby="h-studio-wheel">
      <h2 class="prose__h2" id="h-studio-wheel">${esc(t.studioWheelTitle)}</h2>
      <p class="prose__p">${esc(t.studioWheelDesc)}</p>
      <div class="studio-wheel-grid">
        <div class="studio-wheel-box" id="studioWheelSvgWrap">
          ${renderClockwheelSvg(selIdx, liveIdx, t)}
        </div>
        <div class="studio-wheel-side">
          <div id="studioClockDetailWrap">
            ${renderClockDetailHtml(selIdx, lang, t)}
          </div>
          <div class="studio-wheel-chips" role="group" aria-label="${esc(t.studioWheelChipsAria)}">
            ${slotButtons}
          </div>
        </div>
      </div>
    </section>

    <!-- 3. In-Browser Ed25519 Broadcast Receipt Verifier -->
    <section class="stream-card studio-proof-card" aria-labelledby="h-studio-receipt">
      <div class="stream-card__head">
        <div>
          <p class="eyebrow">${esc(t.studioReceiptEyebrow)}</p>
          <h2 class="stream-card__title" id="h-studio-receipt">${esc(t.studioReceiptTitle)}</h2>
        </div>
        <span class="licence-badge">Ed25519 · DSSE</span>
      </div>
      <p class="stream-card__note">${esc(t.studioReceiptDesc)}</p>
      <div class="stream-card__btns">
        <button type="button" class="btn btn--primary" id="studioVerifyBtn">${esc(t.studioVerifyBtn)}</button>
        <a class="btn btn--ghost" href="/.well-known/bernstein-keys.json" target="_blank" rel="noopener noreferrer"><code>bernstein-keys.json</code></a>
        <a class="btn btn--ghost" id="studioReceiptJsonLink" href="#studio" target="_blank" rel="noopener noreferrer" hidden><code>run-receipt/v1</code></a>
      </div>
      <div class="studio-verify-out" id="studioVerifyOut" role="status" aria-live="polite" hidden></div>
    </section>

    <!-- 4. Public Domain Day 2027 Callout -->
    <section class="prose-card studio-pdd-card" aria-labelledby="h-studio-pdd">
      <p class="eyebrow">${esc(t.studioPddEyebrow)}</p>
      <h2 class="prose__h2" id="h-studio-pdd">${esc(t.studioPddTitle)}</h2>
      <p class="prose__p">${esc(t.studioPddDesc)}</p>
      <div class="stream-card__btns">
        <a class="btn btn--primary" href="${esc(`${REPO_URL}/issues/new?template=scene.yml`)}" target="_blank" rel="noopener noreferrer">${icon("ext")}<span>${esc(t.studioPddBtn)}</span></a>
        <a class="btn btn--ghost" href="${esc(`${REPO_URL}/blob/main/docs/public-domain-day-2027.md`)}" target="_blank" rel="noopener noreferrer">${icon("ext")}<span>${esc(t.studioPddGuideBtn)}</span></a>
      </div>
    </section>

    <!-- 5. Four Public Contribution Doors (#contribute) -->
    <section class="prose__sec" id="contribute" aria-labelledby="h-studio-doors">
      <h2 class="prose__h2" id="h-studio-doors">${esc(t.studioDoorsTitle)}</h2>
      <p class="prose__p">${esc(t.studioDoorsDesc)}</p>
      <div class="studio-doors-grid">
        ${doorsHtml}
      </div>
      <div class="stream-card studio-ai-card">
        <div class="stream-card__head">
          <div>
            <h3 class="stream-card__title">${esc(t.studioAiTitle)}</h3>
            <p class="stream-card__note">${esc(t.studioAiDesc)}</p>
          </div>
          <span class="licence-badge">MCP · Read-Only</span>
        </div>
        <pre class="code-block">${esc(aiPrompt)}</pre>
        <div class="stream-card__btns">
          <button type="button" class="btn btn--primary" data-copy-text="${esc(aiPrompt)}">${icon("copy")}<span>${esc(t.studioAiCopyBtn)}</span></button>
          <a class="btn btn--ghost" href="#mcp">${esc(t.navMcp)}</a>
          <a class="btn btn--ghost" href="${esc(`${REPO_URL}/issues`)}" target="_blank" rel="noopener noreferrer">${icon("ext")}<span>${esc(t.studioDesksBtn)}</span></a>
        </div>
      </div>
    </section>

    <!-- 6. Radio Craft Mapped to Git + Open Source & Data Ledger -->
    <section class="prose__sec" aria-labelledby="h-studio-craft">
      <h2 class="prose__h2" id="h-studio-craft">${esc(t.studioCraftTitle)}</h2>
      <p class="prose__p">${esc(t.studioCraftDesc)}</p>
      <div class="studio-table-wrap">
        <table class="studio-table">
          <thead>
            <tr>
              <th scope="col">${esc(t.studioCraftCol1)}</th>
              <th scope="col">${esc(t.studioCraftCol2)}</th>
              <th scope="col">${esc(t.studioCraftCol3)}</th>
            </tr>
          </thead>
          <tbody>${craftRows}</tbody>
        </table>
      </div>
    </section>

    <section class="prose__sec" aria-labelledby="h-studio-open">
      <h2 class="prose__h2" id="h-studio-open">${esc(t.studioOpenTitle)}</h2>
      <dl class="cost-ledger">
        <div><dt><a href="${esc(REPO_URL)}" target="_blank" rel="noopener noreferrer"><code>sipyourdrink-ltd/patefona</code></a> — ${esc(t.studioOpenRepoDesc)}</dt><dd>Apache-2.0</dd></div>
        <div><dt><a href="/.well-known/bernstein-keys.json" target="_blank" rel="noopener noreferrer"><code>/.well-known/bernstein-keys.json</code></a> — ${esc(t.studioOpenJwksDesc)}</dt><dd>Ed25519 JWKS</dd></div>
        <div><dt><a href="#mcp">${esc(t.navMcp)}</a> · <a href="/SKILL.md" target="_blank" rel="noopener noreferrer"><code>/SKILL.md</code></a> · <a href="/llms.txt" target="_blank" rel="noopener noreferrer"><code>/llms.txt</code></a></dt><dd>Read-only MCP</dd></div>
        <div><dt><a href="#credits">${esc(t.navCredits)}</a> · <a href="/data/book-music-cc0.json" download="patefona-book-music-cc0.json"><code>book-music-cc0.json</code></a></dt><dd>CC0-1.0 metadata</dd></div>
      </dl>
    </section>
  </article>`;
}

/* ------------------------------------------------------------------ Interactive Controller */

export function bindStudioActions(root, { getLang, T }) {
  if (!root) return;
  let selectedIdx = currentStationSlotIndex();

  const updateWheel = (idx) => {
    selectedIdx = idx;
    const lang = getLang();
    const t = T();
    const liveIdx = currentStationSlotIndex();
    const svgWrap = root.querySelector("#studioWheelSvgWrap");
    const detailWrap = root.querySelector("#studioClockDetailWrap");
    if (svgWrap) svgWrap.innerHTML = renderClockwheelSvg(selectedIdx, liveIdx, t);
    if (detailWrap) detailWrap.innerHTML = renderClockDetailHtml(selectedIdx, lang, t);
    for (const btn of root.querySelectorAll("[data-cw-btn]")) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.cwBtn) === selectedIdx));
    }
  };

  const probeFeeds = async () => {
    const box = root.querySelector("#studioFeeds");
    if (!box) return;
    const t = T();
    const specs = [
      { key: "eu", label: t.studioFeedEu, url: "/nowplaying-eu.json", mounts: "/radio-eu.mp3 · /radio-eu-warm.mp3" },
      { key: "world", label: t.studioFeedWorld, url: "/nowplaying-world.json", mounts: "/radio-world.mp3 · /radio-world-warm.mp3" },
      { key: "kids", label: t.studioFeedKids, url: "/nowplaying-kids.json", mounts: "/radio-kids.mp3 · /radio-kids-warm.mp3" },
    ];
    const rows = await Promise.all(
      specs.map(async (sp) => {
        try {
          const r = await fetch(sp.url, { cache: "no-store" });
          if (!r.ok) throw new Error(String(r.status));
          const js = await r.json();
          return {
            ...sp,
            ok: true,
            title: String(js.title || js.ref || "—"),
            prog: String(js.p || "—"),
            hash: String(js.h || "").slice(0, 10),
          };
        } catch {
          return { ...sp, ok: false, title: t.studioFeedPreviewNote, prog: "—", hash: "" };
        }
      }),
    );

    box.innerHTML = `<dl class="cost-ledger studio-feed-list">
      ${rows
        .map(
          (r) => `<div>
          <dt><strong>${esc(r.label)}</strong> · <code>${esc(r.mounts)}</code><br><span class="meta">${esc(r.title)}</span></dt>
          <dd>${r.ok ? `<span class="studio-ok">${esc(t.studioFeedOnline)}</span>${r.hash ? ` · <code>#${esc(r.hash)}</code>` : ""}` : `<span class="meta">${esc(t.studioFeedStandby)}</span>`}</dd>
        </div>`,
        )
        .join("")}
      <div>
        <dt><strong>${esc(t.studioFeedTv)}</strong> · <code>tv.patefona.com/tv/live.m3u8</code></dt>
        <dd><code>640×480 · KVN-49</code></dd>
      </div>
    </dl>`;
  };

  const runReceiptVerify = async () => {
    const out = root.querySelector("#studioVerifyOut");
    const btn = root.querySelector("#studioVerifyBtn");
    const linkEl = root.querySelector("#studioReceiptJsonLink");
    if (!out || !btn) return;
    const t = T();
    btn.disabled = true;
    out.hidden = false;
    out.className = "studio-verify-out";
    out.textContent = t.studioVerifying;
    try {
      const [keysRes, latestRes] = await Promise.all([
        fetch("/.well-known/bernstein-keys.json", { cache: "no-store" }),
        fetch("/data/schedule/receipts/latest.json?probe=1", { cache: "no-store" }),
      ]);
      if (!keysRes.ok || !latestRes.ok || latestRes.status === 204) {
        out.className = "studio-verify-out is-info";
        out.textContent = t.studioVerifyUnavailable;
        return;
      }
      const [jwksDoc, latestDoc] = await Promise.all([keysRes.json(), latestRes.json()]);
      const links = resolveBroadcastReceiptLinks(latestDoc, "eu");
      if (!links.ok || !links.receiptFetchPath || !links.receiptFetchPath.startsWith("/data/schedule/receipts/")) {
        out.className = "studio-verify-out is-info";
        out.textContent = t.studioVerifyUnavailable;
        return;
      }
      if (linkEl && links.href) {
        linkEl.setAttribute("href", links.href);
        linkEl.hidden = false;
      }
      const recRes = await fetch(links.receiptFetchPath, { cache: "no-store" });
      if (!recRes.ok) {
        out.className = "studio-verify-out is-info";
        out.textContent = t.studioVerifyUnavailable;
        return;
      }
      const receiptDoc = await recRes.json();
      const res = await verifyRunReceiptPayload(receiptDoc, jwksDoc);
      if (res.ok) {
        out.className = "studio-verify-out is-success";
        out.innerHTML = `<strong>${esc(t.studioVerifyPass)}</strong><br><code>run_id=${esc(res.runId)} · kid=${esc(res.keyId)} · journal=${res.journalEvents} · spine=${res.spineEntries} · sha256=${esc(res.subjectSha256.slice(0, 16))}…</code>`;
      } else {
        out.className = "studio-verify-out is-error";
        out.textContent = `${t.studioVerifyFail}: ${res.reason}`;
      }
    } catch {
      out.className = "studio-verify-out is-info";
      out.textContent = t.studioVerifyUnavailable;
    } finally {
      btn.disabled = false;
    }
  };

  if (!root._studioBound) {
    root._studioBound = true;
    root.addEventListener("click", async (e) => {
      const slice = e.target.closest("[data-cw-idx]");
      if (slice) {
        updateWheel(Number(slice.dataset.cwIdx));
        return;
      }
      const cwBtn = e.target.closest("[data-cw-btn]");
      if (cwBtn) {
        updateWheel(Number(cwBtn.dataset.cwBtn));
        return;
      }
      if (e.target.closest("#studioRefreshFeeds")) {
        await probeFeeds();
        return;
      }
      if (e.target.closest("#studioVerifyBtn")) {
        await runReceiptVerify();
        return;
      }
      const copyBtn = e.target.closest("[data-copy-text]");
      if (copyBtn) {
        const text = copyBtn.dataset.copyText;
        const span = copyBtn.querySelector("span");
        const prev = span ? span.textContent : "";
        try { await navigator.clipboard.writeText(text); } catch {}
        if (span) {
          span.textContent = T().copiedUrl;
          setTimeout(() => { span.textContent = prev; }, 1600);
        }
      }
    });
  }

  probeFeeds();
}
