import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { UI_STATES } from "../lib/i18n";
import { CREDIT_FIXUPS } from "../lib/i18nCatalog.ts";
import { EditorialContent } from "../lib/editorial";
import { Cc0DatasetCard } from "./ShowcaseView";
import editorial from "../content/editorial.json";
import SydIcon from "../components/SydIcon";
import { LiteraryReference } from "../components/LiteraryReference";
import { catalogueNotes, noteText, type RadioNote } from "../lib/radioNotes";
import { literaryLanguage, literaryShardPath, parseLiteraryIndex, referenceFromShard, relationLabel, type LiteraryIndex, type LiteraryReference as Reference } from "../lib/literary";

export function AboutView({ prefs, initialTab = "about" }: { prefs: Prefs; initialTab?: string }) {
  const key = ["about", "mcp", "streams"].includes(initialTab) && prefs.channel === "kids" ? `${initialTab}Kids` : initialTab;
  if (key === "credits") return <CreditsList prefs={prefs} />;
  const documents = editorial[prefs.lang === "ru" ? "ru" : "en"];
  const html = documents[key as keyof typeof documents] || documents.about;
  return <div className="page editorial-page"><EditorialContent key={`${key}-${prefs.lang}`} html={html} lang={prefs.lang} radioNotes={key === "about"} /></div>;
}

