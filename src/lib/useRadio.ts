import { prefersNativeAudio, usesSystemVolume, applyMediaLevel } from "./audioCapabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackgroundModeGraph } from "../../app/site/js/background-eq.js";
import { SLEEP_FADE_MS, SLEEP_RESTORE_MS, SleepTransitionGraph, sleepEnvelopeAt, type SleepTransitionMode } from "./sleepTransition";
import type { Channel } from "./usePreferences";

export type AudioStatus = "idle" | "loading" | "playing" | "paused" | "off" | "error" | "reconnecting";
export type ToneLamp = "clean" | "warm" | "am";
export type BgMode = "off" | "my_room" | "living_room" | "cafe";

interface RadioState {
  status: AudioStatus;
  confirmedChannel: "radio" | "kids" | null;
  volume: number;
  muted: boolean;
  lamp: ToneLamp;
  bgMode: BgMode;
  error: string | null;
  // The server AM stream failed to start and the previous tone was restored.
  amFallback: boolean;
}

interface Streams {
  clean: string;
  warm: string;
  // Server-rendered AM for devices that cannot run the Web Audio DSP.
  am?: string;
}

const ownsUrl = (streams: Streams, url: string) =>
  url === streams.clean || url === streams.warm || (streams.am !== undefined && url === streams.am);

const TV_AUDIO = { clean: "/tv/audio.mp3", warm: "/tv/audio.mp3" };
const STREAMS: Record<Channel, Streams> = {
  radio: { clean: "/radio.mp3", warm: "/radio-warm.mp3", am: "/radio-am" },
  kids: { clean: "/radio-kids.mp3", warm: "/radio-kids-warm.mp3" },
  tv: TV_AUDIO,
  tv1948: TV_AUDIO,
};

const INITIAL_STATE: RadioState = {
  status: "idle",
  confirmedChannel: null,
  volume: 0.8,
  muted: false,
  lamp: "warm",
  bgMode: "off",
  error: null,
  amFallback: false,
};

const BACKGROUND_PRESETS = { off: "off", my_room: "room", living_room: "living", cafe: "cafe" } as const;
const RECONNECT_DELAYS = [600, 1500, 3000, 6000, 10000, 15000];
const SLOW_RECONNECT_MS = 30000;
const SLOW_RECONNECT_JITTER_MS = 15000;
const STARTUP_MS = 10000;
const FREEZE_MS = 8000;
const AM_SOFT_FAILURE_LIMIT = 2;
const MEDIA_ERR_NETWORK = 2;
type StartFailure = false | "soft" | "hard";
const CROSSFADE_MS = 100;
const dbToLin = (db: number) => 10 ** (db / 20);

type RadioAudio = HTMLAudioElement & { webkitCurrentPlaybackTargetIsWireless?: boolean };
type AudioRef = { current: HTMLAudioElement | null };
type AnalyserRef = { current: AnalyserNode | null };

function lowPerformance() {
  const perf = new URLSearchParams(window.location.search).get("perf");
  if (perf === "low") return true;
  if (perf === "high") return false;
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  return (navigator.hardwareConcurrency || 4) <= 2 || (deviceMemory || 4) <= 2 ||
    /Android TV|Android.*TV|AFT[A-Z0-9]+|Silk[/]|BRAVIA|SmartTV|SMART-TV|HBBTV|NetCast|Tizen|Web0S|VIDAA|CrKey|TV Bro/i.test(navigator.userAgent);
}

function message(error: unknown) {
  return error instanceof Error ? error.message || error.name : String(error);
}

function playErrorName(error: unknown): string {
  return error instanceof DOMException ? error.name : "";
}

