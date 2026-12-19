import { useEffect, useRef, useState, type RefObject } from "react";
import type { Channel, Lang } from "./usePreferences";
import { radioProgrammeBlocks, type ProgrammeBlock } from "./stationClock";
import { I18N, PROGRAMS } from "./i18n-full.ts";
import { localizeAuthor, localizeBook, localizeChapter } from "./i18nCatalog.ts";
import { liveRadioNote, type NoteCredit, type RadioNote } from "./radioNotes";
import { literaryText, parseLiteraryReference, type LiteraryReference } from "./literary";

export const TV_HLS_URL = "https://tv.patefona.com/tv/live.m3u8";
export const TV_AM_HLS_URL = "https://patefona.com/tv/am/master.m3u8";
export const TV_NOW_URL = "https://tv.patefona.com/tv/now.json";
interface Scene { id: number; vid?: string; music?: string; author?: string; book?: string; chapter?: string; scene?: string; grade?: string; en?: { music?: string; book?: string; chapter?: string; scene?: string } }
interface Catalog { scenes: Scene[]; playlists?: { key: string; ids: string[] }[]; videos: Record<string, { title?: string; channel?: string; dur?: number; playable?: boolean; embeddable?: boolean }> }
interface Credit extends NoteCredit { source?: string; year?: string | number; scene?: number; book?: string; association?: boolean }
interface ScheduleItem { t: number; d: number; p: string; ref: string; k: string; s?: number; h?: string }
interface Day { start: number; end: number; items: ScheduleItem[] }
interface ScheduleIndex { days: { date: string; start: number; end: number }[] }
export interface NowPlaying {
  title: string; artist?: string; composer?: string; album?: string; licence?: string; licenceUrl?: string; source?: string; sourceUrl?: string;
  programme?: string; program?: string; time?: string; until?: string; startsAt?: number; duration?: number; videoId?: string; ref?: string; hash?: string; scope?: string;
  book?: string; author?: string; chapter?: string; scene?: string; grade?: string; isPressing?: boolean; selected?: boolean; musicTitle?: string;
  radioMusic?: boolean; legacyRoadReading?: boolean; radioNote?: RadioNote; literary?: LiteraryReference; literaryStatus?: string;
}
export interface ScheduleSlot { time: string; program: string; title?: string; artist?: string; active?: boolean; startsAt?: number; scheduled?: boolean }
export interface TvInterstitial { key: string; ref: string; startsAt: number; endsAt: number; video?: string; audio?: string; videoOffset?: number; videoDuration?: number; disclosure?: string; synthetic: boolean }
export interface BroadcastData { now: NowPlaying | null; schedule: ScheduleSlot[]; loading: boolean; error: string | null; queue?: { ids: string[]; index: number }; interstitial?: TvInterstitial }
const pendingBroadcast: BroadcastData = { now: null, schedule: [], loading: true, error: null };
interface IdentSpot { video?: Partial<Record<Lang, string>>; duration_s?: number; duration_by_lang?: Partial<Record<Lang, number>>; disclosure?: Partial<Record<Lang, string>> }
interface Idents { count?: number; spots?: IdentSpot[]; ai_disclosure?: Partial<Record<Lang, string>>; scheduled_spots?: Record<string, IdentSpot>; scheduled_rotation?: { protected_stock_slots?: string[]; start_at: number; min_slot_s: number; spot: IdentSpot } }
const WITHDRAWN_IDENTS = new Set(["station_id__ru__vremya-moskovskoe", "station_id__ru__vremya-moskovskoe-2"]);
const PINNED_IDENTS = "data/idents-g05-4baf33bc9425.json";
const mediaPath = (value: unknown, directory: "jingles" | "idents") => typeof value === "string" && new RegExp(`^/?${directory}/[A-Za-z0-9_./-]+\\.(?:mp3|mp4|webm|wav)$`).test(value) && !value.split("/").includes("..") ? `/${value.replace(/^\//, "")}` : undefined;
const safeUrl = (value: unknown) => {
  if (typeof value !== "string") return undefined;
  try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined; } catch { return undefined; }
};
const hhmm = (seconds: number, lang: Lang) => new Date(seconds * 1000).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const programName = (id: string, lang: Lang) => PROGRAMS[id as keyof typeof PROGRAMS]?.[lang === "ru" ? 0 : 1] ?? id;
const copyForProgram = (program: string, lang: Lang) => (I18N[lang].progDesc as Record<string, string>)[program] || (I18N[lang] as unknown as Record<string, string>)[`kidsDaypartDesc_${program}`] || "";
function blockSlots(blocks: ProgrammeBlock[], at: number, lang: Lang): ScheduleSlot[] {
  return blocks.map(({ start, end, program }) => ({
    time: hhmm(start, lang), startsAt: start, program, title: programName(program, lang),
    artist: copyForProgram(program, lang), active: start <= at && at < end,
  }));
}