interface Credit {
  id: string; file?: string; artist?: string; licence?: string; licence_url?: string;
  page?: string; music?: string; work_year?: number; composer?: string;
  matrix?: string; catalog_no?: string; label?: string;
  display_title?: { ru?: string; en?: string };
  oal_notice?: { original: string; credit: string; renditions: string };
  cc_sa_notice?: {
    original: string; credit: string; renditions: string; track: number;
    original_tags: Record<string, string>; historic_licence_comment: string;
  };
}
function reviewedWork(index: LiteraryIndex | undefined, credit: Credit) {
  const expected = index?.credits[credit.id];
  const fields = [credit.file, credit.artist, credit.page, credit.work_year, credit.label, credit.catalog_no, credit.matrix, credit.music, credit.composer];
  if (!index || !expected || !expected.every((v, i) => v === (fields[i] ?? null))) return;
  return index.works[index.records[credit.id]];
}
function safeUrl(value?: string) {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}
function decode(value?: string) {
  const textarea = document.createElement("textarea"); textarea.innerHTML = value || ""; return textarea.value;
}
function RadioLiteraryCredit({ id, index, prefs }: { id: string; index: LiteraryIndex; prefs: Prefs }) {
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState<Reference>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ru = prefs.lang === "ru";
  useEffect(() => {
    if (!open) return;
    const path = literaryShardPath(id);
    if (!path) return;
    const controller = new AbortController();
    setFailed(false);
    setReference(undefined);
    void fetch(`${path}?v=${index.revision}`, { signal: controller.signal, credentials: "omit" }).then(async (response) => {
      if (!response.ok) throw Error("Literary evidence unavailable");
      const found = referenceFromShard(await response.json(), id, index.revision);
      if (!found) throw Error("Literary evidence does not match the index");
      if (!controller.signal.aborted) setReference(found);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, index.revision, open, attempt]);
  return <details className="credit__literary" onToggle={(event) => setOpen(event.currentTarget.open)} lang={literaryLanguage(prefs.lang)}>
    <summary>{ru ? "Почему звучит эта запись" : "Why this recording is here"}</summary>
    {reference ? <LiteraryReference reference={reference} lang={prefs.lang} />
      : failed ? <p role="status">{ru ? "Источники сейчас недоступны." : "The evidence is currently unavailable."} <button className="btn btn--ghost" onClick={() => setAttempt((value) => value + 1)}>{ru ? "Повторить" : "Retry"}</button></p>
        : open && <p role="status">{UI_STATES[prefs.lang].loading}</p>}
  </details>;
}
function CreditsList({ prefs }: { prefs: Prefs }) {
  const t = I18N[prefs.lang];
  const [credits, setCredits] = useState<Credit[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(80);
  const [notes, setNotes] = useState<Map<string, RadioNote>>();
  const [literary, setLiterary] = useState<LiteraryIndex>();
  useEffect(() => {
    const controller = new AbortController(); setStatus("loading"); setLiterary(undefined);
    void fetch("/data/radio-credits.json", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Credits unavailable");
      const data = await response.json(); if (!Array.isArray(data.credits)) throw new Error("Invalid credits");
      if (controller.signal.aborted) return;
      // Only the old bundled row mislabels this Columbia pressing as Callas.
      setCredits(data.credits.map((credit: Credit) => {
        const fix = CREDIT_FIXUPS[credit.id];
        return fix && credit.file?.endsWith("Columbia-7340-49571.flac") && credit.artist === "" &&
          credit.work_year === 1954 && credit.music?.endsWith("Мария Каллас, 1954")
          ? { ...credit, ...fix } : credit;
      }));
      setStatus("ready");
    }).catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    setLiterary(undefined);
    void fetch("/data/literary/index.json", { signal: controller.signal, credentials: "omit", cache: "no-cache" }).then(async (response) => {
      if (!response.ok) return;
      const found = parseLiteraryIndex(await response.json());
      if (!controller.signal.aborted) setLiterary(found);
    }).catch(() => {});
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    setNotes(undefined);
    if (!literary || !credits.length) return;
    let cancelled = false;
    void catalogueNotes(credits, literary).then((result) => {
      if (!cancelled) setNotes(result);
    }).catch(() => { /* Credits remain available without the reading suggestions. */ });
    return () => { cancelled = true; };
  }, [credits, literary]);
  const visible = useMemo(() => credits.filter((credit) => {
    const note = notes?.get(credit.id);
    const relation = reviewedWork(literary, credit);
    return !query || [credit.id, note?.ru[0], note?.en[0], credit.music, credit.file, credit.artist, credit.display_title?.en, credit.display_title?.ru,
      relation?.book_title_ru, relation?.book_title_en, relation?.author_ru, relation?.author_en].join(" ").toLocaleLowerCase().includes(query.toLocaleLowerCase());
  }), [credits, query, literary, notes]);
  return <section className="page credits-page">
    <Link className="more" to="/air"><SydIcon name="arrow-left" size={14} /> {t.tabAir}</Link>
    <div className="page__head"><div><h1 className="page__title">{t.creditsTitle}</h1><p className="page__lead">{t.creditsIntro} <Link to="/showcase">{t.navShowcase}</Link></p></div></div>
    <Cc0DatasetCard lang={prefs.lang} />
    <div className="search"><label htmlFor="credits-query">{t.findLabel}</label><input type="search" id="credits-query" placeholder={t.findPh} value={query} onChange={(event) => { setQuery(event.target.value); setLimit(80); }} /></div>
    {status === "loading" ? <p role="status">{UI_STATES[prefs.lang].loading}</p>
      : status === "error" ? <div className="notice notice--error" role="alert"><p>{t.netError}</p><button className="btn btn--ghost" onClick={() => setAttempt((value) => value + 1)}>{t.studioRefreshBtn}</button></div>
        : visible.length ? <ul className="credits">{visible.slice(0, limit).map((credit, index) => {
          const row = notes?.get(credit.id);
          const reading = row && (!row.reviewed || reviewedWork(literary, credit)) ? noteText(row, prefs.lang) : undefined;
          const relation = reviewedWork(literary, credit);
          const book = relation ? relation[prefs.lang === "ru" ? "book_title_ru" : "book_title_en"] : "";
          const licence = safeUrl(credit.licence_url); const source = safeUrl(credit.page);
          const originalAudio = safeUrl(credit.oal_notice?.original);
          const ccNotice = credit.licence === "CC BY-SA 2.0" ? credit.cc_sa_notice : undefined;
          const ccOriginal = safeUrl(ccNotice?.original);
          return <li className="credit" key={`${credit.id}-${index}`}><div><p className="credit__what">{decode(credit.display_title?.[prefs.lang === "ru" ? "ru" : "en"] || credit.music || credit.file)}{relation ? <span className="muted" lang={literaryLanguage(prefs.lang)}> · {relationLabel(relation.kind, prefs.lang)}</span> : null}</p><p className="credit__where">{[book, credit.work_year].filter(Boolean).join(" · ")}</p></div>
            <dl className="facts"><div><dt>{t.artistL}</dt><dd>{decode(credit.artist?.split("\n")[0]) || "—"}</dd></div><div><dt>{t.licence}</dt><dd>{licence ? <a href={licence} rel="noopener noreferrer">{credit.licence}</a> : credit.licence || "—"}</dd></div><div><dt>{t.source}</dt><dd>{source ? <a href={source} rel="noopener noreferrer">{t.source}</a> : "—"}</dd></div>{credit.file && <div><dt>{t.fileL}</dt><dd className="mono">{credit.file}</dd></div>}</dl>
            {credit.oal_notice && <div className="credit__literary">
              <span>{credit.oal_notice.credit}</span>
              <span>{prefs.lang === "ru" ? "Patefona распространяет отдельные записи из обычного и лампового эфира по этой же лицензии." : credit.oal_notice.renditions}</span>
              {originalAudio && <a href={originalAudio} rel="noopener noreferrer">{prefs.lang === "ru" ? "Оригинальная запись (Ogg)" : "Original recording (Ogg)"}</a>}
            </div>}
            {ccNotice && <div className="credit__literary">
              <span>{ccNotice.credit}</span>
              <span>{ccNotice.renditions}</span>
              {ccOriginal && <a href={ccOriginal} rel="noopener noreferrer">{prefs.lang === "ru" ? "Запись MIT (MP3)" : "MIT recording (MP3)"}</a>}
              <details><summary>{prefs.lang === "ru" ? "Исходные теги Ogg" : "Original Ogg tags"}</summary>
                <dl className="facts">
                  <div><dt>{prefs.lang === "ru" ? "Дорожка" : "Track"}</dt><dd>{ccNotice.track}</dd></div>
                  {Object.entries(ccNotice.original_tags).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
                </dl>
                {ccNotice.historic_licence_comment && <p>{prefs.lang === "ru"
                  ? "Историческая помета сохранена. Архивная лицензия издателя и лицензия выпуска Patefona указаны выше."
                  : "The historical tag is preserved. The publisher’s archived grant and the Patefona rendition licence are shown above."}</p>}
              </details>
            </div>}
            {literary && relation && <RadioLiteraryCredit id={credit.id} index={literary} prefs={prefs} />}
            {reading && <div className="credit__literary radio-reading" lang={literaryLanguage(prefs.lang)}>
              {!relation && <><span>{reading.label}</span><strong>{reading.book}</strong></>}
              <span>{reading.note}</span>
              {!relation && <a href={reading.source.url} target="_blank" rel="noopener noreferrer">{reading.source.label}</a>}
            </div>}
            {!relation && !reading && <p className="credit__literary" lang={literaryLanguage(prefs.lang)}>{relationLabel("unknown", prefs.lang)}</p>}
          </li>;
        })}</ul> : <p className="empty" role="status">{t.creditsEmpty}</p>}
    {status === "ready" && visible.length > limit && <button type="button" className="btn btn--ghost" onClick={() => setLimit(value => value + 80)}>
      {prefs.lang === "ru" ? "Показать ещё" : "Show more"} · {limit} / {visible.length}
    </button>}
  </section>;
}
