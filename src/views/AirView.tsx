import { HomeLanguages } from "../components/HomeLanguages";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SKINS, type Prefs } from "../lib/usePreferences";
import { ListeningBar } from "../components/ListeningBar";
import { SleepTimer } from "../components/SleepTimer";
import { useSleepTimer } from "../lib/useSleepTimer";
import { SystemAudioControls } from "../components/VolumeControl";
import { applyMediaLevel, usesSystemVolume } from "../lib/audioCapabilities";
import { PlayerSet } from "../components/PlayerSet";
import { OnAirCard } from "../components/OnAirCard";
import { ProgrammeGrid } from "../components/ProgrammeGrid";
import { WhyPlaying } from "../components/WhyPlaying";
import type { YouTubePlayer } from "../components/YouTubeFrame";
import { useNowPlaying, TV_HLS_URL, TV_AM_HLS_URL, type TvInterstitial } from "../lib/useNowPlaying";
import { useRadio, type AudioStatus } from "../lib/useRadio";
import { useTvHls } from "../lib/useTvHls";
import { useRadioMediaSession } from "../lib/useRadioMediaSession";
import { I18N } from "../lib/i18n-full";

function useTvInterstitial(cue: TvInterstitial | undefined, enabled: boolean, volume: number, muted: boolean) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const levels = useRef({ volume, muted });
  levels.current = { volume, muted };
  const [status, setStatus] = useState<AudioStatus>("idle");
  const [videoShowing, setVideoShowing] = useState(false);
  useEffect(() => {
    const media = mediaRef.current;
    if (media) applyMediaLevel(media, volume * (media instanceof HTMLAudioElement ? 0.85 : 1), muted);
    if (gainRef.current) gainRef.current.gain.value = muted ? 0 : 0.16 * volume;
  }, [volume, muted]);
  useEffect(() => {
    setVideoShowing(false);
    if (!cue || !enabled) { setStatus("idle"); return; }
    let disposed = false;
    let source: HTMLMediaElement | null = null;
    let unbind = () => {};
    let context: AudioContext | undefined;
    let closeTimer: ReturnType<typeof setTimeout>;
    const release = () => {
      unbind();
      if (source) { source.pause(); source.removeAttribute("src"); source.load(); source = null; }
      mediaRef.current = null;
    };
    const finish = () => { release(); setVideoShowing(false); setStatus("loading"); };
    const expiry = setTimeout(() => { if (!disposed) finish(); }, Math.max(0, cue.endsAt * 1000 - Date.now()));
    setStatus("loading");
    function synthetic() {
      if (disposed || !cue || Date.now() / 1000 - cue.startsAt >= 1 || cue.endsAt * 1000 <= Date.now()) return;
      const Audio = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
        void context.resume().catch(() => {});
        const gain = context.createGain(); gainRef.current = gain;
        gain.gain.value = levels.current.muted ? 0 : 0.16 * levels.current.volume;
        gain.connect(context.destination);
        const lowpass = context.createBiquadFilter(); lowpass.type = "lowpass"; lowpass.frequency.value = 2400; lowpass.connect(gain);
        const start = context.currentTime + 0.05;
        for (const [frequency, at, duration] of [[523.25, 0, 0.16], [659.25, 0.18, 0.16], [392, 0.38, 0.55]]) {
          const oscillator = context.createOscillator(); oscillator.type = "triangle"; oscillator.frequency.value = frequency;
          const envelope = context.createGain(); envelope.gain.setValueAtTime(0, start + at); envelope.gain.linearRampToValueAtTime(1, start + at + 0.02); envelope.gain.exponentialRampToValueAtTime(0.001, start + at + duration);
          oscillator.connect(envelope); envelope.connect(lowpass); oscillator.start(start + at); oscillator.stop(start + at + duration + 0.05);
        }
        setStatus("playing");
        closeTimer = setTimeout(() => { if (!disposed) setStatus("loading"); void context?.close().catch(() => {}); gainRef.current = null; }, 1200);
      } catch { /* The silent ident card remains when Web Audio is unavailable. */ }
    }
    function startMedia(media: HTMLMediaElement, src: string, video: boolean) {
      release();
      source = media; mediaRef.current = media;
      media.preload = "auto";
      applyMediaLevel(media, levels.current.volume * (video ? 1 : 0.85), levels.current.muted);
      const offset = video ? cue!.videoOffset || 0 : Math.max(0, Date.now() / 1000 - cue!.startsAt);
      const seek = () => { if (!disposed && offset > 0.35) { try { media.currentTime = Math.min(offset, Math.max(0, (video ? cue!.videoDuration || Infinity : media.duration) - 1)); } catch { /* Metadata may not yet contain a seek range. */ } } };
      const playing = () => { if (!disposed) { setStatus("playing"); setVideoShowing(video); } };
      const failed = () => {
        if (disposed || source !== media || Date.now() >= cue!.endsAt * 1000) return;
        release(); setVideoShowing(false);
        if (video && cue!.audio) startMedia(new window.Audio(), cue!.audio, false);
        else synthetic();
      };
      media.addEventListener("loadedmetadata", seek, { once: true });
      media.addEventListener("playing", playing);
      media.addEventListener("ended", finish);
      media.addEventListener("error", failed, { once: true });
      unbind = () => { media.removeEventListener("loadedmetadata", seek); media.removeEventListener("playing", playing); media.removeEventListener("ended", finish); media.removeEventListener("error", failed); };
      media.src = src;
      if (media.readyState >= 1) seek();
      void media.play().catch(failed);
    }
    if (cue.endsAt * 1000 > Date.now()) {
      if (cue.video && videoRef.current) startMedia(videoRef.current, cue.video, true);
      else if (cue.audio) startMedia(new window.Audio(), cue.audio, false);
      else synthetic();
    }
    return () => {
      disposed = true; clearTimeout(expiry); clearTimeout(closeTimer); release();
      gainRef.current = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
    };
  }, [cue?.key, cue?.video, cue?.audio, enabled]);
  return { videoRef, mediaRef, videoShowing, status, active: enabled && Boolean(cue) };
}

