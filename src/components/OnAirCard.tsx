import { HanukkahDecor } from "../components/HanukkahDecor";
import { useState } from "react";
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
  const [reportOpen, setReportOpen] = useState(false);
  const channelCopy = prefs.channel === "radio" ? s.playingRadio : prefs.channel === "kids" ? s.playingKids : prefs.channel === "tv1948" ? s.playingTv1948 : s.playingTv;
  const playbackCopy = status === "playing" ? channelCopy : status === "loading" ? s.tuning : status === "paused" ? s.pausedNote : s[prefs.channel];
  const failureCopy = prefs.channel === "kids" ? s.kidsOff : prefs.channel === "tv1948" ? s.tv1948Off : s.radioOff;
  const reportUrl = (category: string) => {
    const url = new URL("https://github.com/sipyourdrink-ltd/patefona/issues/new");
    const ua = navigator.userAgent;
    const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Other";
    const os = /iP(?:hone|ad|od)/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Other";
    url.searchParams.set("title", `[Broadcast] ${category}`);
    const programme = now?.program ? `Programme: ${now.program}\n` : "";
    url.searchParams.set("body", `Category: ${category}\nChannel: ${prefs.channel}\n${programme}Track: ${now?.title || "—"}\nReference: ${now?.ref || now?.videoId || "—"}\nHash: ${now?.hash || "—"}\nTone: ${playback.radio.lamp}\nBackground: ${playback.radio.bgMode}\nBrowser: ${browser}\nOS: ${os}\nTime: ${new Date().toISOString()}\n`);
    return url.href;
  };
  return (
    <section className="onair onair--card" aria-busy={loading} aria-labelledby="onair-program">
      <div className="onair__head"><div className="eyebrow">{s.onairNow}{now?.time && ` · ${now.time}`}</div><span className={cn("stamp", status === "playing" ? "stamp--live" : "stamp--paused")}>{status === "playing" ? s.live : status === "paused" ? s.paused : s.now}</span></div>
      <h1 className="onair__program" id="onair-program">{now?.programme || s[prefs.channel]}</h1>
      <div className="onair__actions">
        <button type="button" className="btn btn--primary btn--xl" onClick={playback.toggle} aria-busy={status === "loading" || status === "reconnecting"} disabled={prefs.channel === "tv" && !now?.videoId && !playback.broadcast.interstitial}>
          <SydIcon className="icon" size={18} name={engaged ? "pause-fill" : "play-fill"} /> {engaged ? s.pause : s.tuneIn}
        </button>
        <div className="seg seg--lg" role="radiogroup" aria-label={s.channelAria}>
          {(["tv", "tv1948", "radio", "kids"] as const).map((channel) => <button type="button" key={channel} {...radioButtonProps(prefs.channel === channel)} onClick={() => prefs.setChannel(channel)}>{s[channel]}</button>)}
        </div>
      </div>
      <div className="onair__now" aria-live="polite" aria-atomic="true">
        <div className="meta">{playbackCopy}</div>
        <div className={cn("onair__music", loading && "is-loading")}>{now?.title || (loading ? s.tuning : "—")}</div>
        {now?.artist && <div className="performer">{now.artist}</div>}
        {now?.book && <p className="scene__book">{now.book}</p>}
        {now?.licence && <div className="licence">{now.licenceUrl ? <a className="licence-badge" href={now.licenceUrl} target="_blank" rel="noopener noreferrer">{now.licence}</a> : <span className="licence-badge">{now.licence}</span>} <Link to="/credits">{s.credits}</Link></div>}
        {now?.hash && <p className="meta"><code>#{now.hash.slice(0, 12)}</code></p>}
        {(status === "loading" || status === "reconnecting") && <p className="notice is-loading" role="status">{status === "reconnecting" ? s.reconnecting : s.tuning}…</p>}
        {status !== "reconnecting" && playback.error && <p className="notice is-error" role="alert">{prefs.channel === "tv" ? playback.error : failureCopy}</p>}
        {metadataError && <p className="notice is-error" role="status">{metadataError}</p>}
      </div>
      <div className="onair__tools">
        <button type="button" className="btn btn--ghost" onClick={onTvLayout}>{s.tvAria}</button>
        <Popover.Root open={reportOpen} onOpenChange={setReportOpen}>
          <Popover.Trigger asChild><button type="button" className="report-trigger" aria-expanded={reportOpen}><FlagIcon /> {s.reportBtn}</button></Popover.Trigger>
          <Popover.Portal><Popover.Content className="report-pop" sideOffset={6} collisionPadding={8}>
            <div className="report-pop__head"><div className="report-pop__lead">{s.reportWhy}</div><Popover.Close className="icon-btn report-pop__close" aria-label={s.reportCloseAria}><SydIcon className="icon" size={16} name="x" /></Popover.Close></div>
            <div className="report-pop__chips" aria-label={s.reportCatAria}>
              {(["repeat", "level", "track", "other"] as const).map((category) => <a className="chip" key={category} href={reportUrl(s[`reportCat_${category}`])} target="_blank" rel="noopener noreferrer">{s[`reportCat_${category}`]}</a>)}
            </div><Popover.Arrow />
          </Popover.Content></Popover.Portal>
        </Popover.Root>
      </div>
      <HanukkahDecor part="stamp" />
    </section>
  );
}
function FlagIcon() {
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></svg>;
}
