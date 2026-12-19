import { act, cleanup, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import fixture from "../../tests/fixtures/literary-reference.json";
import { literaryShardPath, parseLiteraryIndex, parseLiteraryReference, referenceFromShard, relationLabel } from "../lib/literary";
import { useNowPlaying } from "../lib/useNowPlaying";
import { WhyPlaying } from "../components/WhyPlaying";
import { AboutView } from "../views/AboutView";
import { jsonResponse, makePrefs, renderRoute } from "./helpers";

const ref = "gfixture001";
const revision = "a".repeat(64);
const wire = { ...fixture, recording_id: ref, revision };
const shard = { schema_version: 1, revision, records: { [ref]: wire } };
const index = { schema_version: 1, revision, credits: { [ref]: ["Example aria.ogg", "Performer", null, null, null, null, null, "Example aria", null] }, records: { [ref]: fixture.group_id }, works: { [fixture.group_id]: fixture } };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("literary evidence boundaries", () => {
  it("shares the stable server shard and binds evidence to the actual recording/revision", () => {
    expect(literaryShardPath(ref)).toBe("/data/literary/16.json");
    expect(literaryShardPath("../../other")).toBeNull();
    expect(parseLiteraryReference(wire, ref)?.kind).toBe("adaptation");
    expect(parseLiteraryReference(wire, "different-recording")).toBeUndefined();
    expect(referenceFromShard(shard, ref, "b".repeat(64))).toBeUndefined();
    expect(referenceFromShard(shard, ref, revision)?.book.en).toBe("Example Play");
    expect(parseLiteraryIndex(index)?.records[ref]).toBe(fixture.group_id);
  });

  it("rejects an upgraded editorial label, unsafe evidence URL and missing work", () => {
    expect(parseLiteraryReference({ ...wire, kind: "editorial_theme" }, ref)).toBeUndefined();
    expect(parseLiteraryReference({ ...wire, sources: [{ title: "Link", url: "javascript:alert(1)" }] }, ref)).toBeUndefined();
    expect(parseLiteraryIndex({ ...index, works: {} })).toBeUndefined();
  });

  it("shows the degree, factual basis and original editorial note separately on radio", () => {
    const reference = parseLiteraryReference(wire, ref)!;
    const { container } = renderRoute(<WhyPlaying prefs={makePrefs()} broadcast={{ loading: false, error: null, schedule: [],
      now: { title: "Example aria", book: reference.book.en, author: reference.author.en, literary: reference } }} />);
    expect(screen.getByText("Based on a literary work")).toBeVisible();
    expect(screen.getByText(fixture.basis_en)).toBeVisible();
    expect(screen.getByText("A note from Patefona")).toBeVisible();
    expect(screen.getByText(fixture.editorial_en)).toBeVisible();
    expect(screen.getByRole("link", { name: "Fixture evidence", hidden: true })).toHaveAttribute("href", fixture.sources[0].url);
    expect(container.querySelector("blockquote")).toBeNull();
  });

  it("shows a pending connection instead of treating an identity change as an old book link", () => {
    renderRoute(<WhyPlaying prefs={makePrefs()} broadcast={{ loading: false, error: null, schedule: [],
      now: { title: "Changed record", literaryStatus: "identity_changed" } }} />);
    expect(screen.getByText(/A connection has not yet been verified/)).toBeVisible();
  });
});

function feed(data: Record<string, unknown>) {
  const fetcher = vi.fn(async (url: string) => {
    if (url === "/data/catalog.json") return jsonResponse({ scenes: [{ id: 7, book: "Old scene", author: "Old author", grade: "named" }], videos: {} });
    if (url === "/data/radio-credits.json") return jsonResponse({ credits: [{ id: ref, scene: 7, association: true }] });
    if (url === "/data/radio.json") return jsonResponse({ stream: "/radio.mp3" });
    if (url === "/nowplaying.json" || url === "/nowplaying-kids.json" || url === "/nowplaying-world.json") return jsonResponse({ t: Date.now() / 1000, d: 180, ...data });
    if (url === literaryShardPath(ref)) return jsonResponse(shard);
    throw Error("Unexpected URL " + url);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("radio reference integration", () => {
  it("expires a start-only legacy title after two polls without attaching evidence", async () => {
    vi.useFakeTimers();
    feed({ t: Date.now() / 1000, d: undefined, title: "Legacy", ref, k: "music", scope: "world" });
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now?.title).toBe("Legacy");
    expect(result.current.now?.book).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(result.current.now?.title).not.toBe("Legacy");
  });

  it("uses exact recording evidence instead of borrowing a stronger host-scene grade", async () => {
    vi.useFakeTimers();
    feed({ title: "Wire title with book", recording_title: "Example aria", ref, k: "music", scope: "world", literary_status: "matched", literary: wire });
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now).toMatchObject({ title: "Example aria", book: "Example Play", grade: "adaptation" });
    expect(result.current.now?.scene).toBeUndefined();
  });

  it("does not repair an explicit identity failure with stale static evidence", async () => {
    vi.useFakeTimers();
    const fetcher = feed({ title: "Changed record", ref, k: "music", literary_status: "identity_changed", literary: wire });
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now?.book).toBeUndefined();
    expect(result.current.now?.grade).toBe("unknown");
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(literaryShardPath(ref));
  });

  it("does not bind legacy playout to an old book by ID, or attach adult evidence to Kids", async () => {
    vi.useFakeTimers();
    const fetcher = feed({ title: "Legacy record", ref, k: "music" });
    const { result, unmount } = renderHook(() => useNowPlaying("radio", "ru"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now?.book).toBeUndefined();
    expect(result.current.now?.grade).toBe("unknown");
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(literaryShardPath(ref));
    unmount(); fetcher.mockClear();
    const child = renderHook(() => useNowPlaying("kids", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(child.result.current.now?.book).toBeUndefined();
    expect(child.result.current.now?.literary).toBeUndefined();
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(literaryShardPath(ref));
  });

  it("receives a corrected live revision on the next poll without a static shard cache", async () => {
    vi.useFakeTimers();
    const data = { title: "Example aria", ref, k: "music", scope: "eu", literary_status: "matched", literary: wire };
    const fetcher = feed(data);
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now?.book).toBe("Example Play");
    data.literary = { ...wire, revision: "b".repeat(64), book_title_en: "Corrected source" };
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(result.current.now?.book).toBe("Corrected source");
    expect(result.current.now?.literary?.revision).toBe("b".repeat(64));
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(literaryShardPath(ref));
  });

  it("rejects another region's primary book and keeps the selected mount's fallback title", async () => {
    vi.useFakeTimers();
    const fetcher = feed({ title: "EU recording", ref, k: "music", scope: "eu", literary_status: "matched", literary: wire });
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url: string) => url === "/status-json.xsl"
      ? jsonResponse({ icestats: { source: [{ listenurl: "/radio-world.mp3", title: "World recording · [work heard] Old Book · credits / attribution · CC BY-SA 3.0: Singer" }] } })
      : original(url));
    const audio = document.createElement("audio");
    audio.setAttribute("src", "/radio-world.mp3");
    const audioRef = { current: audio };
    const { result } = renderHook(() => useNowPlaying("radio", "en", undefined, undefined, audioRef));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now).toMatchObject({ title: "World recording · CC BY-SA 3.0: Singer", scope: "world", grade: "unknown" });
    expect(result.current.now?.ref).toBeUndefined();
    expect(result.current.now?.book).toBeUndefined();
    expect(result.current.now?.literary).toBeUndefined();
  });
});

