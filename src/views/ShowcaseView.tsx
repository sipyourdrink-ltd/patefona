import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import { Link } from "react-router-dom";
import { cn } from "../lib/cn";
import { I18N } from "../lib/i18n-full.ts";
import { UI_STATES } from "../lib/i18n";
import type { Lang, Prefs } from "../lib/usePreferences";

type Copy = (typeof I18N)[Lang];

interface ShowcaseItem {
  id: string;
  kind: string;
  origin: string;
  engine?: string;
  title_ru?: string;
  title_en?: string;
  tzid?: string;
  historic_offset?: string;
  era?: string;
  duration_s?: number;
  media?: "audio" | "video";
  audio_ru?: string;
  audio_en?: string;
  video_ru?: string;
  video_en?: string;
  r2_key_ru?: string;
  r2_key_en?: string;
  transcript_ru?: string;
  translation_en?: string;
}

interface ShowcaseManifest {
  items: ShowcaseItem[];
  script_copyright?: Partial<Record<Lang, string>>;
  r2_base_default?: string;
}

const FILTERS = [
  { id: "all", matches: () => true },
  { id: "clocks", matches: ({ kind }: ShowcaseItem) => kind === "time_signal" },
  { id: "holiday", matches: ({ kind }: ShowcaseItem) => kind === "holiday" },
  { id: "station", matches: ({ kind }: ShowcaseItem) => ["station_id", "liner", "sweeper"].includes(kind) },
  { id: "tango", matches: ({ kind }: ShowcaseItem) => kind === "tango_id" },
  { id: "tv", matches: ({ kind }: ShowcaseItem) => kind.startsWith("tv_") },
] as const;
const LANGUAGES = ["ru", "en"] as const;
const DATASET_URL = "/data/book-music-cc0.json";
const EMPTY_ITEMS: ShowcaseItem[] = [];

function mediaSources(item: ShowcaseItem, lang: Lang, base: string, kind: "audio" | "video") {
  const path = item[`${kind}_${lang === "ru" ? "ru" : "en"}`];
  const key = item[`r2_key_${lang === "ru" ? "ru" : "en"}`];
  const local = path ? `/${path.replace(/^\/+/, "")}` : "";
  const remote = key ? `${base.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}` : "";
  return { local, remote: remote !== local ? remote : "" };
}

function retryLocal(event: SyntheticEvent<HTMLMediaElement>, local: string) {
  const media = event.currentTarget;
  const localUrl = new URL(local, document.baseURI).href;
  if (!local || media.src === localUrl || media.currentSrc === localUrl) return;
  media.src = local;
  media.load();
}

function MediaSources({ local, remote, type }: { local: string; remote: string; type: string }) {
  return (
    <>
      {remote && <source src={remote} type={type} />}
      {local && (
        <source
          src={local}
          type={type}
          onError={(event) => {
            const media = event.currentTarget.parentElement;
            if (media instanceof HTMLMediaElement && media.src !== event.currentTarget.src && media.currentSrc !== event.currentTarget.src) {
              media.src = event.currentTarget.src;
              media.load();
            }
          }}
        />
      )}
    </>
  );
}

function VideoPlayer({ item, lang, base, t }: { item: ShowcaseItem; lang: Lang; base: string; t: Copy }) {
  const [track, setTrack] = useState(lang);
  const { local, remote } = mediaSources(item, track, base, "video");
  const videoRef = useRef<HTMLVideoElement>(null);
  const resume = useRef<boolean | null>(null);

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || resume.current === null) return;
    const wasPlaying = resume.current;
    resume.current = null;
    video.removeAttribute("src");
    video.load();
    if (wasPlaying) void video.play().catch(() => {});
  }, [track]);

  function selectTrack(next: Lang) {
    const video = videoRef.current;
    if (!video || next === track) return;
    resume.current = !video.paused;
    if (resume.current) video.pause();
    setTrack(next);
  }

  return (
    <div className="sc-video-box">
      <div className="sc-video-head">
        <div className="seg seg--xs" role="group" aria-label={t.showcaseVideoLangAria}>
          {LANGUAGES.map((language) => (
            <button
              key={language}
              type="button"
              className="sc-vlang"
              data-vlang={language}
              aria-pressed={track === language}
              onClick={() => selectTrack(language)}
            >
              {language === "ru" ? t.showcaseLangRu : t.showcaseLangEn}
            </button>
          ))}
        </div>
        <span className="meta">{item.duration_s ? `${item.duration_s.toFixed(1)}s` : ""}</span>
      </div>
      <video
        ref={videoRef}
        className="sc-video"
        controls
        playsInline
        preload="none"
        controlsList="nodownload"
        data-fallback-src={local}
        onContextMenu={(event) => event.preventDefault()}
        onError={(event) => retryLocal(event, local)}
      >
        <MediaSources key={track} local={local} remote={remote} type="video/mp4" />
      </video>
    </div>
  );
}

