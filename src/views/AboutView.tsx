import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { UI_STATES } from "../lib/i18n";
import { CREDIT_FIXUPS, localizeBook } from "../lib/i18nCatalog.ts";
import { useCatalog } from "../lib/catalog";
import { EditorialContent } from "../lib/editorial";
import { Cc0DatasetCard } from "./ShowcaseView";
import editorial from "../content/editorial.json";
import SydIcon from "../components/SydIcon";
import { LiteraryReference } from "../components/LiteraryReference";
import { literaryLanguage, literaryShardPath, parseLiteraryIndex, referenceFromShard, relationLabel, type LiteraryIndex, type LiteraryReference as Reference } from "../lib/literary";

export function AboutView({ prefs, initialTab = "about" }: { prefs: Prefs; initialTab?: string }) {
  const key = ["about", "mcp", "streams"].includes(initialTab) && prefs.channel === "kids" ? `${initialTab}Kids` : initialTab;
  if (key === "credits") return <CreditsList prefs={prefs} />;
  const documents = editorial[prefs.lang === "ru" ? "ru" : "en"];
  const html = documents[key as keyof typeof documents] || documents.about;
  return <div className="page editorial-page"><EditorialContent key={`${key}-${prefs.lang}`} html={html} lang={prefs.lang} /></div>;
}

interface Credit {
  id: string; file?: string; artist?: string; licence?: string; licence_url?: string;
  page?: string; music?: string; work_year?: number; scene?: number; association?: boolean;
  matrix?: string; catalog_no?: string; label?: string;
  display_title?: { ru?: string; en?: string };
}
function reviewedWork(index: LiteraryIndex | undefined, credit: Credit) {
  const expected = index?.credits[credit.id];
  const fields = [credit.file, credit.artist, credit.page, credit.work_year, credit.label, credit.catalog_no, credit.matrix];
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
  const { catalog } = useCatalog();
  const [credits, setCredits] = useState<Credit[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [literary, setLiterary] = useState<LiteraryIndex>();
  useEffect(() => {
    const controller = new AbortController(); setStatus("loading"); setLiterary(undefined);
    void fetch("/data/radio-credits.json", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Credits unavailable");
      const data = await response.json(); if (!Array.isArray(data.credits)) throw new Error("Invalid credits");
      if (!controller.signal.aborted) { setCredits(data.credits.map((credit: Credit) => ({ ...credit, ...CREDIT_FIXUPS[credit.id] }))); setStatus("ready"); }
    }).catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    void fetch("/data/literary/index.json", { signal: controller.signal, credentials: "omit", cache: "no-cache" }).then(async (response) => {
      if (!response.ok) return;
      const found = parseLiteraryIndex(await response.json());
      if (!controller.signal.aborted) setLiterary(found);
    }).catch(() => {});
    return () => controller.abort();
  }, [attempt]);
  const scenes = useMemo(() => new Map(catalog?.scenes.map((scene) => [scene.id, scene])), [catalog]);
  const visible = useMemo(() => credits.filter((credit) => {
    const relation = reviewedWork(literary, credit);
    return !query || [credit.music, credit.file, credit.artist, credit.display_title?.en, credit.display_title?.ru,
      relation?.book_title_ru, relation?.book_title_en, relation?.author_ru, relation?.author_en].join(" ").toLocaleLowerCase().includes(query.toLocaleLowerCase());
  }), [credits, query, literary]);
  return <section className="page credits-page">
    <Link className="more" to="/air"><SydIcon name="arrow-left" size={14} /> {t.tabAir}</Link>
    <div className="page__head"><div><h1 className="page__title">{t.creditsTitle}</h1><p className="page__lead">{t.creditsIntro} <Link to="/showcase">{t.navShowcase}</Link></p></div></div>
    <Cc0DatasetCard lang={prefs.lang} />
    <div className="search"><label htmlFor="credits-query">{t.findLabel}</label><input type="search" id="credits-query" placeholder={t.findPh} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    {status === "loading" ? <p role="status">{UI_STATES[prefs.lang].loading}</p>
      : status === "error" ? <div className="notice notice--error" role="alert"><p>{t.netError}</p><button className="btn btn--ghost" onClick={() => setAttempt((value) => value + 1)}>{t.studioRefreshBtn}</button></div>
        : visible.length ? <ul className="credits">{visible.map((credit, index) => {
          const scene = typeof credit.scene === "number" ? scenes.get(credit.scene) : undefined;
          const grade = literary || !scene || scene.grade === "adaptation" ? null : credit.association === true || scene.grade === "named" ? "assoc" : scene.grade === "likely" ? "likely" : scene.grade === "association" ? "sceneAssoc" : null;
          const relation = reviewedWork(literary, credit);
          const book = relation ? relation[prefs.lang === "ru" ? "book_title_ru" : "book_title_en"] : grade && scene ? localizeBook(scene.book, scene.en?.book, prefs.lang) : "";
          const licence = safeUrl(credit.licence_url); const source = safeUrl(credit.page);
          return <li className="credit" key={`${credit.id}-${index}`}><div><p className="credit__what">{decode(credit.display_title?.[prefs.lang === "ru" ? "ru" : "en"] || credit.music || credit.file)}{relation ? <span className="muted" lang={literaryLanguage(prefs.lang)}> · {relationLabel(relation.kind, prefs.lang)}</span> : grade && <span className="muted"> · {t.radioAssocLabels[grade]}</span>}</p><p className="credit__where">{[book, credit.work_year].filter(Boolean).join(" · ")}</p></div>
            <dl className="facts"><div><dt>{t.artistL}</dt><dd>{decode(credit.artist?.split("\n")[0]) || "—"}</dd></div><div><dt>{t.licence}</dt><dd>{licence ? <a href={licence} rel="noopener noreferrer">{credit.licence}</a> : credit.licence || "—"}</dd></div><div><dt>{t.source}</dt><dd>{source ? <a href={source} rel="noopener noreferrer">{t.source}</a> : "—"}</dd></div>{credit.file && <div><dt>{t.fileL}</dt><dd className="mono">{credit.file}</dd></div>}</dl>
            {literary && relation && <RadioLiteraryCredit id={credit.id} index={literary} prefs={prefs} />}
            {literary && !relation && <p className="credit__literary" lang={literaryLanguage(prefs.lang)}>{relationLabel("unknown", prefs.lang)}</p>}
          </li>;
        })}</ul> : <p className="empty" role="status">{t.creditsEmpty}</p>}
  </section>;
}