it("lets the credits page search books and loads evidence only when expanded", async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url === "/data/catalog.json") return jsonResponse({ scenes: [], videos: {}, playlists: [] });
    if (url === "/data/radio-credits.json") return jsonResponse({ credits: [{ id: ref, file: "Example aria.ogg", music: "Example aria", artist: "Performer" }, { id: "other", music: "Other record" }] });
    if (url === "/data/literary/index.json") return jsonResponse(index);
    if (url === `/data/literary/16.json?v=${revision}`) return jsonResponse(shard);
    throw Error("Unexpected URL " + url);
  });
  vi.stubGlobal("fetch", fetcher);
  const { container } = renderRoute(<AboutView prefs={makePrefs()} initialTab="credits" />);
  await screen.findByText("Example Play");
  expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(`/data/literary/16.json?v=${revision}`);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Example Play" } });
  await waitFor(() => expect(container.querySelectorAll(".credit")).toHaveLength(1));
  const details = container.querySelector<HTMLDetailsElement>(".credit__literary")!;
  details.open = true; fireEvent(details, new Event("toggle"));
  await screen.findByText(fixture.editorial_en);
  expect(screen.getByText(fixture.basis_en)).toBeVisible();
});

it("distinguishes hearing a composition from identifying the recording", () => {
  const cycle = { ...wire, kind: "cycle_heard" };
  expect(parseLiteraryReference(cycle, ref)?.kind).toBe("cycle_heard");
  expect(parseLiteraryReference({ ...cycle, scope: "recording" }, ref)).toBeUndefined();
  expect(relationLabel("cycle_heard", "ru")).toContain("Конкретная часть не указана");
  expect(relationLabel("cycle_heard", "en")).toContain("movement is unspecified");
  expect(parseLiteraryReference({ ...wire, kind: "work_heard" }, ref)?.kind).toBe("work_heard");
  expect(parseLiteraryReference({ ...wire, kind: "comparison" }, ref)?.kind).toBe("comparison");
  expect(parseLiteraryReference({ ...wire, kind: "same_recording" }, ref)).toBeUndefined();
  const exact = { ...wire, kind: "same_recording", scope: "recording" };
  expect(parseLiteraryReference(exact, ref)).toBeUndefined();
  const sources = [...wire.sources, { ...wire.sources[0], kind: "catalog", url: "https://example.org/record" }];
  expect(parseLiteraryReference({ ...exact, sources }, ref)?.kind).toBe("same_recording");
  expect(parseLiteraryReference({ ...exact, sources, confidence: "low" }, ref)).toBeUndefined();
});

