// The radio: our own Icecast MP3 (public domain and free licences only) implementing the Block A ↔ Block B Hybrid Contract:
//   · Desktop / Android / whenever Web Audio is active: pulls ONE single clean stream (/radio.mp3) and crossfades
//     three parallel Web Audio tone branches in-graph (0.000 ms skew, 0 extra HTTP sockets, continuous AnalyserNode):
//       1. Clean: unity bypass
//       2. Valve (adult medium / Kids original): drive -> WaveShaper tanh(x+0.05) 4x -> HP 18 Hz -> inverse drive ->
//          warmth peak and treble roll-off matching the corresponding stream profile.
//       3. AM 1926: 300–3000 Hz 24 dB/oct + biased diode detector + gated hiss & sparse broadcast crackle
//   · iOS plain <audio> (when lamp !== "am" & bgMode === "off") and active AirPlay: Dual-Deck Hot-Standby swap
//     between /radio.mp3 and /radio-warm.mp3 waiting for `playing` before swapping (0 ms dead silence);
//   · 6-stage Sony-style «Background Mode» psychoacoustic chain (Off / My Room / Living Room / Cafe) downstream;
//   · Regional now-playing: prefers /nowplaying.json (routed by CF-IPCountry: eu | world) with fallback to /status-json.xsl.

import { isIOS, isSafari, canAirPlay, lowPerf } from "./prefs.js?v=2026-12-04d";
import { BackgroundModeGraph, BG_MODES } from "./background-eq.js?v=2026-12-04d";

function cleanTrackRec(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/\.(?:ogg|oga|flac|mp3|wav|m4a|opus)$/i, "");
  s = s.replace(/^(?:IMSLP\d+[-_])?(?:PMLP\d+[-_])(?:S\d+[-_])?(?:\d+[-_])?/i, "");
  s = s.replace(/^IMSLP\d+[-_](?:\d+[-_])?/i, "");
  if (s.includes("_") && !s.includes(" ")) s = s.replace(/_+/g, " ");
  return s.replace(/\s+-\s+/, " — ").replace(/\s{2,}/g, " ").trim();
}

// The first ICY field identifies the recording; later fields may change independently.
const trackTitle = (title) => String(title || "").split(" · ", 1)[0].trim();

export function parseRadioTitle(title, lang = "ru") {
  const parts = String(title || "")
    .split(" · ")
    .map((s) => s.replace(/\s*\n+\s*/g, ", ").trim())
    .filter(Boolean);
  const out = { rec: "", book: "", label: "", licence: "", artist: "" };
  if (!parts.length) return out;
  out.rec = cleanTrackRec(parts.shift());
  const li = parts.findIndex((p) => /^(CC|PD|Public domain|CC0)/i.test(p));
  if (li >= 0) {
    const [lic, ...who] = parts.splice(li, 1)[0].split(":");
    out.licence = lic.trim();
    out.artist = who.join(":").replace(/^\s*(Played|Performed) by\s*/i, "").trim();
  }
  if (parts[0]) out.book = cleanTrackRec(parts[0]);
  if (parts[1]) { const [ru, en] = parts[1].split(" / "); out.label = (lang === "en" && en ? en : ru).trim(); }
  return out;
}

function streamPath(url) {
  try { return new URL(url, location.href).pathname; }
  catch { return ""; }
}

function icecastNow(js, streamUrl, scope) {
  let mount = streamPath(streamUrl);
  const regionalAlias = /^\/radio(-warm)?\.mp3$/.exec(mount);
  if (regionalAlias) {
    // The edge routes these aliases to a clean or warm mount in the listening region.
    if (scope !== "world" && scope !== "eu") return { live: null, title: "" };
    mount = `/radio-${scope}${regionalAlias[1] || ""}.mp3`;
  }
  if (!mount) return { live: null, title: "" };
  const src = js?.icestats?.source;
  if (!src) return { live: false, title: "" };
  const list = Array.isArray(src) ? src : [src];
  const matches = list.filter((row) => row?.listenurl && streamPath(row.listenurl) === mount);
  if (matches.length !== 1) return { live: matches.length ? null : false, title: "" };
  const [m] = matches;
  return { live: true, title: String(m.title || m.yp_currently_playing || "").trim() };
}

function detectorCurve(k, bias, n = 2048) {
  const c = new Float32Array(n), off = Math.tanh(k * bias);
  let max = 0;
  for (let i = 0; i < n; i++) { const x = (i * 2) / (n - 1) - 1; c[i] = Math.tanh(k * (x + bias)) - off; max = Math.max(max, Math.abs(c[i])); }
  for (let i = 0; i < n; i++) c[i] /= max;
  return { curve: c, slope: (k * (1 - Math.tanh(k * bias) ** 2)) / max };
}

