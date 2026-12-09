#!/usr/bin/env node
// Regression lock for Safari WebKit bugs (`node app/site/test_safari_fixes.mjs`):
//   1. `isSafari` detects macOS Desktop Safari & iOS Safari while excluding Chrome/Firefox/Edge/Brave/Android.
//   2. On Safari (`isSafari === true`), `Radio` skips `createMediaElementSource` (`mayGraph() === false`)
//      so CoreMedia `<audio>` volume (`0%..100%`) and `muted` (`0%`) update directly instead of staying locked at `1.0`.
//   3. On Safari (`isSafari === true`), `TvHls` skips `createMediaElementSource` and updates `<video>` volume & `muted` directly.
//   4. `slider()` supports instant click-to-seek and 1:1 horizontal drag on `.slider__track` (plus rotary knob fallback).
//   5. `app.js` & `style.css` lock `#yt` / `.player` out of non-`tv` channels (`isYtChannelActive()`, `silenceYt()`,
//      no `showVideo()` on `YT.PlayerState.CUED` `e.data === 5`, and `.set:not([data-channel="tv"]) .player` hidden).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Simulate macOS Desktop Safari environment BEFORE importing prefs.js / radio.js / tv-hls.js
globalThis.window = {
  location: { search: "", hash: "", pathname: "/", hostname: "patefona.com", origin: "https://patefona.com" },
  matchMedia: () => ({ matches: false }),
  addEventListener: () => {},
  WebKitPlaybackTargetAvailabilityEvent: function () {},
  AudioContext: class {
    constructor() { throw new Error("Safari live stream must NOT construct AudioContext / MediaElementAudioSourceNode!"); }
  },
};
globalThis.location = globalThis.window.location;
Object.defineProperty(globalThis, "navigator", {
  value: {
    platform: "MacIntel",
    maxTouchPoints: 0,
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
    hardwareConcurrency: 8,
  },
  configurable: true,
});
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

class MockAudio {
  constructor() {
    this.preload = "none";
    this.crossOrigin = null;
    this.src = "";
    this.volume = 1;
    this.muted = false;
    this.paused = true;
    this.currentTime = 0;
    this._listeners = new Map();
    this._attrs = new Map();
  }
  setAttribute(k, v) { this._attrs.set(k, String(v)); }
  getAttribute(k) { return this.src && k === "src" ? this.src : (this._attrs.get(k) ?? null); }
  removeAttribute(k) { if (k === "src") this.src = ""; this._attrs.delete(k); }
  addEventListener(ev, fn) {
    const arr = this._listeners.get(ev) || [];
    arr.push(fn);
    this._listeners.set(ev, arr);
  }
  load() {}
  pause() { this.paused = true; }
  async play() { this.paused = false; }
}
globalThis.Audio = MockAudio;

globalThis.document = {
  documentElement: { dataset: { skin: "tr1948", device: "desktop" } },
  createElement(tag) {
    if (tag === "video") {
      const v = new MockAudio();
      v.hidden = true;
      v.playsInline = false;
      v.canPlayType = (mime) => (mime === "application/vnd.apple.mpegurl" ? "maybe" : "");
      return v;
    }
    return { setAttribute() {}, classList: { add() {}, remove() {} }, addEventListener() {} };
  },
};

const { isIOS, isSafari } = await import(path.join(HERE, "js/prefs.js"));
const { Radio } = await import(path.join(HERE, "js/radio.js"));
const { TvHls } = await import(path.join(HERE, "js/tv-hls.js"));
const { slider } = await import(path.join(HERE, "js/controls.js"));

// 1. Desktop macOS Safari detection
{
  assert.equal(isIOS, false, "macOS Desktop Safari must have isIOS === false");
  assert.equal(isSafari, true, "macOS Desktop Safari must have isSafari === true");
  console.log("PASS 1: isSafari detects macOS Desktop Safari accurately");
}