function releaseAudio(audio: HTMLAudioElement) {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

function makeGraph(ctx: AudioContext, audio: HTMLAudioElement, state: RadioState, sleepDeadline: number | null) {
  const lowPerf = lowPerformance();
  const gain = (value: number) => {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  };
  const filter = (type: BiquadFilterType, frequency: number, q = 0.707, db = 0) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    node.gain.value = db;
    return node;
  };
  const chain = (...nodes: AudioNode[]) => {
    for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
  };

  const input = gain(1);
  const mix = gain(1);
  const tones = {
    clean: gain(Number(state.lamp === "clean")),
    warm: gain(Number(state.lamp === "warm")),
    am: gain(Number(state.lamp === "am")),
  };
  chain(input, tones.clean, mix);

  const valve = ctx.createWaveShaper();
  valve.curve = Float32Array.from({ length: 4096 }, (_, i) =>
    Math.tanh((i * 2) / 4095 - 1 + 0.05) - Math.tanh(0.05));
  valve.oversample = lowPerf ? "2x" : "4x";
  const valveOutput = filter("lowpass", 12000);
  chain(input, gain(dbToLin(4)), valve, filter("highpass", 18), gain(dbToLin(-4)),
    filter("peaking", 180, 0.8, 1.5), filter("highshelf", 6500, 0.707, -3),
    valveOutput, tones.warm, mix);

  const detector = ctx.createWaveShaper();
  const bias = Math.tanh(1.4 * 0.08);
  const curve = Float32Array.from({ length: 2048 }, (_, i) =>
    Math.tanh(1.4 * ((i * 2) / 2047 - 1 + 0.08)) - bias);
  const peak = Math.max(Math.abs(curve[0]), Math.abs(curve[curve.length - 1]));
  detector.curve = curve.map((value) => value / peak);
  detector.oversample = "2x";
  const slope = (1.4 * (1 - bias ** 2)) / peak;
  const amInput = filter("highpass", 300);
  chain(valveOutput, amInput, filter("highpass", 300), filter("lowpass", 3000),
    filter("lowpass", 3000), gain(1.6), detector, gain(1.25 / (1.6 * slope)), tones.am, mix);

  const sampleRate = ctx.sampleRate;
  const hiss = ctx.createBuffer(1, sampleRate * 2, sampleRate);
  const hissSamples = hiss.getChannelData(0);
  for (let i = 0; i < hissSamples.length; i++) hissSamples[i] = Math.random() * 2 - 1;

  const crackle = ctx.createBuffer(1, sampleRate * 9, sampleRate);
  const crackleSamples = crackle.getChannelData(0);
  for (let i = 0; i < crackleSamples.length; i++) crackleSamples[i] = (Math.random() * 2 - 1) * 0.004;
  for (let pulse = 0; pulse < Math.floor(9 * 2.6); pulse++) {
    const start = Math.floor(Math.random() * crackleSamples.length);
    const amplitude = (0.15 + Math.random() * 0.55) * (Math.random() < 0.5 ? -1 : 1);
    const length = Math.floor(sampleRate * (0.0006 + Math.random() * 0.003));
    for (let i = 0; i < length && start + i < crackleSamples.length; i++) {
      crackleSamples[start + i] += amplitude * Math.exp(-i / (length / 4)) * (Math.random() * 0.6 + 0.4);
    }
  }

  const hissSource = ctx.createBufferSource();
  hissSource.buffer = hiss;
  hissSource.loop = true;
  const hissGain = gain(0);
  chain(hissSource, filter("bandpass", 2200, 0.6), hissGain, amInput);
  hissSource.start(0, Math.random() * 2);

  const crackleSource = ctx.createBufferSource();
  crackleSource.buffer = crackle;
  crackleSource.loop = true;
  const crackleGain = gain(0);
  chain(crackleSource, crackleGain, amInput);
  crackleSource.start();

  const background = new BackgroundModeGraph(ctx, { lowPerf });
  background.setMode(BACKGROUND_PRESETS[state.bgMode]);
  const sleep = new SleepTransitionGraph(ctx, sleepDeadline);
  const output = gain(state.muted ? 0 : state.volume);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.55;
  mix.connect(background.input);
  chain(background.output, sleep.input);
  chain(sleep.output, output, analyser, ctx.destination);
  ctx.createMediaElementSource(audio).connect(input);
  return { ctx, tones, hissGain, crackleGain, background, sleep, output, analyser };
}

interface Standby {
  audio: RadioAudio;
  url: string;
  cleanup: () => void;
}

interface Fade {
  outgoing: RadioAudio;
  fraction: number;
  timer: number;
}

