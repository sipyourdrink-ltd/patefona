import { useCallback, useEffect, useRef, useState } from "react";
import type Hls from "hls.js";
import { BackgroundModeGraph } from "../../app/site/js/background-eq.js";
import type { BgMode, ToneLamp } from "./useRadio";

type TvTone = "clean" | "am";
const AM_TRACK = "AM 1926";
const backgroundModes = { off: "off", my_room: "room", living_room: "living", cafe: "cafe" } as const;
type NativeTrack = { label: string; enabled: boolean };
type NativeTracks = EventTarget & ArrayLike<NativeTrack>;
type TvGraph = { ctx: AudioContext; background: BackgroundModeGraph; source: MediaElementAudioSourceNode; analyser: AnalyserNode };
const audioContextType = () => window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

type TvStatus = "idle" | "loading" | "playing" | "paused" | "error";

function prefersNativeHls() {
  const { platform, maxTouchPoints, userAgent } = navigator;
  const isIOS = /iP(hone|ad|od)/.test(platform) || (platform === "MacIntel" && maxTouchPoints > 1);
  return isIOS || /^((?!chrome|chromium|crios|fxios|fxa|edg|opr|opios|vivaldi|brave|duckduckgo|yandex|samsungbrowser|ucbrowser|android).)*safari/i.test(userAgent);
}