function tvProgrammeBlocks(items: ScheduleItem[], at: number): ProgrammeBlock[] {
  const blocks: ProgrammeBlock[] = [];
  for (const item of items) {
    if (!item.p || !(item.d > 0)) continue;
    const previous = blocks.at(-1);
    if (previous?.program === item.p && previous.end === item.t) previous.end = item.t + item.d;
    else blocks.push({ start: item.t, end: item.t + item.d, program: item.p });
  }
  return blocks.filter((block) => block.end > at).slice(0, 5);
}

function sceneMetadata(scene: Scene | undefined, lang: Lang) {
  if (!scene) return {};
  return { book: localizeBook(scene.book || "", scene.en?.book, lang), author: localizeAuthor(scene.author || "", lang),
    chapter: lang === "en" && scene.en?.chapter ? scene.en.chapter : localizeChapter(scene.chapter || "", lang),
    scene: lang === "en" && scene.en?.scene ? scene.en.scene : scene.scene, grade: scene.grade };
}

interface IcecastSource { listenurl?: string; title?: string }
type Region = "eu" | "world";

function streamPath(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "http:" || url.protocol === "https:" ? url.pathname : "";
  } catch { return ""; }
}

function icecastMetadata(sources: IcecastSource | IcecastSource[] | undefined, stream: string, channel: "radio" | "kids", region?: Region) {
  // Native AM shares the regional clean programme, as in the legacy player.
  const active = streamPath(stream);
  const mount = /^\/radio(?:-(eu|world|kids))?(-warm)?\.mp3$/.exec(active === "/radio-am" ? "/radio.mp3" : active);
  if (!mount) return null;
  // Public Radio aliases resolve at the edge. Use the region reported by primary metadata.
  const scope = mount[1] || region;
  if (!scope || (channel === "kids") !== (scope === "kids")) return null;
  const path = "/radio-" + scope + (mount[2] || "") + ".mp3";
  const list = Array.isArray(sources) ? sources : sources ? [sources] : [];
  const matches = list.filter((source) => streamPath(source?.listenurl) === path);
  const title = matches.length === 1 ? matches[0].title : undefined;
  return typeof title === "string" && title.trim() ? { title, scope } : null;
}

// Adult playout reserves the middle dot for a book and optional attribution.
// A legacy title or an Icecast response can't verify the book on its own.
function recordingTitle(title: string) {
  const [recording, ...fields] = title.split(" · ");
  const marker = fields.findIndex(field =>
    ["credits / attribution", "ассоциация / association", "association"].includes(field));
  const credits = marker >= 0 ? fields.slice(marker + 1) : fields.filter(field => field.startsWith("CC BY"));
  return [recording, ...credits].join(" · ");
}

