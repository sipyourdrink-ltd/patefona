// Precision broadcast telemetry: triggered oscillograph, IEC modulation needle, valves, magic eye, and dB bars.
// Improvements over v2:
//   · Draws graticule & resting trace immediately on boot so the oscilloscope is never a blank hole;
//   · Works across EVERY variant/skin where `.scope canvas` is visible (not gated solely to ap1926);
//   · Auto-gain normalization on the triggered waveform so quiet classical records and loud jazz both show a crisp trace;
//   · When monitoring the TV channel (where YouTube's cross-origin iframe exposes no Web Audio stream), displays a
//     calm 50 Hz horizontal sync reference wave (`attachCarrier`) while live, and settles to a flat beam when paused/idle;
//   · Strictly zero animation frames (`0 fps`) under `prefers-reduced-motion: reduce` or when idle & settled.

import { reducedMotion } from "./prefs.js?v=2026-12-04b";
import { attachScreenFx, drawStation } from "./screenfx.js?v=2026-12-04b";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const q6 = (x) => Math.max(0, Math.min(5, Math.round(x * 5)));
const DB_MIN = -24, DB_MAX = 3, REF = -18; // 0 VU = −18 dBFS
const vuPos = (db) => (10 ** (clamp(db, DB_MIN, DB_MAX) / 20) - 10 ** (DB_MIN / 20)) / (10 ** (DB_MAX / 20) - 10 ** (DB_MIN / 20));

export class Instruments {
  constructor(set) {
    this.set = set;
    this.eye = set.querySelector(".eye");
    this.needle = set.querySelector(".galvo__needle");
    this.tubes = set.querySelector(".tubes");
    this.tubeEls = [...set.querySelectorAll(".tube")];
    this.bars = set.querySelector(".bars");
    this.scope = set.querySelector(".scope canvas");
    this.vu = 0; this.heat = 0; this.plates = [0, 0, 0]; this.rms = 0;
    this.autoGain = 2.4;
    this.analyser = null; this.playing = false; this.carrier = false; this.screen = null;
    this.raf = 0; this.timer = 0; this.last = 0;
    this.buf = null; this.freq = null;
    document.addEventListener("visibilitychange", () => (document.hidden ? this.stop() : this.wake()));
    window.addEventListener("resize", () => { if (!this.raf && !this.timer) this.drawScope(null, 0); }, { passive: true });
    // Paint resting beam on boot so `.scope` is never blank
    requestAnimationFrame(() => this.drawScope(null, 0));
  }

  get low() { return document.documentElement.dataset.perf === "low"; }

  // Live audio stream with real Web Audio AnalyserNode (Radio & CORS <video>)
  attach(analyser) {
    this.analyser = analyser;
    this.carrier = !analyser;
    this.playing = true;
    this.screen?.kick();
    if (analyser) {
      this.buf = new Float32Array(analyser.fftSize);
      this.freq = new Uint8Array(analyser.frequencyBinCount);
    }
    this.set.dataset.meters = "live";
    if (reducedMotion()) {
      this.heat = 1;
      this.vu = 0.52;
      this.paint();
      this.drawScope(null, 0, true);
      return;
    }
    this.wake();
  }

  // TV carrier sync mode (YouTube iframe active: CORS hides audio samples, so scope displays 50 Hz line-sync wave)
  attachCarrier() {
    this.analyser = null;
    this.carrier = true;
    this.playing = true;
    this.set.dataset.meters = "carrier";
    if (reducedMotion()) {
      this.heat = 1;
      this.vu = 0.38;
      this.paint();
      this.drawScope(null, 0, true);
      return;
    }
    this.wake();
  }

  detach() {
    this.analyser = null;
    this.carrier = false;
    this.playing = false;
    this.screen?.kick();
    if (reducedMotion()) { this.rest(); return; }
    this.wake();
  }

  refresh() {
    if (this.playing && !reducedMotion()) this.wake();
    else this.drawScope(null, 0, this.playing);
  }

  wake() { if (!this.raf && !this.timer && !document.hidden) { this.last = performance.now(); this.loop(); } }