export function useTvHls(src: string, amSrc = "") {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState<TvStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [volume, setVolumeState] = useState(0.8);
  const [muted, setMuted] = useState(false);

  const intendsPlayback = useRef(false);
  const toneRef = useRef<TvTone>("clean");
  const [lamp, setLamp] = useState<TvTone>("clean");
  const [amFallback, setAmFallback] = useState(false);
  const [bgMode, setBgMode] = useState<BgMode>("off");
  const bgModeRef = useRef<BgMode>("off");
  const graph = useRef<TvGraph | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const [graphFailed, setGraphFailed] = useState(false);
  const dspAvailable = !prefersNativeHls() && Boolean(audioContextType()) && !graphFailed;
  const applyBackground = useCallback((video: HTMLVideoElement, mode: BgMode) => {
    if (prefersNativeHls()) return;
    const Context = audioContextType();
    if (!Context) return;
    let ctx: AudioContext | undefined;
    try {
      if (!graph.current) {
        ctx = new Context();
        const background = new BackgroundModeGraph(ctx, { lowPerf: (navigator.hardwareConcurrency || 4) <= 2 });
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        background.output.connect(analyser);
        analyser.connect(ctx.destination);
        // Bind last: Web Audio allows just one source node per media element.
        const source = ctx.createMediaElementSource(video);
        source.connect(background.input);
        graph.current = { ctx, background, source, analyser };
        analyserRef.current = analyser;
      }
      const current = graph.current;
      current.background.setMode(backgroundModes[mode]);
      if (current.ctx.state !== "closed") void current.ctx.resume().catch(() => {});
    } catch {
      if (ctx && !graph.current) void ctx.close().catch(() => {});
      graph.current?.background.setMode("off");
      bgModeRef.current = "off";
      setBgMode("off");
      setGraphFailed(true);
    }
  }, []);

  const setBackgroundMode = useCallback((mode: BgMode) => {
    if (mode !== "off" && !dspAvailable) return;
    bgModeRef.current = mode;
    setBgMode(mode);
    if (videoRef.current && stopRef.current) applyBackground(videoRef.current, mode);
  }, [applyBackground, dspAvailable]);

  useEffect(() => {
    stopRef.current?.();
    setStatus("idle");
    setError(null);
    setGraphFailed(false);
    setAmFallback(false);
    return () => {
      stopRef.current?.();
      if (graph.current) {
        const { ctx, source, analyser } = graph.current;
        source.disconnect();
        analyser.disconnect();
        void ctx.close().catch(() => {});
        graph.current = null;
        analyserRef.current = null;
      }
    };
  }, [src, amSrc]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.volume = volume;
      video.muted = muted || volume === 0;
    }
  });

  const startTransport = useCallback(async function startTransport(tone: TvTone) {
    const element = videoRef.current;
    if (!element || !src) return;
    intendsPlayback.current = true;
    if (stopRef.current) {
      try { await element.play(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setStatus("error"); }
      return;
    }
    const video = element;
    const url = tone === "am" ? amSrc : src;
    const nativeTracks = (video as HTMLVideoElement & { audioTracks?: NativeTracks }).audioTracks;
    let selectedAm = false;
    let lastProgress: number | undefined;
    let amTimer: ReturnType<typeof setTimeout> | undefined;
    applyBackground(video, bgModeRef.current);

    let hls: Hls | undefined;
    let stopped = false;
    let triedNative = false;
    let usingNative = false;
    let playbackAttempt = 0;
    let manifestParsed = false;
    let retriedNetwork = false;
    let retriedMedia = false;
    let resumeOnCanPlay = false;
    const canPlayNative = Boolean(video.canPlayType("application/vnd.apple.mpegurl"));

    function stop() {
      stopped = true;
      intendsPlayback.current = false;
      clearTimeout(amTimer);
      stopRef.current = null;
      nativeTracks?.removeEventListener?.("addtrack", selectNativeAm);
      video.removeEventListener("loadedmetadata", selectNativeAm);
      video.removeEventListener("timeupdate", onProgress);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("error", onNativeError);
      hls?.destroy();
      video.pause();
      video.removeAttribute("src");
      video.load();
    }

    function fail(message: string) {
      if (stopped) return;
      const wasPlaying = intendsPlayback.current;
      stop();
      if (tone === "am" && wasPlaying) {
        toneRef.current = "clean";
        setLamp("clean");
        setAmFallback(true);
        void startTransport("clean");
        return;
      }
      setError(message);
      setStatus("error");
    }

    function watchAm() {
      clearTimeout(amTimer);
      if (tone === "am") amTimer = setTimeout(() => fail("AM audio did not advance"), 15_000);
    }
    function selectNativeAm() {
      if (!usingNative || tone !== "am" || !nativeTracks) return;
      const tracks = Array.from(nativeTracks);
      const candidates = tracks.filter((track) => track.label === AM_TRACK);
      if (candidates.length !== 1) return;
      for (const track of tracks) track.enabled = track === candidates[0];
      selectedAm = candidates[0].enabled;
    }
    function onProgress() {
      if (!selectedAm || stopped || video.paused || video.seeking || video.readyState < 2) return;
      if (lastProgress === undefined || video.currentTime < lastProgress) lastProgress = video.currentTime;
      if (video.currentTime - lastProgress < 1) return;
      lastProgress = video.currentTime;
      setStatus("playing");
      watchAm();
    }
    function onPlaying() {
      intendsPlayback.current = true;
      if (tone === "am") { selectNativeAm(); watchAm(); }
      else setStatus("playing");
    }

    function onWaiting() {
      if (!video.paused) setStatus("loading");
    }

    function onPause() {
      if (stopped) return;
      intendsPlayback.current = false;
      clearTimeout(amTimer);
      setStatus("paused");
    }

    function onCanPlay() {
      if (resumeOnCanPlay) {
        resumeOnCanPlay = false;
        void startPlayback();
      }
    }

    function onNativeError() {
      if (!usingNative || !video.error) return;
      const { code, message } = video.error;
      void attachHls(message || `Native HLS error ${code}`);
    }

    async function startPlayback() {
      const attempt = ++playbackAttempt;
      try {
        await video.play();
      } catch (cause) {
        if (stopped || attempt !== playbackAttempt) return;
        const message = cause instanceof Error ? cause.message || cause.name : String(cause);
        if (cause instanceof DOMException && cause.name === "NotAllowedError") {
          // An OS or browser gesture gate applies to either rendition.
          stop();
          setError(message);
          setStatus("paused");
        } else if (usingNative && cause instanceof DOMException && cause.name === "NotSupportedError") {
          await attachHls(message);
        } else {
          fail(message);
        }
      }
    }

    function attachNative() {
      triedNative = true;
      usingNative = true;
      video.src = url;
      return startPlayback();
    }

    async function attachHls(nativeError?: string) {
      if (usingNative) {
        usingNative = false;
        playbackAttempt++;
        video.removeAttribute("src");
        video.load();
      }

      try {
        const { default: HlsPlayer } = await import("hls.js");
        if (stopped) return;
        if (HlsPlayer.isSupported()) {
          const player = new HlsPlayer({
            liveSyncDurationCount: 3,
            maxBufferLength: 18,
            enableWorker: true,
            lowLatencyMode: false,
          });
          hls = player;
          if (tone === "am") {
            player.on(HlsPlayer.Events.AUDIO_TRACKS_UPDATED, () => {
              if (stopped) return;
              const matches = player.audioTracks.filter((track) => track.name === AM_TRACK);
              if (matches.length !== 1) { fail("Missing or ambiguous AM audio track"); return; }
              const index = player.audioTracks.indexOf(matches[0]);
              if (player.audioTrack !== index) player.audioTrack = index;
            });
            player.on(HlsPlayer.Events.FRAG_BUFFERED, (_event, { frag }) => {
              if (!stopped && frag.type === "audio" && frag.level === player.audioTrack && player.audioTracks[frag.level]?.name === AM_TRACK) selectedAm = true;
            });
          }

          player.on(HlsPlayer.Events.MANIFEST_PARSED, () => {
            if (stopped || manifestParsed) return;
            manifestParsed = true;
            void startPlayback();
          });
          player.on(HlsPlayer.Events.ERROR, (_event, data) => {
            if (stopped || !data.fatal) return;

            if (data.type === HlsPlayer.ErrorTypes.NETWORK_ERROR && !retriedNetwork) {
              retriedNetwork = true;
              setStatus("loading");
              if (manifestParsed) player.startLoad();
              else player.loadSource(url);
              return;
            }

            if (data.type === HlsPlayer.ErrorTypes.MEDIA_ERROR && !retriedMedia) {
              retriedMedia = true;
              playbackAttempt++;
              resumeOnCanPlay = manifestParsed;
              setStatus("loading");
              player.recoverMediaError();
              return;
            }

            fail(data.details || data.type || "HLS playback failed");
          });
          player.loadSource(url);
          player.attachMedia(video);
          return;
        }
      } catch (cause) {
        if (stopped) return;
        hls?.destroy();
        hls = undefined;
        if (!canPlayNative || triedNative) {
          fail(nativeError || (cause instanceof Error ? cause.message : String(cause)));
          return;
        }
      }

      if (canPlayNative && !triedNative) await attachNative();
      else fail(nativeError || "HLS is not supported");
    }

    stopRef.current = stop;
    setError(null);
    setStatus("loading");
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    if (tone === "am") {
      nativeTracks?.addEventListener?.("addtrack", selectNativeAm);
      video.addEventListener("loadedmetadata", selectNativeAm);
      video.addEventListener("timeupdate", onProgress);
      watchAm();
    }
    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("pause", onPause);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("error", onNativeError);

    if (canPlayNative && prefersNativeHls()) await attachNative();
    else await attachHls();
  }, [src, amSrc, applyBackground]);

  const play = useCallback(() => startTransport(toneRef.current), [startTransport]);
  const setTone = useCallback((tone: ToneLamp) => {
    if (!src || tone === "warm" || (tone === "am" && !amSrc) || tone === toneRef.current) return;
    toneRef.current = tone;
    setLamp(tone);
    setAmFallback(false);
    if (stopRef.current) {
      const resume = intendsPlayback.current;
      stopRef.current();
      if (resume) void startTransport(tone);
    }
  }, [amSrc, src, startTransport]);

  const pause = useCallback(() => {
    stopRef.current?.();
    if (graph.current?.ctx.state === "running") void graph.current.ctx.suspend().catch(() => {});
    setError(null);
    setStatus("paused");
  }, []);

  const setVolume = useCallback((value: number) => {
    setVolumeState(Math.max(0, Math.min(1, value || 0)));
  }, []);

  const toggleMute = useCallback(() => setMuted((value) => !value), []);

  return { videoRef, analyserRef, status, error, play, pause, lamp, setTone, amFallback, amAvailable: Boolean(amSrc), bgMode, setBackgroundMode, dspAvailable, setVolume, toggleMute, volume, muted: muted || volume === 0, hasSource: Boolean(stopRef.current) };
}