/** radio.json is configuration; live titles come from nowplaying[-kids].json. */
export function useNowPlaying(channel: Channel, lang: Lang = "ru", selectedVideo?: string, playlistKey?: string, activeAudio?: RefObject<HTMLAudioElement>) {
  const [state, setState] = useState({ ...pendingBroadcast, channel });
  const cache = useRef(new Map<string, unknown>());
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let expired = false;
    let region: Region | undefined;
    setState({ ...pendingBroadcast, channel });
    async function json<T>(url: string, immutable = false): Promise<T> {
      if (immutable && cache.current.has(url)) return cache.current.get(url) as T;
      const response = await fetch(url, { cache: immutable ? "default" : "no-store", signal, credentials: "omit" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as T;
      if (immutable) cache.current.set(url, data);
      return data;
    }
    async function timeline(time: number) {
      const index = await json<ScheduleIndex>("/data/schedule/index.json");
      const dayIndex = index.days.findIndex((day) => day.start <= time && time < day.end);
      if (dayIndex < 0) return null;
      const day = await json<Day>(`/data/schedule/${index.days[dayIndex].date}.json`, true);
      const itemIndex = day.items.findIndex((item) => item.t <= time && time < item.t + item.d);
      if (itemIndex < 0) return null;
      const previous = index.days[dayIndex - 1];
      const next = index.days[dayIndex + 1];
      const readDay = (date: string) => json<Day>(`/data/schedule/${date}.json`, true).catch(() => null);
      const [previousDay, nextDay] = await Promise.all([
        previous?.end === index.days[dayIndex].start && day.items.slice(0, itemIndex + 1).every((item) => item.p === day.items[itemIndex].p) ? readDay(previous.date) : null,
        next?.start === index.days[dayIndex].end ? readDay(next.date) : null,
      ]);
      const items = [...day.items, ...(nextDay?.items || [])];
      return {
        current: day.items[itemIndex], following: items.filter((item) => item.t > time && item.k === "music"),
        dayItems: day.items, programmes: tvProgrammeBlocks([...(previousDay?.items || []), ...items], time),
      };
    }
    async function scheduledIdentsActive() {
      const probe = new AbortController();
      const timeout = setTimeout(() => probe.abort(), 600);
      try {
        const response = await fetch("/index.html", { cache: "no-store", headers: { Range: "bytes=0-1023" }, redirect: "error", signal: probe.signal });
        const total = Number(/^bytes 0-1023\/(\d+)$/.exec(response.headers.get("Content-Range") || "")?.[1]);
        if (response.status !== 206 || !Number.isSafeInteger(total) || total < 1024) return false;
        const bytes = await response.arrayBuffer();
        return bytes.byteLength === 1024 && new TextDecoder().decode(bytes).includes(`<meta name="patefona-g05" content="${PINNED_IDENTS}">`);
      } catch { return false; } finally { clearTimeout(timeout); }
    }
    async function interstitial(cue: ScheduleItem, dayItems: ScheduleItem[]): Promise<TvInterstitial> {
      const value: TvInterstitial = { key: cue.h || `${cue.t}:${cue.ref}`, ref: cue.ref, startsAt: cue.t, endsAt: cue.t + cue.d, synthetic: true };
      const [manifest, jingles] = await Promise.all([
        json<Idents>(`/${PINNED_IDENTS}`, true).then((data) => {
          if (!data.spots?.length || data.spots.length !== data.count || !data.spots.every((spot) => spot.video?.ru)) throw new Error("Invalid ident manifest");
          return data;
        }).catch(() => json<Idents>("/data/idents.json", true)).catch(() => null),
        WITHDRAWN_IDENTS.has(cue.ref) || /^(synthetic|time):/.test(cue.ref) ? Promise.resolve(null) : json<{ jingles: { id: string; file: string }[] }>("/jingles/jingles.json", true).catch(() => null),
      ]);
      value.audio = mediaPath(jingles?.jingles?.find((entry) => entry.id === cue.ref)?.file, "jingles");
      value.synthetic = !value.audio;
      const spots = manifest?.spots;
      if (!manifest || !spots?.length) return value;
      const seed = parseInt((cue.h || "0").slice(0, 6), 16) || 0;
      const rotation = manifest.scheduled_rotation;
      const eligible = rotation?.protected_stock_slots && dayItems.find((item) => item.k === "jingle" && item.t >= rotation.start_at && item.d >= rotation.min_slot_s && !rotation.protected_stock_slots!.includes(item.h || ""));
      const special = manifest.scheduled_spots?.[cue.h || ""] || (eligible?.h === cue.h ? rotation?.spot : undefined);
      const useSpecial = special && cue.t + cue.d - Date.now() / 1000 >= (special.duration_s || 0) + 1 && await scheduledIdentsActive();
      const spot = useSpecial ? special : spots[seed % spots.length];
      const duration = spot.duration_by_lang?.[lang] || spot.duration_s || 10.24;
      const offset = useSpecial ? 0 : Math.max(0, Date.now() / 1000 - cue.t);
      const remaining = cue.t + cue.d - Date.now() / 1000;
      if (remaining >= Math.min(9, Math.max(6, duration - 1.2)) && offset < duration - 1.2 && (!useSpecial || remaining >= duration + 1)) {
        value.video = mediaPath(spot.video?.[lang] || spot.video?.ru, "idents");
        value.videoOffset = offset;
        value.videoDuration = duration;
        value.disclosure = spot.disclosure?.[lang] || manifest.ai_disclosure?.[lang];
      }
      return value;
    }
    async function poll() {
      const time = Date.now() / 1000;
      const t = I18N[lang];
      let schedule: ScheduleSlot[] = [];
      let nextPoll = 15_000;
      try {
        if (channel === "tv1948") {
          const data = await json<Record<string, unknown>>(TV_NOW_URL);
          const now: NowPlaying = { title: String(data.title || ""), artist: String(data.music_performer || data.performer || ""), composer: String(data.composer || data.music_composer || ""), musicTitle: String(data.music_title || ""), licence: String(data.music_licence || data.licence || ""), licenceUrl: safeUrl(data.music_licence_url || data.licence_url), sourceUrl: safeUrl(data.music_source_url || data.music_page || data.source_url), programme: t.tv1948 };
          if (data.id === "t11-brahms-trio-livligdrom-1916" && data.music_id === "c9b4ca40b6a") { now.title = "En livlig drøm (1916)"; now.musicTitle = t.tv1948BrahmsMusicTitle; }
          else if (data.id === "t17-beethoven-dansegalskab-1917" && data.music_id === "c205d726561") { now.title = "Dansegalskab (1917)"; now.musicTitle = t.tv1948T17MusicTitle; now.artist = "Musopen String Quartet"; }
          if (now.title) schedule = [{ time: t.onairNow, program: t.tv1948, title: now.title, active: true }];
          if (!expired) setState({ channel, now, schedule, loading: false, error: null });
          return;
        }
        if (channel === "tv") {
          const catalogPromise = json<Catalog>("/data/catalog.json", true).catch(() => null);
          let timetableUnavailable = false;
          const [catalog, aired] = await Promise.all([catalogPromise, selectedVideo ? null : timeline(time).catch(() => {
            timetableUnavailable = true;
            return null;
          })]);
          if (!catalog) throw new Error(t.netError);
          const selected = selectedVideo && /^[\w-]{11}$/.test(selectedVideo) && catalog.videos[selectedVideo]?.playable !== false && catalog.videos[selectedVideo]?.embeddable !== false && catalog.videos[selectedVideo] ? selectedVideo : undefined;
          const queueIds = selected && playlistKey ? catalog.playlists?.find((playlist) => playlist.key === playlistKey)?.ids.filter((id) => /^[\w-]{11}$/.test(id) && catalog.videos[id] && catalog.videos[id].playable !== false && catalog.videos[id].embeddable !== false) : undefined;
          const queue = queueIds?.includes(selected || "") ? { ids: queueIds, index: queueIds.indexOf(selected!) } : undefined;
          if (!selected && aired?.current) nextPoll = Math.max(250, Math.min(15_000, (aired.current.t + aired.current.d - Date.now() / 1000) * 1000 + 200));
          const bumper = !selected && aired?.current.k === "jingle" ? await interstitial(aired.current, aired.dayItems) : undefined;
          // Match the vanilla player's explicit retired-anthem guard for autorotation.
          // A catalogue link remains an intentional, user-selected request.
          const item = [...(aired?.current?.k === "music" ? [aired.current] : []), ...(aired?.following || [])]
            .find((entry) => entry.ref !== "8HLUpWIW860" && catalog.videos[entry.ref]?.playable !== false && catalog.videos[entry.ref]?.embeddable !== false && catalog.videos[entry.ref]);
          const videoId = selected || (item?.ref && catalog.videos[item.ref]?.playable !== false && catalog.videos[item.ref] ? item.ref : undefined);
          const scene = catalog.scenes.find((entry) => selected ? entry.vid === selected : entry.id === item?.s) || catalog.scenes.find((entry) => entry.vid === videoId);
          schedule = blockSlots(aired?.programmes || [], time, lang);
          if (selected) schedule = (queue ? queue.ids.slice(queue.index + 1, queue.index + 6) : []).map((id, index) => ({ time: String(queue!.index + index + 2).padStart(2, "0"), program: "", title: catalog.videos[id].title || "", artist: sceneMetadata(catalog.scenes.find((entry) => entry.vid === id), lang).book }));
          const now: NowPlaying | null = videoId ? { title: lang === "en" && scene?.en?.music ? scene.en.music : catalog.videos[videoId]?.title || scene?.music || "", ...sceneMetadata(scene, lang), programme: selected ? sceneMetadata(scene, lang).book : programName(item?.p || "", lang), program: item?.p, videoId, selected: Boolean(selected), startsAt: selected ? undefined : item?.t, duration: selected ? undefined : item?.d, time: selected || !item ? undefined : hhmm(item.t, lang), hash: selected ? undefined : item?.h } : null;
          if (now?.selected) now.duration = catalog.videos[now.videoId!]?.dur;
          if (!expired) setState({ channel, now, schedule, loading: false, error: now || bumper ? null : timetableUnavailable ? t.netError : t.scheduleGone, queue, interstitial: bumper });
          return;
        }
        const scheduleLimit = channel === "kids" ? 3 : 5;
        schedule = blockSlots(radioProgrammeBlocks(time, scheduleLimit + 1, channel === "kids"), time, lang);
        const creditsPromise = json<{ credits: Credit[] }>("/data/radio-credits.json", true).catch(() => ({ credits: [] }));
        const config: { status?: string; stream?: string } = channel === "radio" ? await json<{ status?: string; stream?: string }>("/data/radio.json", true).catch(() => ({})) : {};
        const configured = channel === "kids" ? "/radio-kids.mp3" : config.stream || "/radio.mp3";
        const audio = activeAudio?.current;
        const stream = audio?.currentSrc || audio?.getAttribute("src") || configured;
        const explicitRegion = /^\/radio-(eu|world)(?:-warm)?\.mp3$/.exec(streamPath(stream))?.[1];
        let data: Record<string, unknown>;
        let liveSlot = false;
        let expiredTitle: string | undefined;
        try {
          const primary = explicitRegion ? `/nowplaying-${explicitRegion}.json` : "/nowplaying.json";
          data = await json<Record<string, unknown>>(channel === "kids" ? "/nowplaying-kids.json" : primary);
          if (typeof data.title !== "string" || !data.title.trim()) throw new Error("Missing live title");
          if (channel === "radio" && ((explicitRegion && data.scope !== explicitRegion) || data.scope === "kids")) throw new Error("Metadata belongs to another stream");
          if (channel === "kids" && data.scope !== undefined && data.scope !== "kids") throw new Error("Metadata belongs to another stream");
          region = data.scope === "eu" || data.scope === "world" ? data.scope : undefined;
          // Keep untimed legacy titles, but never carry a stalled slot's book in the wire title.
          const clock = Date.now() / 1000;
          liveSlot = typeof data.t === "number" && typeof data.d === "number" &&
            Number.isFinite(data.t + data.d) && data.d > 0 && data.t <= clock + 10 && clock < data.t + data.d + 10;
          // Older receivers may report only the start. Keep the plain title for two polls.
          const legacyStart = typeof data.t === "number" && data.d === undefined &&
            data.literary_status === undefined && data.literary === undefined &&
            data.t <= clock + 10 && clock < data.t + 30;
          if (!liveSlot && !legacyStart && (data.t !== undefined || data.d !== undefined || data.literary_status === "matched")) {
            expiredTitle = data.title;
            throw new Error("Expired radio slot");
          }
        } catch {
          const statusPath = typeof config.status === "string" && /^\/(?!\/)/.test(config.status) ? config.status : "/status-json.xsl";
          const status = await json<{ icestats?: { source?: IcecastSource | IcecastSource[] } }>(statusPath);
          const match = icecastMetadata(status?.icestats?.source, stream, channel, region);
          if (!match || match.title === expiredTitle) throw new Error("No current metadata for the selected mount");
          data = match;
        }
        const credits = await creditsPromise;
        const ref = typeof data.ref === "string" ? data.ref : undefined;
        const credit = credits.credits.find((item) => item.id === ref);
        const program = typeof data.p === "string" ? data.p : channel === "kids" ? schedule[0]?.program || "" : "";
        if (program && schedule[0]?.program !== program) {
          // A recording can finish after a nominal daypart boundary. The live
          // metadata identifies its actual programme, but only dates the track.
          const planned = schedule.filter((slot) => slot.program !== program).map((slot) =>
            slot.active ? { ...slot, active: false, scheduled: true } : slot);
          schedule = [{ time: t.onairNow, program, title: programName(program, lang), active: true }, ...planned];
        }
        schedule = schedule.slice(0, scheduleLimit);
        const now: NowPlaying = { title: String(data.title), artist: credit?.artist, composer: credit?.composer, licence: credit?.licence, licenceUrl: safeUrl(credit?.licence_url), sourceUrl: safeUrl(credit?.page), source: credit?.source, album: [credit?.label, credit?.catalog_no, credit?.matrix, credit?.year].filter(Boolean).join(" · "), ref, hash: typeof data.h === "string" ? data.h : undefined, scope: typeof data.scope === "string" ? data.scope : undefined, program, programme: programName(program, lang), time: typeof data.t === "number" ? hhmm(data.t, lang) : undefined, startsAt: typeof data.t === "number" ? data.t : undefined, duration: typeof data.d === "number" ? data.d : undefined, isPressing: Boolean(credit && (credit.id.startsWith("g") || credit.matrix || credit.catalog_no)) };
        now.radioMusic = liveSlot && channel === "radio" && data.k === "music" && Boolean(ref) &&
          !data.replacement_reason && (data.scope === "world" || data.scope === "eu") &&
          (data.scheduled_ref === undefined || data.scheduled_ref === ref) &&
          (data.scheduled_kind === undefined || data.scheduled_kind === "music");
        if (channel === "radio" && !data.replacement_reason && (data.k === "music" || !data.k)) {
          now.title = recordingTitle(now.title);
          now.grade = "unknown";
        }
        if (channel === "radio" && data.k === "music" && ref && !data.replacement_reason) {
          // Only the live playout can attest that this reference still belongs
          // to the current recording. A static ID match cannot do that.
          const reference = now.radioMusic && data.literary_status === "matched" ? parseLiteraryReference(data.literary, ref) : undefined;
          // Keep the original programme note for the one verified legacy Montauk slot.
          now.legacyRoadReading = now.radioMusic && data.literary_status === undefined && data.literary === undefined &&
            data.recording_title === undefined && program === "road" && ref === "gbc457f2bad" &&
            credit?.matrix === "8750A-3-5" && credit.catalog_no === "51228-R" &&
            credit.file === "MONTAUK TRIO - YOU WANTED SOMEONE TO PLAY WITH (1923).mp3" &&
            now.title === credit.file.slice(0, -4);
          now.literaryStatus = reference ? "matched" : data.literary_status === "matched" ? "invalid"
            : typeof data.literary_status === "string" ? data.literary_status : "unreviewed";
          if (now.radioMusic && typeof data.recording_title === "string" && data.recording_title.trim()) now.title = data.recording_title;
          if (reference) {
            now.literary = reference;
            now.book = literaryText(reference.book, lang);
            now.author = literaryText(reference.author, lang);
            now.chapter = literaryText(reference.chapter, lang);
            now.grade = reference.kind;
          } else now.grade = "unknown";
        }
        if (channel === "kids" && ref === "gcbcac23163" && now.title === "Franz Drdla — Serenade No. 1 in A major · Erika Morini (violin) & Sándor Vas (1923)") now.title = "Enrico Toselli — Serenade (Rimpianto), Op. 6 No. 1 · Erika Morini (violin) & Sándor Vas (1923)";
        if (!expired) setState({ channel, now, schedule, loading: false, error: null });
        // Render the new title immediately. A delayed reading must never land on the next track.
        if (!expired && now.radioMusic && credit && now.scope && data.recording_title === now.title &&
            !(data.literary_status === "unreviewed" && data.literary != null)) {
          void liveRadioNote(credit, now.scope, now.title, data.literary_status, now.literary, data.scheduled_ref).then((radioNote) => {
            if (!expired && radioNote && now.startsAt !== undefined && now.duration &&
                Date.now() / 1000 < now.startsAt + now.duration) {
              setState((previous) => previous.now === now ? { ...previous, now: { ...now, radioNote } } : previous);
            }
          }).catch(() => { /* Reading unavailable. Keep the live metadata. */ });
        }
      } catch {
        if (expired) return;
        if (channel === "radio" || channel === "kids") {
          const at = Date.now() / 1000;
          const planned = blockSlots(radioProgrammeBlocks(at, channel === "kids" ? 3 : 5, channel === "kids"), at, lang);
          setState((previous) => {
            // A Kids overrun can retain its last reported programme within the
            // same nominal slot. The station grid takes over at the next boundary.
            const nominal = planned[0];
            const sameKidsSlot = channel === "kids" && nominal?.active && previous.schedule.some((slot) =>
              (slot.active || slot.scheduled) && slot.startsAt === nominal.startsAt);
            return { channel, now: null, schedule: sameKidsSlot ? previous.schedule : planned, loading: false, error: t.netError };
          });
        } else {
          setState((previous) => ({ ...previous, schedule: schedule.length ? schedule : previous.schedule, loading: false, error: t.netError }));
        }
      } finally { if (!expired) timer = setTimeout(poll, nextPoll); }
    }
    void poll();
    return () => { expired = true; controller.abort(); clearTimeout(timer); };
  }, [channel, lang, selectedVideo, playlistKey, activeAudio]);
  return state.channel === channel ? state : pendingBroadcast;
}