  loop() {
    const go = this.frame(performance.now());
    this.raf = this.timer = 0;
    if (!go) { this.rest(); return; }
    if (this.low) this.timer = setTimeout(() => this.loop(), 125);
    else this.raf = requestAnimationFrame(() => this.loop());
  }

  stop() { cancelAnimationFrame(this.raf); clearTimeout(this.timer); this.raf = this.timer = 0; }

  rest() {
    this.stop();
    this.vu = this.rms = 0;
    if (!this.playing) { this.heat = 0; this.plates = [0, 0, 0]; }
    else if (reducedMotion()) this.heat = 1;
    this.set.dataset.meters = this.playing ? (this.carrier ? "carrier" : "live") : "idle";
    this.paint();
    this.drawScope(null, 0, this.playing);
  }

  frame(ts) {
    const dt = Math.min(0.25, (ts - this.last) / 1000);
    this.last = ts;
    const a = this.analyser;
    let rms = 0, peak = 0, low = 0, high = 0;
    if (a) {
      a.getFloatTimeDomainData(this.buf);
      for (let i = 0; i < this.buf.length; i++) {
        const v = this.buf[i];
        rms += v * v;
        const av = Math.abs(v);
        if (av > peak) peak = av;
      }
      rms = Math.sqrt(rms / this.buf.length);
      a.getByteFrequencyData(this.freq);
      const sr = a.context.sampleRate, n = this.freq.length, bin = (f) => Math.max(1, Math.round((f / (sr / 2)) * n));
      for (let i = 1; i < bin(300); i++) low += this.freq[i];
      low /= Math.max(1, bin(300) - 1) * 255;
      for (let i = bin(2000); i < bin(8000); i++) high += this.freq[i];
      high /= Math.max(1, bin(8000) - bin(2000)) * 255;
      const desiredGain = peak > 0.015 ? clamp(0.68 / peak, 0.9, 5.5) : 2.8;
      this.autoGain += (desiredGain - this.autoGain) * Math.min(1, dt * 3.5);
    } else if (this.carrier && this.playing) {
      // Gentle breath on modulation meter during carrier sync
      rms = 0.11 + 0.035 * Math.sin(ts / 620) + 0.02 * Math.cos(ts / 270);
      low = 0.35; high = 0.25;
    }
    this.rms = rms;
    const db = rms > 0 ? 20 * Math.log10(rms) - REF : DB_MIN - 5;
    this.vu += (vuPos(db) - this.vu) * Math.min(1, dt / 0.065);
    this.heat = clamp(this.heat + (this.playing ? dt / 2.5 : -dt / 1.5), 0, 1);
    const target = [Math.min(1, rms * 3.2), Math.min(1, low * 1.6), Math.min(1, high * 3)];
    for (let i = 0; i < 3; i++) this.plates[i] += (target[i] - this.plates[i]) * Math.min(1, dt / 0.12);
    this.paint();
    this.drawScope(a ? this.buf : null, ts, this.playing);
    if (a && this.set.querySelector(".radiocard__wave")) this.drawWave(this.buf);
    return !!(a || (this.carrier && this.playing)) || this.vu > 0.002 || (!this.playing && this.heat > 0) || (this.playing && this.heat < 1) || this.plates.some((p) => p > 0.002);
  }

  paint() {
    const lv = String(q6(this.vu));
    if (this.eye) this.eye.dataset.level = lv;
    if (this.tubes) this.tubes.dataset.level = lv;
    if (this.bars) this.bars.dataset.level = lv;
    if (this.needle) this.needle.style.transform = `rotate(${(-50 + this.vu * 100).toFixed(2)}deg)`;
    const darkMul = document.documentElement.dataset.theme === "dark" ? 0.75 : 1;
    this.tubeEls.forEach((n, i) => n.style.setProperty("--glow", ((0.12 + 0.88 * this.heat * (0.35 + 0.65 * this.plates[i])) * darkMul).toFixed(3)));
  }

  fit(c) {
    const r = c.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return { w, h, d };
  }

