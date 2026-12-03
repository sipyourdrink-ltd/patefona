// 24/7 «TV 1948» HLS channel player (https://tv.patefona.com/tv/live.m3u8 + /tv/now.json).
//   · Safari / iOS: native <video src="...live.m3u8"> (supports AirPlay & PiP natively);
//   · Chrome / Firefox / Android TV: lazy-loads self-hosted js/vendor/hls.light.min.js (Apache-2.0, zero CDN);
//   · Audio routed through BackgroundModeGraph + AnalyserNode so Background Mode EQ & Oscillograph work live on TV 1948;
//   · Server stream already bakes late-1940s KVN-49 scanlines, barrel curve, phosphor tint & grain; when skin === "ap1926"
//     (or ?crt=webgl), client-side attachWebglCrt renders real-time 30-line Baird / WebGL CRT over our own <video>.

import { isIOS, isSafari, lowPerf, params } from "./prefs.js?v=2026-12-04b";
import { BackgroundModeGraph } from "./background-eq.js?v=2026-12-04b";
import { attachWebglCrt } from "./crt-webgl.js?v=2026-12-04b";

const isAppleNativeHls = () => isSafari;

let hlsScriptPromise = null;
function loadHlsLib() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsScriptPromise) return hlsScriptPromise;
  hlsScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "js/vendor/hls.light.min.js?v=2026-12-04b";
    s.onload = () => resolve(window.Hls);
    s.onerror = () => { hlsScriptPromise = null; reject(new Error("hls-load-failed")); };
    document.head.append(s);
  });
  return hlsScriptPromise;
}

export class TvHls extends EventTarget {
  constructor({ m3u8, nowUrl }) {
    super();
    this.m3u8 = m3u8;
    this.nowUrl = nowUrl;
    this.state = "idle"; // idle | loading | playing | paused | off
    this.now = null;     // { id, title, duration }
    this.volume = 0.8;
    this.bgMode = "off";
    this.video = null;
    this.hls = null;
    this.ctx = null;
    this.bg = null;
    this.outGain = null;
    this.analyser = null;
    this.crt = null;
    this.pollTimer = 0;
    this._stallTimes = [];
    this.lastErrorCode = null;
  }

  _noteStall() {
    const now = Date.now(), cut = now - 300000;
    this._stallTimes = this._stallTimes.filter((t) => t >= cut);
    this._stallTimes.push(now);
  }

  diagnostics() {
    const v = this.video;
    const cut = Date.now() - 300000;
    this._stallTimes = this._stallTimes.filter((t) => t >= cut);
    let bufferedSec = 0;
    try {
      if (v && v.buffered && v.buffered.length > 0) {
        const end = v.buffered.end(v.buffered.length - 1);
        bufferedSec = Math.max(0, end - (Number.isFinite(v.currentTime) ? v.currentTime : 0));
      }
    } catch {}
    return {
      ready_state: v ? Number(v.readyState) || 0 : 0,
      buffered_sec: Math.round(bufferedSec * 100) / 100,
      stalls_5m: this._stallTimes.length,
      last_error_code: this.lastErrorCode,
    };
  }

  get busy() { return this.state === "playing" || this.state === "loading"; }
  emit() { this.dispatchEvent(new Event("change")); }

  ensureElement(host) {
    if (this.video) return this.video;
    const v = document.createElement("video");
    v.className = "hls-video";
    v.playsInline = true;
    v.crossOrigin = "anonymous";
    v.preload = "none";
    v.hidden = true;
    v.addEventListener("playing", () => {
      this.state = "playing";
      this.syncSkin(document.documentElement.dataset.skin);
      this.poll();
      this.emit();
    });
    v.addEventListener("waiting", () => { if (this.state === "playing") { this._noteStall(); this.state = "loading"; this.emit(); } });
    v.addEventListener("stalled", () => { if (this.state === "playing") this._noteStall(); });
    v.addEventListener("error", () => { this.lastErrorCode = v.error?.code || "media_error"; if (!v.hidden) this.fail(); });
    host.append(v);
    this.video = v;
    return v;
  }

