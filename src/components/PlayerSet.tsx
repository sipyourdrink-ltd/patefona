import { SystemAudioControls } from "./VolumeControl";
import { useCallback, useRef, useState } from "react";
import * as Slider from "@radix-ui/react-slider";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { cn } from "../lib/cn";
import { useOscillograph, useGalvoNeedle } from "../lib/useInstruments";
import type { Playback } from "../views/AirView";
import { YouTubeFrame } from "./YouTubeFrame";
import { RearPanel } from "./RearPanel";
import { ClassicMeters } from "./ClassicMeters";
import SydIcon from "./SydIcon";
import { radioButtonProps } from "./radioButtonProps";
import { LiveVhsCanvas, LiveVhsControl } from "./LiveVhs";

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

export function PlayerSet({ prefs, playback, active = true }: { prefs: Prefs; playback: Playback; active?: boolean }) {
  const s = I18N[prefs.lang];
  const { broadcast: { now, schedule, interstitial: cue }, radio, tv, status, engaged } = playback;
  const [isRearFlipped, setRearFlipped] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const needleRef = useRef<HTMLDivElement>(null);
  const tubeRef = useRef<HTMLDivElement>(null);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [vhsEnabled, setVhsEnabled] = useState(false);
  const [vhsUnavailable, setVhsUnavailable] = useState(false);
  const onVhsUnavailable = useCallback(() => { setVhsEnabled(false); setVhsUnavailable(true); }, []);
  const cabinetRef = useRef<HTMLElement>(null);
  const flipButtonRef = useRef<HTMLButtonElement>(null);
  const audioChannel = prefs.channel === "radio" || prefs.channel === "kids";
  const hlsChannel = prefs.channel === "tv1948";
  const signal = hlsChannel ? tv : radio;
  const availableLamps = hlsChannel ? (["clean", "am"] as const) : audioChannel ? undefined : ([] as const);
  const identShowing = active && !isRearFlipped && playback.interstitial.active && playback.interstitial.videoShowing;
  const videoVisible = active && !isRearFlipped && (prefs.channel === "tv1948" || prefs.channel === "tv" && playback.youtubeRequested && !!now?.videoId && !cue);
  const videoShown = identShowing || videoVisible && (prefs.channel === "tv" || tv.hasSource);
  const video = tv.videoRef.current as FullscreenVideo | null;
  const canFullscreen = videoShown && prefs.channel === "tv1948" && (
    (document.fullscreenEnabled && typeof tubeRef.current?.requestFullscreen === "function") ||
    typeof video?.webkitEnterFullscreen === "function"
  );
  async function enterFullscreen() {
    if (!canFullscreen || !video) return;
    setFullscreenError(false);
    try {
      if (document.fullscreenEnabled && tubeRef.current?.requestFullscreen) await tubeRef.current.requestFullscreen();
      else video.webkitEnterFullscreen?.();
    } catch { setFullscreenError(true); }
  }
  const classic = prefs.skin === "classic";
  const analogMeters = !classic && active && !isRearFlipped && (audioChannel || hlsChannel);
  useOscillograph(signal.analyserRef, canvasRef, analogMeters);
  useGalvoNeedle(signal.analyserRef, needleRef, analogMeters);
  const flip = useCallback(() => {
    if (!isRearFlipped && prefs.channel === "tv") playback.stopYoutube();
    setRearFlipped(!isRearFlipped);
  }, [isRearFlipped, playback.stopYoutube, prefs.channel]);
  const idle = prefs.channel === "kids" ? s.kidsIdle : prefs.channel === "tv1948" ? s.tv1948Idle : prefs.channel === "tv" ? s.scheduleGone : s.radioIdle;
  const radioProgram = prefs.channel === "radio" ? now?.programme || s.radio : undefined;
  const dial = schedule.slice(0, 5);
  const connecting = status === "loading" || status === "reconnecting";
  const failed = status === "error" || status === "off";
  const stateLabel = status === "playing" ? s.playing : status === "paused" ? s.paused
    : status === "reconnecting" ? s.reconnecting : status === "loading" ? s.tuning
    : failed ? s.retry : s.now;

  return (
    <section ref={cabinetRef} className="set" data-side={isRearFlipped ? "rear" : "front"} data-channel={prefs.channel} data-status={status} data-state={status} data-screen={videoShown ? "video" : "card"} data-ident={identShowing ? "on" : "off"} data-hls={videoShown && prefs.channel === "tv1948" ? "on" : "off"} data-lamp={audioChannel || hlsChannel ? signal.lamp : undefined} data-bg={audioChannel || hlsChannel ? signal.bgMode : undefined} aria-label={s.playerAria}>
      <div className="set__body" hidden={isRearFlipped} style={isRearFlipped ? { display: "none" } : undefined}>
        {classic && <div className="classic-bar"><b>Patefona</b><span>1998</span></div>}
        <div className="set__screen">
          <div className="set__tube" ref={tubeRef}>
            {prefs.channel === "tv1948" && <video ref={tv.videoRef} className="hls-video" playsInline preload="none" aria-label={s.tv1948} hidden={!videoShown} />}
            {hlsChannel && vhsEnabled && <LiveVhsCanvas videoRef={tv.videoRef} active={videoShown && !identShowing} onUnavailable={onVhsUnavailable} />}
            {prefs.channel === "tv" && videoVisible && now?.videoId && <div className="player"><YouTubeFrame videoId={now.videoId} title={"youtubePlayer" in s ? s.youtubePlayer : undefined} errorLabel={"tvPlaybackError" in s ? s.tvPlaybackError : undefined} onReady={playback.onYoutubeReady} onStateChange={playback.onYoutubeState} onError={playback.onYoutubeError} /></div>}
            {playback.interstitial.active && cue?.video && <video ref={playback.interstitial.videoRef} className="ident-video" playsInline preload="none" aria-label={s.jingle} hidden={!identShowing} />}
            {classic && !videoShown && <div className="classic-readout">
              <div className="classic-source"><b>{s[prefs.channel]}</b><span>{stateLabel}</span></div>
              <div className="classic-track">{now?.title || (playback.broadcast.loading ? s.tuning : idle)}</div>
              <div className="classic-artist">{now?.artist ? playback.artistCaption : now?.programme}</div>
            </div>}
            {!classic && !videoShown && <div className="screen-card" id="screenCard">
              <div className="ident">
                <div className="ident__disc" aria-hidden="true" />
                <div className="ident__plate">
                  <div className="ident__tag">{s.identTag}</div>
                  <div className="ident__line">{now?.title || "—"}</div>
                  <div className="ident__sub">{radioProgram ? [radioProgram, now?.artist || idle].join(" · ") : now?.artist || idle}</div>
                </div>
              </div>
            </div>}
          </div>
          {hlsChannel && videoShown && !identShowing && <LiveVhsControl lang={prefs.lang} enabled={vhsEnabled} unavailable={vhsUnavailable}
            onToggle={() => { setVhsUnavailable(false); setVhsEnabled(enabled => !enabled); }} />}
          {canFullscreen && <button className="btn btn--ghost hls-fullscreen" type="button" onClick={enterFullscreen}>{s.tvFullscreen}</button>}
          {canFullscreen && fullscreenError && <p role="status">{s.tvFullscreenFailed}</p>}
          {identShowing && (prefs.lang === "zh-Hans" || prefs.lang === "hi" || cue?.disclosure) && <p className="ident-credit">{prefs.lang === "zh-Hans" || prefs.lang === "hi" ? s.aiLabel : cue?.disclosure}</p>}
        </div>
        {classic ? <ClassicMeters lang={prefs.lang} analyserRef={signal.analyserRef}
          active={active && !isRearFlipped} playing={status === "playing" && (audioChannel || hlsChannel)} /> :
        <div className="set__meters" aria-label={s.metersIdle}>
          <div className="scope"><div className="scope__glass"><canvas ref={canvasRef} data-testid="oscillograph" width={320} height={78} aria-label={s.scope} /></div><div className="ctl__label">{s.scope}</div></div>
          <div className="galvo"><div className="galvo__face"><div ref={needleRef} className="galvo__needle" /><div className="galvo__pivot" /></div><div className="ctl__label">{s.galvo}</div></div>
        </div>}
        <div className="set__deck">
          {playback.hardware ? <SystemAudioControls prefs={prefs} playback={playback} /> : <>
          <div className="ctl"><div className="ctl__label">{s.lamp}</div><div className="lamp__opts" role="radiogroup" aria-label={s.lamp}>
            {(hlsChannel ? ["clean", "am"] as const : ["clean", "warm", "am"] as const).map((mode) =>
              <button key={mode} type="button" {...radioButtonProps((audioChannel || hlsChannel) && signal.lamp === mode)}
                disabled={hlsChannel ? mode === "am" && !tv.amAvailable : !audioChannel || mode === "am" && !radio.amAvailable}
                onClick={() => signal.setTone(mode)}>{s[`lamp_${mode}`]}</button>)}
            {hlsChannel && tv.amFallback && <small role="status">{s.toneAmFallback}</small>}
            {audioChannel && radio.amFallback && <small role="status">{s.radioAmFallback}</small>}
          </div></div>
          <div className="ctl"><div className="ctl__label">{s.bg}</div><div className="bg__opts" role="radiogroup" aria-label={s.bgAria}>
            {([["off", "off"], ["my_room", "room"], ["living_room", "living"], ["cafe", "cafe"]] as const).map(([mode, key]) => <button key={mode} type="button" {...radioButtonProps((audioChannel || hlsChannel) && signal.bgMode === mode)} disabled={(!audioChannel && !hlsChannel) || mode !== "off" && !signal.dspAvailable} onClick={() => signal.setBackgroundMode(mode)}>{s[`bg_${key}`]}</button>)}
          </div></div>
          <div className="ctl ctl--volume"><div className="ctl__label">{s.volume}</div>
            <Slider.Root className="slider" value={[Math.round(radio.volume * 100)]} onValueChange={([value]) => radio.setVolume(value / 100)} max={100} step={1} title={s.volume}>
              <Slider.Track className="slider__track"><Slider.Range className="slider__fill" /></Slider.Track><Slider.Thumb className="slider__thumb" aria-label={s.volume} />
            </Slider.Root>
            <button type="button" className="vol-readout" onClick={radio.toggleMute} aria-pressed={radio.muted} aria-label={classic ? s.muteAudio : s.volume} title={classic ? (radio.muted ? s.unmuteAudio : s.muteAudio) : s.volume}>{radio.muted ? "M" : `${Math.round(radio.volume * 100)}%`}</button>
          </div>
          </>}
        </div>
        <div className="dialrow"><div className="nameplate"><span className="pilot" data-live={status === "playing"} aria-hidden="true" />Patefona</div><div className="dial" aria-hidden="true">
          {dial.map((slot, i) => <div key={`${slot.time}-${slot.program}`} className={cn("dial__mark", slot.active && "dial__mark--now")} style={{ left: `${i * 20 + 10}%`, maxWidth: "calc(20% - 4px)" }}><i>{slot.title || slot.program}</i><b>{slot.time}</b></div>)}<div className="dial__ptr" style={{ left: "10%" }} />
        </div></div>
        <div className="set__caption"><div className="set__track"><b>{now?.title || "—"}</b>{now?.artist && ` · ${now.artist}`}</div>
          <button type="button" className={cn("btn", engaged ? "btn--ghost" : "btn--primary")} onClick={playback.toggle} aria-busy={connecting} disabled={prefs.channel === "tv" && !now?.videoId && !cue}>
            {classic && <SydIcon className="icon" size={18} name={engaged ? "pause-fill" : "play-fill"} />}
            {playback.toggleLabel}
          </button>
          <button ref={flipButtonRef} type="button" className="rack-flip" aria-pressed={isRearFlipped} onClick={flip}>{s.flipRearBtn}<kbd className="rack-flip__kbd">Tab</kbd></button>
        </div>
      </div>
      <RearPanel isFlipped={isRearFlipped} onFlip={flip} lang={prefs.lang} lamp={signal.lamp} availableLamps={availableLamps} onSelectLamp={audioChannel || hlsChannel ? signal.setTone : undefined} dspDisabled={hlsChannel ? !tv.amAvailable : !audioChannel || !radio.amAvailable} cabinetRef={cabinetRef} flipButtonRef={flipButtonRef} isAirActive={active} />
    </section>
  );
}
