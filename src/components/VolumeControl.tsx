import type { Prefs } from "../lib/usePreferences";
import type { Playback } from "../views/AirView";
import { I18N } from "../lib/i18n-full";
import { radioButtonProps } from "./radioButtonProps";

type Props = { prefs: Prefs; playback: Playback; compact?: boolean };

// One set of capabilities for the cabinet and the separate TV toolbar.
export function SystemAudioControls({ prefs, playback, compact }: Props) {
  const s = I18N[prefs.lang];
  const { radio, tv, iframeMuted, interstitial } = playback;
  const hls = prefs.channel === "tv1948";
  const youtube = prefs.channel === "tv";
  const signal = hls ? tv : radio;
  const tones = hls ? (["clean", "am"] as const) : radio.amAvailable ? (["clean", "warm", "am"] as const) : (["clean", "warm"] as const);
  const muted = youtube && !interstitial.active ? iframeMuted : radio.muted;
  const pending = hls && tv.lamp === "am" && tv.status === "loading";
  return (
    <div className="system-audio">
      {!youtube && (compact ? (
        <select className="tv-btn" aria-label={s.lamp} value={signal.lamp}
          onChange={event => signal.setTone(event.target.value as typeof tones[number])}>
          {tones.map(tone => <option key={tone} value={tone} disabled={tone === "am" && hls && !tv.amAvailable}>{s[`lamp_${tone}`]}</option>)}
        </select>
      ) : (
        <div className="lamp__opts" role="radiogroup" aria-label={s.lamp}>
          {tones.map(tone => (
            <button key={tone} type="button" {...radioButtonProps(signal.lamp === tone)}
              disabled={tone === "am" && hls && !tv.amAvailable} onClick={() => signal.setTone(tone)}>
              {s[`lamp_${tone}`]}
            </button>
          ))}
        </div>
      ))}
      {muted !== null && <button type="button" className="system-mute" onClick={playback.toggleSound}>
        {muted ? s.unmuteAudio : s.muteAudio}
      </button>}
      <span>{s.volumeIos}</span>
      <small>{youtube ? s.youtubeNativeTone : hls ? s.tvNativeTone : radio.amAvailable ? s.radioNativeToneAm : s.radioNativeTone}
        {muted === null && " " + s.youtubeNativeMute}
      </small>
      {!hls && !youtube && radio.amFallback && <strong role="status">{s.radioAmFallback}</strong>}
      {hls && (tv.amFallback || pending) &&
        <strong role="status">{tv.amFallback ? s.toneAmFallback : s.nativeAmPending}</strong>}
    </div>
  );
}