// Media events and timers read one synchronous state, independent of React's render timing.
class RadioController {
  private state = INITIAL_STATE;
  private urls = STREAMS.radio;
  private audio: RadioAudio;
  private unbindPrimary: () => void = () => {};
  private graph: ReturnType<typeof makeGraph> | null = null;
  private graphUnavailable = false;
  private standby: Standby | null = null;
  private fade: Fade | null = null;
  private activeUrl = "";
  private intended = false;
  private loadId = 0;
  private attempts = 0;
  private watchdog?: number;
  private retry?: number;
  private slowRetryPending = false;
  private suspend?: number;
  private lastProgress = 0;
  private lastTime = 0;
  private hasPlayed = false;
  private sleepDeadline: number | null = null;
  private sleepLevel = 1;
  private sleepRestore: { at: number; from: number } | null = null;
  private sleepTick?: number;

  constructor(
    private readonly audioRef: AudioRef,
    private readonly analyserRef: AnalyserRef,
    private readonly publish: (state: RadioState) => void,
  ) {
    this.audio = this.createAudio();
    this.bindPrimary(this.audio);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("focus", this.onWake);
    window.addEventListener("pageshow", this.onWake);
    document.addEventListener("visibilitychange", this.onWake);
  }

  private update(patch: Partial<RadioState>) {
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }

  private createAudio(): RadioAudio {
    const audio = new Audio();
    audio.preload = "none";
    audio.crossOrigin = "anonymous";
    applyMediaLevel(audio, this.state.volume, this.state.muted);
    audio.setAttribute("x-webkit-airplay", "allow");
    return audio;
  }

  private bindPrimary(audio: RadioAudio) {
    this.unbindPrimary();
    this.audio = audio;
    this.audioRef.current = audio;

    const onPlaying = () => {
      // A retune reuses the element on iOS. Its previous load can still signal
      // playing while the new load has asked to play but has no frames yet.
      if (this.intended && this.activeUrl && !audio.paused && audio.readyState >= audio.HAVE_FUTURE_DATA) {
        this.markPlaying();
      }
    };
    const onWaiting = () => {
      if (this.intended && !this.standby && this.state.status === "playing") {
        this.update({ status: "loading" });
        this.route();
      }
    };
    const onStalled = () => {
      if (!this.intended || this.standby || this.retry !== undefined) return;
      if (this.recordProgress()) return;
      if (audio.paused || Date.now() - this.lastProgress >= 4000) {
        this.scheduleReconnect("The audio stream stalled.", undefined, this.hasPlayed ? false : "soft");
      }
    };
    const onError = () => {
      // A network error may be the listener's connection, not the stream.
      const failure = audio.error?.code === MEDIA_ERR_NETWORK ? "soft" : "hard";
      if (this.activeUrl) this.scheduleReconnect(audio.error?.message || "The audio stream failed.", undefined, failure);
    };
    const onEnded = () => this.scheduleReconnect("The live stream ended.", undefined, this.hasPlayed ? false : "soft");
    const onWireless = () => {
      if (!audio.webkitCurrentPlaybackTargetIsWireless) {
        this.refreshSleep();
        this.update({});
        return;
      }
      const keepAm = this.state.lamp === "am" && this.urls.am && !this.graph;
      this.update({ lamp: this.state.lamp === "am" && !keepAm ? "warm" : this.state.lamp, bgMode: "off" });
      this.route();
      this.refreshSleep();
    };
    const listeners = {
      playing: onPlaying,
      waiting: onWaiting,
      stalled: onStalled,
      error: onError,
      ended: onEnded,
      webkitcurrentplaybacktargetiswirelesschanged: onWireless,
    };
    for (const [event, listener] of Object.entries(listeners)) audio.addEventListener(event, listener);
    this.unbindPrimary = () => {
      for (const [event, listener] of Object.entries(listeners)) audio.removeEventListener(event, listener);
    };
  }

  private audioContext() {
    return window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  }

  private canUseGraph() {
    return !this.graphUnavailable && !prefersNativeAudio() &&
      !this.audio.webkitCurrentPlaybackTargetIsWireless && Boolean(this.audioContext());
  }

  private ensureGraph() {
    if (this.graph) return true;
    const AudioContext = this.audioContext();
    if (!AudioContext || !this.canUseGraph()) return false;
    let ctx: AudioContext | undefined;
    try {
      ctx = new AudioContext();
      this.graph = makeGraph(ctx, this.audio, this.state, this.sleepDeadline);
      this.analyserRef.current = this.graph.analyser;
      window.clearTimeout(this.sleepTick);
      this.sleepLevel = 1;
      this.sleepRestore = null;
      this.applyVolume();
      return true;
    } catch {
      void ctx?.close().catch(() => {});
      this.graphUnavailable = true;
      return false;
    }
  }