// Exact playout.py warm_filter asymmetric triode transfer: y = tanh(x + 0.05) - tanh(0.05)
function valveCurve(n = 4096) {
  const c = new Float32Array(n), dc = Math.tanh(0.05);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(x + 0.05) - dc;
  }
  return c;
}

const dbToLin = (db) => 10 ** (db / 20);

const noise = new WeakMap();
function hissNode(ctx, f = 2200) {
  let buf = noise.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    noise.set(ctx, buf);
  }
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = f; bp.Q.value = 0.6;
  src.connect(bp); src.start(0, Math.random() * 2);
  return bp;
}

function crackleBuffer(ctx, seconds) {
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds), buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * 0.004;
  for (let j = 0, n = Math.floor(seconds * 2.6); j < n; j++) {
    const at = Math.floor(Math.random() * len), amp = (0.15 + Math.random() * 0.55) * (Math.random() < 0.5 ? -1 : 1);
    const l = Math.floor(sr * (0.0006 + Math.random() * 0.003));
    for (let i = 0; i < l && at + i < len; i++) ch[at + i] += amp * Math.exp(-i / (l / 4)) * (Math.random() * 0.6 + 0.4);
  }
  return buf;
}

function demoSynth(ctx, dest) {
  const tune = [76, 79, 84, 83, 79, 76, 74, 77, 81, 79, 77, 74, 72, 76, 79, 77, 76, 74, 76, 72, 67, 71, 74, 72];
  const bass = [48, 43, 45, 43, 41, 43, 48, 43];
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  let timer = 0, next = 0, step = 0;
  const beat = 0.42;
  const note = (f, t, dur, vol, type = "triangle", pan = 0) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    if (ctx.createStereoPanner && pan) {
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      o.connect(g); g.connect(p); p.connect(dest);
    } else {
      o.connect(g); g.connect(dest);
    }
    o.start(t); o.stop(t + dur + 0.05);
  };
  const tick = () => {
    while (next < ctx.currentTime + 0.3) {
      note(hz(tune[step % tune.length]), next, 0.9, 0.22, "triangle", 0.25 * Math.sin(step * 0.7));
      if (step % 3 === 0) note(hz(bass[(step / 3) % bass.length | 0]), next, 1.2, 0.18, "sine", -0.2);
      else note(hz(bass[(step / 3) % bass.length | 0] + 12), next, 0.4, 0.06, "sine", 0.2);
      next += beat; step++;
    }
  };
  return {
    start() { if (timer) return; next = ctx.currentTime + 0.05; tick(); timer = setInterval(tick, 100); },
    stop() { clearInterval(timer); timer = 0; },
  };
}

export class Radio extends EventTarget {
  static RECONNECT_DELAYS_MS = [600, 1500, 3000, 6000, 10000, 15000];

