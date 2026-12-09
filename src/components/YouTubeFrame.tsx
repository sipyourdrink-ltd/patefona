import { useEffect, useRef, useState } from "react";

export interface YouTubePlayer {
  destroy(): void;
  getIframe(): HTMLIFrameElement;
  playVideo(): void;
  pauseVideo(): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
}

interface YouTubeApi {
  Player: new (
    iframe: HTMLIFrameElement,
    options: {
      events: {
        onReady: (event: { target: YouTubePlayer }) => void;
        onError: (event: { data: number }) => void;
      };
    },
  ) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const apiUrl = "https://www.youtube.com/iframe_api";
let apiPromise: Promise<YouTubeApi> | undefined;

function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);

  apiPromise ??= new Promise<YouTubeApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${apiUrl}"]`);
    const script = existing ?? document.createElement("script");
    const previousReady = window.onYouTubeIframeAPIReady;

    function cleanup() {
      window.clearTimeout(timeout);
      script.removeEventListener("error", onError);
      if (window.onYouTubeIframeAPIReady === onReady) window.onYouTubeIframeAPIReady = previousReady;
    }

    function onError() {
      cleanup();
      if (!existing) script.remove();
      reject(new Error("Could not load the YouTube player API"));
    }

    function onReady() {
      if (window.YT?.Player) {
        cleanup();
        resolve(window.YT);
      } else {
        onError();
      }
      previousReady?.();
    }

    const timeout = window.setTimeout(onError, 15_000);
    script.addEventListener("error", onError);
    window.onYouTubeIframeAPIReady = onReady;
    if (!existing) {
      script.src = apiUrl;
      script.async = true;
      document.head.append(script);
    }
  }).catch((cause) => {
    apiPromise = undefined;
    throw cause;
  });

  return apiPromise;
}

export function YouTubeFrame({
  videoId,
  onReady,
}: {
  videoId: string;
  onReady?: (player: YouTubePlayer) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    const mount = mountRef.current;
    setError(null);
    if (!mount || !videoId) return;

    let active = true;
    let player: YouTubePlayer | undefined;
    let iframe: HTMLIFrameElement | undefined;

    loadYouTubeApi().then((api) => {
      if (!active) return;

      const url = new URL(`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`);
      url.search = new URLSearchParams({
        enablejsapi: "1",
        origin: window.location.origin,
        playsinline: "1",
        rel: "0",
      }).toString();

      // Keep the API-owned iframe inside a persistent React-owned mount.
      iframe = document.createElement("iframe");
      iframe.title = "YouTube video player";
      iframe.src = url.href;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      iframe.allowFullscreen = true;
      Object.assign(iframe.style, { display: "block", width: "100%", height: "100%", border: "0" });
      mount.append(iframe);

      player = new api.Player(iframe, {
        events: {
          onReady: ({ target }) => {
            if (active) onReadyRef.current?.(target);
          },
          onError: ({ data }) => {
            if (active) setError(`YouTube error ${data}`);
          },
        },
      });
    }).catch((cause: unknown) => {
      if (active) {
        iframe?.remove();
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });

    return () => {
      active = false;
      try {
        player?.destroy();
      } finally {
        iframe?.remove();
      }
    };
  }, [videoId]);

  // Mount only in the front-facing cabinet, with the entire iframe visible.
  return (
    <div className="youtube-frame" style={{ width: "100%", height: "100%", minWidth: 200, minHeight: 200 }}>
      {error && <div className="notice notice--error" role="alert">{error}</div>}
      <div ref={mountRef} style={{ width: "100%", height: "100%", minHeight: 200 }} />
    </div>
  );
}
