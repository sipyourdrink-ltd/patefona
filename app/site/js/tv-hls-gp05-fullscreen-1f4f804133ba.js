// 24/7 «TV 1948» HLS channel player (https://tv.patefona.com/tv/live.m3u8 + /tv/now.json).
//   · Safari / iOS: native <video src="...live.m3u8"> (supports AirPlay & PiP natively);
//   · Chrome / Firefox / Android TV: lazy-loads self-hosted js/vendor/hls.light.min.js (Apache-2.0, zero CDN);
//   · Audio routed through BackgroundModeGraph + AnalyserNode so Background Mode EQ & Oscillograph work live on TV 1948;
//   · The HLS feed carries KVN-49 picture effects. The 1926 skin tints the native video.
//     The explicit WebGL preview is available where it can keep the overlay moving.

import { isIOS, isSafari, lowPerf, params } from "./prefs.js?v=2026-12-04d";
import { BackgroundModeGraph } from "./background-eq.js?v=2026-12-04d";
import { attachWebglCrt } from "./crt-webgl.js?v=2026-12-04d";

const isAppleNativeHls = () => isSafari;
const NATIVE_HLS_START_TIMEOUT_MS = 15_000;

const HLS_RECOVERY_TIMEOUT_MS = 18000;
const HLS_RECOVERY_PROGRESS_SECONDS = 1;

let hlsScriptPromise = null;
function loadHlsLib() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsScriptPromise) return hlsScriptPromise;
  hlsScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "js/vendor/hls.light.min.js?v=2026-12-04d";
    s.onload = () => resolve(window.Hls);
    s.onerror = () => { hlsScriptPromise = null; reject(new Error("hls-load-failed")); };
    document.head.append(s);
  });
  return hlsScriptPromise;
}

