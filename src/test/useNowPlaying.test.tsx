import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNowPlaying } from "../lib/useNowPlaying";

interface StatusRow { listenurl: string; title: string }
type Source = StatusRow | StatusRow[];
const row = (listenurl: string, title: string): StatusRow => ({ listenurl, title });
const eu = row("http://icecast:8000/radio-eu.mp3", "EU clean");
const warm = row("/radio-eu-warm.mp3", "EU warm");
const world = row("/radio-world.mp3", "World clean");
const kids = row("/radio-kids.mp3", "Kids clean");

function deck(path: string) {
  const audio = document.createElement("audio");
  audio.src = path;
  return audio;
}

function station(source: Source, stream = "/radio.mp3") {
  const feed = { source, stream, statusAvailable: true, primary: null as Record<string, unknown> | null };
  const fetcher = vi.fn(async (url: string) => {
    switch (url) {
      case "/data/catalog.json": return Response.json({ scenes: [], videos: {} });
      case "/data/radio-credits.json": return Response.json({ credits: [] });
      case "/data/radio.json": return Response.json({ stream: feed.stream, status: "/status-json.xsl" });
      case "/nowplaying.json":
      case "/nowplaying-world.json":
      case "/nowplaying-eu.json":
      case "/nowplaying-kids.json":
        return feed.primary ? Response.json(feed.primary) : new Response(null, { status: 503 });
      case "/status-json.xsl": return feed.statusAvailable
        ? Response.json({ icestats: { source: feed.source } })
        : new Response(null, { status: 503 });
      default: throw new Error("Unexpected request to " + url);
    }
  });
  vi.stubGlobal("fetch", fetcher);
  return { feed, fetcher };
}

const poll = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Icecast now-playing fallback", () => {
  it.each([
    { active: "/radio-eu.mp3", sources: [world, eu], title: "EU clean" },
    { active: "/radio-eu-warm.mp3?_r=42", sources: [eu, warm], title: "EU warm" },
    { active: "/radio-world.mp3", sources: [eu, world], title: "World clean" },
    { active: "/radio-eu.mp3", sources: [row("http://[", "Malformed"), eu], title: "EU clean" },
  ])("selects the active deck $active independent of source order", async ({ active, sources, title }) => {
    station(sources, "/radio-world-warm.mp3");
    const audioRef = { current: deck(active) };
    const { result } = renderHook(() => useNowPlaying("radio", "en", undefined, undefined, audioRef));
    await poll();
    expect(result.current.now?.title).toBe(title);
    expect(result.current.error).toBeNull();
  });

  it.each([
    { label: "missing mount", sources: [world] },
    { label: "duplicate mount", sources: [eu, row("/radio-eu.mp3?_r=2", "Other EU title")] },
  ])("clears the previous identity on a $label", async ({ sources }) => {
    const { feed } = station(eu);
    feed.primary = { title: "Previous record", ref: "previous", scope: "eu" };
    const audioRef = { current: deck("/radio-eu.mp3") };
    const { result } = renderHook(() => useNowPlaying("radio", "en", undefined, undefined, audioRef));
    await poll();
    expect(result.current.now?.ref).toBe("previous");
    feed.primary = null;
    feed.source = sources;
    await poll(15_000);
    expect(result.current.now).toBeNull();
    expect(result.current.error).toBeTruthy();
  });

  it.each([["eu", "EU clean", "EU warm"], ["world", "World clean", "World warm"]])(
    "preserves primary JSON and resolves the current deck on each %s fallback poll", async (scope, cleanTitle, warmTitle) => {
      const { feed, fetcher } = station([world, eu, warm, row("/radio-world-warm.mp3", "World warm")]);
      const audioRef = { current: deck("/radio.mp3") };
      feed.primary = { title: "Geo JSON", scope, ref: "recording", h: "receipt" };
      const { result } = renderHook(() => useNowPlaying("radio", "en", undefined, undefined, audioRef));
      await poll();
      expect(result.current.now).toMatchObject({ title: "Geo JSON", scope, ref: "recording", hash: "receipt" });
      expect(fetcher.mock.calls.map(([url]) => url)).not.toContain("/status-json.xsl");

      feed.primary = null;
      await poll(15_000);
      expect(result.current.now).toMatchObject({ title: cleanTitle, scope });
      expect(result.current.now?.ref).toBeUndefined();
      audioRef.current = deck("/radio-warm.mp3");
      await poll(15_000);
      expect(result.current.now).toMatchObject({ title: warmTitle, scope });
      audioRef.current = deck("/radio-am");
      await poll(15_000);
      expect(result.current.now).toMatchObject({ title: cleanTitle, scope });
      expect(result.current.error).toBeNull();
    });

  it.each([
    { reason: "unknown region", scope: undefined, sources: eu },
    { reason: "wrong region, warm or Kids", scope: "eu", sources: [world, warm, kids] },
    { reason: "duplicate clean source", scope: "eu", sources: [eu, row("/radio-eu.mp3", "Other")] },
  ])("does not guess a native AM title with $reason", async ({ scope, sources }) => {
    const { feed } = station(sources);
    feed.primary = { title: "Previous recording", scope };
    const audioRef = { current: deck("/radio-am") };
    const { result } = renderHook(() => useNowPlaying("radio", "en", undefined, undefined, audioRef));
    await poll();
    expect(result.current.now?.title).toBe("Previous recording");
    feed.primary = null;
    await poll(15_000);
    expect(result.current.now).toBeNull();
    expect(result.current.error).toBeTruthy();
  });

  it.each([{ shape: "singleton", source: warm }, { shape: "list", source: [eu, warm] }])("uses a configured explicit mount before playback with a $shape", async ({ source }) => {
    station(source, "/radio-eu-warm.mp3");
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await poll();
    expect(result.current.now?.title).toBe("EU warm");
  });

  it("keeps a regional alias unresolved without a known region, even with a single candidate", async () => {
    station(world);
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await poll();
    expect(result.current.now).toBeNull();
    expect(result.current.error).toBeTruthy();
  });

  it("keeps the Kids schedule when the selected deck has no current title", async () => {
    const { feed } = station(kids);
    feed.primary = { title: "Kids programme", p: "music_box" };
    const audioRef = { current: deck("/radio-kids-warm.mp3") };
    const { result } = renderHook(() => useNowPlaying("kids", "en", undefined, undefined, audioRef));
    await poll();
    const schedule = result.current.schedule;
    expect(schedule).toHaveLength(3);
    feed.primary = null;
    await poll(15_000);
    expect(result.current.now).toBeNull();
    expect(result.current.schedule).toEqual(schedule);
  });

  it.each([
    { channel: "kids", statusAvailable: true, previous: "bedtime", active: "morning_tales", limit: 3 },
    { channel: "kids", statusAvailable: false, previous: "bedtime", active: "morning_tales", limit: 3 },
    { channel: "radio", statusAvailable: false, previous: "road", active: "kommunal", limit: 5 },
  ] as const)("refreshes the $channel UTC grid and clears the track after a boundary with statusAvailable=$statusAvailable", async ({ channel, statusAvailable, previous, active, limit }) => {
    vi.setSystemTime(new Date("2026-12-10T07:59:55Z"));
    const { feed } = station(world, "/radio-eu.mp3");
    feed.primary = { title: "Previous recording", p: previous, scope: channel === "kids" ? "kids" : "eu" };
    const { result } = renderHook(() => useNowPlaying(channel, "en"));
    await poll();
    expect(result.current.now?.title).toBe("Previous recording");

    feed.primary = null;
    feed.statusAvailable = statusAvailable;
    await poll(15_000);
    expect(result.current.error).toBeTruthy();
    expect(result.current.now).toBeNull();
    expect(result.current.schedule).toHaveLength(limit);
    expect(result.current.schedule.filter((slot) => slot.active).map((slot) => slot.program)).toEqual([active]);
  });

  it("rejects the previous adult deck while switching to Kids", async () => {
    station([eu, kids]);
    const audioRef = { current: deck("/radio-eu.mp3") };
    const { result } = renderHook(() => useNowPlaying("kids", "en", undefined, undefined, audioRef));
    await poll();
    expect(result.current.now).toBeNull();
    expect(result.current.error).toBeTruthy();
  });

  it("uses the exact Kids deck and keeps separate clean and warm titles", async () => {
    station([kids, row("/radio-kids-warm.mp3", "Kids warm"), world]);
    const audioRef = { current: deck("/radio-kids-warm.mp3") };
    const { result } = renderHook(() => useNowPlaying("kids", "en", undefined, undefined, audioRef));
    await poll();
    expect(result.current.now?.title).toBe("Kids warm");
  });
});

