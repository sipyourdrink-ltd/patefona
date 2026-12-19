import { radioReading } from "../lib/radioReading";
import { Link } from "react-router-dom";
import { LiteraryReference } from "./LiteraryReference";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import type { BroadcastData } from "../lib/useNowPlaying";

export function WhyPlaying({ prefs, broadcast }: { prefs: Prefs; broadcast: BroadcastData }) {
  const s = I18N[prefs.lang];
  const { now } = broadcast;
  const reading = prefs.channel === "radio" && now ? radioReading(now, prefs.lang) : null;
  let note: string = s.whyRadioIdle;
  if (prefs.channel === "tv1948") note = s.whyTv1948Note;
  else if (prefs.channel === "kids") note = s.kidsNote;
  else if (prefs.channel === "tv") note = (s.whyNote as Record<string, string>)[now?.grade || ""] || "";
  else if (reading) note = reading.note;
  else if (now && !now.book) note = now.isPressing ? s.whyRadioPressing(now.programme) : s.whyRadioArchive(now.programme);
  else if (now?.book) note = prefs.lang === "ru"
    ? "Книга указана в каталоге; точное основание этой связи ещё проверяется."
    : "The catalogue names this book; the precise basis of the connection is still being checked.";
  if (prefs.channel === "radio" && now?.literary) note = "";
  else if (!reading && prefs.channel === "radio" && now?.literaryStatus) note = prefs.lang === "ru"
    ? "Книжная привязка этой записи ещё проверяется. Подтверждённой связи пока нет."
    : "This recording's literary reference is still being checked. A connection has not yet been verified.";
  return (
    <section className="why" aria-labelledby="why-heading">
      <h2 className="section-title" id="why-heading">{s.why}</h2>
      <p className="scene__book">{reading?.book ? [reading.label, reading.book].join(" · ") : [now?.author, now?.book || now?.programme].filter(Boolean).join(" · ")}</p>
      {now?.chapter && <p className="scene__chapter">{now.chapter}</p>}
      {prefs.channel === "tv" && now?.scene && <blockquote className="scene__quote">{now.scene}</blockquote>}
      {note && <p className="why__note">{note}</p>}
      {reading?.source && now?.radioNote && !now.literary && <p className="meta">
        <a href={reading.source.url} target="_blank" rel="noopener noreferrer">{reading.source.label}</a>
        {" · "}{prefs.lang === "ru" ? "Музыку к чтению подобрала редакция. Звучание этой записи в тексте не подтверждено." : "Our choice of music for reading. The passage does not establish that this recording is heard."}
      </p>}
      {prefs.channel === "radio" && now?.literary && <LiteraryReference reference={now.literary} lang={prefs.lang} />}
      <dl className="why__facts">
        {now?.musicTitle && <div className="why__fact"><dt>{s.whyFactMusic}</dt><dd>{now.musicTitle}</dd></div>}
        {now?.composer && <div className="why__fact"><dt>{s.whyFactComposer}</dt><dd>{now.composer}</dd></div>}
        {now?.album && <div className="why__fact"><dt>{s.whyFactPressing}</dt><dd>{now.album}</dd></div>}
        {now?.licence && <div className="why__fact"><dt>{s.licence}</dt><dd>{now.licence} · <Link to="/credits">{s.credits}</Link></dd></div>}
        {now?.sourceUrl && <div className="why__fact"><dt>{s.whyFactSource}</dt><dd><a href={now.sourceUrl} target="_blank" rel="noopener noreferrer">{now.source || s.source}</a></dd></div>}
      </dl>
    </section>
  );
}