  private resumeGraph() {
    window.clearTimeout(this.suspend);
    this.refreshSleep();
    void this.graph?.ctx.resume().catch(() => {});
  }

  get sleepMode(): SleepTransitionMode {
    if (usesSystemVolume() || this.audio.webkitCurrentPlaybackTargetIsWireless) return "pause";
    return this.canUseGraph() ? "soften" : "fade";
  }

  setSleepDeadline(deadline: number | null) {
    if (deadline !== null && !Number.isFinite(deadline)) return;
    if (deadline === this.sleepDeadline) return;
    this.sleepDeadline = deadline;
    this.sleepRestore = this.sleepLevel < 1 && (deadline === null || deadline - Date.now() >= SLEEP_FADE_MS)
      ? { at: Date.now(), from: this.sleepLevel } : null;
    this.graph?.sleep.setDeadline(deadline);
    this.refreshNativeSleep();
  }

  private refreshSleep = () => {
    this.graph?.sleep.refresh();
    this.refreshNativeSleep();
  };

  private refreshNativeSleep = () => {
    window.clearTimeout(this.sleepTick);
    this.sleepTick = undefined;
    if (this.graph || this.sleepMode === "pause") {
      const changed = this.sleepLevel !== 1;
      this.sleepLevel = 1;
      this.sleepRestore = null;
      if (changed) this.applyVolume();
      return;
    }
    const now = Date.now();
    const release = this.sleepRestore;
    const fraction = release ? Math.max(0, Math.min(1, (now - release.at) / SLEEP_RESTORE_MS)) : 1;
    const level = release ? release.from + (1 - release.from) * fraction : sleepEnvelopeAt(this.sleepDeadline, now).gain;
    if (release && fraction === 1) this.sleepRestore = null;
    if (level !== this.sleepLevel) { this.sleepLevel = level; this.applyVolume(); }
    if (this.sleepRestore) this.sleepTick = window.setTimeout(this.refreshNativeSleep, 100);
    else if (this.sleepDeadline !== null && this.sleepDeadline > now) {
      // Native volume cannot use AudioParams. Keep it dormant until the final minute,
      // then use the absolute deadline even if a background tab throttles these ticks.
      const untilFade = this.sleepDeadline - now - SLEEP_FADE_MS;
      this.sleepTick = window.setTimeout(this.refreshNativeSleep,
        untilFade > 0 ? untilFade : Math.min(100, this.sleepDeadline - now));
    }
  };

  private route() {
    const graph = this.graph;
    if (!graph) return;
    const { ctx, tones, hissGain, crackleGain, background } = graph;
    const { lamp, bgMode, status } = this.state;
    for (const tone of ["clean", "warm", "am"] as const) {
      tones[tone].gain.setTargetAtTime(Number(tone === lamp), ctx.currentTime, 0.032);
    }
    const amPlaying = lamp === "am" && status === "playing";
    hissGain.gain.setTargetAtTime(amPlaying ? 0.012 : 0, ctx.currentTime, 0.05);
    crackleGain.gain.setTargetAtTime(amPlaying ? 0.35 : 0, ctx.currentTime, 0.05);
    const preset = BACKGROUND_PRESETS[bgMode];
    if (background.mode !== preset) background.setMode(preset);
  }

  private applyVolume() {
    const { volume, muted } = this.state;
    // A pending channel may have a different saved level. Never apply
    // its audible output to the old programme, including on retry.
    const outgoing = this.activeUrl && !ownsUrl(this.urls, this.activeUrl);
    const quiet = muted || volume === 0 || Boolean(outgoing);
    this.audio.muted = quiet;
    if (this.graph) {
      this.audio.volume = 1;
      const { ctx, output } = this.graph;
      const target = quiet ? 0 : volume;
      output.gain.cancelScheduledValues(ctx.currentTime);
      if (ctx.state === "running") output.gain.setTargetAtTime(target, ctx.currentTime, 0.02);
      else output.gain.value = target;
    } else if (!usesSystemVolume()) {
      this.audio.volume = volume * this.sleepLevel * (this.fade?.fraction ?? 1);
    }
    if (this.fade) {
      this.fade.outgoing.volume = volume * this.sleepLevel * (1 - this.fade.fraction);
      this.fade.outgoing.muted = quiet;
    }
  }

