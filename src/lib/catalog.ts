import { useEffect, useState } from "react";
import type { Lang } from "./usePreferences";
import { hasCyrillic, localizeAuthor, localizeBook, localizeChapter } from "./i18nCatalog.ts";

export interface CatalogPlaylist {
  key: string; name: string; about: string; authors?: string; cover?: string;
  kind: string; n: number; dur: number; ids: string[]; yt?: string;
}
export interface CatalogVideo {
  title: string; channel?: string; dur?: number; playable?: boolean; embeddable?: boolean;
}
export interface CatalogScene {
  id: number; author: string; book: string; chapter?: string; scene?: string;
  music: string; grade?: string; vid: string | null; rec?: number; year?: number;
  en?: { book?: string; scene?: string; music?: string; chapter?: string; author?: string };
}
export interface Catalog {
  playlists: CatalogPlaylist[]; scenes: CatalogScene[]; videos: Record<string, CatalogVideo>;
}

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(false);
    void fetch("/data/catalog.json", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`catalog: ${response.status}`);
        const data: unknown = await response.json();
        if (!data || typeof data !== "object" || !Array.isArray((data as Catalog).playlists)
          || !Array.isArray((data as Catalog).scenes) || !(data as Catalog).videos
          || typeof (data as Catalog).videos !== "object") throw new Error("Invalid catalog");
        if (!controller.signal.aborted) setCatalog(data as Catalog);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  return { catalog, loading, error, retry: () => setAttempt((value) => value + 1) };
}

export function sceneLabels(scene: CatalogScene, lang: Lang, video?: CatalogVideo) {
  const music = lang === "en" ? scene.en?.music || scene.music : scene.music;
  const description = lang === "en" ? scene.en?.scene || scene.scene : scene.scene;
  return {
    author: scene.en?.author && lang === "en" ? scene.en.author : localizeAuthor(scene.author, lang),
    book: localizeBook(scene.book, scene.en?.book, lang),
    chapter: lang === "en" && scene.en?.chapter ? scene.en.chapter : localizeChapter(scene.chapter, lang),
    music,
    scene: description,
    musicTranslated: lang !== "en" || Boolean(scene.en?.music) || !hasCyrillic(music),
    sceneTranslated: lang !== "en" || Boolean(scene.en?.scene) || !hasCyrillic(description),
  };
}
export function duration(seconds = 0) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}
export function scenePlaybackUrl(vid: string, playlist?: string) {
  const query = new URLSearchParams({ channel: "tv", video: vid });
  if (playlist) query.set("playlist", playlist);
  return `/air?${query}`;
}
