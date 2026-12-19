import { useId, useState } from "react";
import { radioReading } from "../lib/radioReading";
import { Link } from "react-router-dom";
import * as Popover from "@radix-ui/react-popover";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { cn } from "../lib/cn";
import type { Playback } from "../views/AirView";
import { radioButtonProps } from "./radioButtonProps";
import SydIcon from "./SydIcon";

export function OnAirCard({ prefs, playback, onTvLayout }: { prefs: Prefs; playback: Playback; onTvLayout: () => void }) {
  const s = I18N[prefs.lang];
  const { broadcast: { now, loading, error: metadataError }, engaged, status } = playback;
  const reading = prefs.channel === "radio" && now ? radioReading(now, prefs.lang) : null;
  const [reportOpen, setReportOpen] = useState(false);
  const reportHintId = useId();
  const channelCopy = prefs.channel === "radio" ? s.playingRadio : prefs.channel === "kids" ? s.playingKids : prefs.channel === "tv1948" ? s.playingTv1948 : s.playingTv;
  const playbackCopy = status === "playing" ? channelCopy : status === "loading" ? s.tuning : status === "paused" ? s.pausedNote : s[prefs.channel];
  const failureCopy = prefs.channel === "kids" ? s.kidsOff : prefs.channel === "tv1948" ? s.tv1948Off : s.radioOff;
  return (
    <section className="onair onair--card" aria-busy={loading} aria-labelledby="onair-program">
      <div className="onair__head"><div className="eyebrow">{s.onairNow}{now?.time && ` · ${now.time}`}</div><span className={cn("stamp", status === "playing" ? "stamp--live" : "stamp--paused")}>{status === "playing" ? s.live : status === "paused" ? s.paused : s.now}</span></div>
      <h1 className="onair__program" id="onair-program">{now?.programme || s[prefs.channel]}</h1>
      <div className="onair__actions">
        <button type="button" className="btn btn--primary btn--xl" onClick={playback.toggle} aria-busy={status === "loading" || status === "reconnecting"} disabled={prefs.channel === "tv" && !now?.videoId && !playback.broadcast.interstitial}>
          <SydIcon className="icon" size={18} name={engaged ? "pause-fill" : "play-fill"} /> {playback.toggleLabel}
        </button>
        <div className="seg seg--lg" role="radiogroup" aria-label={s.channelAria}>
          {(["tv", "tv1948", "radio", "kids"] as const).map((channel) => <button type="button" key={channel} {...radioButtonProps(prefs.channel === channel)} onClick={() => prefs.setChannel(channel)}>{s[channel]}</button>)}
        </div>
      </div>
      <div className="onair__now" aria-live="polite" aria-atomic="true">
        <div className="meta">{playbackCopy}</div>
        <div className={cn("onair__music", loading && "is-loading")}>{now?.title || (loading ? s.tuning : "—")}</div>
        {playback.artistCaption && <div className="performer">{playback.artistCaption}</div>}
        {reading ? <div className="radio-reading">
          {reading.book && <><span>{reading.label}</span> <strong>{reading.book}</strong></>}
          {reading.note && <span>{reading.note}</span>}
          {reading.source && <a href={reading.source.url} target="_blank" rel="noopener noreferrer">{reading.source.label}</a>}
        </div> : now?.book && <p className="scene__book">{now.book}</p>}
        {now?.licence && <div className="licence">{now.licenceUrl ? <a className="licence-badge" href={now.licenceUrl} target="_blank" rel="noopener noreferrer">{now.licence}</a> : <span className="licence-badge">{now.licence}</span>} <Link to="/credits">{s.credits}</Link></div>}
        {now?.hash && <p className="meta"><code>#{now.hash.slice(0, 12)}</code></p>}
        {(status === "loading" || status === "reconnecting") && <p className="notice is-loading" role="status">{status === "reconnecting" ? s.reconnecting : s.tuning}…</p>}
        {status !== "reconnecting" && playback.error && <p className="notice is-error" role="alert">{prefs.channel === "tv" ? ("tvPlaybackError" in s ? s.tvPlaybackError : playback.error) : failureCopy}</p>}
        {metadataError && <p className="notice is-error" role="status">{"metadataError" in s ? s.metadataError : metadataError}</p>}
      </div>
      <div className="onair__tools">
        <button type="button" className="btn btn--ghost" onClick={onTvLayout}>{s.tvAria}</button>
        <Popover.Root open={reportOpen} onOpenChange={setReportOpen}>
          <Popover.Trigger asChild><button type="button" className="report-trigger" aria-expanded={reportOpen}><FlagIcon /> {s.reportBtn}</button></Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="report-pop" sideOffset={6} collisionPadding={8} aria-label={s.reportBtn}>
              <div className="report-pop__head">
                <div className="report-pop__lead" id={reportHintId}>{s.reportPublicHint}</div>
                <Popover.Close className="icon-btn report-pop__close" aria-label={s.reportCloseAria}><SydIcon className="icon" size={16} name="x" /></Popover.Close>
              </div>
              <a className="btn btn--primary report-pop__send" aria-describedby={reportHintId}
                href="https://github.com/sipyourdrink-ltd/patefona/issues/new?template=broadcast.yml"
                target="_blank" rel="noopener noreferrer">{s.reportOpenForm}</a>
              <Popover.Arrow />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </section>
  );
}
function FlagIcon() {
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></svg>;
}
