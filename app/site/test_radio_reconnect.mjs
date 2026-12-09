#!/usr/bin/env node
// Unit tests for resilient <audio> stall/EOF auto-reconnect in js/radio.js and Gate P-1 in js/pages.js.
import assert from "node:assert/strict";
import test from "node:test";

// Minimal browser globals for importing radio.js & pages.js in Node 22+
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", hardwareConcurrency: 8 },
  configurable: true,
});
globalThis.location = { href: "https://patefona.com/", hostname: "patefona.com", port: "", origin: "https://patefona.com" };
globalThis.window = new EventTarget();
globalThis.window.location = globalThis.location;
globalThis.window.matchMedia = () => ({ matches: false, addEventListener() {} });

class MockAudio extends EventTarget {
  constructor() {
    super();
    this._src = "";
    this.preload = "none";
    this.crossOrigin = null;
    this.paused = true;
    this.currentTime = 0;
    this.readyState = 4;
    this.volume = 1;
    this.attrs = new Map();
    this.playImpl = async () => {
      this.paused = false;
      this.dispatchEvent(new Event("playing"));
    };
  }
  set src(v) { this._src = String(v || ""); }
  get src() { return this._src; }
  setAttribute(k, v) { this.attrs.set(k, v); }
  getAttribute(k) { return k === "src" ? (this._src || null) : (this.attrs.get(k) ?? null); }
  removeAttribute(k) { if (k === "src") this._src = ""; else this.attrs.delete(k); }
  load() {}
  pause() { this.paused = true; }
  play() { return this.playImpl(); }
}

globalThis.Audio = MockAudio;
globalThis.HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };
globalThis.fetch = async () => ({ ok: true, json: async () => ({ title: "Test Track · Book", p: "shelf" }) });

const { Radio } = await import("./js/radio.js");
const { renderAboutHtml } = await import("./js/pages.js");
const { I18N } = await import("./js/i18n.js");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Override backoff delays in test for fast deterministic runs
Radio.RECONNECT_DELAYS_MS = [20, 30, 40];