function readMute(player: YouTubePlayer) {
  try { return player.isMuted?.() ?? null; }
  catch { return null; }
}

function useBroadcastPlayback(prefs: Prefs, active: boolean, selectedVideo: string | undefined, playlistKey: string | undefined, selectedOffset: number, playRequest: string | null, onNextVideo: (video: string) => void) {
  const audioChannel = prefs.channel === "radio" || prefs.channel === "kids";
  const radio = useRadio(prefs.channel, audioChannel);
  const broadcast = useNowPlaying(prefs.channel, prefs.lang, selectedVideo, playlistKey, radio.audioRef);
  useRadioMediaSession(prefs.channel, prefs.lang, broadcast.now, radio);
  const tv = useTvHls(prefs.channel === "tv1948" ? TV_HLS_URL : "", prefs.channel === "tv1948" ? TV_AM_HLS_URL : "");
  const youtube = useRef<YouTubePlayer | null>(null);
  const youtubeIntent = useRef(false);
  const [iframeMuted, setIframeMuted] = useState<boolean | null>(null);
  const muteCheck = useRef<ReturnType<typeof setTimeout>>();
  const pendingMute = useRef<() => boolean>();
  const observedMute = useRef<boolean | null>(null);
  const readExternalMute = useRef<() => void>();
  const finishMuteCheck = useCallback(() => {
    clearTimeout(muteCheck.current);
    pendingMute.current?.();
    pendingMute.current = undefined;
    readExternalMute.current?.();
  }, []);
  const hardware = usesSystemVolume();
  const continueQueue = useRef<string>();
  const consumedRequest = useRef<string | null>(null);
  const youtubeStartTimer = useRef<ReturnType<typeof setTimeout>>();
  const [youtubeRequested, setYoutubeRequested] = useState(false);
  const [youtubeStatus, setYoutubeStatus] = useState<AudioStatus>("idle");
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const interstitial = useTvInterstitial(broadcast.interstitial, active && prefs.channel === "tv" && youtubeRequested && youtubeIntent.current, radio.volume, radio.muted);
  const nowRef = useRef(broadcast.now);
  nowRef.current = broadcast.now;
  const queueRef = useRef(broadcast.queue);
  queueRef.current = broadcast.queue;
  const offsetRef = useRef(selectedOffset);
  offsetRef.current = selectedOffset;
  // Capture cabinet and iframe changes while the outgoing player still accepts reads.
  useLayoutEffect(() => finishMuteCheck, [finishMuteCheck, active, prefs.channel, broadcast.now?.videoId, youtubeRequested]);
  useEffect(() => () => {
    clearTimeout(youtubeStartTimer.current);
    youtubeIntent.current = false;
    finishMuteCheck();
    youtube.current = null;
  }, []);

  const stopYoutube = useCallback(() => {
    clearTimeout(youtubeStartTimer.current);
    youtubeIntent.current = false;
    youtube.current?.pauseVideo();
    finishMuteCheck();
    youtube.current = null;
    setIframeMuted(null);
    setYoutubeRequested(false);
    setYoutubeStatus("paused");
  }, []);

  useEffect(() => { stopYoutube(); }, [prefs.channel, stopYoutube]);
  useEffect(() => {
    if (continueQueue.current === selectedVideo) continueQueue.current = undefined;
    else stopYoutube();
  }, [selectedVideo, stopYoutube]);
  useEffect(() => {
    if (!active) { stopYoutube(); tv.pause(); }
  }, [active, stopYoutube, tv.pause]);
  useEffect(() => {
    clearTimeout(youtubeStartTimer.current);
    finishMuteCheck();
    youtube.current = null;
    setIframeMuted(null);
    setYoutubeError(null);
    if (youtubeRequested) setYoutubeStatus(youtubeIntent.current ? "loading" : "paused");
  }, [broadcast.now?.videoId]);
  // A timer, a second tap and a queue request must obey the same mute
  // preference. Verify before seeking too, since seeking can start playback.
  const savedMute = useRef(radio.muted);
  savedMute.current = radio.muted;
  const canStartYoutube = useCallback((player: YouTubePlayer) => {
    if (!hardware || !savedMute.current || readMute(player) === true) return true;
    try { player.mute(); } catch { /* The iframe may require a direct tap. */ }
    if (readMute(player) === true) {
      setIframeMuted(true);
      return true;
    }
    youtubeIntent.current = false;
    setYoutubeStatus("paused");
    setIframeMuted(null);
    return false;
  }, [hardware]);
  useEffect(() => {
    if (!active || prefs.channel !== "tv" || !playRequest || consumedRequest.current === playRequest || !broadcast.now?.selected || broadcast.now.videoId !== selectedVideo) return;
    consumedRequest.current = playRequest;
    youtubeIntent.current = true;
    setYoutubeError(null);
    setYoutubeStatus("loading");
    setYoutubeRequested(true);
    if (youtube.current && canStartYoutube(youtube.current)) youtube.current.playVideo();
  }, [active, prefs.channel, playRequest, broadcast.now?.videoId, broadcast.now?.selected, selectedVideo, canStartYoutube]);
  useEffect(() => {
    tv.setVolume(radio.muted ? 0 : radio.volume);
    const player = youtube.current;
    if (!player || hardware) return;
    player.setVolume(radio.volume * 100);
    if (radio.muted) player.mute(); else player.unMute();
  }, [radio.volume, radio.muted, tv.setVolume, hardware]);

  // YouTube has no mute-change event when listeners use the iframe controls.
  useEffect(() => {
    if (!hardware || !youtubeRequested || prefs.channel !== "tv") return;
    const observe = () => {
      const player = youtube.current;
      if (!player) return;
      const actual = readMute(player);
      const previous = observedMute.current;
      if (actual === previous) return;
      observedMute.current = actual;
      setIframeMuted(actual);
      // A first readable value establishes a baseline. Only a change is a preference.
      if (actual !== null && previous !== null) radio.setMuted(actual);
    };
    readExternalMute.current = observe;
    const timer = window.setInterval(observe, 250);
    return () => {
      window.clearInterval(timer);
      readExternalMute.current = undefined;
    };
  }, [hardware, youtubeRequested, prefs.channel, radio.setMuted]);

  // Apply unmute in the original tap. On iOS the iframe owns its gain and
  // may decline commands. Only display a mute state it has acknowledged.
  function toggleSound() {
    if (prefs.channel === "tv" && !interstitial.active) {
      const player = youtube.current;
      if (!player || iframeMuted === null) return;
      finishMuteCheck();
      const before = readMute(player);
      if (before === null) { setIframeMuted(null); return; }
      const target = !iframeMuted;
      const confirm = () => {
        if (readMute(player) !== target) return false;
        observedMute.current = target;
        setIframeMuted(target);
        radio.setMuted(target);
        return true;
      };
      try {
        if (before !== target) {
          if (target) player.mute(); else player.unMute();
        }
        if (!confirm()) {
          pendingMute.current = confirm;
          muteCheck.current = setTimeout(() => {
            pendingMute.current = undefined;
            if (youtube.current === player && !confirm()) setIframeMuted(null);
          }, 400);
        }
      } catch { setIframeMuted(null); }
      return;
    }
    const media = prefs.channel === "tv1948" ? tv.videoRef.current : interstitial.mediaRef.current;
    if (media) media.muted = !radio.muted;
    radio.toggleMute();
  }

  const onYoutubeReady = useCallback((player: YouTubePlayer) => {
    youtube.current = player;
    if (!hardware) {
      player.setVolume(radio.volume * 100);
      if (radio.muted) player.mute(); else player.unMute();
    } else {
      observedMute.current = readMute(player);
      setIframeMuted(observedMute.current);
    }
    const startsAt = nowRef.current?.startsAt;
    const start = () => {
      if (youtube.current !== player || !youtubeIntent.current || !canStartYoutube(player)) return;
      if (startsAt) player.seekTo?.(Math.max(0, Date.now() / 1000 - startsAt), true);
      else if (nowRef.current?.selected && offsetRef.current > 0) player.seekTo?.(Math.min(offsetRef.current, Math.max(0, (nowRef.current.duration || 86_400) - 1)), true);
      player.playVideo();
    };
    clearTimeout(youtubeStartTimer.current);
    // A jingle may advertise the next scheduled video. Never start that music early.
    if (startsAt && startsAt * 1000 > Date.now()) youtubeStartTimer.current = setTimeout(start, startsAt * 1000 - Date.now());
    else start();
  }, [hardware, radio.volume, radio.muted, canStartYoutube]);
  const onYoutubeState = useCallback((state: number) => {
    if (hardware && youtube.current) setIframeMuted(readMute(youtube.current));
    if (state === 1) youtubeIntent.current = true;
    if (state === 2) youtubeIntent.current = false;
    if (state === 0 && youtubeIntent.current) {
      const queue = queueRef.current;
      const next = queue?.ids[queue.index + 1];
      if (next) {
        continueQueue.current = next;
        setYoutubeStatus("loading");
        onNextVideo(next);
        return;
      }
    }
    setYoutubeStatus(state === 1 ? "playing" : state === 3 ? "loading" : state === 2 || state === 0 ? "paused" : "loading");
  }, [onNextVideo, hardware]);
  const onYoutubeError = useCallback((error: string) => { setYoutubeError(error); setYoutubeStatus("error"); }, []);

  const status = audioChannel ? radio.status : prefs.channel === "tv1948" ? tv.status : interstitial.active ? interstitial.status : youtubeStatus;
  const error = audioChannel ? radio.error : prefs.channel === "tv1948" ? tv.error : interstitial.active ? null : youtubeError;
  const engaged = status === "playing" || status === "loading" || status === "reconnecting";
  const s = I18N[prefs.lang];
  const classic = prefs.skin === "classic";
  const artist = broadcast.now?.artist;
  const artistCaption = classic && artist && broadcast.now?.title?.trimEnd().endsWith(`: ${artist}`) ? undefined : artist;
  const toggleLabel = classic && (status === "loading" || status === "reconnecting") ? s.cancelConnection
    : classic && (status === "error" || status === "off") ? s.retry : engaged ? s.pause : s.tuneIn;
  const play = () => {
    if (audioChannel) void radio.play();
    else if (prefs.channel === "tv1948") void tv.play();
    else if (broadcast.now?.videoId || broadcast.interstitial) {
      youtubeIntent.current = true;
      setYoutubeError(null);
      setYoutubeStatus("loading");
      setYoutubeRequested(true);
      if (youtube.current) {
        if (broadcast.now?.selected) {
          if (canStartYoutube(youtube.current)) youtube.current.playVideo();
        } else onYoutubeReady(youtube.current);
      }
    }
  };
  const pause = () => {
    if (audioChannel) radio.pause();
    else if (prefs.channel === "tv1948") tv.pause();
    else if (broadcast.interstitial) stopYoutube();
    else { clearTimeout(youtubeStartTimer.current); youtubeIntent.current = false; youtube.current?.pauseVideo(); setYoutubeStatus("paused"); }
  };
  return { broadcast, radio, tv, interstitial, hardware, iframeMuted, toggleSound, status, error, engaged, play, pause, artistCaption, toggleLabel, toggle: engaged ? pause : play, youtubeRequested, onYoutubeReady, onYoutubeState, onYoutubeError, stopYoutube };
}
export type Playback = ReturnType<typeof useBroadcastPlayback>;