export class TvHls extends EventTarget {
  constructor({ m3u8, nowUrl, amM3u8 }) {
    super();
    this.m3u8 = m3u8;
    this.amM3u8 = amM3u8;
    this.am = false;
    this.amFallback = false;
    this.amTrackSelected = false;
    this.amTimer = 0;
    this.amProgress = -1;
    this.nowUrl = nowUrl;
    this.state = "idle"; // idle | loading | playing | paused | off
    this.now = null;     // { id, title, duration }
    this.volume = 0.8;
    this.bgMode = "off";
    this.video = null;
    this.hls = null;
    this.playSeq = 0;
    this.nativeStartTimer = 0;
    this.ctx = null;
    this.bg = null;
    this.outGain = null;
    this.analyser = null;
    this.crt = null;
    this.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => this.syncSkin(document.documentElement.dataset.skin);
    if (this.reduceMotion.addEventListener) this.reduceMotion.addEventListener("change", syncMotion);
    else this.reduceMotion.addListener?.(syncMotion);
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

  setAm(enabled) {
    if (!this.amM3u8 || this.am === enabled) return;
    const resume = this.busy;
    const host = this.video?.parentElement;
    if (resume) this.pause();
    this.am = enabled;
    this.amFallback = false;
    if (resume) this.play(host);
    else this.emit();
  }

  watchAm() {
    clearTimeout(this.amTimer);
    if (!this.am) return;
    const seq = this.playSeq;
    this.amTimer = setTimeout(() => {
      if (this.am && this.playSeq === seq) this.fail();
    }, NATIVE_HLS_START_TIMEOUT_MS);
  }

  selectNativeAm() {
    if (!this.am || this.video.hidden || this.hls) return;
    const tracks = this.video.audioTracks;
    if (!tracks) return;
    const matches = Array.from(tracks).filter(track => track.label === "AM 1926");
    if (matches.length !== 1) return;
    const [am] = matches;
    for (const track of Array.from(tracks)) {
      const enabled = track === am;
      if (track.enabled !== enabled) track.enabled = enabled;
    }
    this.amTrackSelected = am.enabled;
  }

  ensureElement(host) {
    if (this.video) return this.video;
    const v = document.createElement("video");
    v.className = "hls-video";
    v.playsInline = true;
    v.crossOrigin = "anonymous";
    v.preload = "none";
    v.hidden = true;
    // Fullscreen changes presentation only. Keep this element and its HLS session alive.
    const presentFullscreen = (active) => {
      v.style.objectFit = active ? "contain" : "";
      host.style.borderWidth = active ? "0" : "";
      host.style.borderRadius = active ? "0" : "";
    };
    host.addEventListener("fullscreenchange", () => presentFullscreen(document.fullscreenElement === host));
    v.addEventListener("webkitbeginfullscreen", () => presentFullscreen(true));
    v.addEventListener("webkitendfullscreen", () => presentFullscreen(false));
    v.audioTracks?.addEventListener("addtrack", () => this.selectNativeAm());
    v.addEventListener("loadedmetadata", () => this.selectNativeAm());
    v.addEventListener("timeupdate", () => {
      if (!this.am || !this.amTrackSelected || v.hidden || v.paused || v.seeking || v.readyState < 2) return;
      if (this.amProgress < 0 || v.currentTime < this.amProgress) this.amProgress = v.currentTime;
      if (v.currentTime - this.amProgress < 1) return;
      this.amProgress = v.currentTime;
      this.watchAm();
      if (this.state !== "playing") {
        this.state = "playing";
        this.syncSkin(document.documentElement.dataset.skin);
        this.poll();
        this.emit();
      }
    });
    v.addEventListener("playing", () => {
      if (v.hidden || v.paused) return;
      if (this.am) { this.selectNativeAm(); return; }
      clearTimeout(this.nativeStartTimer);
      this.state = "playing";
      this.syncSkin(document.documentElement.dataset.skin);
      this.poll();
      this.emit();
    });
    v.addEventListener("waiting", () => { if (this.state === "playing") { this._noteStall(); this.state = "loading"; this.emit(); } });
    v.addEventListener("stalled", () => { if (this.state === "playing") this._noteStall(); });
    v.addEventListener("error", () => {
      if (v.hidden) return;
      this.lastErrorCode = v.error?.code || "media_error";
      this.fail();
    });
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
    const wantShader = params.get("crt") === "webgl" && !lowPerf() && !this.reduceMotion.matches;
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
    const sequence = ++this.playSeq;
    const current = () => sequence === this.playSeq;
    const url = this.am ? this.amM3u8 : this.m3u8;
    this.amTrackSelected = false;
    this.amProgress = -1;
    this.watchAm();
    clearTimeout(this.nativeStartTimer);
    const v = this.ensureElement(host);
    v.hidden = false;
    this.state = "loading";
    this.emit();
    this.ensureAudio();
    try { await this.ctx?.resume?.(); } catch {}
    if (!current()) return;
    v.muted = this.volume === 0;
    if (!this.analyser) v.volume = this.volume;

    // Only real Apple Safari / iOS uses native <video src=".m3u8"> first (for native AirPlay & PiP).
    // Chromium 142+ / Brave / DevTools mobile UA report `"maybe"` for canPlayType("application/vnd.apple.mpegurl")
    // without stable live TS playback — always prefer hls.light.min.js over MSE on non-Apple engines, with native fallback!
    if (isAppleNativeHls() && v.canPlayType("application/vnd.apple.mpegurl")) {
      this.hls?.destroy();
      this.hls = null;
      v.src = url;
      // AVPlayer may leave the initial play pending without a media error.
      const timer = this.nativeStartTimer = setTimeout(() => {
        if (!current() || this.state !== "loading") return;
        this.lastErrorCode = "native_hls_start_timeout";
        this.fail();
        v.load();
      }, NATIVE_HLS_START_TIMEOUT_MS);
      try { await v.play(); return; } catch {}
      clearTimeout(timer);
      if (!current()) return;
    }

    try {
      const Hls = this.am ? (await import("./vendor/hls-full-esm-1.5.17-d90f6f042627.js")).default : await loadHlsLib();
      if (!current()) return;
      if (Hls?.isSupported()) {
        this.hls?.destroy();
        const hls = new Hls({
          liveSyncDurationCount: 3, maxBufferLength: 18, enableWorker: true,
          ...(this.am ? { audioPreference: { name: "AM 1926" } } : {}),
        });
        this.hls = hls;
        let manifestReady = false;
        let recovery = null;
        const ownsPlayback = () => current() && this.hls === hls;
        const clearRecovery = () => {
          if (recovery) clearTimeout(recovery.timer);
          recovery = null;
        };
        const checkProgress = () => {
          if (!recovery?.buffered || !ownsPlayback() || v.paused || v.seeking || v.readyState < 2) return;
          const time = v.currentTime;
          if (!Number.isFinite(time)) return;
          if (recovery.start === null || time < recovery.start) recovery.start = time;
          else if (time - recovery.start >= HLS_RECOVERY_PROGRESS_SECONDS) clearRecovery();
        };
        const resetProgress = () => { if (recovery) recovery.start = null; };
        v.addEventListener("timeupdate", checkProgress);
        v.addEventListener("seeking", resetProgress);
        hls.on(Hls.Events.DESTROYING, () => {
          clearRecovery();
          v.removeEventListener("timeupdate", checkProgress);
          v.removeEventListener("seeking", resetProgress);
        });
        hls.on(Hls.Events.FRAG_BUFFERED, (_, data) => {
          if (recovery && data?.frag?.type === "main" && Number.isFinite(data.frag.sn)) recovery.buffered = true;
        });
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!ownsPlayback() || !data?.fatal) return;
          this.lastErrorCode = String(data.details || data.type || "hls_fatal");
          const network = data.type === Hls.ErrorTypes.NETWORK_ERROR;
          const media = data.type === Hls.ErrorTypes.MEDIA_ERROR;
          // The library has already exhausted its own request policy for a fatal error.
          // One further attempt is available until a new segment buffers and playback advances.
          if (!manifestReady || recovery || !(network || media)) {
            this.fail();
            return;
          }
          recovery = { buffered: false, start: null, timer: setTimeout(() => {
            if (!ownsPlayback()) return;
            this.lastErrorCode = "hls_recovery_timeout";
            this.fail();
          }, HLS_RECOVERY_TIMEOUT_MS) };
          try {
            if (network) hls.startLoad();
            else hls.recoverMediaError();
          } catch { this.fail(); }
        });
        if (this.am) {
          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
            if (!ownsPlayback()) return;
            const candidates = hls.audioTracks.filter(track => track.name === "AM 1926");
            if (candidates.length !== 1) { this.fail(); return; }
            const index = hls.audioTracks.indexOf(candidates[0]);
            if (hls.audioTrack !== index) hls.audioTrack = index;
          });
          hls.on(Hls.Events.FRAG_BUFFERED, (_, { frag }) => {
            if (ownsPlayback() && frag.type === "audio" && frag.level === hls.audioTrack &&
                hls.audioTracks[frag.level]?.name === "AM 1926") {
              this.amTrackSelected = true;
            }
          });
        }
        hls.loadSource(url);
        hls.attachMedia(v);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!current()) return;
          manifestReady = true;
          v.play().catch(() => { if (current()) this.fail(); });
        });
        return;
      }
    } catch {}

    if (!current()) return;
    if (v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = url;
      try { await v.play(); } catch { if (current()) this.fail(); }
      return;
    }
    this.fail();
  }

  pause() {
    this.playSeq++;
    clearTimeout(this.amTimer);
    clearTimeout(this.nativeStartTimer);
    clearTimeout(this.pollTimer);
    this.hls?.destroy();
    this.hls = null;
    if (this.video) {
      this.video.hidden = true;
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    }
    if (this.crt) this.crt.canvas.hidden = true;
    this.state = "paused";
    if (this.ctx?.state === "running") setTimeout(() => { if (!this.busy) this.ctx?.suspend?.().catch(() => {}); }, 250);
    this.emit();
  }

  fail() {
    if (this.am && this.busy) {
      const host = this.video.parentElement;
      this.pause();
      this.am = false;
      this.amFallback = true;
      this.play(host);
      return;
    }
    this.playSeq++;
    clearTimeout(this.amTimer);
    clearTimeout(this.nativeStartTimer);
    clearTimeout(this.pollTimer);
    this.hls?.destroy();
    this.hls = null;
    if (this.video) {
      this.video.hidden = true;
      this.video.pause();
      this.video.removeAttribute("src");
    }
    if (this.crt) this.crt.canvas.hidden = true;
    this.state = "off";
    this.emit();
  }

  get canFullscreen() {
    const v = this.video;
    return !!(v && !v.hidden && (v.parentElement?.requestFullscreen || v.webkitEnterFullscreen));
  }

  async enterFullscreen() {
    const v = this.video;
    if (!this.canFullscreen) return false;
    try {
      // The existing tube keeps native fullscreen from introducing a second transport/volume UI.
      if (v.parentElement?.requestFullscreen) await v.parentElement.requestFullscreen();
      else v.webkitEnterFullscreen();
      return true;
    } catch { return false; }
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
          const identityChanged = prev && (js.id !== prev.id || js.music_id !== prev.music_id);
          const changed = !prev
            || js.title !== prev.title
            || js.music_title !== prev.music_title
            || js.composer !== prev.composer
            || js.music_performer !== prev.music_performer
            || js.music_licence !== prev.music_licence;
          this.now = js;
          const hasTitle = js.title || js.music_title;
          const hadTitle = prev?.title || prev?.music_title;
          if (identityChanged || (changed && (hasTitle || hadTitle))) this.emit();
        }
      }
    } catch {}
    if (this.state === "playing") this.pollTimer = setTimeout(() => this.poll(), 12000);
  }
}
