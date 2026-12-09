import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import type { BroadcastData } from "../lib/useNowPlaying";

export function ProgrammeGrid({ prefs, broadcast }: { prefs: Prefs; broadcast: BroadcastData }) {
  const { schedule, loading } = broadcast;
  const s = I18N[prefs.lang];
  if (prefs.channel === "tv1948") return null;
  return (
    <section className="next" aria-busy={loading}>
      <h2 className="section-title">{prefs.channel === "kids" ? s.kidsScheduleTitle : prefs.channel === "radio" ? s.radioScheduleTitle : s.upNext}</h2>
      <ol className="next__list">
        {schedule.map((slot, index) => <li key={`${slot.time}-${index}`} className={slot.active ? "next__item next__item--active" : "next__item"} aria-current={slot.active ? "time" : undefined}>
          <span className="next__time">{slot.time || "—"}</span><div><div className="next__music">{slot.title || slot.program || "—"}</div>{slot.artist && <span className="next__book">{slot.artist}</span>}</div>
        </li>)}
        {!schedule.length && <li className="next__item next__item--lost"><span className="next__time">—</span><div className="next__music">{loading ? s.tuning : s.scheduleGone}</div></li>}
      </ol>
    </section>
  );
}