export function AirView({ prefs, active = true, tvLayout = false, dedicatedTv = false }: {
  prefs: Prefs; active?: boolean; tvLayout?: boolean; dedicatedTv?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const s = I18N[prefs.lang];
  const setTvLayout = useCallback((enabled: boolean) => {
    const query = new URLSearchParams(location.search);
    query.set("channel", prefs.channel);
    if (enabled) query.set("layout", "tv");
    else {
      query.delete("layout");
      query.delete("tv");
    }
    navigate({ pathname: "/air", search: query.toString() }, { replace: true });
  }, [location.search, navigate, prefs.channel]);
  useEffect(() => {
    if (!tvLayout) return;
    document.documentElement.dataset.device = "tv";
    const exit = (event: KeyboardEvent) => {
      if (!dedicatedTv && event.key === "Escape" && !document.fullscreenElement) setTvLayout(false);
    };
    window.addEventListener("keydown", exit);
    return () => {
      delete document.documentElement.dataset.device;
      window.removeEventListener("keydown", exit);
    };
  }, [tvLayout, dedicatedTv, setTvLayout]);
  const [selectedVideo, setSelectedVideo] = useState<string>();
  const [playlistKey, setPlaylistKey] = useState<string>();
  const [selectedOffset, setSelectedOffset] = useState(0);
  const [playRequest, setPlayRequest] = useState<string | null>(null);
  const appliedLocation = useRef<string>();
  useEffect(() => {
    if (!active || !["/", "/air"].includes(location.pathname)) return;
    if (appliedLocation.current === location.key) return;
    // Updating controls must not rewind an already advancing playlist.
    const previous = appliedLocation.current;
    appliedLocation.current = location.key;
    if (previous && location.state?.receiverFrom === previous) return;
    const params = new URLSearchParams(location.search);
    const channel = params.get("channel");
    if (channel !== prefs.channel && ["radio", "kids", "tv", "tv1948"].includes(channel || "")) prefs.setChannel(channel as Prefs["channel"]);
    setSelectedVideo(params.get("video") || undefined);
    setPlaylistKey(params.get("playlist") || undefined);
    const offset = Number(params.get("t"));
    setSelectedOffset(Number.isFinite(offset) && offset > 0 ? Math.min(offset, 86_400) : 0);
    setPlayRequest(location.state?.play === true ? location.key : null);
  }, [location.pathname, location.search, location.key, location.state, active, prefs.channel, prefs.setChannel]);
  const onNextVideo = useCallback((video: string) => { setSelectedVideo(video); setSelectedOffset(0); }, []);
  const playback = useBroadcastPlayback(prefs, active, selectedVideo, playlistKey, selectedOffset, playRequest, onNextVideo);
  const audioChannel = prefs.channel === "radio" || prefs.channel === "kids";
  const sleepTimer = useSleepTimer(() => { if (audioChannel) playback.pause(); }, audioChannel);
  useEffect(() => { playback.radio.setSleepDeadline(sleepTimer.deadline); }, [sleepTimer.deadline, playback.radio.setSleepDeadline]);
  const { now, schedule } = playback.broadcast;
  const receiver = (
    <div className={tvLayout ? "air tv" : "air"} id="view-air" hidden={!active} style={active ? undefined : { display: "none" }}>
      <div className="col col--stage">
        <PlayerSet prefs={prefs} playback={playback} active={active} />
        <WhyPlaying prefs={prefs} broadcast={playback.broadcast} />
      </div>
      <div className="col col--info">
        <OnAirCard prefs={prefs} playback={playback} onTvLayout={() => setTvLayout(true)} />
        {audioChannel && !tvLayout && <SleepTimer timer={sleepTimer} lang={prefs.lang} mode={playback.radio.sleepMode} />}
        <ProgrammeGrid prefs={prefs} broadcast={playback.broadcast} />
      </div>
      {tvLayout && <>
        <aside className="tv-rail" aria-label={s.onairNow}>
          <div className="tv-rail__top"><span className="tv-rail__station">{s.stationName}</span>{!dedicatedTv && <button type="button" className="tv-btn" onClick={() => setTvLayout(false)}>{s.tvExit}</button>}</div>
          <HomeLanguages prefs={prefs} />
          <p className="tv-rail__program">{now?.programme || s[prefs.channel]}</p>
          <p className="tv-rail__now">{now?.title || "—"}</p>
          {playback.artistCaption && <p className="tv-rail__book">{playback.artistCaption}</p>}
          {schedule.length > 0 && <div className="tv-rail__next">{schedule.slice(0, 2).map((slot) => <p key={`${slot.time}-${slot.program}`}><time>{slot.time}</time>{slot.title || slot.program}</p>)}</div>}
        </aside>
        <div className="tv-ctl" aria-label={s.playerAria}>
          <button type="button" className="tv-btn" onClick={playback.toggle} disabled={prefs.channel === "tv" && !now?.videoId && !playback.broadcast.interstitial}>{playback.toggleLabel}</button>
          <select className="tv-btn" value={prefs.channel} aria-label={s.channelAria} onChange={(event) => prefs.setChannel(event.target.value as Prefs["channel"])}>
            {(["radio", "kids", "tv", "tv1948"] as const).map((channel) => <option value={channel} key={channel}>{s[channel]}</option>)}
          </select>
          <select className="tv-btn tv-era" value={prefs.skin} aria-label={s.skinsAria} onChange={(event) => prefs.setSkin(event.target.value as Prefs["skin"])}>
            {SKINS.map((skin) => <option value={skin} key={skin}>{s[`skin_${skin}`]}</option>)}
          </select>
          {playback.hardware ? <SystemAudioControls prefs={prefs} playback={playback} compact /> :
            <input type="range" min="0" max="100" value={Math.round(playback.radio.volume * 100)} aria-label={s.volume} onChange={(event) => playback.radio.setVolume(event.target.valueAsNumber / 100)} />}
        </div>
      </>}
    </div>
  );
  return (
    <>
      {(prefs.channel === "radio" || prefs.channel === "kids") &&
        <ListeningBar key={prefs.channel} prefs={prefs} playback={playback} onAir={active} sleepTimer={sleepTimer} />}
      {receiver}
    </>
  );
}