await test("radio reconnect, watchdog, media policy and outreach copy", async () => {
// 1. EOF / error auto-reconnects on the SAME Audio element with ?_r= cache-bust
{
  const r = new Radio({ clean: "/radio.mp3", warm: "/radio-warm.mp3", status: null });
  r.lamp = "clean";
  const initialAudio = r.audio;
  await r.play();
  assert.equal(r.state, "playing");
  assert.equal(r.activeUrl, "/radio.mp3");

  // Simulate upstream playout EOF (`ended`)
  r.audio.paused = true;
  r.audio.dispatchEvent(new Event("ended"));
  assert.equal(r.state, "loading", "ended should transition to loading for auto-reconnect, not off");
  assert.equal(r.reconnectAttempts, 1);

  await wait(45);
  assert.equal(r.audio, initialAudio, "must reuse the same Audio element so MediaElementAudioSourceNode stays intact");
  assert.match(r.audio.src, /^\/radio\.mp3\?_r=\d+$/, "reconnect must append cache-bust query");
  assert.equal(r.activeUrl, "/radio.mp3", "activeUrl must remain canonical path");
  assert.equal(r.state, "playing", "stream should recover to playing automatically");
  assert.equal(r.reconnectAttempts, 0, "successful playing event resets reconnectAttempts");
  r.pause();
  assert.equal(r.state, "paused");
  assert.equal(r.intended, false);
}

// 2. 6s silent MP3 frames (currentTime advancing) do NOT trip watchdog; 8s frozen currentTime DOES reconnect
{
  const r = new Radio({ clean: "/radio-kids.mp3", warm: "/radio-kids-warm.mp3", status: null });
  await r.play();
  assert.equal(r.state, "playing");

  // Advance currentTime across 3 ticks (simulating 6s silent Kids liner tail)
  const baseNow = Date.now();
  const realNow = Date.now;
  let fakeNow = baseNow;
  Date.now = () => fakeNow;
  try {
    for (let s = 2; s <= 6; s += 2) {
      fakeNow = baseNow + s * 1000;
      r.audio.currentTime = s;
      r.checkWatchdog();
      assert.equal(r.reconnectAttempts, 0, `silent MP3 at t=${s}s advancing currentTime must not reconnect`);
      assert.equal(r.state, "playing");
    }

    // Now freeze currentTime for > 8s (wedged socket / stalled decoder without error event)
    fakeNow = baseNow + 15000;
    r.checkWatchdog();
    assert.equal(r.reconnectAttempts, 1, "frozen currentTime > 8s must schedule watchdog reconnect");
    assert.equal(r.state, "loading");
  } finally {
    Date.now = realNow;
  }
  await wait(45);
  assert.equal(r.state, "playing", "watchdog reconnect recovers playback");
  r.pause();
}

// 3. NotAllowedError (browser autoplay policy) immediately calls off() without retry loop
{
  const r = new Radio({ clean: "/radio.mp3", warm: "/radio-warm.mp3", status: null });
  r.audio.playImpl = async () => {
    const err = new Error("Autoplay blocked");
    err.name = "NotAllowedError";
    throw err;
  };
  await r.play();
  assert.equal(r.state, "off");
  assert.equal(r.intended, false);
  assert.equal(r.reconnectAttempts, 0);
}

// 4. Exhausting max reconnect attempts transitions cleanly to off()
{
  const r = new Radio({ clean: "/radio.mp3", warm: "/radio-warm.mp3", status: null });
  await r.play();
  r.audio.playImpl = async () => { throw new Error("Network down"); };
  r.audio.dispatchEvent(new Event("error"));
  await wait(160);
  assert.equal(r.state, "off", "after exhausting backoff attempts, Radio transitions to off()");
  assert.equal(r.intended, false);
}

// 4b. Dual-deck hot-standby swap (swapPlainElementUrl on iOS/AirPlay) & dropGraph() reset _lastCurrentTime so 8s watchdog never falsely fires
{
  const r = new Radio({ clean: "/radio.mp3", warm: "/radio-warm.mp3", status: null });
  r.lamp = "clean";
  await r.play();
  const baseNow = Date.now();
  const realNow = Date.now;
  let fakeNow = baseNow;
  Date.now = () => fakeNow;
  try {
    // Old element has played for 60s
    r.audio.currentTime = 60.0;
    fakeNow = baseNow + 60000;
    r.checkWatchdog();
    assert.equal(r._lastCurrentTime, 60.0);

    // Swap plain element to /radio-warm.mp3 (new element starts at currentTime = 0.0 -> 2.0 -> 10.0)
    r.swapPlainElementUrl("/radio-warm.mp3");
    assert.equal(r.activeUrl, "/radio-warm.mp3");
    assert.equal(r._lastCurrentTime, 0, "commit() must reset _lastCurrentTime to new element position");

    for (let step = 1; step <= 5; step++) {
      fakeNow = baseNow + 60000 + step * 2000;
      r.audio.currentTime = step * 2.0; // 2s..10s (< 60s old position!)
      r.checkWatchdog();
      assert.equal(r.reconnectAttempts, 0, `dual-deck swap must not trigger false watchdog reconnect at step=${step}`);
      assert.equal(r.state, "playing");
    }

    // Verify dropGraph() also resets _lastCurrentTime when graph was active
    r.src = {};
    r.dropGraph();
    assert.equal(r.reconnectAttempts, 0);
    assert.ok(r._lastCurrentTime <= 0.1, "dropGraph() must not retain stale high _lastCurrentTime");
  } finally {
    Date.now = realNow;
  }
  r.pause();
}

// 5. Outreach Gate P-1 (Verdict 167): zero future-advertising / cost-recovery clause in #about (RU & EN)
{
  const ruHtml = renderAboutHtml("ru", I18N.ru, {});
  const enHtml = renderAboutHtml("en", I18N.en, {});
  assert.ok(!ruHtml.includes("контекстная реклама"), "RU #about must not contain future contextual-ad clause");
  assert.ok(!ruHtml.includes("спонсорские рубрики"), "RU #about must not contain sponsored programmes clause");
  assert.ok(!ruHtml.includes("расходы окупать"), "RU #about must not contain cost-recovery clause");
  assert.ok(!enHtml.includes("contextual ads"), "EN #about must not contain future contextual-ad clause");
  assert.ok(!enHtml.includes("sponsored programmes"), "EN #about must not contain sponsored programmes clause");
  assert.ok(!enHtml.includes("earn back what the station costs"), "EN #about must not contain cost-recovery clause");
  assert.ok(!ruHtml.includes("{/*"), "RU #about must not leak literal JSX comment braces");
  assert.ok(!enHtml.includes("{/*"), "EN #about must not leak literal JSX comment braces");
}

});

// 6. The manifest is source controlled; the 34 compiled MP4s are hosted artifacts.
// Always validate the manifest. Check every binary when any are present, or when
// PATEFONA_REQUIRE_HOSTED_MEDIA=1 is set by an artifact/release verification job.
{
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const idents = JSON.parse(fs.readFileSync(path.join(here, "data/idents.json"), "utf-8"));
  assert.equal(idents.count, 17, "idents.json must list all 17 compiled Flow spots");
  assert.equal(idents.spots.length, 17);
  const videos = [];
  for (const s of idents.spots) {
    for (const lg of ["ru", "en"]) {
      const rel = s.video[lg];
      assert.match(rel, /^idents\/[a-z0-9_-]+\.mp4$/, `bad video path for ${s.id} (${lg})`);
      videos.push(rel);
    }
  }
  assert.equal(new Set(videos).size, 34, "every language track must have its own media path");
  const haveMedia = videos.some((rel) => fs.existsSync(path.join(here, rel)));
  await test("all compiled web ident binaries are present and nonempty", {
    skip: !haveMedia && process.env.PATEFONA_REQUIRE_HOSTED_MEDIA !== "1"
      ? "Hosted MP4s are omitted from source checkouts; set PATEFONA_REQUIRE_HOSTED_MEDIA=1 in artifact verification"
      : false,
  }, () => {
    for (const rel of videos) {
      const full = path.join(here, rel);
      assert.ok(fs.existsSync(full) && fs.statSync(full).isFile() && fs.statSync(full).size > 50000, `missing or empty web ident ${rel}`);
    }
  });
}

console.log("✅ test_radio_reconnect PASSED: EOF/error reconnect, 6s silent tail immunity, 8s freeze watchdog, NotAllowedError fast-off, max-retry off, Gate P-1, and 17x2 ident manifest paths verified.");
