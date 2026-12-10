import { useEffect, useState } from "react";
import { I18N } from "./i18n-full";
import type { NowPlaying } from "./useNowPlaying";
import type { Channel, Lang } from "./usePreferences";
import type { AudioStatus } from "./useRadio";

interface RadioControls {
  status: AudioStatus;
  confirmedChannel: "radio" | "kids" | null;
  play: () => Promise<void>;
  pause: () => void;
}

export function useRadioMediaSession(channel: Channel, lang: Lang, now: NowPlaying | null, { status, confirmedChannel, play, pause }: RadioControls) {
  const [owner, setOwner] = useState<"radio" | "kids" | null>(null);
  const radioChannel = channel === "radio" || channel === "kids" ? channel : null;
  useEffect(() => {
    if (!radioChannel || status === "idle" || status === "off" || status === "error") {
      setOwner(null);
    } else if (status === "paused") {
      // A prior gesture can be resumed from the lock screen on the same channel.
      setOwner((previous) => previous === radioChannel ? previous : null);
    } else {
      setOwner(radioChannel);
    }
  }, [radioChannel, status]);

  const session = owner && owner === radioChannel ? navigator.mediaSession : undefined;
  useEffect(() => {
    if (!session) return;
    let active = true;
    const actions: [MediaSessionAction, () => void][] = [
      ["play", () => { void play().catch(() => {}); }],
      ["pause", pause],
      ["stop", () => { active = false; pause(); setOwner(null); }],
    ];
    const installed: MediaSessionAction[] = [];
    for (const [action, handle] of actions) {
      try {
        session.setActionHandler(action, () => { if (active) handle(); });
        installed.push(action);
      } catch { /* Each platform supports its own subset of actions. */ }
    }
    return () => {
      active = false;
      for (const action of installed) session.setActionHandler(action, null);
      if ("playbackState" in session) session.playbackState = "none";
    };
  }, [session, owner, play, pause]);

  const station = radioChannel ? `${I18N[lang].stationName} · ${I18N[lang][radioChannel]}` : "";
  const title = now?.title || station;
  const artist = now?.artist || "";
  const album = now?.programme ? `${station} · ${now.programme}` : station;
  useEffect(() => {
    if (!session || confirmedChannel !== radioChannel || typeof MediaMetadata !== "function") return;
    const metadata = new MediaMetadata({
      title, artist, album,
      artwork: [
        { src: "/img/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/img/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    });
    session.metadata = metadata;
    return () => { if (session.metadata === metadata) session.metadata = null; };
  }, [session, confirmedChannel, radioChannel, title, artist, album]);

  useEffect(() => {
    if (session && "playbackState" in session) session.playbackState = status === "playing" ? "playing" : status === "paused" ? "paused" : "none";
  }, [session, owner, status]);
}