function ShowcaseCard({ item, lang, base, t }: { item: ShowcaseItem; lang: Lang; base: string; t: Copy }) {
  const key = `showcaseKind_${item.kind}` as keyof Copy;
  const kind = typeof t[key] === "string" ? t[key] : item.kind;
  const meridian = [item.tzid, item.historic_offset].filter(Boolean).join(" ");
  const title = item[`title_${lang === "ru" ? "ru" : "en"}`] || (item.tzid && item.historic_offset ? `${item.tzid} (${item.historic_offset})` : meridian || kind);
  const details = [
    item.title_ru && meridian,
    item.era,
    item.media !== "video" && item.duration_s ? `${item.duration_s.toFixed(1)}s` : "",
  ].filter(Boolean);
  const human = item.origin === "human";

  return (
    <li className="stream-card sc-card" data-sc-id={item.id} data-sc-kind={item.kind}>
      <div className="stream-card__head">
        <div>
          <p className="eyebrow">{kind}</p>
          <h3 className="stream-card__title">{title}</h3>
          {details.length > 0 && <p className="stream-card__note">{details.join(" · ")}</p>}
        </div>
        <span className={cn(human ? "stamp stamp--live" : "licence-badge")}>
          {human ? t.showcaseBadgeHuman : [t.showcaseBadgeAi, item.engine].filter(Boolean).join(" · ")}
        </span>
      </div>
      {item.media === "video" ? (
        <VideoPlayer item={item} lang={lang} base={base} t={t} />
      ) : (
        <div className="sc-players">
          {LANGUAGES.map((language) => {
            const { local, remote } = mediaSources(item, language, base, "audio");
            if (!local && !remote) return null;
            const label = language === "ru" ? t.showcaseLangRu : t.showcaseLangEn;
            return (
              <div className="sc-player" key={language}>
                <span className="sc-player__lang">{label}</span>
                <audio
                  className="sc-audio"
                  aria-label={`${title} · ${label}`}
                  controls
                  preload="none"
                  controlsList="nodownload"
                  data-fallback-src={local}
                  onContextMenu={(event) => event.preventDefault()}
                  onError={(event) => retryLocal(event, local)}
                >
                  <MediaSources local={local} remote={remote} type="audio/mpeg" />
                </audio>
              </div>
            );
          })}
        </div>
      )}
      <div className="sc-scripts">
        <div className="sc-script" lang="ru">
          <span className="sc-script__tag">{t.showcaseScriptRu}</span>
          <p>{item.transcript_ru}</p>
        </div>
        <div className="sc-script" lang="en">
          <span className="sc-script__tag">{t.showcaseScriptEn}</span>
          <p>{item.translation_en}</p>
        </div>
      </div>
    </li>
  );
}