  private targetUrl() {
    if (this.graph || this.state.lamp === "clean") return this.urls.clean;
    return this.state.lamp === "am" && this.urls.am ? this.urls.am : this.urls.warm;
  }

  private clearRetry() {
    window.clearTimeout(this.retry);
    this.retry = undefined;
    this.slowRetryPending = false;
  }

  private resetProgress() {
    this.lastProgress = Date.now();
    this.lastTime = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
  }

  private markPlaying() {
    // A late event from a retired channel cannot cancel the new one's retry.
    if (!ownsUrl(this.urls, this.activeUrl)) return;
    if (this.urls.am && this.activeUrl === this.urls.am) {
      this.amPlayed = true;
      this.amSoftFailures = 0;
    }
    this.clearRetry();
    this.attempts = 0;
    this.hasPlayed = true;
    this.resetProgress();
    const confirmedChannel = (["radio", "kids"] as const).find((channel) =>
      ownsUrl(STREAMS[channel], this.activeUrl)) ?? null;
    this.update({ status: "playing", confirmedChannel, error: null });
    this.route();
  }

  private recordProgress() {
    const time = this.audio.currentTime;
    if (this.audio.paused || !Number.isFinite(time) || time <= this.lastTime + 0.05) return false;
    this.lastTime = time;
    this.lastProgress = Date.now();
    this.attempts = 0;
    if (this.state.status !== "playing") this.markPlaying();
    return true;
  }

  private checkWatchdog = () => {
    if (!this.intended || this.standby || this.retry !== undefined) return;
    // Silent MP3 frames still advance the media clock.
    const limit = this.hasPlayed ? FREEZE_MS : STARTUP_MS;
    if (!this.recordProgress() && Date.now() - this.lastProgress >= limit) {
      // Never advancing before the first frame is a start failure.
      this.scheduleReconnect("The audio stream stopped advancing.", undefined, this.hasPlayed ? false : "soft");
    }
  };

  // Server-rendered AM bookkeeping for devices without Web Audio.
  private lastPlainTone: "clean" | "warm" = "warm";
  private amPlayed = false;
  private amSoftFailures = 0;

  // `failure` says how a start failed before the first frame: "hard" for a
  // refused start or a non-network element error; "soft" for a stall, an early
  // end, a watchdog or a network error, which a flaky connection also causes.
  // false covers drops after playback and the network coming back.
  private scheduleReconnect(error: string, delay?: number, failure: StartFailure = false) {
    if (!this.intended || this.standby || (this.retry !== undefined && delay === undefined)) return;
    this.clearRetry();
    this.finishFade();
    // Wait for the online event without spending the retry budget offline.
    if (navigator.onLine === false) {
      if (this.state.status !== "reconnecting") {
        this.update({ status: "reconnecting", error });
        this.route();
      }
      return;
    }
    if (!this.graph && this.urls.am && this.activeUrl === this.urls.am && this.state.lamp === "am") {
      // Once AM has played it reconnects like any other tone. Only an AM
      // stream that fails to start while online returns to the last plain tone.
      // A soft failure retries AM once before giving it up.
      if (failure && !this.amPlayed &&
          (failure === "hard" || ++this.amSoftFailures >= AM_SOFT_FAILURE_LIMIT)) {
        // Retire AM before the retry delay. Otherwise a late first frame can
        // play under the previous tone's lamp and cancel its pending load.
        ++this.loadId;
        this.activeUrl = "";
        releaseAudio(this.audio);
        this.update({ lamp: this.lastPlainTone, amFallback: true });
      }
    }
    // The listener never pressed stop: after the fast budget keep trying
    // slowly, jittered so open tabs do not hit a restarting server together.
    const slowWait = delay === undefined && this.attempts >= RECONNECT_DELAYS.length;
    const wait = delay ?? (slowWait
      ? SLOW_RECONNECT_MS + Math.random() * SLOW_RECONNECT_JITTER_MS
      : RECONNECT_DELAYS[this.attempts]);
    this.update({ status: "reconnecting", error });
    this.route();
    this.retry = window.setTimeout(() => {
      this.retry = undefined;
      this.slowRetryPending = false;
      if (!this.intended || navigator.onLine === false) return;
      this.attempts++;
      void this.startStream(true);
    }, wait);
    this.slowRetryPending = slowWait;
  }

