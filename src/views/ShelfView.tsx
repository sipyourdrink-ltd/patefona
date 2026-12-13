import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { UI_STATES } from "../lib/i18n";
import { localizePlaylist } from "../lib/i18nCatalog.ts";
import { duration, sceneLabels, scenePlaybackUrl, useCatalog } from "../lib/catalog";
import type { Catalog, CatalogPlaylist } from "../lib/catalog";
import SydIcon from "../components/SydIcon";

function Cover({ playlist, prefs }: { playlist: CatalogPlaylist; prefs: Prefs }) {
  const [failed, setFailed] = useState(false);
  const labels = localizePlaylist(playlist, prefs.lang);
  const copy = I18N[prefs.lang];
  const src = playlist.cover ? `/${playlist.cover.replace(/^\/+/, "")}` : "";
  return <span className={`cover${!src || failed ? " cover--type" : ""}`} data-kind={playlist.kind}>
    {src && !failed ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : <>
      <span className="cover__kind">{playlist.kind === "OST" ? copy.kind_OST : copy.kind_MIX}</span>
      <span className="cover__num">{String(playlist.n).padStart(2, "0")}</span>
      <span className="cover__name">{labels.name}</span>
    </>}
  </span>;
}

export function ShelfView({ prefs }: { prefs: Prefs }) {
  const { id } = useParams<{ id?: string }>();
  const t = I18N[prefs.lang];
  const { catalog, loading, error, retry } = useCatalog();
  return <section className="page shelf-page" aria-labelledby="shelf-title">
    {id && <Link to="/shelf" className="more"><SydIcon name="arrow-left" size={14} /> {t.back}</Link>}
    {(!id || !catalog) && <div className="page__head">
      <div><p className="eyebrow">{t.stationName}</p><h1 className="page__title" id="shelf-title">{t.shelfTitle}</h1></div>
      <p className="page__lead">{t.shelfLead}</p>
    </div>}
    {loading ? <div role="status" aria-label={UI_STATES[prefs.lang].loading}>
      <p className="meta">{UI_STATES[prefs.lang].loading}</p>
      <div className="shelf" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <div key={index} className="skeleton shelf-skeleton" />)}</div>
    </div> : error ? <div className="notice notice--error" role="alert"><p>{t.netError}</p><button className="btn btn--ghost" type="button" onClick={retry}>{t.studioRefreshBtn}</button></div>
      : catalog && id ? <PlaylistDetail id={id} prefs={prefs} catalog={catalog} />
        : <div className="shelf">
          {catalog?.playlists.length ? catalog.playlists.map((playlist) => {
            const labels = localizePlaylist(playlist, prefs.lang);
            return <article className="shelf__item" key={playlist.key}>
              <Link to={`/shelf/${encodeURIComponent(playlist.key)}`} className="tile">
                <Cover playlist={playlist} prefs={prefs} />
                <span className="tile__name">{labels.name}</span>
                <span className="tile__meta">{labels.about}</span>
                <span className="tile__meta tile__count">{t.tracks(playlist.ids.length)} · {t.hours(Math.floor(playlist.dur / 3600), Math.floor(playlist.dur % 3600 / 60))}</span>
              </Link>
            </article>;
          }) : <p className="empty" role="status">{t.creditsEmpty}</p>}
        </div>}
  </section>;
}

function PlaylistDetail({ id, prefs, catalog }: { id: string; prefs: Prefs; catalog: Catalog }) {
  const t = I18N[prefs.lang];
  const playlist = catalog.playlists.find((item) => item.key === id);
  if (!playlist) return <p className="empty" role="status">{t.findEmpty(catalog.scenes.length)}</p>;
  const labels = localizePlaylist(playlist, prefs.lang);
  const first = playlist.ids.find((vid) => catalog.videos[vid]?.embeddable !== false && catalog.videos[vid]?.playable !== false);
  return <>
    <div className="pl-head">
      <Cover playlist={playlist} prefs={prefs} />
      <div>
        <p className="eyebrow">{playlist.kind === "OST" ? t.kind_OST : t.kind_MIX}</p>
        <h1 className="pl-head__name" id="shelf-title">{labels.name}</h1>
        <p className="pl-head__about">{labels.about}</p>
        <p className="meta">{labels.authors} · {t.tracks(playlist.ids.length)}</p>
        <div className="onair__actions">
          {first && <Link className="btn btn--primary" to={scenePlaybackUrl(first, playlist.key)} state={{ play: true }} onClick={() => prefs.setChannel("tv")}>{t.playAll}</Link>}
          {playlist.yt && <a className="btn btn--ghost" href={`https://www.youtube.com/playlist?list=${encodeURIComponent(playlist.yt)}`} target="_blank" rel="noopener noreferrer">{t.openYt}</a>}
        </div>
      </div>
    </div>
    <ol className="tracks">
      {playlist.ids.map((vid, index) => {
        const video = catalog.videos[vid];
        const scene = catalog.scenes.find((item) => item.vid === vid);
        const localized = scene ? sceneLabels(scene, prefs.lang, video) : null;
        const unavailable = video?.embeddable === false || video?.playable === false;
        const contents = <>
          <span className="track__num">{String(index + 1).padStart(2, "0")}</span>
          <span><span className="track__what">{localized?.music || video?.title || vid}{localized && !localized.musicTranslated && <span className="lang-tag" lang="en">RU</span>}</span>
            <span className="track__where">{localized ? [localized.author, localized.book, localized.chapter].filter(Boolean).join(" · ") : video?.channel}</span>
          </span>
          <span className="track__dur">{video?.dur ? duration(video.dur) : "—"}</span>
          {unavailable && <span className="meta">{t.ytOnly} <SydIcon name="arrow-up-right" /></span>}
        </>;
        return <li key={`${vid}-${index}`}>{unavailable ? <a className="track" href={`https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`} target="_blank" rel="noopener noreferrer">{contents}</a>
          : <Link className="track" to={scenePlaybackUrl(vid, playlist.key)} state={{ play: true }} onClick={() => prefs.setChannel("tv")}>{contents}</Link>}</li>;
      })}
    </ol>
  </>;
}
