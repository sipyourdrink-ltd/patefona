import { useCallback, useEffect, useRef, useState } from "react";
import type Hls from "hls.js";

type TvStatus = "idle" | "loading" | "playing" | "paused" | "error";

function prefersNativeHls() {
  const { platform, maxTouchPoints, userAgent } = navigator;
  const isIOS = /iP(hone|ad|od)/.test(platform) || (platform === "MacIntel" && maxTouchPoints > 1);
  return isIOS || /^((?!chrome|chromium|crios|fxios|fxa|edg|opr|opios|vivaldi|brave|duckduckgo|yandex|samsungbrowser|ucbrowser|android).)*safari/i.test(userAgent);
}

export function useTvHls(src: string) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState<TvStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [volume, setVolumeState] = useState(0.8);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    stopRef.current?.();
    setStatus("idle");
    setError(null);
    return () => stopRef.current?.();
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.volume = volume;
      video.muted = muted || volume === 0;
    }
  });

  const play = useCallback(async () => {
    const element = videoRef.current;
    if (!element || !src) return;
    if (stopRef.current) {
      try { await element.play(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setStatus("error"); }
      return;
    }
    const video = element;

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
      stopRef.current = null;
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
      stop();
      setError(message);
      setStatus("error");
    }

    function onPlaying() {
      setStatus("playing");
    }

    function onWaiting() {
      if (!video.paused) setStatus("loading");
    }

    function onPause() { if (!stopped) setStatus("paused"); }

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
        if (usingNative && cause instanceof DOMException && cause.name === "NotSupportedError") {
          await attachHls(message);
        } else {
          fail(message);
        }
      }
    }

    function attachNative() {
      triedNative = true;
      usingNative = true;
      video.src = src;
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
              else player.loadSource(src);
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
          player.loadSource(src);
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
    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("pause", onPause);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("error", onNativeError);

    if (canPlayNative && prefersNativeHls()) await attachNative();
    else await attachHls();
  }, [src]);

  const pause = useCallback(() => {
    stopRef.current?.();
    setError(null);
    setStatus("paused");
  }, []);

  const setVolume = useCallback((value: number) => {
    setVolumeState(Math.max(0, Math.min(1, value || 0)));
  }, []);

  const toggleMute = useCallback(() => setMuted((value) => !value), []);

  return { videoRef, status, error, play, pause, setVolume, toggleMute, volume, muted: muted || volume === 0, hasSource: Boolean(stopRef.current) };
}
