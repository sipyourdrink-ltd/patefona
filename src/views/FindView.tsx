import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { UI_STATES } from "../lib/i18n";
import { duration, sceneLabels, scenePlaybackUrl, useCatalog } from "../lib/catalog";

function normalized(value: string) {
  return value.normalize("NFKD").toLocaleLowerCase().replace(/ё/g, "е").replace(/[\u0300-\u036f]/g, "");
}
export function FindView({ prefs }: { prefs: Prefs }) {
  const t = I18N[prefs.lang];
  const { catalog, loading, error, retry } = useCatalog();
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const hits = useMemo(() => {
    if (!catalog || submitted === null || !submitted.trim()) return [];
    const terms = normalized(submitted).split(/\s+/).filter(Boolean);
    return catalog.scenes.filter((scene) => {
      const video = scene.vid ? catalog.videos[scene.vid] : undefined;
      const english = sceneLabels(scene, "en", video);
      const text = normalized([scene.author, scene.book, scene.chapter, scene.scene, scene.music,
        scene.rec, scene.year, english.author, english.book, english.chapter, english.music, english.scene, video?.title, video?.channel].join(" "));
      return terms.every((term) => {
        const decade = term.match(/^(\d{3})0(?:s|-е)$/);
        if (decade) return [scene.year, scene.rec].some((year) => year && Math.floor(year / 10) === Number(decade[1]));
        return text.includes(term);
      });
    });
  }, [catalog, submitted]);
  function search(value: string) { setQuery(value); setSubmitted(value); }
  return <section className="page find-page" aria-labelledby="find-title">
    <div className="page__head"><div><p className="eyebrow">{t.stationName}</p><h1 className="page__title" id="find-title">{t.findTitle}</h1></div></div>
    <form className="search" onSubmit={(event) => { event.preventDefault(); setSubmitted(query); }}>
      <label htmlFor="scene-query">{t.findLabel}</label>
      <div className="search__field">
        <input id="scene-query" type="search" placeholder={t.findPh} value={query} onChange={(event) => setQuery(event.target.value)} aria-describedby="find-hint" />
        <button type="submit" className="btn btn--primary" aria-busy={loading}>{t.findBtn}</button>
      </div>
      <p className="meta" id="find-hint">{catalog ? t.findHint(catalog.scenes.length) : UI_STATES[prefs.lang].loading}</p>
    </form>
    <div className="examples" aria-label={t.findLabel}>{t.examples.map((example) => <button className="chip" type="button" key={example} onClick={() => search(example)}>{example}</button>)}</div>
    {error ? <div className="notice notice--error" role="alert"><p>{t.netError}</p><button className="btn btn--ghost" type="button" onClick={retry}>{t.studioRefreshBtn}</button></div>
      : loading ? <p className="meta find-status" role="status">{UI_STATES[prefs.lang].loading}</p>
        : submitted !== null && <section className="archive-hits" aria-labelledby="results-title">
          <h2 className="section-title" id="results-title" role="status">{hits.length ? t.found(hits.length) : t.findEmpty(catalog?.scenes.length ?? 0)}</h2>
          {hits.length > 0 && <ol className="tracks">
            {hits.map((scene, index) => {
              const video = scene.vid ? catalog!.videos[scene.vid] : undefined;
              const labels = sceneLabels(scene, prefs.lang, video);
              const contents = <>
                <span className="track__num">{String(index + 1).padStart(2, "0")}</span>
                <span><span className="track__what">{labels.music}{!labels.musicTranslated && <span className="lang-tag" lang="en">RU</span>}</span><span className="find-result__book">{labels.author} · {labels.book}</span><span className="track__where">{[labels.chapter, labels.scene].filter(Boolean).join(" · ")}{!labels.sceneTranslated && <span className="lang-tag" lang="en">RU</span>}</span></span>
                <span className="track__dur">{scene.vid ? video?.dur ? duration(video.dur) : "—" : t.bookOnly}</span>
              </>;
              return <li key={`${scene.id}-${scene.vid}`}>
                {!scene.vid ? <div className="track track--off find-result">{contents}</div>
                  : video?.playable === false || video?.embeddable === false
                    ? <a className="track find-result" href={`https://www.youtube.com/watch?v=${encodeURIComponent(scene.vid)}`} target="_blank" rel="noopener noreferrer">{contents}</a>
                    : <Link className="track find-result" to={scenePlaybackUrl(scene.vid)} state={{ play: true }} onClick={() => prefs.setChannel("tv")}>{contents}</Link>}
              </li>;
            })}
          </ol>}
        </section>}
  </section>;
}