// 2. Radio volume on macOS Safari updates <audio>.volume & <audio>.muted directly (never locked at 1.0)
{
  const r = new Radio({ clean: "/radio.mp3", warm: "/radio-warm.mp3", demo: false, lang: "ru" });
  assert.equal(r.mayGraph(), false, "Safari live stream must keep mayGraph() === false");
  r.setVolume(0.19);
  await r.play();
  assert.equal(r.nodes, null, "Safari must not attach MediaElementAudioSourceNode");
  assert.equal(r.audio.src, "/radio-warm.mp3", "Safari warm lamp uses server-side /radio-warm.mp3");
  assert.equal(r.audio.volume, 0.19, "Audio element must start at 19% volume");
  assert.equal(r.audio.muted, false);

  r.setVolume(0);
  assert.equal(r.audio.volume, 0, "Dragging slider to 0% on Safari must set audio.volume = 0");
  assert.equal(r.audio.muted, true, "Dragging slider to 0% on Safari must mute audio element");

  r.setVolume(0.35);
  assert.equal(r.audio.volume, 0.35);
  assert.equal(r.audio.muted, false);

  // Safari DSP guards: AM 1926 & Background Mode reject when mayGraph() === false
  assert.equal(r.setLamp("am"), false, "Safari live stream must reject AM 1926 DSP mode");
  assert.equal(r.lamp, "warm", "Rejected AM 1926 must leave lamp unchanged");
  assert.equal(r.setBgMode("room"), false, "Safari live stream must reject Background Mode DSP");
  assert.equal(r.bgMode, "off", "Rejected Background Mode must stay off");
  assert.equal(r.setLamp("clean"), true, "Safari live stream still allows server-side Clean <-> Valve swap");
  assert.equal(r.setLamp("warm"), true);

  r.off();
  console.log("PASS 2: Radio volume, mute & Safari DSP UI guards (AM 1926 / Background Mode) verified");
}

// 3. TvHls volume on macOS Safari updates <video>.volume & <video>.muted directly
{
  const host = { append() {}, addEventListener() {} };
  const hls = new TvHls({ m3u8: "https://tv.patefona.com/tv/live.m3u8", nowUrl: "" });
  hls.setVolume(0.19);
  await hls.play(host);
  assert.equal(hls.outGain, null, "Safari native HLS must not attach MediaElementAudioSourceNode");
  assert.equal(hls.video.volume, 0.19);
  assert.equal(hls.video.muted, false);

  hls.setVolume(0);
  assert.equal(hls.video.volume, 0);
  assert.equal(hls.video.muted, true);

  hls.setVolume(0.6);
  assert.equal(hls.video.volume, 0.6);
  assert.equal(hls.video.muted, false);
  hls.pause();
  console.log("PASS 3: TvHls native HLS volume & mute work 0%..100% on macOS Safari");
}

// 4. slider() instant click-to-seek & 1:1 horizontal drag on .slider__track
{
  const listeners = new Map();
  const trackNode = {
    getBoundingClientRect: () => ({ left: 100, width: 200 }),
    contains: (t) => t === trackNode,
  };
  const mockSliderEl = {
    tabIndex: 0,
    hasAttribute: () => false,
    setAttribute: () => {},
    querySelector: (sel) => (sel === ".slider__track" ? trackNode : null),
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    classList: { add() {}, remove() {} },
  };
  let observed = 80;
  const ctl = slider(mockSliderEl, {
    value: 80,
    text: (v) => `${Math.round(v)}%`,
    render: () => {},
    onInput: (v) => { observed = v; },
  });

  // Single click at 25% of track (x = 100 + 50 = 150) without pointermove!
  let prevented = false;
  listeners.get("pointerdown")({
    button: 0,
    pointerId: 1,
    clientX: 150,
    clientY: 20,
    target: trackNode,
    preventDefault: () => { prevented = true; },
  });
  listeners.get("pointerup")({ pointerId: 1 });
  assert.equal(prevented, true, "pointerdown must preventDefault() to stop Safari text-selection drag");
  assert.equal(Math.round(ctl.get()), 25, "Single click on .slider__track must jump directly to 25%");
  assert.equal(Math.round(observed), 25);

  // Drag all the way left past 0% (x = 80 < 100)
  listeners.get("pointerdown")({ button: 0, pointerId: 2, clientX: 150, clientY: 20, target: trackNode, preventDefault() {} });
  listeners.get("pointermove")({ pointerId: 2, clientX: 80, clientY: 20 });
  listeners.get("pointerup")({ pointerId: 2 });
  assert.equal(ctl.get(), 0, "Dragging left to track start must hit exact 0%");
  console.log("PASS 4: slider() click-to-seek and 1:1 track drag verified");
}

// 5. Static verification of YouTube channel isolation in app.js & style.css
{
  const appSrc = fs.readFileSync(path.join(HERE, "app.js"), "utf-8");
  const cssSrc = fs.readFileSync(path.join(HERE, "style.css"), "utf-8");
  assert.ok(appSrc.includes("if (!isYtChannelActive())"), "onYtState / onYtError must guard with isYtChannelActive()");
  assert.ok(!/if\s*\(\s*e\.data\s*===\s*1\s*\|\|\s*e\.data\s*===\s*5\s*\)/.test(appSrc), "onYtState must NOT call showVideo() on CUED (e.data === 5)");
  assert.ok(appSrc.includes("syncDspCapabilities"), "app.js must silently hide unsupported DSP controls via syncDspCapabilities()");
  assert.ok(appSrc.includes("!radio.mayGraph()"), "app.js must clamp/hide DSP UI state when !radio.mayGraph()");
  assert.ok(!/bgHintTv|bgNoSafari|amNoSafari|bgNoAirplay|amNoAirplay/.test(appSrc), "app.js must emit zero apology DSP hint strings");
  assert.ok(cssSrc.includes('.set:not([data-channel="tv"]) .player'), "style.css must hide .player whenever data-channel !== tv");
  assert.ok(cssSrc.includes("-webkit-user-select: none"), "style.css must disable Safari text selection on .ctl--volume");
  console.log("PASS 5: YouTube channel isolation, Safari DSP UI annotations & CSS layering verified");
}