  ensureAudio() {
    // Safari WebKit (macOS & iOS) plays native HLS directly via CoreMedia/AVPlayer, bypassing MediaElementAudioSourceNode
    // (which outputs 0s while locking video.volume=1). Keep Safari on native <video> volume control!
    if (this.analyser || isSafari || !this.video) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx ||= new AC());
    const src = ctx.createMediaElementSource(this.video);
    const bg = new BackgroundModeGraph(ctx, { lowPerf: lowPerf() });
    bg.setMode(this.bgMode);
    const out = ctx.createGain();
    out.gain.value = this.volume;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.55;
    src.connect(bg.input);
    bg.output.connect(out);
    out.connect(analyser);
    analyser.connect(ctx.destination);
    this.video.volume = 1;
    this.bg = bg;
    this.outGain = out;
    this.analyser = analyser;
  }

  syncSkin(skin) {
    if (!this.video || this.video.hidden) return;
    const wantShader = skin === "ap1926" || params.get("crt") === "webgl";
    if (wantShader) {
      // Never apply 30-line horizontal quantization (`baird`) over real archival cinema video — use full-detail `cinema1926`!
      const kind = skin === "ap1926" ? "cinema1926" : "kinescope";
      if (!this.crt) {
        this.crt = attachWebglCrt(this.video, { kind, isLive: () => this.state === "playing" });
        this.video.parentElement?.append(this.crt.canvas);
      } else {
        this.crt.setKind?.(kind);
      }
      this.crt.canvas.hidden = false;
      this.crt.kick();
    } else if (this.crt) {
      this.crt.canvas.hidden = true;
    }
  }

  async play(host) {
    const v = this.ensureElement(host);
    v.hidden = false;
    this.state = "loading";
    this.emit();
    this.ensureAudio();
    try { await this.ctx?.resume?.(); } catch {}
    v.muted = this.volume === 0;
    if (!this.analyser) v.volume = this.volume;

    // Only real Apple Safari / iOS uses native <video src=".m3u8"> first (for native AirPlay & PiP).
    // Chromium 142+ / Brave / DevTools mobile UA report `"maybe"` for canPlayType("application/vnd.apple.mpegurl")
    // without stable live TS playback — always prefer hls.light.min.js over MSE on non-Apple engines, with native fallback!
    if (isAppleNativeHls() && v.canPlayType("application/vnd.apple.mpegurl")) {
      this.hls?.destroy();
      this.hls = null;
      v.src = this.m3u8;
      try { await v.play(); return; } catch {}
    }

    try {
      const Hls = await loadHlsLib();
      if (Hls?.isSupported()) {
        this.hls?.destroy();
        const hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 18, enableWorker: true });
        this.hls = hls;
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data?.fatal) {
            this.lastErrorCode = String(data.details || data.type || "hls_fatal");
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
            else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
            else this.fail();
          }
        });
        hls.loadSource(this.m3u8);
        hls.attachMedia(v);
        hls.on(Hls.Events.MANIFEST_PARSED, () => { v.play().catch(() => this.fail()); });
        return;
      }
    } catch {}

    if (v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = this.m3u8;
      try { await v.play(); } catch { this.fail(); }
      return;
    }
    this.fail();
  }

  pause() {
    clearTimeout(this.pollTimer);
    this.hls?.destroy();
    this.hls = null;
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
      this.video.hidden = true;
    }
    if (this.crt) this.crt.canvas.hidden = true;
    this.state = "paused";
    if (this.ctx?.state === "running") setTimeout(() => { if (!this.busy) this.ctx?.suspend?.().catch(() => {}); }, 250);
    this.emit();
  }

  fail() {
    clearTimeout(this.pollTimer);
    this.hls?.destroy();
    this.hls = null;
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.hidden = true;
    }
    if (this.crt) this.crt.canvas.hidden = true;
    this.state = "off";
    this.emit();
  }

  setVolume(v) {
    const clamped = Math.max(0, Math.min(1, Number(v) || 0));
    this.volume = clamped;
    if (this.video) {
      this.video.muted = clamped === 0;
      if (!this.outGain) this.video.volume = clamped;
    }
    if (this.outGain && this.ctx) {
      if (this.ctx.state === "running") {
        this.outGain.gain.cancelScheduledValues?.(this.ctx.currentTime);
        this.outGain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
      } else {
        this.outGain.gain.value = clamped;
      }
    }
  }

  setBgMode(mode) {
    this.bgMode = mode;
    this.bg?.setMode(mode);
  }

  async poll() {
    clearTimeout(this.pollTimer);
    if (!this.nowUrl) return;
    try {
      const r = await fetch(this.nowUrl, { cache: "no-store" });
      if (r.ok) {
        const js = await r.json();
        if (js && typeof js === "object") {
          const prev = this.now;
          const changed = !prev
            || js.id !== prev.id
            || js.title !== prev.title
            || js.music_title !== prev.music_title
            || js.composer !== prev.composer
            || js.music_performer !== prev.music_performer
            || js.music_licence !== prev.music_licence;
          this.now = js;
          if (changed && (js.title || js.music_title)) this.emit();
        }
      }
    } catch {}
    if (this.state === "playing") this.pollTimer = setTimeout(() => this.poll(), 12000);
  }
}