it("keeps an EMPTY-V programme spanning two published days together, clear of its music titles", async () => {
  vi.useFakeTimers();
  const boundary = Date.parse("2026-12-11T00:00:00Z") / 1000;
  vi.setSystemTime((boundary - 10) * 1000);
  const music = (t: number, d: number, p: string) => ({ t, d, p, k: "music", ref: "aaaaaaaaaaa" });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/data/catalog.json") return Response.json({ scenes: [], videos: { aaaaaaaaaaa: { title: "The same recording" } } });
    if (url === "/data/schedule/index.json") return Response.json({ days: [
      { date: "2026-12-10", start: boundary - 120, end: boundary },
      { date: "2026-12-11", start: boundary, end: boundary + 240 },
    ] });
    if (url.endsWith("10.json")) return Response.json({ items: [music(boundary - 120, 90, "road"), music(boundary - 30, 30, "jazz")] });
    if (url.endsWith("11.json")) return Response.json({ items: [music(boundary, 60, "jazz"), music(boundary + 60, 180, "watched")] });
    throw new Error(url);
  }));
  const { result } = renderHook(() => useNowPlaying("tv", "en"));
  await poll();
  const slots = result.current.schedule.map(({ startsAt, program, active }) => [startsAt, program, active]);
  expect(slots).toEqual([[boundary - 30, "jazz", true], [boundary + 60, "watched", false]]);
  expect(result.current.now?.title).toBe("The same recording");
  await poll(15_000);
  expect(result.current.schedule.map(({ startsAt, program, active }) => [startsAt, program, active])).toEqual(slots);
});

it("drops another region's reading and clears it on an interstitial or an old feed", async () => {
  const { feed } = station(world, "/radio-world.mp3");
  const track = { t: Date.now() / 1000, d: 233, title: "Montauk Trio", ref: "gbc457f2bad", p: "road", k: "music", scope: "world" };
  feed.primary = { ...track, scope: "eu" };
  const { result } = renderHook(() => useNowPlaying("radio", "en"));
  await poll();
  expect(result.current.now?.title).toBe("World clean");
  expect(result.current.now?.radioMusic).toBe(false);
  feed.primary = track;
  await poll(15_000);
  expect(result.current.now?.radioMusic).toBe(true);
  expect(result.current.now?.book).toBeUndefined();
  for (const patch of [{ k: "ident" }, { k: "lost" }, { scope: undefined }, { replacement_reason: "hold" }]) {
    feed.primary = { ...track, ...patch };
    await poll(15_000);
    expect(result.current.now?.radioMusic).toBe(false);
  }
});