  constructor({ clean, warm, am, status, nowUrl, nowplaying = "/nowplaying.json", demo = false, lang = "ru" }) {
    super();
    this.urls = { clean, warm, am };
    this.amFallback = false;
    this.nowplayingUrl = nowUrl || nowplaying || "/nowplaying.json";
    this.statusUrl = status || null;
    this.demo = demo;
    this.lang = lang;
    this.state = "idle"; // idle | loading | playing | paused | off
    this.intended = false;
    this.switching = false;
    this.lamp = "warm";
    this.bgMode = "off";
    this.volume = 0.8;
    this.title = "";
    this.program = null;
    this.ref = null;
    this.hash = null;
    this.scope = null; // "eu" | "world" when reported by /nowplaying.json
    this.fails = 0;
    this.pollSeq = 0;
    this._stallTimes = [];
    this.lastErrorCode = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = 0;
    this.watchdogTimer = 0;
    this._lastProgressAt = 0;
    this._lastCurrentTime = -1;
    this.airplay = { available: false, active: false };
    this.ctx = null; this.nodes = null; this.synth = null; this.timer = 0;
    this.switchSeq = 0;
    this.standby = null;
    this.activeUrl = "";
    this.audio = this.makeAudio(true);
    this.src = null;
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this._onOnline = () => {
        if (this.intended && !this.demo && (this.reconnectTimer || this.state === "loading")) {
          this.reconnectAttempts = 0;
          this.scheduleReconnect("online", 150);
        }
      };
      window.addEventListener("online", this._onOnline);
    }
  }

  get analyser() { return this.nodes?.analyser || null; }
  get meta() { return parseRadioTitle(this.title, this.lang); }
  get busy() { return this.state === "playing" || this.state === "loading"; }
  get usesOriginalValve() { return this.nowplayingUrl.split(/[?#]/, 1)[0].endsWith("/nowplaying-kids.json"); }
  emit() { this.dispatchEvent(new Event("change")); }

  _noteStall() {
    const now = Date.now(), cutoff = now - 300000;
    this._stallTimes = this._stallTimes.filter((t) => t >= cutoff);
    this._stallTimes.push(now);
  }

  diagnostics() {
    const a = this.audio;
    const cutoff = Date.now() - 300000;
    this._stallTimes = this._stallTimes.filter((t) => t >= cutoff);
    let bufferedSec = 0;
    try {
      if (a && a.buffered && a.buffered.length > 0) {
        const end = a.buffered.end(a.buffered.length - 1);
        bufferedSec = Math.max(0, +(end - (a.currentTime || 0)).toFixed(2));
      }
    } catch {}
    return {
      ready_state: a ? a.readyState : (this.demo && this.state === "playing" ? 4 : 0),
      buffered_sec: bufferedSec,
      stalls_5m: this._stallTimes.length,
      last_error_code: this.lastErrorCode,
      reconnect_attempts: this.reconnectAttempts,
    };
  }

  streamUrlWithBust(baseUrl, bust = false) {
    if (!bust || !baseUrl) return baseUrl;
    const sep = baseUrl.includes("?") ? "&" : "?";
    return `${baseUrl}${sep}_r=${Date.now()}`;
  }

  startWatchdog() {
    if (this.watchdogTimer || this.demo) return;
    const now = Date.now();
    this._lastProgressAt = now;
    this._lastCurrentTime = Number.isFinite(this.audio?.currentTime) ? this.audio.currentTime : -1;
    this.watchdogTimer = setInterval(() => this.checkWatchdog(), 2000);
  }

  stopWatchdog() {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = 0;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
    }
  }

  checkWatchdog() {
    if (!this.intended || this.demo) {
      this.stopWatchdog();
      return;
    }
    const now = Date.now();
    if (this.switching || this.reconnectTimer) {
      this._lastProgressAt = now;
      return;
    }
    const a = this.audio;
    const ct = Number.isFinite(a?.currentTime) ? a.currentTime : 0;
    if (a && !a.paused && a.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
        && ct > Math.max(0, this._lastCurrentTime) + 0.05) {
      this._lastCurrentTime = ct;
      this._lastProgressAt = now;
      this.reconnectAttempts = 0;
      if (this.state === "loading") {
        this.state = "playing";
        this.route();
        this.session();
        this.emit();
      }
      return;
    }
    // Silent MP3 frames (e.g. 6s Kids jingle tail) still advance currentTime continuously at 1.0s/s;
    // only an HTTP EOF, dead socket, or wedged decoder freezes currentTime.
    const stallLimitMs = this.state === "loading" ? 10000 : 8000;
    if (now - this._lastProgressAt >= stallLimitMs) {
      this._noteStall();
      this.scheduleReconnect("watchdog");
    }
  }

  scheduleReconnect(reason = "error", customDelayMs = null) {
    if (!this.intended || this.demo || this.switching) return;
    if (this.lamp === "am" && this.usesNativeAm()) {
      this.lamp = "clean";
      this.amFallback = true;
      this.restartForAmChange();
      return;
    }
    if (this.reconnectTimer && customDelayMs === null) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    const delays = Radio.RECONNECT_DELAYS_MS;
    if (this.reconnectAttempts >= delays.length) {
      this.off();
      return;
    }
    const delay = customDelayMs !== null
      ? customDelayMs
      : delays[Math.min(this.reconnectAttempts, delays.length - 1)];
    this.reconnectAttempts++;
    if (this.state !== "loading") {
      this.state = "loading";
      this.emit();
    }
    const seq = ++this.switchSeq;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = 0;
      if (seq !== this.switchSeq || !this.intended || this.demo) return;
      this.reconnectNow(seq);
    }, delay);
  }

  restartForAmChange() {
    const seq = ++this.switchSeq;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    this.abortStandby();
    this.reconnectAttempts = 0;
    this.state = "loading";
    this.emit();
    this.reconnectNow(seq, false);
  }

  async reconnectNow(seq, bust = true) {
    if (!this.intended || this.demo || seq !== this.switchSeq) return;
    this.abortStandby();
    const target = this.streamFor(this.lamp);
    if (!target) {
      this.off();
      return;
    }
    this.activeUrl = target;
    this.route();
    this._lastCurrentTime = -1;
    this._lastProgressAt = Date.now();
    try { await this.ctx?.resume?.(); } catch {}
    if (!this.intended || seq !== this.switchSeq) return;
    try { this.audio.pause(); } catch {}
    this.audio.src = this.streamUrlWithBust(target, bust);
    try { this.audio.load(); } catch {}
    try {
      await this.audio.play();
    } catch (err) {
      if (seq !== this.switchSeq || !this.intended) return;
      if (err?.name === "NotAllowedError") this.off();
      else if (err?.name !== "AbortError") this.scheduleReconnect("play-reject");
    }
  }

  stationBrand() { return this.lang === "en" ? "Patefona" : "\u041F\u0430\u0442\u0435\u0444\u043E\u043D\u0430"; }

  makeAudio(primary = true) {
    const a = new Audio();
    a.preload = "none";
    a.crossOrigin = "anonymous";
    a.volume = Math.max(0, Math.min(1, Number(this.volume) || 0));
    a.muted = a.volume === 0;
    a.setAttribute("x-webkit-airplay", "allow");
    if (primary) this.bindPrimaryEvents(a);
    return a;
  }

  bindPrimaryEvents(a) {
    if (a._pfBound) return;
    a._pfBound = true;
    a.addEventListener("playing", () => {
      if (a !== this.audio || a.paused || a.readyState < 2) return;
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
      this.reconnectAttempts = 0;
      this._lastProgressAt = Date.now();
      this._lastCurrentTime = Number.isFinite(a.currentTime) ? a.currentTime : 0;
      this.state = "playing";
      this.fails = 0;
      this.startWatchdog();
      this.route();
      this.poll();
      this.session();
      this.emit();
    });
    a.addEventListener("waiting", () => {
      if (a !== this.audio) return;
      if (this.state === "playing" && !this.switching) {
        this._noteStall();
        this.state = "loading";
        this.emit();
      }
    });
    a.addEventListener("stalled", () => {
      if (a !== this.audio || !this.intended || this.switching) return;
      this._noteStall();
      if (Date.now() - this._lastProgressAt >= 4000 || a.paused) {
        this.scheduleReconnect("stalled");
      }
    });
    for (const ev of ["error", "ended"]) {
      a.addEventListener(ev, () => {
        if (a !== this.audio) return;
        if (ev === "error" && a.error?.code) this.lastErrorCode = a.error.code;
        if (!a.getAttribute("src")) return;
        if (this.intended && !this.demo && !this.switching) {
          this._noteStall();
          this.scheduleReconnect(ev);
        } else {
          this.off();
        }
      });
    }
    if (canAirPlay) {
      a.addEventListener("webkitplaybacktargetavailabilitychanged", (e) => {
        if (a !== this.audio) return;
        this.airplay.available = e.availability === "available";
        this.emit();
      });
      a.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", () => {
        if (a !== this.audio) return;
        this.airplay.active = !!a.webkitCurrentPlaybackTargetIsWireless;
        if (this.airplay.active) {
          if (this.bgMode !== "off") this.bgMode = "off";
        }
        this.emit();
      });
    }
  }

  // Safari WebKit (macOS & iOS) routes live streaming HTTP Icecast <audio> through CoreMedia directly,
  // bypassing MediaElementAudioSourceNode (outputs 0s into Web Audio while locking <audio> at volume=1).
  // Keep Safari on native <audio> + server-side /radio-warm.mp3 dual-deck hot-standby so volume & AirPlay work 100%.
  mayGraph() {
    return typeof (window.AudioContext || window.webkitAudioContext) === "function"
      && !this.airplay.active && (this.demo || !isSafari);
  }

  ensureGraph() {
    if (this.nodes || !this.mayGraph()) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx ||= new AC());
    const gain = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const biquad = (type, f, q = 0.707, gDb = 0) => {
      const n = ctx.createBiquadFilter();
      n.type = type; n.frequency.value = f; n.Q.value = q; n.gain.value = gDb;
      return n;
    };
    const chain = (...ns) => { for (let i = 0; i < ns.length - 1; i++) ns[i].connect(ns[i + 1]); return ns.at(-1); };

    const input = gain(1);
    const cleanGain = gain(this.lamp === "clean" ? 1 : 0);
    const valveGain = gain(this.lamp === "warm" && !this.usesOriginalValve ? 1 : 0);
    const originalValveGain = gain(this.lamp === "warm" && this.usesOriginalValve ? 1 : 0);
    const amGain = gain(this.lamp === "am" ? 1 : 0);
    const toneMix = gain(1);

    // Branch 1: Clean (unity bypass)
    input.connect(cleanGain);
    cleanGain.connect(toneMix);

    // Branch 2: Valve. Its two profiles follow the matching playout.py Warm filters.
    function valveOutput({ drive, warmthHz, warmthDb, shelfHz, shelfDb, lowpassHz }) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = valveCurve();
      shaper.oversample = lowPerf() ? "2x" : "4x";
      return chain(input, gain(dbToLin(drive)), shaper, biquad("highpass", 18), gain(dbToLin(-drive)),
        biquad("peaking", warmthHz, 0.8, warmthDb), biquad("highshelf", shelfHz, 0.707, shelfDb),
        biquad("lowpass", lowpassHz, 0.707));
    }
    const originalValve = valveOutput({
      drive: 4, warmthHz: 180, warmthDb: 1.5, shelfHz: 6500, shelfDb: -3, lowpassHz: 12000,
    });
    const mediumValve = valveOutput({
      drive: 6, warmthHz: 220, warmthDb: 2.8, shelfHz: 3200, shelfDb: -4.5, lowpassHz: 9000,
    });
    chain(originalValve, originalValveGain, toneMix);
    chain(mediumValve, valveGain, toneMix);

    // Branch 3: AM 1926 (valve-warmed input -> 300–3000 Hz 24 dB/oct + biased diode detector + gated hiss/crackle)
    const am = detectorCurve(1.4, 0.08);
    const amShaper = ctx.createWaveShaper(); amShaper.curve = am.curve; amShaper.oversample = "2x";
    const hp = biquad("highpass", 300);
    originalValve.connect(hp);
    const amPad = gain(this.usesOriginalValve ? 1 : dbToLin(-2.6));
    chain(hp, biquad("highpass", 300), biquad("lowpass", 3000), biquad("lowpass", 3000), gain(1.6), amShaper, gain(1.25 / (1.6 * am.slope)), amPad, amGain, toneMix);

    const hissGain = gain(0);
    chain(hissNode(ctx), hissGain, hp);
    const crack = ctx.createBufferSource(); crack.buffer = crackleBuffer(ctx, 9); crack.loop = true; crack.start();
    const crackGain = gain(0);
    chain(crack, crackGain, hp);

    // Downstream 6-stage Sony-style Background Mode DSP (Off / My Room / Living Room / Cafe)
    const bg = new BackgroundModeGraph(ctx, { lowPerf: lowPerf() });
    toneMix.connect(bg.input);

    const out = gain(this.volume);
    bg.output.connect(out);

    // Tuning static between stations
    const stat = gain(0), whistle = gain(0), osc = ctx.createOscillator();
    osc.type = "sine"; osc.frequency.value = 1200; osc.start();
    chain(hissNode(ctx, 1600), stat, out);
    chain(osc, whistle, out);

    const analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.55;
    out.connect(analyser); analyser.connect(ctx.destination);

    this.nodes = { input, cleanGain, valveGain, originalValveGain, amGain, amPad, hp, bg, out, hissGain, crackGain, stat, whistle, osc, analyser };
    bg.setMode(this.bgMode);

    if (this.demo) {
      this.synth = demoSynth(ctx, input);
    } else {
      this.audio.volume = 1;
      this.src = ctx.createMediaElementSource(this.audio);
      this.src.connect(input);
    }
    this.route();
  }

  // Equal-power ~100 ms in-graph branch crossfade (Clean ↔ Valve ↔ AM 1926 = 0.000 ms gap, 0 extra connections!)
  route() {
    const n = this.nodes;
    if (!n) return;
    const t = this.ctx.currentTime;
    const tau = 0.032; // ~100 ms 95% settling time
    // If the stream currently feeding `input` is already `/radio-warm.mp3` (e.g. iOS transitioning from warm into AM),
    // treat `warm` as unity on `cleanGain` so we never double-apply the valve curve!
    const onWarmMount = this.activeUrl && this.activeUrl === this.urls.warm && this.urls.warm !== this.urls.clean;
    const gClean = this.lamp === "clean" || (this.lamp === "warm" && onWarmMount) ? 1 : 0;
    const gValve = this.lamp === "warm" && !onWarmMount ? 1 : 0;
    const gAm = this.lamp === "am" ? 1 : 0;

    n.cleanGain.gain.setTargetAtTime(gClean, t, tau);
    n.valveGain.gain.setTargetAtTime(this.usesOriginalValve ? 0 : gValve, t, tau);
    n.originalValveGain.gain.setTargetAtTime(this.usesOriginalValve ? gValve : 0, t, tau);
    n.amGain.gain.setTargetAtTime(gAm, t, tau);
    n.amPad.gain.setTargetAtTime(this.usesOriginalValve ? 1 : dbToLin(-2.6), t, tau);

    const amActive = gAm > 0 && this.state !== "paused" && this.state !== "off";
    n.hissGain.gain.setTargetAtTime(amActive ? 0.012 : 0, t, 0.05);
    n.crackGain.gain.setTargetAtTime(amActive ? 0.35 : 0, t, 0.05);
    n.bg.setMode(this.bgMode);
    this.setDetune(this.detune || 0);
  }

  abortStandby() {
    if (!this.standby) return;
    const sb = this.standby;
    this.standby = null;
    clearTimeout(sb.timer);
    try { sb.audio.pause(); sb.audio.removeAttribute("src"); sb.audio.load(); } catch {}
    if (this.switching) { this.switching = false; this.emit(); }
  }

  // Plain-<audio> fallback (iOS native lock-screen mode or AirPlay): wait until `nextAudio` emits `playing`
  // before swapping elements, so Clean ↔ Valve on AirPlay/iOS also has 0 ms silence!
  swapPlainElementUrl(targetUrl, { silentUntilReady = false, onFailure } = {}) {
    if (!targetUrl || targetUrl === this.activeUrl) { this.abortStandby(); return; }
    if (this.standby?.url === targetUrl) return;
    this.abortStandby();
    const seq = ++this.switchSeq;
    this.switching = true;

    const nextAudio = this.makeAudio(false);
    nextAudio.preload = "auto";
    nextAudio.volume = this.volume;
    nextAudio.muted = silentUntilReady || this.volume === 0;

    const commit = () => {
      if (seq !== this.switchSeq || !this.standby || this.standby.audio !== nextAudio) return;
      clearTimeout(this.standby.timer);
      this.standby = null;
      const oldAudio = this.audio;
      this.audio = nextAudio;
      this.activeUrl = targetUrl;
      this._lastCurrentTime = Number.isFinite(nextAudio.currentTime) ? nextAudio.currentTime : 0;
      this._lastProgressAt = Date.now();
      this.reconnectAttempts = 0;
      this.bindPrimaryEvents(nextAudio);
      this.switching = false;
      this.state = "playing";
      this.startWatchdog();
      try { oldAudio.pause(); oldAudio.removeAttribute("src"); oldAudio.load(); } catch {}
      nextAudio.muted = this.volume === 0;
      this.emit();
    };
    const fail = () => {
      if (seq !== this.switchSeq || this.standby?.audio !== nextAudio) return;
      this.abortStandby();
      onFailure?.();
    };
    nextAudio.addEventListener("playing", commit, { once: true });
    nextAudio.addEventListener("error", fail, { once: true });
    const timer = setTimeout(fail, 10000);
    this.standby = { audio: nextAudio, url: targetUrl, timer, silentUntilReady };
    this.emit();
    nextAudio.src = targetUrl;
    nextAudio.play().catch(fail);
  }

  rest() {
    this.abortStandby();
    if (!this.nodes) return;
    this.route();
    const ctx = this.ctx;
    setTimeout(() => { if (!this.busy && ctx?.state === "running") ctx.suspend?.().catch(() => {}); }, 300);
  }

  setDetune(d) {
    this.detune = Math.max(0, Math.min(1, d));
    const n = this.nodes;
    if (!n) return;
    const on = this.state === "playing" ? this.detune : 0, t = this.ctx.currentTime;
    n.stat.gain.setTargetAtTime(on * 0.09, t, 0.04);
    n.whistle.gain.setTargetAtTime(on * 0.018, t, 0.04);
    n.osc.frequency.setTargetAtTime(300 + 2200 * on, t, 0.04);
  }

  usesNativeAm() {
    return Boolean(this.urls.am) && !this.nodes && !this.mayGraph();
  }

  streamFor(lamp) {
    if (this.nodes || this.mayGraph()) return this.urls.clean;
    if (lamp === "am") return this.urls.am || this.urls.clean;
    return lamp === "clean" ? this.urls.clean : this.urls.warm;
  }

  async play() {
    if (this.busy) return;
    const sequence = ++this.switchSeq;
    this.intended = true;
    this.reconnectAttempts = 0;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    this.state = "loading";
    this.emit();
    this.ensureGraph();
    try { await this.ctx?.resume?.(); } catch {}
    if (!this.intended || sequence !== this.switchSeq) return;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
    if (this.demo) {
      this.synth?.start();
      setTimeout(() => { if (this.state === "loading") { this.state = "playing"; this.route(); this.session(); this.emit(); } }, 400);
      return;
    }
    const target = this.streamFor(this.lamp);
    this.activeUrl = target;
    this._lastCurrentTime = -1;
    this._lastProgressAt = Date.now();
    this.startWatchdog();
    if (!this.nodes) {
      this.audio.volume = this.volume;
      this.audio.muted = this.volume === 0;
    } else {
      this.audio.muted = this.volume === 0;
    }
    this.audio.src = target;
    try {
      await this.audio.play();
    } catch (err) {
      if (!this.intended || sequence !== this.switchSeq) return;
      if (err?.name === "NotAllowedError") this.off();
      else if (err?.name !== "AbortError" && this.state === "loading") this.scheduleReconnect("initial-play");
    }
  }

  pause() {
    this.intended = false;
    this.reconnectAttempts = 0;
    this.stopWatchdog();
    clearTimeout(this.timer);
    this.switchSeq++;
    this.abortStandby();
    if (this.demo) this.synth?.stop();
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.activeUrl = "";
    this.state = "paused";
    this.rest();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    this.emit();
  }

  off() {
    this.intended = false;
    this.reconnectAttempts = 0;
    this.stopWatchdog();
    clearTimeout(this.timer);
    this.switchSeq++;
    this.abortStandby();
    this.synth?.stop();
    try { this.audio.pause(); } catch {}
    this.audio.removeAttribute("src");
    this.audio.load();
    this.activeUrl = "";
    this.state = "off";
    this.rest();
    this.title = "";
    this.program = null;
    this.ref = null;
    this.hash = null;
    this.pollSeq++;
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
    this.emit();
  }

  setStation({ clean, warm, am, status, nowUrl, nowplaying }) {
    const nextClean = clean || this.urls.clean;
    const nextWarm = warm || nextClean;
    const nextNow = nowUrl || nowplaying || "/nowplaying.json";
    const changed = nextClean !== this.urls.clean || nextWarm !== this.urls.warm || nextNow !== this.nowplayingUrl;
    if (am !== this.urls.am) {
      this.amFallback = false;
      if (!am && this.lamp === "am") this.lamp = "clean";
    }
    this.urls = { clean: nextClean, warm: nextWarm, am };
    this.nowplayingUrl = nextNow;
    if (status !== undefined) this.statusUrl = status;
    if (!changed && (!this.intended || this.activeUrl === this.streamFor(this.lamp))) return;
    this.title = "";
    this.program = null;
    this.ref = null;
    this.hash = null;
    this.scope = null;
    this.fails = 0;
    this.reconnectAttempts = 0;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    this.pollSeq++;
    clearTimeout(this.timer);
    if (this.busy && !this.demo) {
      this.intended = true;
      const target = this.streamFor(this.lamp);
      this._lastCurrentTime = -1;
      this._lastProgressAt = Date.now();
      if (this.nodes) {
        this.abortStandby();
        this.state = "loading";
        this.activeUrl = target;
        this.audio.src = target;
        this.audio.play().catch((err) => {
          if (err?.name === "NotAllowedError") this.off();
          else if (err?.name !== "AbortError" && this.intended) this.scheduleReconnect("station-switch");
        });
      } else if (this.state === "playing") {
        this.swapPlainElementUrl(target);
      } else {
        this.activeUrl = target;
        this.audio.src = target;
        this.audio.play().catch(() => {});
      }
    }
    this.route();
    this.poll();
    this.emit();
  }

  setLamp(l) {
    if (l === "am" && !this.urls.am) return false;
    const changeAm = l !== this.lamp && (l === "am" || this.lamp === "am");
    this.lamp = l;
    this.amFallback = false;
    if (changeAm && this.usesNativeAm() && this.intended && !this.demo) {
      if (this.state !== "playing" || this.audio.paused || this.audio.readyState < 2) {
        this.restartForAmChange();
        return true;
      }
      this.swapPlainElementUrl(this.streamFor(l), {
        silentUntilReady: true,
        onFailure: () => {
          if (l === "am") {
            this.lamp = "clean";
            this.amFallback = true;
            if (this.activeUrl !== this.urls.clean) this.swapPlainElementUrl(this.urls.clean);
          } else {
            this.lamp = this.activeUrl === this.urls.am ? "am" : this.activeUrl === this.urls.warm ? "warm" : "clean";
          }
          this.emit();
        },
      });
      return true;
    }
    if (this.bgMode !== "off") {
      this.ensureGraph();
      if (this.busy) this.ctx?.resume?.().catch(() => {});
    } else if (isIOS && this.src && this.bgMode === "off") {
      this.dropGraph();
      this.emit();
      return true;
    }
    // Web Audio active (Desktop, Android, or iOS in AM/BG): 100 ms in-graph branch crossfade on the SAME /radio.mp3 socket!
    if (this.nodes) {
      this.route();
      this.emit();
      return true;
    }
    // Plain <audio> (iOS native or AirPlay): hot-standby dual-element swap on `playing`
    const target = this.streamFor(l);
    if (!this.demo && this.busy && target !== this.activeUrl) {
      if (this.state === "playing") this.swapPlainElementUrl(target);
      else {
        this.activeUrl = target;
        this.audio.src = target;
        this.audio.play().catch(() => {});
      }
    }
    this.emit();
    return true;
  }

  setBgMode(mode) {
    if (!BG_MODES.includes(mode)) return false;
    if (mode !== "off" && !this.mayGraph()) return false;
    this.bgMode = mode;
    if (mode !== "off") {
      this.ensureGraph();
      if (this.busy) this.ctx?.resume?.().catch(() => {});
    } else if (isIOS && this.src && this.lamp !== "am") {
      this.dropGraph();
      this.emit();
      return true;
    }
    this.route();
    this.emit();
    return true;
  }

  dropGraph() {
    if (!this.src) return;
    this.abortStandby();
    const was = this.busy;
    this.audio.pause(); this.audio.removeAttribute("src"); this.audio.load();
    this.ctx?.close?.().catch(() => {});
    this.ctx = null; this.nodes = null; this.src = null;
    this.audio = this.makeAudio(true);
    this.audio.volume = this.volume;
    if (was) {
      this._lastCurrentTime = -1;
      this._lastProgressAt = Date.now();
      this.reconnectAttempts = 0;
      this.state = "loading";
      this.activeUrl = this.streamFor(this.lamp);
      this.audio.src = this.activeUrl;
      this.audio.play().catch(() => {});
    }
  }

  setVolume(v) {
    const clamped = Math.max(0, Math.min(1, Number(v) || 0));
    this.volume = clamped;
    this.audio.muted = clamped === 0;
    if (this.standby?.audio) {
      this.standby.audio.volume = clamped;
      this.standby.audio.muted = this.standby.silentUntilReady || clamped === 0;
    }
    if (this.nodes && this.ctx) {
      const g = this.nodes.out.gain;
      if (this.ctx.state === "running") {
        g.cancelScheduledValues?.(this.ctx.currentTime);
        g.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
      } else {
        g.value = clamped;
      }
    } else {
      this.audio.volume = clamped;
    }
  }

  showAirPlay() {
    if (!canAirPlay) return;
    if (this.src) {
      if (this.bgMode !== "off") this.bgMode = "off";
      this.dropGraph();
    }
    this.audio.webkitShowPlaybackTargetPicker?.();
  }

  // Prefer regional /nowplaying.json (CF-IPCountry: eu | world), falling back seamlessly to Icecast /status-json.xsl.
  async poll() {
    clearTimeout(this.timer);
    if (!this.statusUrl && !this.nowplayingUrl) return;
    const seq = ++this.pollSeq;
    const nowUrl = this.nowplayingUrl;
    const statusUrl = this.statusUrl;
    let handled = false;
    if (nowUrl) {
      try {
        const r = await fetch(nowUrl, { cache: "no-store" });
        if (seq !== this.pollSeq) return;
        if (r.ok) {
          const js = await r.json();
          if (seq !== this.pollSeq) return;
          if (js && typeof js.title === "string") {
            handled = true;
            this.fails = 0;
            const nextScope = js.scope || null;
            const nextRef = js.ref || null;
            const nextHash = js.h || null;
            const nextProg = js.p || null;
            const wireTitle = js.title.trim();
            const nextTitle = nowUrl === "/nowplaying-kids.json" && nextRef === "gcbcac23163"
              && wireTitle === "Franz Drdla — Serenade No. 1 in A major · Erika Morini (violin) & Sándor Vas (1923)"
              ? "Enrico Toselli — Serenade (Rimpianto), Op. 6 No. 1 · Erika Morini (violin) & Sándor Vas (1923)"
              : wireTitle;
            const changed = nextTitle !== this.title || nextProg !== this.program
              || nextRef !== this.ref || nextHash !== this.hash || nextScope !== this.scope;
            this.title = nextTitle;
            this.program = nextProg;
            this.scope = nextScope;
            this.ref = nextRef;
            this.hash = nextHash;
            if (changed) {
              this.session();
              this.emit();
            }
          }
        }
      } catch {}
    }
    if (seq !== this.pollSeq) return;
    if (!handled && statusUrl) {
      try {
        const r = await fetch(statusUrl, { cache: "no-store" });
        if (seq !== this.pollSeq) return;
        if (!r.ok) throw new Error(String(r.status));
        const js = await r.json();
        if (seq !== this.pollSeq) return;
        const n = icecastNow(js, this.lamp === "am" ? this.urls.clean : (this.activeUrl || this.streamFor(this.lamp)), this.scope);
        handled = n.live;
        this.fails = 0;
        const nextTrack = trackTitle(n.title);
        const clearIdentity = !nextTrack || nextTrack !== trackTitle(this.title);
        const identityChanged = clearIdentity && (this.ref || this.hash || this.program);
        if (clearIdentity) {
          this.ref = null;
          this.hash = null;
          this.program = null;
        }
        if (n.title !== this.title || identityChanged) {
          this.title = n.title;
          this.session();
          this.emit();
        }
        if (n.live === false && !this.busy) { this.state = "off"; this.emit(); }
      } catch { if (seq === this.pollSeq) this.fails++; }
    }
    if (handled && seq === this.pollSeq) this.dispatchEvent(new Event("metadata"));
    if (seq === this.pollSeq && this.state === "playing" && this.fails < 2) {
      this.timer = setTimeout(() => this.poll(), 15000);
    }
  }

  session() {
    if (!("mediaSession" in navigator) || !window.MediaMetadata) return;
    const m = this.meta, brand = this.stationBrand();
    // The Kids stream carries the performer in its second metadata field.
    const performer = m.artist || (this.nowplayingUrl === "/nowplaying-kids.json" ? m.book : "");
    navigator.mediaSession.metadata = new MediaMetadata({
      title: m.rec || brand,
      artist: performer || brand,
      album: brand,
      artwork: [{ src: "img/icon.svg", sizes: "any", type: "image/svg+xml" }],
    });
    navigator.mediaSession.playbackState = this.state === "playing" ? "playing" : "paused";
  }
}