  // Accelerate a pending slow wait once. Do not interrupt an in-flight start
  // or postpone a wait that has already been accelerated.
  private onWake = () => {
    this.refreshSleep();
    if (!this.intended || this.state.status !== "reconnecting" ||
        this.retry === undefined || !this.slowRetryPending) return;
    if (document.visibilityState === "hidden") return;
    this.scheduleReconnect(this.state.error ?? "Reconnecting after the page returned.", 150);
  };

  private onOnline = () => {
    if (!this.intended || (this.state.status !== "loading" && this.state.status !== "reconnecting")) return;
    this.attempts = 0;
    this.scheduleReconnect(this.state.error ?? "Reconnecting after the network returned.", 150);
  };

  private async startStream(reconnect = false) {
    this.clearRetry();
    this.abortStandby();
    this.finishFade();
    const audio = this.audio;
    const id = ++this.loadId;
    const target = this.targetUrl();
    this.activeUrl = target;
    this.hasPlayed = false;
    // A fresh load must prove AM again; a reconnect of the same AM stream keeps it.
    if (!reconnect) {
      this.amPlayed = false;
      this.amSoftFailures = 0;
    }
    this.resumeGraph();

    try {
      audio.pause();
      // The edge serves /radio-am only without a query string; load() alone restarts it.
      const bust = reconnect && target !== this.urls.am;
      audio.src = bust ? target + (target.includes("?") ? "&" : "?") + "_r=" + Date.now() : target;
      this.applyVolume();
      if (reconnect) audio.load();
      this.resetProgress();
      this.watchdog ??= window.setInterval(this.checkWatchdog, 2000);
      await audio.play();
    } catch (error) {
      if (!this.intended || id !== this.loadId) return;
      const name = playErrorName(error);
      if (name === "NotAllowedError") this.stop("off", message(error));
      else if (name !== "AbortError") this.scheduleReconnect(message(error), undefined, "hard");
    }
  }

  private abortStandby() {
    const standby = this.standby;
    if (!standby) return;
    this.standby = null;
    standby.cleanup();
    releaseAudio(standby.audio);
  }

  private finishFade() {
    const fade = this.fade;
    if (!fade) return;
    this.fade = null;
    window.clearInterval(fade.timer);
    releaseAudio(fade.outgoing);
    this.applyVolume();
  }

  private swapDeck(url: string) {
    this.finishFade();
    if (this.standby?.url === url) return;
    this.abortStandby();
    if (url === this.activeUrl) return;

    const audio = this.createAudio();
    const outgoing = this.audio;
    audio.preload = "auto";
    audio.muted = true;
    const commit = () => {
      if (!this.intended || this.standby?.audio !== audio) return;
      cleanup();
      this.standby = null;
      ++this.loadId;
      this.activeUrl = url;
      this.bindPrimary(audio);

      if (!outgoing.muted && !outgoing.paused && !outgoing.ended &&
          !outgoing.webkitCurrentPlaybackTargetIsWireless && this.state.volume > 0 && !this.state.muted) {
        const started = Date.now();
        const timer = window.setInterval(() => {
          if (!this.fade) return;
          this.fade.fraction = Math.min(1, (Date.now() - started) / CROSSFADE_MS);
          if (this.fade.fraction >= 1) this.finishFade();
          else this.applyVolume();
        }, 16);
        this.fade = { outgoing, fraction: 0, timer };
      } else {
        releaseAudio(outgoing);
      }
      this.applyVolume();
      this.markPlaying();
    };
    const fail = () => {
      if (this.standby?.audio !== audio) return;
      this.abortStandby();
      if (url === this.urls.am) {
        // The AM stream is optional: keep the tone that is still playing.
        const kept = this.activeUrl === this.urls.warm ? "warm" : "clean";
        this.update({ lamp: kept, amFallback: true });
        if (outgoing.paused || outgoing.ended || outgoing.error || !ownsUrl(this.urls, this.activeUrl)) {
          this.scheduleReconnect("The audio stream failed.");
        }
        return;
      }
      const error = "The standby audio stream did not start.";
      if (outgoing.paused || outgoing.ended || outgoing.error || !ownsUrl(this.urls, this.activeUrl)) {
        this.scheduleReconnect(error);
      } else {
        // The previous stream is still audible: keep its tone instead of reporting the radio offline.
        const playing: ToneLamp = this.urls.am && this.activeUrl === this.urls.am ? "am"
          : this.activeUrl === this.urls.warm ? "warm" : "clean";
        this.update({ lamp: playing });
      }
    };
    const timer = window.setTimeout(fail, STARTUP_MS);
    const cleanup = () => {
      window.clearTimeout(timer);
      audio.removeEventListener("playing", commit);
      audio.removeEventListener("error", fail);
      audio.removeEventListener("ended", fail);
    };
    this.standby = { audio, url, cleanup };
    audio.addEventListener("playing", commit);
    audio.addEventListener("error", fail);
    audio.addEventListener("ended", fail);
    audio.src = url;
    void audio.play().catch(fail);
  }