function GlossaryTerm({ word, definition }: { word: string; definition: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <span className="gloss-wrap" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="gloss-term"
        aria-expanded={open}
        aria-describedby={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        {word}<span className="gloss-i" aria-hidden="true">(i)</span>
      </button>
      <span className="gloss-pop" id={id} role="tooltip" hidden={!open}>{definition}</span>
    </span>
  );
}

export function Cc0DatasetCard({ lang }: { lang: Lang }) {
  const t = I18N[lang];
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const id = useId();

  async function downloadCsv() {
    setStatus("loading");
    try {
      const response = await fetch(DATASET_URL);
      if (!response.ok) throw new Error("Dataset failed to load");
      const { rows }: { rows: Record<string, unknown>[] } = await response.json();
      const columns = Object.keys(rows[0] ?? {});
      const encode = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
      const lines = [columns.join(","), ...rows.map((row) => columns.map((column) => encode(row[column])).join(","))];
      const url = URL.createObjectURL(new Blob([lines.join("\r\n"), "\r\n"], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "patefona-book-music-cc0.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }

  return (
    <section className="prose-card cc0-card" aria-labelledby={id}>
      <p className="eyebrow">{t.cc0Eyebrow}</p>
      <h2 className="prose__h2" id={id}>{t.cc0Title}</h2>
      <p className="prose__p">{t.cc0Desc}</p>
      <div className="stream-card__btns">
        <a className="btn btn--ghost" href={DATASET_URL} download="patefona-book-music-cc0.json">{t.cc0JsonBtn}</a>
        <button className="btn btn--ghost" type="button" disabled={status === "loading"} onClick={downloadCsv}>{t.cc0CsvBtn}</button>
        <a className="more" href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener noreferrer">{t.cc0LicLabel}</a>
      </div>
      {status === "error" && <p role="status">{lang === "ru" ? "Не удалось скачать CSV." : "Could not download CSV."}</p>}
    </section>
  );
}

function pausePlayers(root: HTMLElement | null, except?: EventTarget) {
  root?.querySelectorAll<HTMLMediaElement>("audio, video").forEach((media) => {
    if (media !== except && !media.paused) media.pause();
  });
}

export function ShowcaseView({
  prefs,
  onPauseStation,
  r2MediaBase,
}: {
  prefs: Prefs;
  onPauseStation?: () => void;
  r2MediaBase?: string;
}) {
  const { lang } = prefs;
  const t = I18N[lang];
  const [manifest, setManifest] = useState<ShowcaseManifest>();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const root = rootRef.current;
    setStatus("loading");
    void fetch("/data/showcase.json", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Showcase failed to load");
        return response.json();
      })
      .then((data: ShowcaseManifest) => {
        if (!Array.isArray(data?.items)) throw new Error("Invalid showcase manifest");
        if (!controller.signal.aborted) { setManifest(data); setStatus("ready"); }
      })
      .catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    return () => {
      controller.abort();
      pausePlayers(root);
    };
  }, [attempt]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => pausePlayers(root);
  }, [lang]);

  const items = Array.isArray(manifest?.items) ? manifest.items : EMPTY_ITEMS;
  const base = r2MediaBase ?? manifest?.r2_base_default ?? "/media";
  const human = items.filter((item) => item.origin === "human").length;
  const percent = items.length ? Math.round(human / items.length * 1000) / 10 : 0;
  const visible = items.filter((FILTERS.find(({ id }) => id === filter) ?? FILTERS[0]).matches);
  const copyNote = manifest?.script_copyright?.[lang] || manifest?.script_copyright?.en;

  return (
    <article
      className="prose showcase-page"
      ref={rootRef}
      onPlayCapture={(event) => {
        if (!(event.target instanceof HTMLMediaElement)) return;
        pausePlayers(event.currentTarget, event.target);
        onPauseStation?.();
      }}
    >
      <Link className="more" to="/air">{t.tabAir}</Link>
      <p className="eyebrow">{t.showcaseEyebrow}</p>
      <h1 className="prose__h1" id="h-showcase">{t.showcaseTitle}</h1>
      <p className="prose__lead">{t.showcaseLead}</p>

      <section className="prose-card sc-human-card" aria-labelledby="h-sc-human">
        <div className="sc-human-card__head">
          <h2 className="prose__h2" id="h-sc-human">{t.showcaseHumanTitle}</h2>
          <span className="stamp" data-human-counter>{t.showcaseHumanStat(String(percent), human, items.length)}</span>
        </div>
        <div className="human-meter" role="progressbar" aria-labelledby="h-sc-human" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span className="human-meter__fill" style={{ width: `${percent}%`, minWidth: percent === 0 ? 0 : undefined }} />
        </div>
        <p className="prose__p">
          {t.showcaseHumanInvite} <a href="mailto:studio@patefona.com">studio@patefona.com</a> ·{" "}
          <a href="https://github.com/sipyourdrink-ltd/patefona/blob/main/CONTRIBUTING.md" target="_blank" rel="noopener noreferrer">{t.showcaseHumanCta}</a>
        </p>
      </section>

      <p className="postapoc-note">
        {t.postApocBefore}<GlossaryTerm word={t.glossWord_newspeak} definition={t.gloss_newspeak} />
        {t.postApocJoin}<GlossaryTerm word={t.glossWord_nadsat} definition={t.gloss_nadsat} />
        {t.postApocAnd}<GlossaryTerm word={t.glossWord_cityspeak} definition={t.gloss_cityspeak} />
        {t.postApocAfter}
      </p>

      <div className="examples sc-filters" role="group" aria-label={t.showcaseFilterAria}>
        {FILTERS.map(({ id, matches }) => (
          <button
            key={id}
            type="button"
            className="chip sc-filter-chip"
            data-sc-filter={id}
            aria-pressed={filter === id}
            onClick={() => {
              pausePlayers(rootRef.current);
              setFilter(id);
            }}
          >
            {t[`showcaseFilter_${id}`](items.filter(matches).length)}
          </button>
        ))}
      </div>

      {status === "loading" ? <div role="status"><p className="meta">{UI_STATES[lang].loading}</p><div className="sc-list" aria-hidden="true"><div className="skeleton sc-skeleton" /><div className="skeleton sc-skeleton" /></div></div>
        : status === "error" ? <div className="notice notice--error" role="alert"><p>{t.netError}</p><button className="btn btn--ghost" type="button" onClick={() => setAttempt((value) => value + 1)}>{t.studioRefreshBtn}</button></div>
        : visible.length ? (
        <ul className="stream-list sc-list" key={`${lang}:${filter}`}>
          {visible.map((item) => <ShowcaseCard key={item.id} item={item} lang={lang} base={base} t={t} />)}
        </ul>
      ) : (
        <p className="notice is-empty" role="status">{t.showcaseEmpty}</p>
      )}
      {copyNote && <p className="meta sc-legal-note">{copyNote}</p>}
      <Cc0DatasetCard lang={lang} />
    </article>
  );
}
