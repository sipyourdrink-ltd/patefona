import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import type { BroadcastData } from "../lib/useNowPlaying";

export function ProgrammeGrid({ prefs, broadcast }: { prefs: Prefs; broadcast: BroadcastData }) {
  const { schedule, loading, error } = broadcast;
  const s = I18N[prefs.lang];
  return (
    <section className="next" aria-busy={loading}>
      <h2 className="section-title">{prefs.channel === "kids" ? s.kidsScheduleTitle : prefs.channel === "radio" ? s.radioScheduleTitle : s.upNext}</h2>
      <ol className="next__list">
        {schedule.map((slot, index) => <li key={`${slot.time}-${index}`} className={slot.active ? "next__item next__item--active" : "next__item"} aria-current={slot.active ? "time" : undefined}>
          {slot.startsAt === undefined ? <span className="next__time">{slot.time || "—"}</span> :
            <time className="next__time" dateTime={new Date(slot.startsAt * 1000).toISOString()}
              title={new Date(slot.startsAt * 1000).toLocaleString(prefs.lang)}>{slot.time}{slot.scheduled && <small> · {s.now}</small>}</time>}<div><div className="next__music">{slot.title || slot.program || "—"}</div>{slot.artist && <span className="next__book">{slot.artist}</span>}</div>
        </li>)}
        {!schedule.length && <li className="next__item next__item--lost"><span className="next__time">—</span><div className="next__music">{loading ? s.tuning : error && "metadataError" in s ? s.metadataError : error || s.scheduleGone}</div></li>}
      </ol>
      {schedule.some((slot) => slot.startsAt !== undefined) && <p className="meta">{s.scheduleLocalTime}</p>}
      {prefs.channel === "tv1948" && schedule.length > 0 && <p className="meta">{s.tv1948NoUpcoming}</p>}
    </section>
  );
}