  private tune() {
    if (!this.intended) return;
    // Keep the user-activated element on iOS. A standby deck would
    // unmute from an asynchronous playing event outside the tap.
    if (!usesSystemVolume() && !this.graph && this.state.status === "playing") {
      this.swapDeck(this.targetUrl());
    } else if (this.activeUrl !== this.targetUrl()) {
      this.update({ status: "loading", error: null });
      this.route();
      void this.startStream();
    }
  }

  setChannel(channel: Channel, volume: number) {
    const urls = STREAMS[channel];
    const changed = this.urls !== urls;
    this.urls = urls;
    this.setVolume(volume);
    if (changed) {
      if (this.state.lamp === "am" && !urls.am && !this.canUseGraph()) this.update({ lamp: "warm" });
      if (this.state.amFallback) this.update({ amFallback: false });
      this.attempts = 0;
      this.tune();
    }
  }

  async play() {
    if (this.intended) return;
    this.intended = true;
    this.attempts = 0;
    this.update({ status: "loading", error: null });
    const dropAm = this.state.lamp === "am" && !this.urls.am;
    if (!this.ensureGraph() && (dropAm || this.state.bgMode !== "off")) {
      this.update({ lamp: dropAm ? "warm" : this.state.lamp, bgMode: "off" });
    }
    this.route();
    try {
      const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
      if (audioSession) audioSession.type = "playback";
    } catch {
      // Audio Session support is optional.
    }
    await this.startStream();
  }

  private stop(status: "paused" | "off", error: string | null = null) {
    this.intended = false;
    ++this.loadId;
    this.attempts = 0;
    this.clearRetry();
    window.clearInterval(this.watchdog);
    this.watchdog = undefined;
    this.abortStandby();
    this.finishFade();
    this.activeUrl = "";
    releaseAudio(this.audio);
    this.update({ status, error, amFallback: false });
    this.route();
    window.clearTimeout(this.suspend);
    if (this.graph) {
      const { ctx } = this.graph;
      this.suspend = window.setTimeout(() => { void ctx.suspend().catch(() => {}); }, 300);
    }
  }

  pause() {
    this.stop("paused");
  }

  setVolume(value: number) {
    const volume = Math.max(0, Math.min(1, Number(value) || 0));
    this.update({ volume, muted: volume === 0 });
    this.applyVolume();
  }

  setTone(lamp: ToneLamp) {
    if (lamp === "am" && !this.canUseGraph() && !this.urls.am) {
      this.update({ error: "AM tone requires Web Audio." });
      return;
    }
    // Remember the tone actually on before AM, including one forced by a channel switch.
    const current = this.state.lamp;
    if (lamp !== "am") this.lastPlainTone = lamp;
    else if (current !== "am") this.lastPlainTone = current;
    this.update({ lamp, error: null, amFallback: false });
    this.route();
    this.tune();
  }

  setBackgroundMode(bgMode: BgMode) {
    if (bgMode !== "off" && !this.canUseGraph()) {
      this.update({ error: "Background Mode requires Web Audio." });
      return;
    }
    this.update({ bgMode, error: null });
    this.route();
  }

  dispose() {
    this.intended = false;
    ++this.loadId;
    this.clearRetry();
    window.clearInterval(this.watchdog);
    window.clearTimeout(this.suspend);
    window.clearTimeout(this.sleepTick);
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("focus", this.onWake);
    window.removeEventListener("pageshow", this.onWake);
    document.removeEventListener("visibilitychange", this.onWake);
    this.abortStandby();
    this.finishFade();
    this.unbindPrimary();
    releaseAudio(this.audio);
    this.audioRef.current = null;
    this.analyserRef.current = null;
    if (this.graph) {
      window.clearTimeout(this.graph.background._discTimer);
      this.graph.sleep.dispose();
      void this.graph.ctx.close().catch(() => {});
      this.graph = null;
    }
  }
}

