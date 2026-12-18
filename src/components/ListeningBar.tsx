import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { I18N } from "../lib/i18n-full";
import type { Prefs } from "../lib/usePreferences";
import type { Playback } from "../views/AirView";
import "../styles/listening-bar.css";
import SydIcon from "./SydIcon";
import { SleepTimer } from "./SleepTimer";
import type { SleepTimerState } from "../lib/useSleepTimer";

export function ListeningBar({ prefs, playback, onAir, sleepTimer }: { prefs: Prefs; playback: Playback; onAir: boolean; sleepTimer: SleepTimerState }) {
  const { channel, lang } = prefs;
  const { engaged, status, radio, broadcast } = playback;
  const s = I18N[lang];
  // The bar is keyed by channel. A dormant controller may be paused by TV
  // cleanup even when the listener has never requested this audio channel.
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (engaged) setRequested(true);
  }, [engaged]);
  if (onAir || (!requested && !engaged)) return null;

  // Native handoff keeps the outgoing deck playing until the incoming one
  // starts. Its new metadata can arrive before any of its audio does.
  const audible = status === "playing" && radio.confirmedChannel === channel;
  const pending = engaged && !audible;
  const failed = status === "off" || status === "error";
  const action = pending ? s.cancelConnection : failed ? s.retry : audible ? s.pause : s.resume;
  const detail = pending ? s.tuning : failed ? (channel === "kids" ? s.kidsOff : s.radioOff)
    : audible ? broadcast.now?.title || s.playing : s.pausedNote;

  return (
    <section className="listening-bar" aria-label={s.receiverControls}>
      <Link className="listening-bar__track" to="/air" title={s.backLive}>
        <span className="vh">{s.backLive}</span>
        <span className="eyebrow">{s[channel]}</span>
        <span className="listening-bar__title" role="status">{detail}</span>
      </Link>
      <button type="button" className="btn btn--primary" onClick={playback.toggle}>
        {pending ? (
          <svg className="icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <path d="M4 4h12v12H4z" />
          </svg>
        ) : <SydIcon className="icon" size={18} name={audible ? "pause-fill" : "play-fill"} />}
        {action}
      </button>
      {sleepTimer.running && <SleepTimer timer={sleepTimer} lang={lang} mode={playback.radio.sleepMode} />}
    </section>
  );
}