it("removes the book when the primary feed stalls past the slot", async () => {
  vi.useFakeTimers();
  feed({ t: Date.now() / 1000, d: 2, title: "Example · [adaptation] Example Play", ref, k: "music", scope: "eu", literary_status: "matched", literary: wire });
  const { result } = renderHook(() => useNowPlaying("radio", "en"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.now?.book).toBe("Example Play");
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(result.current.now?.book).toBeUndefined();
  expect(result.current.now).toBeNull();
});

it("prefers a passage to a label scan beside the book", () => {
  const sources = [{ ...wire.sources[0], kind: "catalog", url: "https://example.org/record" }, ...wire.sources];
  expect(parseLiteraryReference({ ...wire, sources }, ref)?.sources[0].url).toBe(wire.sources[0].url);
});

it("discards book suffixes in pre-index playout while keeping the required attribution", async () => {
  vi.useFakeTimers();
  feed({ title: "Quartet · Old book · ассоциация / association · CC BY 3.0: Player", ref, k: "music", scope: "world" });
  const { result } = renderHook(() => useNowPlaying("radio", "en"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.now).toMatchObject({ title: "Quartet · CC BY 3.0: Player", grade: "unknown" });
  expect(result.current.now?.book).toBeUndefined();
});

it("asks for the selected regional deck even when the geo alias points elsewhere", async () => {
  vi.useFakeTimers();
  const fetcher = feed({ title: "World recording", ref, k: "music", scope: "world", literary_status: "matched", literary: wire });
  const audio = document.createElement("audio");
  audio.src = "/radio-world-warm.mp3";
  const audioRef = { current: audio };
  const { result } = renderHook(() => useNowPlaying("radio", "en", undefined, undefined, audioRef));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const urls = fetcher.mock.calls.map(([url]) => url);
  expect(urls).toContain("/nowplaying-world.json");
  expect(urls).not.toContain("/nowplaying.json");
  expect(result.current.now?.book).toBe("Example Play");
});

it.each(["missing", "invalid", "music", "composer"])("keeps credits neutral on %s evidence", async (fault) => {
  const credit = { id: ref, file: "Example aria.ogg", artist: "Performer", music: "Example aria", scene: 7, association: true };
  const changes = fault === "music" ? { music: "Another song" } : fault === "composer" ? { composer: "Somebody else" } : {};
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/data/catalog.json") return jsonResponse({ scenes: [{ id: 7, book: "Old scene", grade: "named" }], videos: {}, playlists: [] });
    if (url === "/data/radio-credits.json") return jsonResponse({ credits: [{ ...credit, ...changes }] });
    if (url === "/data/literary/index.json") return fault === "missing" ? new Response(null, { status: 404 }) : jsonResponse(fault === "invalid" ? {} : index);
    throw Error("Unexpected URL " + url);
  }));
  const { container } = renderRoute(<AboutView prefs={makePrefs()} initialTab="credits" />);
  await screen.findByText("Performer");
  await screen.findByText("The connection is still being checked");
  expect(container).not.toHaveTextContent(/Old scene|Example Play/);
  expect(container.querySelector("details.credit__literary")).toBeNull();
});

it("respects the reviewed artist and published licence when the legacy fix no longer applies", async () => {
  const artist = "Rosa Ponselle (soprano), with orchestra";
  const credit = { id: "c6578d3e4cd", artist, work_year: 1919, music: "Giacomo Puccini — Madama Butterfly: Un bel dì vedremo", licence: "Public domain", licence_url: "" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/data/radio-credits.json"
    ? jsonResponse({ credits: [credit] }) : new Response(null, { status: 404 })));
  const { container } = renderRoute(<AboutView prefs={makePrefs()} initialTab="credits" />);
  await screen.findByText(artist);
  expect(container).toHaveTextContent(credit.music);
  expect(container.querySelector(".credit a[href*='creativecommons.org']")).toBeNull();
});