  // Triggered phosphor trace (real audio when buf is present; 50 Hz sync reference when carrier=true; resting baseline when idle)
  drawScope(buf, ts = 0, active = false) {
    const c = this.scope;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const { w, h, d } = this.fit(c), g = c.getContext("2d");
    const editorial = document.documentElement.dataset.variant === "editorial" && document.documentElement.dataset.device !== "tv";
    const isDark = document.documentElement.dataset.theme === "dark";
    g.clearRect(0, 0, w, h);

    // Subtle centre crosshair tick marks (dimmed ~25% in dark mode so late-night peripheral vision stays calm)
    g.strokeStyle = editorial
      ? (isDark ? "rgba(230, 226, 216, 0.12)" : "rgba(28, 26, 23, 0.16)")
      : (isDark ? "rgba(124, 240, 166, 0.11)" : "rgba(124, 240, 166, 0.16)");
    g.lineWidth = Math.max(1, d);
    g.beginPath();
    g.moveTo(0, h / 2); g.lineTo(w, h / 2);
    g.moveTo(w / 2, 0); g.lineTo(w / 2, h);
    g.stroke();

    g.strokeStyle = editorial
      ? (active ? (isDark ? "#D49A5A" : "#244945") : (isDark ? "rgba(163, 158, 147, 0.42)" : "rgba(75, 68, 58, 0.45)"))
      : (active ? (isDark ? "rgba(124, 240, 166, 0.74)" : "#7CF0A6") : (isDark ? "rgba(124, 240, 166, 0.28)" : "rgba(124, 240, 166, 0.38)"));
    g.lineWidth = (active ? 1.8 : 1.2) * d;
    g.lineJoin = "round";
    g.lineCap = "round";
    g.shadowBlur = 0;

    g.beginPath();
    if (buf) {
      let s0 = 0;
      // Rising zero-crossing trigger with hysteresis so steady harmonic notes lock cleanly
      for (let i = 2; i < buf.length / 2; i++) {
        if (buf[i - 2] < -0.004 && buf[i] >= 0) { s0 = i; break; }
      }
      const n = 160, span = buf.length / 2;
      const scale = this.autoGain * h * 0.42;
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w;
        const v = buf[s0 + Math.floor((i / n) * span)];
        const y = clamp(h / 2 - v * scale, 2 * d, h - 2 * d);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
    } else if (active && this.carrier) {
      // TV line-sync reference wave (clean modulated carrier Lissajous/sine)
      const n = 120, ph = ts / 240;
      const amp = h * (reducedMotion() ? 0.18 : 0.20 + 0.06 * Math.sin(ts / 510));
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const x = u * w;
        const env = Math.sin(u * Math.PI);
        const y = h / 2 - env * amp * (0.72 * Math.sin(u * Math.PI * 6 + ph) + 0.28 * Math.sin(u * Math.PI * 15 - ph * 1.6));
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
    } else {
      // Idle resting beam
      g.moveTo(w * 0.06, h / 2);
      g.lineTo(w * 0.94, h / 2);
    }
    g.stroke();
  }

  drawWave(buf) {
    const c = this.set.querySelector(".radiocard__wave");
    if (!c) return;
    const { w, h, d } = this.fit(c), g = c.getContext("2d");
    g.clearRect(0, 0, w, h);
    g.strokeStyle = "#D8A23A"; g.lineWidth = 1.8 * d;
    g.beginPath();
    for (let i = 0; i < 120; i++) {
      const x = (i / 119) * w, y = clamp(h / 2 + buf[Math.floor((i / 120) * buf.length)] * this.autoGain * h * 0.42, 2, h - 2);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  }

  mountScreen(host, kind) {
    this.unmountScreen();
    if (!host) return;
    const src = document.createElement("canvas");
    src.width = kind === "baird" ? 120 : 320;
    src.height = kind === "baird" ? 160 : 240;
    const g = src.getContext("2d");
    const fx = attachScreenFx(src, {
      kind,
      isLive: () => this.playing,
      before: (ts) => drawStation(g, src.width, src.height, ts, {
        lit: this.playing || kind !== "baird",
        level: !this.playing ? 0.15 : this.analyser ? Math.min(1, 0.18 + this.rms * 4) : 0.6,
        title: kind === "baird" ? "PATEFONA" : "",
      }),
    });
    host.prepend(fx.canvas);
    this.screen = fx;
    fx.kick();
  }

  unmountScreen() { this.screen?.destroy(); this.screen = null; }
}