interface ChannelLevel { volume: number; lastAudible: number }

function readChannelLevel(channel: Channel): ChannelLevel {
  const fallback = INITIAL_STATE.volume;
  const read = (key: string, defaultValue: number) => {
    try {
      const raw = localStorage.getItem(`patefona:volume${key}`);
      if (raw === null) return defaultValue;
      const percent: unknown = JSON.parse(raw);
      if (typeof percent !== "number" || !Number.isFinite(percent)) return defaultValue;
      return Math.max(0, Math.min(100, Math.round(percent))) / 100;
    } catch { return defaultValue; }
  };
  const volume = read(`:${channel}`, read("", fallback));
  return { volume, lastAudible: volume || read(`:${channel}:unmuted`, fallback) || fallback };
}

export function useRadio(channel: Channel, enabled = true) {
  const [state, setState] = useState<RadioState>(INITIAL_STATE);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const controller = useRef<RadioController | null>(null);
  const levels = useRef<Partial<Record<Channel, ChannelLevel>>>({});
  const activeChannel = useRef(channel);
  activeChannel.current = channel;

  useEffect(() => {
    try {
      const radio = new RadioController(audioRef, analyserRef, setState);
      controller.current = radio;
      return () => {
        controller.current = null;
        radio.dispose();
      };
    } catch (error) {
      setState({ ...INITIAL_STATE, status: "error", error: message(error) });
    }
  }, []);

  useEffect(() => {
    const level = levels.current[channel] ??= readChannelLevel(channel);
    if (enabled) controller.current?.setChannel(channel, level.volume);
    else {
      controller.current?.pause();
      controller.current?.setVolume(level.volume);
    }
  }, [channel, enabled]);

  const play = useCallback(async () => { await controller.current?.play(); }, []);
  const pause = useCallback(() => controller.current?.pause(), []);
  const setVolume = useCallback((value: number) => {
    if (!Number.isFinite(value)) return;
    const volume = Math.max(0, Math.min(1, value));
    const previous = levels.current[channel] ?? readChannelLevel(channel);
    const lastAudible = volume || previous.lastAudible;
    levels.current[channel] = { volume, lastAudible };
    if (activeChannel.current === channel) controller.current?.setVolume(volume);
    try {
      const key = `patefona:volume:${channel}`;
      localStorage.setItem(key, JSON.stringify(Math.round(volume * 100)));
      if (volume === 0) localStorage.setItem(`${key}:unmuted`, JSON.stringify(Math.round(lastAudible * 100)));
    } catch { /* Controls also work when browser storage is unavailable. */ }
  }, [channel]);
  const setMuted = useCallback((muted: boolean) => {
    const level = levels.current[channel] ?? readChannelLevel(channel);
    if (muted !== (level.volume === 0)) setVolume(muted ? 0 : level.lastAudible);
  }, [channel, setVolume]);
  const toggleMute = useCallback(() => {
    const level = levels.current[channel] ?? readChannelLevel(channel);
    setVolume(level.volume === 0 ? level.lastAudible : 0);
  }, [channel, setVolume]);
  const setTone = useCallback((lamp: ToneLamp) => controller.current?.setTone(lamp), []);
  const setBackgroundMode = useCallback((mode: BgMode) => controller.current?.setBackgroundMode(mode), []);
  const setSleepDeadline = useCallback((deadline: number | null) => controller.current?.setSleepDeadline(deadline), []);

  const dspAvailable = !prefersNativeAudio() && Boolean(window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  // AM: in-graph DSP where Web Audio works, otherwise the server-rendered stream if this channel has one.
  const amAvailable = dspAvailable || Boolean(STREAMS[channel].am);
  const sleepMode: SleepTransitionMode = controller.current?.sleepMode ?? (usesSystemVolume() ? "pause" : dspAvailable ? "soften" : "fade");
  return { ...state, play, pause, setVolume, setMuted, toggleMute, setTone, setBackgroundMode, setSleepDeadline, sleepMode, audioRef, analyserRef, dspAvailable, amAvailable };
}