// 6. P04: the served entry must mirror app.js; TV projector uses the radio element;
//    queue playback adopts the TV channel's own volume.
{
  const appSrc = fs.readFileSync(path.join(HERE, "app.js"), "utf-8");
  const indexSrc = fs.readFileSync(path.join(HERE, "index.html"), "utf-8");
  const servedName = indexSrc.match(/<script type="module" src="(app-[^"]+\.js)"/)?.[1];
  assert.ok(servedName, "index.html must select the served app module");
  const servedSrc = fs.readFileSync(path.join(HERE, servedName), "utf-8");
  assert.equal(servedSrc, appSrc, "the app module selected by index.html must mirror app.js");

  assert.ok(!appSrc.includes("{ emit: false }"), "P04 volume adoption must not pass redundant { emit: false }");
  const applyBody = appSrc.match(/function applyChannelVolume\(v\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.ok(applyBody, "applyChannelVolume(v) must exist without a TDZ-prone default argument");
  assert.ok(applyBody.includes('if (isAudioChannel(ch) || ch === "tv") radio.setVolume(level);'),
    "TV projector fallback plays the radio element, so applyChannelVolume must set radio volume for ch === \"tv\"");
  assert.ok(applyBody.includes('else if (ch === "tv1948") tvHls.setVolume(level);'),
    "tvHls volume must stay exclusive to tv1948");
  assert.ok(applyBody.includes("if (!Number.isFinite(pct)) return;"),
    "applyChannelVolume must ignore non-finite volume values");

  assert.ok(/function adoptChannelVolume\(ch\)\s*\{/.test(appSrc),
    "adoptChannelVolume(ch) must be extracted for setChannel and playQueue");
  const queueBody = appSrc.match(/function playQueue\([\s\S]*?\n\}/)?.[0] || "";
  const adoptAt = queueBody.indexOf('adoptChannelVolume("tv")');
  const startAt = queueBody.indexOf("playQueueAt(start)");
  assert.ok(adoptAt > 0 && startAt > adoptAt,
    "playQueue must adopt the TV volume before playQueueAt(start)");
  console.log("PASS 6: served app parity, projector radio volume & queue volume adoption verified");
}

// 7. P04: channel-specific surfaces must include every bitmap referenced by app.js.
{
  const appSrc = fs.readFileSync(path.join(HERE, "app.js"), "utf-8");
  const assets = [
    "corner-bug-empty-v-e04a42f3b147.png",
    "corner-bug-empty-v-1948-b8ad4b24b680.png",
    "corner-bug-radio-1c4b4f60827f.png",
    "corner-bug-music-box-0-plus-0842ed28b86b.png",
    "channel-plate-empty-v-363b3895e4a1.png",
  ];
  for (const name of assets) {
    assert.ok(appSrc.includes(name), `app.js must reference ${name}`);
    const asset = path.join(HERE, "img", name);
    assert.ok(fs.existsSync(asset) && fs.statSync(asset).size > 0, `missing channel surface asset: ${name}`);
  }
  const indexSrc = fs.readFileSync(path.join(HERE, "index.html"), "utf-8");
  const servedCssName = indexSrc.match(/<link rel="stylesheet" href="(style-channel-graphics-[a-f0-9]+\.css)">/)?.[1];
  assert.ok(servedCssName, "index.html must load a content-addressed channel graphics stylesheet");
  const servedCssPath = path.join(HERE, servedCssName);
  assert.ok(fs.existsSync(servedCssPath), `missing served channel graphics stylesheet: ${servedCssName}`);
  const cssSrc = fs.readFileSync(servedCssPath, "utf-8");
  assert.ok(cssSrc.includes(".channel-bug {"), "channel bug needs an overlay rule");
  assert.ok(cssSrc.includes(".channel-bug img {"), "channel bug bitmap must fit the tube");
  assert.ok(cssSrc.includes(".empty-v-plate img {"), "EMPTY-V plate needs a responsive width rule");
  console.log("PASS 7: Radio, EMPTY-V and EMPTY-V:1948 surface assets verified");
}
