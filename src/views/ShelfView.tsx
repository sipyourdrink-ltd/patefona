import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";

interface Playlist {
  id: string;
  name: string;
  about?: string;
  count?: number;
  cover?: string;
  kind?: string;
}

export function ShelfView({ prefs }: { prefs: Prefs }) {
  const { id } = useParams<{ id?: string }>();
  const s = t(prefs.lang);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/data/catalog.json")
      .then((r) => r.json())
      .then((data) => {
        setPlaylists(data.playlists || data.shelves || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  if (id) {
    return <PlaylistDetail id={id} prefs={prefs} />;
  }

  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">{s.nav.shelf}</h1>
      </div>
      {loading ? (
        <div className="shelf">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ aspectRatio: "1" }} />
          ))}
        </div>
      ) : (
        <div className="shelf">
          {playlists.map((pl, i) => (
            <motion.div
              key={pl.id}
              className="shelf__item"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03, duration: 0.24 }}
            >
              <Link to={`/shelf/${pl.id}`} className="tile">
                <span className={cn("cover", pl.kind === "MIX" && "cover--type")} data-kind={pl.kind}>
                  {pl.cover ? (
                    <img src={pl.cover} alt="" loading="lazy" />
                  ) : (
                    <>
                      <span className="cover__kind">{pl.kind || "Mix"}</span>
                      <span className="cover__num">{String(i + 1).padStart(2, "0")}</span>
                      <span className="cover__name">{pl.name}</span>
                    </>
                  )}
                </span>
                <span className="tile__name">{pl.name}</span>
                {pl.about && <span className="tile__meta">{pl.about}</span>}
              </Link>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

function PlaylistDetail({ id, prefs }: { id: string; prefs: Prefs }) {
  const [tracks, setTracks] = useState<any[]>([]);
  const [meta, setMeta] = useState<any>(null);

  useEffect(() => {
    fetch(`/data/catalog.json`)
      .then((r) => r.json())
      .then((data) => {
        const pl = (data.playlists || []).find((p: any) => p.id === id);
        setMeta(pl);
        setTracks(pl?.tracks || []);
      });
  }, [id]);

  return (
    <div className="page">
      <Link to="/shelf" className="more">← Shelf</Link>
      <div className="pl-head">
        <div className="cover cover--type" data-kind={meta?.kind}>
          <span className="cover__kind">{meta?.kind || "Mix"}</span>
          <span className="cover__name">{meta?.name || id}</span>
        </div>
        <div>
          <h1 className="pl-head__name">{meta?.name || id}</h1>
          {meta?.about && <p className="pl-head__about">{meta.about}</p>}
        </div>
      </div>
      <div className="tracks">
        {tracks.map((tr, i) => (
          <button key={i} type="button" className="track" aria-current={i === 0}>
            <span className="track__num">{String(i + 1).padStart(2, "0")}</span>
            <span>
              <span className="track__what">{tr.title || tr.name}</span>
              {tr.artist && <span className="track__where">{tr.artist}</span>}
            </span>
            <span className="track__dur">{tr.duration || "—"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
