import { act, renderHook, render, cleanup, fireEvent, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRadio } from "../lib/useRadio";
import { useNowPlaying } from "../lib/useNowPlaying";
import { useTvHls } from "../lib/useTvHls";
import { useOscillograph, useGalvoNeedle } from "../lib/useInstruments";
import type { Channel } from "../lib/usePreferences";
import { AirView } from "../views/AirView";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full";
import { makePrefs, renderRoute } from "./helpers";

type Deck = HTMLAudioElement & { progress: number; isPaused: boolean; readiness: number; play: ReturnType<typeof vi.fn> };
let decks: Deck[];
function createDeck() {
  const audio = document.createElement("audio") as Deck;
  audio.progress = 0;
  audio.isPaused = true;
  audio.readiness = audio.HAVE_NOTHING;
  Object.defineProperties(audio, {
    paused: { get: () => audio.isPaused },
    readyState: { get: () => audio.readiness },
    currentTime: { get: () => audio.progress, set: (v: number) => { audio.progress = v; } },
    ended: { get: () => false },
  });
  audio.play = vi.fn(async () => {
    audio.isPaused = false;
    audio.readiness = audio.HAVE_FUTURE_DATA;
    audio.dispatchEvent(new Event("playing"));
  });
  audio.pause = vi.fn(() => { audio.isPaused = true; });
  audio.load = vi.fn();
  decks.push(audio);
  return audio;
}
const json = (value: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => value } as Response);
beforeEach(() => {
  decks = [];
  localStorage.clear();
  vi.stubGlobal("Audio", vi.fn(createDeck));
  vi.stubGlobal("AudioContext", undefined);
  vi.stubGlobal("webkitAudioContext", undefined);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("radio lifecycle", () => {
  it.each([
    ["iPhone", "Mobile Brave", 1],
    ["Linux", "iPhone Safari", 1],
    ["MacIntel", "Desktop Safari", 5],
  ] as const)("retunes a single hardware-controlled deck on %s / %s", async (platform, ua, touches) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { maxTouchPoints: touches }));
    const writes = vi.spyOn(HTMLMediaElement.prototype, "volume", "set").mockImplementation(() => {
      throw new DOMException("Read only");
    });
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    expect(result.current.status).toBe("playing");
    act(() => result.current.toggleMute());
    act(() => result.current.setTone("clean"));
    expect(decks).toHaveLength(1);
    expect(decks[0].getAttribute("src")).toBe("/radio.mp3");
    expect(decks[0].muted).toBe(true);
    act(() => result.current.toggleMute());
    expect(decks[0].muted).toBe(false);
    expect(writes).not.toHaveBeenCalled();
  });
  it.each(["iPhone", "MacIntel"])("never unmutes the Radio source while Kids is pending or fails on %s", async platform => {
    vi.useFakeTimers();
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    localStorage.setItem("patefona:volume:kids", "80");
    const { result, rerender } = renderHook(({ channel }) => useRadio(channel), { initialProps: { channel: "radio" as Channel } });
    await act(() => result.current.play());
    act(() => result.current.toggleMute());
    const outgoing = decks[0];
    const leaks: string[] = [];
    let muted = outgoing.muted;
    Object.defineProperty(outgoing, "muted", {
      get: () => muted,
      set(value) {
        if (!value && outgoing.src.endsWith("/radio-warm.mp3")) leaks.push(outgoing.src);
        muted = value;
      },
    });
    // No playing event on the incoming deck until the delayed stream resolves.
    outgoing.play.mockImplementation(async () => {});
    vi.stubGlobal("Audio", vi.fn(function () {
      const deck = createDeck();
      deck.play.mockImplementation(async () => {});
      return deck;
    }));
    rerender({ channel: "kids" });
    expect(result.current.volume).toBe(0.8);
    expect(leaks).toEqual([]);
    act(() => result.current.setVolume(0.5));
    act(() => { decks.at(-1)!.dispatchEvent(new Event("error")); });
    expect(leaks).toEqual([]);
    if (platform === "MacIntel") {
      // An event on the failed handoff's old deck must not cancel Kids retry.
      act(() => { outgoing.dispatchEvent(new Event("playing")); });
      expect(result.current.status).toBe("reconnecting");
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(outgoing.src).toContain("/radio-kids-warm.mp3");
    }
    expect(localStorage.getItem("patefona:volume:radio")).toBe("0");
  });

  it("plays only after the gesture, applies volume/mute, and releases its source", async () => {
    const { result, unmount } = renderHook(() => useRadio("radio"));
    expect(decks[0].play).not.toHaveBeenCalled();
    await act(() => result.current.play());
    expect(result.current.status).toBe("playing");
    expect(decks[0].getAttribute("src")).toBe("/radio-warm.mp3");
    act(() => result.current.setVolume(0.25));
    expect(decks[0].volume).toBe(0.25);
    act(() => result.current.toggleMute());
    expect(decks[0].muted).toBe(true);
    act(() => result.current.pause());
    expect(result.current.status).toBe("paused");
    expect(decks[0].hasAttribute("src")).toBe(false);
    unmount();
    expect(decks[0].isPaused).toBe(true);
  });
  it.each(["tv", "tv1948"] as const)("enabling the hook for %s never sets an audio src or plays", (channel) => {
    const { result } = renderHook(() => useRadio(channel, true));
    expect(decks.length).toBeGreaterThan(0);
    for (const deck of decks) {
      expect(deck.hasAttribute("src")).toBe(false);
      expect(deck.play).not.toHaveBeenCalled();
    }
    expect(result.current.status).not.toBe("playing");
  });
  it("preserves legacy levels and restores each channel's own level after muting and reloading", () => {
    localStorage.setItem("patefona:volume", "65");
    localStorage.setItem("patefona:volume:tv1948", "40");
    const mount = (channel: Channel) => renderHook(({ channel }: { channel: Channel }) =>
      useRadio(channel, channel === "radio"), { initialProps: { channel } });
    const first = mount("radio");
    expect(first.result.current.volume).toBe(0.65);
    expect(localStorage.getItem("patefona:volume:radio")).toBeNull();
    act(() => first.result.current.setVolume(0.6));
    act(() => first.result.current.toggleMute());
    first.rerender({ channel: "tv1948" });
    expect(first.result.current.volume).toBe(0.4);
    expect(first.result.current.muted).toBe(false);
    first.rerender({ channel: "radio" });
    expect(first.result.current.muted).toBe(true);
    first.unmount();
    const second = mount("radio");
    expect(second.result.current.muted).toBe(true);
    act(() => second.result.current.toggleMute());
    expect(second.result.current.volume).toBe(0.6);
    expect(localStorage.getItem("patefona:volume:tv1948")).toBe("40");
  });
  it("reconnects EOF but does not reconnect advancing silent media", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    for (let i = 1; i <= 4; i++) {
      decks[0].progress = i * 2;
      await act(() => vi.advanceTimersByTimeAsync(2000));
    }
    expect(decks[0].play).toHaveBeenCalledTimes(1);
    act(() => decks[0].dispatchEvent(new Event("ended")));
    expect(result.current.status).toBe("reconnecting");
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(decks[0].play).toHaveBeenCalledTimes(2);
    expect(decks[0].getAttribute("src")).toMatch(/^\/radio-warm\.mp3\?_r=/);
  });
  it("restarts a genuinely frozen media clock", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(result.current.status).toBe("reconnecting");
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(decks[0].play).toHaveBeenCalledTimes(2);
  });
  it("does not retry a browser-denied play or restart after pause", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRadio("radio"));
    decks[0].play.mockRejectedValue(new DOMException("gesture required", "NotAllowedError"));
    await act(() => result.current.play());
    expect(result.current.status).toBe("off");
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(decks[0].play).toHaveBeenCalledTimes(1);
    act(() => result.current.pause());
    act(() => window.dispatchEvent(new Event("online")));
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(decks[0].play).toHaveBeenCalledTimes(1);
  });
  it("hands off clean/warm native decks and stops when leaving audio channels", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ enabled }) => useRadio("kids", enabled), { initialProps: { enabled: true } });
    await act(() => result.current.play());
    expect(decks[0].getAttribute("src")).toBe("/radio-kids-warm.mp3");
    act(() => result.current.setTone("clean"));
    await act(() => vi.advanceTimersByTimeAsync(120));
    expect(decks[1].getAttribute("src")).toBe("/radio-kids.mp3");
    expect(decks[0].hasAttribute("src")).toBe(false);
    rerender({ enabled: false });
    expect(result.current.status).toBe("paused");
    expect(decks[1].hasAttribute("src")).toBe(false);
  });
});

describe("broadcast metadata contracts", () => {
  it("keeps the Radio programme and credits isolated from the EMPTY-V schedule", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    const time = Date.now() / 1000;
    const fetcher = vi.fn((url: string) => {
      if (url === "/data/radio.json") return json({ stream: "/radio.mp3", status: "/status-json.xsl" });
      if (url === "/nowplaying.json") return json({ title: "Actual live recording", t: time - 5, d: 60, p: "watched", ref: "g1", h: "abc" });
      if (url === "/data/radio-credits.json") return json({ credits: [{ id: "g1", artist: "Performer", licence: "Public domain" }] });
      if (url === "/data/catalog.json") return json({ scenes: [], videos: {} });
      if (url === "/data/schedule/index.json") return json({ days: [{ date: "2026-12-09", start: time - 10, end: time + 1000 }] });
      if (url.includes("/data/schedule/")) return json({ items: [{ t: time - 10, d: 300, p: "jazz", k: "music", ref: "id" }, { t: time + 290, d: 300, p: "road", k: "music", ref: "id2" }] });
      return Promise.reject(new Error(url));
    });
    vi.stubGlobal("fetch", fetcher);
    const { result } = renderHook(() => useNowPlaying("radio", "en"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.now?.title).toBe("Actual live recording");
    expect(result.current.now?.artist).toBe("Performer");
    expect(result.current.now?.licence).toBe("Public domain");
    expect(result.current.now?.programme).toBe("Songs Under Surveillance");
    expect(result.current.schedule.map((slot) => slot.program)).toEqual(["watched", "nep", "fools", "murakami", "march"]);
    expect(result.current.schedule[0]).toMatchObject({ active: true, time: "On air now" });
    expect(result.current.schedule[1]).toMatchObject({ startsAt: time, active: false, scheduled: true });
    expect(result.current.schedule[2].startsAt).toBe(Date.parse("2026-12-09T14:00:00Z") / 1000);
    expect(result.current.schedule.map((slot) => slot.title)).not.toContain("Actual live recording");
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain("/data/schedule/index.json");
    expect(result.current.loading).toBe(false);
  });
  it("discards stale metadata when a channel changes", async () => {
    vi.useFakeTimers();
    let finishOld!: (value: Response) => void;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url === "/nowplaying.json") return new Promise<Response>((resolve) => { finishOld = resolve; });
      if (url === "/nowplaying-kids.json") return json({ title: "Kids recording", p: "music_box" });
      if (url === "/data/catalog.json") return json({ scenes: [], videos: {} });
      if (url === "/data/radio-credits.json") return json({ credits: [] });
      if (url === "/data/schedule/index.json") return json({ days: [] });
      return json({ stream: "/radio.mp3" });
    }));
    const { result, rerender } = renderHook(({ channel }) => useNowPlaying(channel, "en"), { initialProps: { channel: "radio" as Channel } });
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ channel: "kids" });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now?.title).toBe("Kids recording");
    await act(async () => { finishOld(await json({ title: "Old adult recording" })); await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.now?.title).toBe("Kids recording");
    expect(result.current.schedule).toHaveLength(3);
  });
  it("selects the correct Icecast mount if a live metadata endpoint is unavailable", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url === "/nowplaying-kids.json") return Promise.reject(new Error("offline"));
      if (url === "/status-json.xsl") return json({ icestats: { source: [{ listenurl: "https://patefona.com/radio.mp3", title: "Adult" }, { listenurl: "https://patefona.com/radio-kids.mp3", title: "Kids" }] } });
      if (url === "/data/catalog.json") return json({ scenes: [], videos: {} });
      return json({ credits: [] });
    }));
    const { result } = renderHook(() => useNowPlaying("kids", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.now?.title).toBe("Kids");
  });
});

describe("meters and native HLS", () => {
  it("reads the radio analyser without creating a second media source or inventing a waveform", async () => {
    vi.useFakeTimers();
    const audioContext = vi.fn();
    vi.stubGlobal("AudioContext", audioContext);
    const analyser = { fftSize: 32, getByteTimeDomainData: vi.fn((data: Uint8Array) => { data.fill(128); data[2] = 200; }) } as unknown as AnalyserNode;
    const canvas = document.createElement("canvas");
    const needle = document.createElement("div");
    const { unmount } = renderHook(() => {
      useOscillograph({ current: analyser }, { current: canvas });
      useGalvoNeedle({ current: analyser }, { current: needle });
    });
    await act(() => vi.advanceTimersByTimeAsync(40));
    expect(analyser.getByteTimeDomainData).toHaveBeenCalled();
    expect(audioContext).not.toHaveBeenCalled();
    expect(needle.style.transform).toMatch(/rotate\(/);
    unmount();
  });
  it("uses native Safari HLS synchronously and releases the video on pause/source changes", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 iPhone Safari");
    vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
    const video = document.createElement("video");
    video.canPlayType = vi.fn().mockReturnValue("probably");
    video.play = vi.fn().mockResolvedValue(undefined);
    video.pause = vi.fn(); video.load = vi.fn();
    const { result, rerender, unmount } = renderHook(({ src }) => useTvHls(src), { initialProps: { src: "https://tv.patefona.com/tv/live.m3u8" } });
    Object.defineProperty(result.current.videoRef, "current", { value: video, writable: true });
    await act(() => result.current.play());
    expect(video.src).toBe("https://tv.patefona.com/tv/live.m3u8");
    expect(video.play).toHaveBeenCalledTimes(1);
    act(() => video.dispatchEvent(new Event("playing")));
    expect(result.current.status).toBe("playing");
    act(() => result.current.setVolume(0.3));
    expect(video.volume).toBe(1); // System volume remains untouched on iOS.
    act(() => result.current.toggleMute());
    expect(video.muted).toBe(true);
    act(() => video.dispatchEvent(new Event("pause")));
    expect(result.current.status).toBe("paused");
    expect(result.current.hasSource).toBe(true);
    await act(() => result.current.play());
    expect(video.play).toHaveBeenCalledTimes(2);
    rerender({ src: "" });
    expect(video.hasAttribute("src")).toBe(false);
    expect(result.current.status).toBe("idle");
    unmount();
  });
});

describe("selected YouTube queue", () => {
  it("seeks a requested clip, advances the validated playlist, and unmounts when the route hides", async () => {
    vi.useFakeTimers();
    const players: FakePlayer[] = [];
    class FakePlayer {
      iframe: HTMLIFrameElement;
      events: { onReady: (event: { target: FakePlayer }) => void; onStateChange: (event: { data: number }) => void };
      constructor(iframe: HTMLIFrameElement, options: { events: FakePlayer["events"] }) {
        this.iframe = iframe; this.events = options.events; players.push(this);
        queueMicrotask(() => this.events.onReady({ target: this }));
      }
      destroy = vi.fn(); getIframe = () => this.iframe;
      playVideo = vi.fn(() => this.events.onStateChange({ data: 1 }));
      pauseVideo = vi.fn(() => this.events.onStateChange({ data: 2 }));
      setVolume = vi.fn(); mute = vi.fn(); unMute = vi.fn(); seekTo = vi.fn();
    }
    vi.stubGlobal("YT", { Player: FakePlayer });
    const catalog = { scenes: [{ id: 1, vid: "aaaaaaaaaaa", author: "", book: "First", music: "First" }, { id: 2, vid: "bbbbbbbbbbb", author: "", book: "Second", music: "Second" }], videos: { aaaaaaaaaaa: { title: "First", dur: 100 }, bbbbbbbbbbb: { title: "Second", dur: 120 }, ccccccccccc: { title: "Unavailable", playable: false } }, playlists: [{ key: "OST1", ids: ["aaaaaaaaaaa", "ccccccccccc", "bbbbbbbbbbb"] }] };
    vi.stubGlobal("fetch", vi.fn(() => json(catalog)));
    const prefs: Prefs = { lang: "en", theme: "light", variant: "atelier", skin: "plain", channel: "tv", setLang: vi.fn(), setTheme: vi.fn(), setVariant: vi.fn(), setSkin: vi.fn(), setChannel: vi.fn() };
    function Test({ active = true }) {
      return <MemoryRouter initialEntries={[{ pathname: "/air", search: "?channel=tv&video=aaaaaaaaaaa&playlist=OST1&t=17", state: { play: true } }]}><AirView prefs={prefs} active={active} /></MemoryRouter>;
    }
    const { rerender, unmount } = render(<Test />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(players).toHaveLength(1);
    expect(players[0].seekTo).toHaveBeenCalledWith(17, true);
    expect(players[0].playVideo).toHaveBeenCalledTimes(1);
    act(() => players[0].events.onStateChange({ data: 0 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(players).toHaveLength(2);
    expect(players[0].destroy).toHaveBeenCalledTimes(1);
    expect(players[1].iframe.src).toContain("/embed/bbbbbbbbbbb");
    expect(players[1].seekTo).not.toHaveBeenCalled();
    expect(players[1].playVideo).toHaveBeenCalledTimes(1);
    rerender(<Test active={false} />);
    expect(players[1].destroy).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".youtube-frame iframe")).toBeNull();
    unmount();
  });
});

it("leaving Air stops HLS and a passive channel URL does not persist a new preference", async () => {
  vi.useFakeTimers();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 iPhone Safari");
  vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("probably");
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) { this.dispatchEvent(new Event("playing")); });
  vi.stubGlobal("fetch", vi.fn(() => json({ title: "Film" })));
  const prefs: Prefs = { lang: "en", theme: "light", variant: "atelier", skin: "plain", channel: "tv1948", setLang: vi.fn(), setTheme: vi.fn(), setVariant: vi.fn(), setSkin: vi.fn(), setChannel: vi.fn() };
  function Test({ active = true }) { return <MemoryRouter initialEntries={["/air?channel=tv1948"]}><AirView prefs={prefs} active={active} /></MemoryRouter>; }
  const { container, rerender } = render(<Test />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(prefs.setChannel).not.toHaveBeenCalled();
  fireEvent.click(within(container.querySelector(".onair--card") as HTMLElement).getByRole("button", { name: "Tune in" }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const video = container.querySelector("video")!;
  expect(video.src).toContain("/tv/live.m3u8");
  expect(video.hidden).toBe(false);
  rerender(<Test active={false} />);
  expect(video.hasAttribute("src")).toBe(false);
});

function tvScheduleFixture(ref: string, retired = false) {
  const time = Date.now() / 1000;
  const catalog = { scenes: [], videos: { aaaaaaaaaaa: { title: "Next music", dur: 100 }, "8HLUpWIW860": { title: "Retired", dur: 20 } } };
  const items = [{ t: time, d: 8, p: "jazz", k: "jingle", ref, h: "abc123" },
    ...(retired ? [{ t: time + 8, d: 20, p: "jazz", k: "music", ref: "8HLUpWIW860" }] : []),
    { t: time + (retired ? 28 : 8), d: 100, p: "jazz", k: "music", ref: "aaaaaaaaaaa" }];
  const fetcher = vi.fn((url: string) => {
    if (url === "/data/catalog.json") return json(catalog);
    if (url === "/data/schedule/index.json") return json({ days: [{ date: "2026-12-09", start: time, end: time + 200 }] });
    if (url.includes("/data/schedule/")) return json({ items });
    if (url.includes("idents-g05")) return json({});
    if (url === "/data/idents.json") return json({ spots: [{ duration_s: 12, video: { en: "idents/generic.mp4", ru: "idents/generic.mp4" } }] });
    if (url === "/jingles/jingles.json") return json({ jingles: [{ id: ref, file: "jingles/cue.mp3" }] });
    return json({});
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("scheduled TV interstitials", () => {
  it("uses the current audio cue, rejects retired autorotation, and polls at the cue boundary", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    tvScheduleFixture("liner__en__fresh-air", true);
    const { result } = renderHook(() => useNowPlaying("tv", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.interstitial?.audio).toBe("/jingles/cue.mp3");
    expect(result.current.interstitial?.video).toBeUndefined();
    expect(result.current.now?.videoId).toBe("aaaaaaaaaaa");
    expect(result.current.now?.startsAt).toBe(Date.now() / 1000 + 28);
    await act(() => vi.advanceTimersByTimeAsync(8250));
    expect(result.current.interstitial).toBeUndefined();
    expect(result.current.now?.videoId).toBe("aaaaaaaaaaa");
  });
  it("never looks up or plays withdrawn literary ident audio", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    const fetcher = tvScheduleFixture("station_id__ru__vremya-moskovskoe");
    const { result } = renderHook(() => useNowPlaying("tv", "en"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.interstitial?.audio).toBeUndefined();
    expect(result.current.interstitial?.synthetic).toBe(true);
    expect(fetcher.mock.calls.some(([url]) => url === "/jingles/jingles.json")).toBe(false);
  });
  it("starts a cue only after Tune in and releases it before mounting the next YouTube frame", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    tvScheduleFixture("liner__en__fresh-air");
    const playVideo = vi.fn();
    vi.stubGlobal("YT", { Player: class {
      destroy = vi.fn(); playVideo = playVideo; pauseVideo = vi.fn(); setVolume = vi.fn(); mute = vi.fn(); unMute = vi.fn(); seekTo = vi.fn();
      constructor(_iframe: HTMLIFrameElement, options: { events: { onReady: (event: unknown) => void } }) { queueMicrotask(() => options.events.onReady({ target: this })); }
    } });
    const prefs: Prefs = { lang: "en", theme: "light", variant: "atelier", skin: "plain", channel: "tv", setLang: vi.fn(), setTheme: vi.fn(), setVariant: vi.fn(), setSkin: vi.fn(), setChannel: vi.fn() };
    const { container, rerender } = render(<MemoryRouter initialEntries={["/air"]}><AirView prefs={prefs} /></MemoryRouter>);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(decks.every((deck) => deck.play.mock.calls.length === 0)).toBe(true);
    fireEvent.click(within(container.querySelector(".onair--card") as HTMLElement).getByRole("button", { name: "Tune in" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const cue = decks.find((deck) => deck.getAttribute("src") === "/jingles/cue.mp3");
    expect(cue?.play).toHaveBeenCalledTimes(1);
    expect(container.querySelector("iframe")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(8250));
    expect(cue?.hasAttribute("src")).toBe(false);
    expect(container.querySelector("iframe")?.src).toContain("/embed/aaaaaaaaaaa");
    expect(playVideo).toHaveBeenCalledTimes(1);
    rerender(<MemoryRouter initialEntries={["/air"]}><AirView prefs={prefs} active={false} /></MemoryRouter>);
    expect(container.querySelector("iframe")).toBeNull();
  });
});

describe("TV1948 native audio renditions", () => {
  function receiver(labels = ["Clean", "AM 1926"]) {
    vi.useFakeTimers();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
    const context = vi.fn();
    vi.stubGlobal("AudioContext", context);
    const video = document.createElement("video");
    const tracks = labels.map((label, index) => ({ label, enabled: index === 0 }));
    let position = 0;
    Object.defineProperties(video, {
      audioTracks: { value: tracks }, paused: { value: false }, readyState: { value: 3 },
      currentTime: { get: () => position, set: (time) => { position = time; } },
    });
    video.canPlayType = vi.fn().mockReturnValue("probably");
    video.play = vi.fn().mockResolvedValue(undefined);
    video.pause = vi.fn();
    video.load = vi.fn();
    const { result, unmount } = renderHook(() => useTvHls("/clean.m3u8", "/am.m3u8"));
    Object.defineProperty(result.current.videoRef, "current", { value: video, writable: true });
    return { result, video, tracks, context, unmount };
  }
  it("waits for one native AM rendition and an advancing media clock while keeping Safari's native output", async () => {
    const { result, video, tracks, context } = receiver();
    act(() => result.current.setTone("am"));
    expect(video.play).not.toHaveBeenCalled();
    await act(() => result.current.play());
    expect(video.getAttribute("src")).toBe("/am.m3u8");
    act(() => video.dispatchEvent(new Event("loadedmetadata")));
    expect(tracks.map((track) => track.enabled)).toEqual([false, true]);
    act(() => video.dispatchEvent(new Event("playing")));
    expect(result.current.status).toBe("loading");
    act(() => {
      video.dispatchEvent(new Event("timeupdate"));
      video.currentTime = 1.5;
      video.dispatchEvent(new Event("timeupdate"));
    });
    expect(result.current.status).toBe("playing");
    act(() => result.current.setBackgroundMode("cafe"));
    expect(result.current.bgMode).toBe("off");
    expect(context).not.toHaveBeenCalled();
    act(() => video.dispatchEvent(new Event("pause")));
    act(() => result.current.setTone("clean"));
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.hasAttribute("src")).toBe(false);
  });
  it("switches a verified native track pair in place through rapid choices, mute and pause", async () => {
    const { result, video, tracks } = receiver();
    await act(() => result.current.play());
    video.currentTime = 6.224;
    act(() => video.dispatchEvent(new Event("playing")));
    act(() => { result.current.setVolume(0.4); result.current.toggleMute(); });
    act(() => result.current.setTone("am"));
    expect(tracks.map((track) => track.enabled)).toEqual([false, true]);
    act(() => result.current.setTone("clean"));
    expect(tracks.map((track) => track.enabled)).toEqual([true, false]);
    act(() => result.current.setTone("am"));
    expect(result.current.status).toBe("loading");
    expect(video.currentTime).toBe(6.224);
    expect(video.play).toHaveBeenCalledOnce();
    expect(video.load).not.toHaveBeenCalled();
    expect(video.muted).toBe(true);
    expect(video.volume).toBe(1); // No software gain on the iPhone route.
    act(() => { video.currentTime = 7.4; video.dispatchEvent(new Event("timeupdate")); });
    expect(result.current.status).toBe("playing");
    act(() => result.current.pause());
    act(() => result.current.setTone("clean"));
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(video.hasAttribute("src")).toBe(false);
    expect(result.current.status).toBe("paused");
    expect(result.current.amFallback).toBe(false);
    expect(video.play).toHaveBeenCalledOnce();
  });
  it("does not count advancing video as AM after native audio reverts to Clean", async () => {
    const { result, video, tracks } = receiver();
    await act(() => result.current.play());
    act(() => video.dispatchEvent(new Event("playing")));
    act(() => result.current.setTone("am"));
    act(() => { video.currentTime = 2; video.dispatchEvent(new Event("timeupdate")); });
    expect(result.current.status).toBe("playing");
    tracks[0].enabled = true;
    tracks[1].enabled = false;
    await act(async () => {
      for (let i = 0; i < 16; i++) {
        video.currentTime += 1;
        video.dispatchEvent(new Event("timeupdate"));
        await vi.advanceTimersByTimeAsync(1000);
      }
    });
    expect(result.current.amFallback).toBe(true);
    expect(video.getAttribute("src")).toBe("/clean.m3u8");
  });
  it("leaves Clean enabled if the platform denies native AM selection", async () => {
    const { result, video, tracks } = receiver();
    Object.defineProperty(tracks[1], "enabled", { get: () => false, set: () => { throw new Error("locked"); } });
    await act(() => result.current.play());
    act(() => video.dispatchEvent(new Event("playing")));
    act(() => result.current.setTone("am"));
    expect(tracks[0].enabled).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(result.current.lamp).toBe("clean");
    expect(result.current.amFallback).toBe(true);
  });
  it("recovers once to the dedicated Clean source if an in-place AM track stalls", async () => {
    const { result, video } = receiver();
    await act(() => result.current.play());
    act(() => video.dispatchEvent(new Event("playing")));
    act(() => result.current.setTone("am"));
    expect(video.play).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(result.current.amFallback).toBe(true);
    expect(result.current.lamp).toBe("clean");
    expect(video.getAttribute("src")).toBe("/clean.m3u8");
    expect(video.play).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(video.play).toHaveBeenCalledTimes(2);
  });
  it("falls back once when AM is ambiguous or stalls, and cancels the watchdog on pause", async () => {
    const { result, video, tracks } = receiver(["Clean", "AM 1926", "AM 1926"]);
    act(() => result.current.setTone("am"));
    await act(() => result.current.play());
    act(() => video.dispatchEvent(new Event("loadedmetadata")));
    expect(tracks.map((track) => track.enabled)).toEqual([true, false, false]);
    await act(() => vi.advanceTimersByTimeAsync(15_100));
    expect(result.current.amFallback).toBe(true);
    expect(result.current.lamp).toBe("clean");
    expect(video.getAttribute("src")).toBe("/clean.m3u8");
    expect(video.play).toHaveBeenCalledTimes(2);
    act(() => result.current.setTone("am"));
    act(() => result.current.pause());
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(video.play).toHaveBeenCalledTimes(3);
    expect(video.hasAttribute("src")).toBe(false);
  });
  it("a denied gesture never retries Clean or starts a second playback attempt", async () => {
    const { result, video } = receiver();
    vi.mocked(video.play).mockRejectedValue(new DOMException("Gesture required", "NotAllowedError"));
    act(() => result.current.setTone("am"));
    await act(() => result.current.play());
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(result.current.status).toBe("paused");
    expect(result.current.amFallback).toBe(false);
    expect(video.play).toHaveBeenCalledTimes(1);
  });
});

describe("radio AM without Web Audio", () => {
  const native = (platform: string, ua: string, touches: number) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    vi.stubGlobal("navigator", Object.create(navigator, { maxTouchPoints: { value: touches }, onLine: { value: true } }));
  };
  it.each([
    ["MacIntel", "Desktop Safari", 0],
  ] as const)("swaps the native element to /radio-am and back on %s", async (platform, ua, touches) => {
    vi.useFakeTimers();
    native(platform, ua, touches);
    const { result } = renderHook(() => useRadio("radio"));
    expect(result.current.dspAvailable).toBe(false);
    expect(result.current.amAvailable).toBe(true);
    await act(() => result.current.play());
    act(() => result.current.toggleMute());
    act(() => result.current.setTone("am"));
    await act(() => vi.advanceTimersByTimeAsync(120));
    expect(result.current.lamp).toBe("am");
    const am = decks.at(-1)!;
    expect(am.getAttribute("src")).toBe("/radio-am");
    expect(am.muted).toBe(true);
    expect(result.current.status).toBe("playing");
    act(() => result.current.setTone("warm"));
    await act(() => vi.advanceTimersByTimeAsync(120));
    expect(decks.at(-1)!.getAttribute("src")).toBe("/radio-warm.mp3");
    act(() => result.current.setTone("clean"));
    await act(() => vi.advanceTimersByTimeAsync(120));
    expect(decks.at(-1)!.getAttribute("src")).toBe("/radio.mp3");
  });
  it("keeps AM after a cancelled Clean tap on desktop Safari when the AM stream errors", async () => {
    vi.useFakeTimers();
    native("MacIntel", "Desktop Safari", 0);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    act(() => result.current.setTone("am"));
    await act(() => vi.advanceTimersByTimeAsync(120));
    const am = decks.find(deck => deck.getAttribute("src") === "/radio-am")!;
    expect(result.current.lamp).toBe("am");
    vi.stubGlobal("Audio", vi.fn(function () {
      const deck = createDeck();
      deck.play.mockImplementation(async () => {});
      return deck;
    }));
    act(() => result.current.setTone("clean"));
    act(() => result.current.setTone("am"));
    act(() => { am.dispatchEvent(new Event("error")); });
    expect(result.current.lamp).toBe("am");
    expect(result.current.amFallback).toBe(false);
  });
  it("keeps the audible tone without an offline error when a plain standby fails", async () => {
    vi.useFakeTimers();
    native("MacIntel", "Desktop Safari", 0);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    expect(result.current.lamp).toBe("warm");
    vi.stubGlobal("Audio", vi.fn(function () {
      const deck = createDeck();
      deck.play.mockImplementation(async () => { deck.dispatchEvent(new Event("error")); });
      return deck;
    }));
    act(() => result.current.setTone("clean"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(result.current.lamp).toBe("warm");
    expect(result.current.status).toBe("playing");
    expect(result.current.error).toBeNull();
  });
  it("keeps Valve playing when the native /radio-am standby fails to start", async () => {
    vi.useFakeTimers();
    native("MacIntel", "Desktop Safari", 0);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    vi.stubGlobal("Audio", vi.fn(function () {
      const deck = createDeck();
      deck.play.mockImplementation(async () => { deck.dispatchEvent(new Event("error")); });
      return deck;
    }));
    act(() => result.current.setTone("am"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    // The default Valve stream keeps playing; no second swap is attempted,
    // and the radio is not reported as offline.
    expect(result.current.lamp).toBe("warm");
    expect(result.current.status).toBe("playing");
    expect(result.current.amFallback).toBe(true);
    expect(result.current.error).toBeNull();
    act(() => result.current.setTone("clean"));
    expect(result.current.amFallback).toBe(false);
  });
  it("retunes the single iPhone element to /radio-am and keeps AM through network drops after it has played", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    expect(result.current.amAvailable).toBe(true);
    await act(() => result.current.play());
    act(() => result.current.setTone("am"));
    expect(decks).toHaveLength(1);
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    // AM played, then the network drops: keep AM and retry the same stream.
    act(() => { decks[0].dispatchEvent(new Event("error")); });
    expect(result.current.lamp).toBe("am");
    expect(result.current.status).toBe("reconnecting");
    decks[0].play.mockImplementation(async () => {});
    await act(() => vi.advanceTimersByTimeAsync(700));
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    // The retry fails while still offline, then the network returns: still AM.
    act(() => { decks[0].dispatchEvent(new Event("error")); });
    act(() => { window.dispatchEvent(new Event("online")); });
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current.lamp).toBe("am");
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    expect(result.current.amFallback).toBe(false);
  });
  it("keeps the listener's plain tone when /radio-am never starts on iPhone", async () => {
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    act(() => result.current.setTone("clean"));
    decks[0].play.mockImplementation(async () => {});
    act(() => result.current.setTone("am"));
    act(() => { decks[0].dispatchEvent(new Event("error")); });
    expect(result.current.lamp).toBe("clean");
    expect(result.current.amFallback).toBe(true);
  });
  it("retries, then falls back from an iPhone /radio-am that ends before its first frame", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    decks[0].play.mockImplementation(async () => {});
    act(() => result.current.setTone("am"));
    act(() => { decks[0].dispatchEvent(new Event("ended")); });
    // One early end can be the listener's connection: AM is retried once.
    expect(result.current.lamp).toBe("am");
    expect(result.current.amFallback).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(700));
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    act(() => { decks[0].dispatchEvent(new Event("ended")); });
    expect(result.current.lamp).toBe("warm");
    expect(result.current.amFallback).toBe(true);
  });
  it("falls back from an iPhone /radio-am that connects but never advances", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    decks[0].play.mockImplementation(async () => {});
    act(() => result.current.setTone("am"));
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    await act(() => vi.advanceTimersByTimeAsync(12_500));
    // The first silent start is retried on AM.
    expect(result.current.lamp).toBe("am");
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    await act(() => vi.advanceTimersByTimeAsync(12_500));
    expect(result.current.lamp).toBe("warm");
    expect(result.current.amFallback).toBe(true);
  });
  it("retires the timed-out AM retry so late audio cannot cancel the return to Valve", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    const [deck] = decks;
    const playing = deck.play.getMockImplementation()!;
    deck.play.mockImplementation(async () => {
      deck.isPaused = false;
      deck.readiness = deck.HAVE_NOTHING;
    });
    act(() => result.current.setTone("am"));
    // Both AM loads time out. The plain stream is due after the retry delay.
    await act(() => vi.advanceTimersByTimeAsync(22_000));
    expect(result.current.amFallback).toBe(true);
    expect(result.current.lamp).toBe("warm");
    deck.play.mockImplementation(playing);
    act(() => {
      deck.readiness = deck.HAVE_ENOUGH_DATA;
      deck.dispatchEvent(new Event("playing"));
    });
    expect(result.current.status).toBe("reconnecting");
    expect(deck.paused).toBe(true);
    expect(deck.hasAttribute("src")).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(decks).toHaveLength(1);
    expect(new URL(deck.src).pathname).toBe("/radio-warm.mp3");
    expect(result.current.status).toBe("playing");
    expect(result.current.lamp).toBe("warm");
    expect(result.current.amFallback).toBe(true);
  });
  it("keeps AM when a flaky network stalls the first /radio-am start and the retry plays", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    const playing = decks[0].play.getMockImplementation()!;
    decks[0].play.mockImplementation(async () => {});
    act(() => result.current.setTone("am"));
    // Wi-Fi without internet: navigator.onLine stays true, the start stalls.
    await act(() => vi.advanceTimersByTimeAsync(10_500));
    expect(result.current.lamp).toBe("am");
    expect(result.current.status).toBe("reconnecting");
    decks[0].play.mockImplementation(playing);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(decks[0].getAttribute("src")).toBe("/radio-am");
    expect(result.current.status).toBe("playing");
    expect(result.current.lamp).toBe("am");
    expect(result.current.amFallback).toBe(false);
  });
  it.each(["tv", "tv1948"] as const)("clears the AM notice across a paused round trip through %s", async channel => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result, rerender } = renderHook(({ channel }: { channel: Channel }) =>
      useRadio(channel, channel === "radio"), { initialProps: { channel: "radio" as Channel } });
    await act(() => result.current.play());
    act(() => result.current.setTone("clean"));
    decks[0].play.mockRejectedValueOnce(new DOMException("AM unavailable", "NotSupportedError"));
    await act(async () => result.current.setTone("am"));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(result.current).toMatchObject({ status: "playing", lamp: "clean", amFallback: true });
    rerender({ channel });
    rerender({ channel: "radio" });
    expect(result.current).toMatchObject({ status: "paused", lamp: "clean", amFallback: false });
    expect(decks[0].hasAttribute("src")).toBe(false);
    await act(() => result.current.play());
    expect(result.current).toMatchObject({ status: "playing", lamp: "clean", amFallback: false });
    expect(decks[0].getAttribute("src")).toBe("/radio.mp3");
  });
  it("announces recovery from an AM failure and keeps retrying slowly if the plain stream also runs out of fast retries", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("No metadata"))));
    const s = I18N.ru;
    const { container } = renderRoute(<AirView prefs={makePrefs({ lang: "ru" })} />, "/air");
    const card = within(container.querySelector<HTMLElement>(".onair--card")!);
    const controls = within(container.querySelector<HTMLElement>(".system-audio")!);
    await act(async () => { fireEvent.click(card.getByRole("button", { name: s.tuneIn })); });
    const deck = decks[0];
    deck.play.mockRejectedValueOnce(new DOMException("AM unavailable", "NotSupportedError"));
    deck.play.mockImplementation(async () => {
      Object.defineProperty(deck, "error", { configurable: true, value: { code: 2, message: "Network failure" } });
      deck.dispatchEvent(new Event("error"));
    });
    const am = controls.getByRole("radio", { name: s.lamp_am });
    am.focus();
    await act(async () => { fireEvent.click(am); });
    expect(am).toHaveFocus();
    expect(controls.getByRole("status")).toHaveTextContent(s.radioAmFallback);
    expect(card.queryByRole("alert")).toBeNull();
    expect(card.getByText("Подключаемся снова…")).toHaveAttribute("role", "status");
    expect(card.getByText(s.netError)).toHaveAttribute("role", "status");
    expect(card.getByRole("button", { name: s.pause })).toHaveAttribute("aria-busy", "true");
    for (const delay of [600, 1_500, 3_000, 6_000, 10_000, 15_000]) {
      await act(() => vi.advanceTimersByTimeAsync(delay - 1));
      expect(card.queryByRole("alert")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
    }
    expect(deck.play).toHaveBeenCalledTimes(8);
    // The fast budget is spent, but the listener never pressed stop: no
    // "radio off" alert; the player keeps retrying at the slow interval.
    expect(card.queryByRole("alert")).toBeNull();
    expect(card.getByText("Подключаемся снова…")).toHaveAttribute("role", "status");
    await act(() => vi.advanceTimersByTimeAsync(45_000));
    expect(deck.play.mock.calls.length).toBeGreaterThan(8);
    expect(card.queryByRole("alert")).toBeNull();
  });
  it("ignores a late native AM playing event while Kids is still buffering", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    vi.stubGlobal("fetch", vi.fn(() => json({})));
    localStorage.setItem("patefona:volume:radio", "63");
    localStorage.setItem("patefona:volume:kids", "27");
    const volumeWrites = vi.spyOn(HTMLMediaElement.prototype, "volume", "set");
    const prefs: Omit<Prefs, "channel" | "setChannel"> = {
      lang: "en", theme: "light", variant: "atelier", skin: "plain",
      setLang: vi.fn(), setTheme: vi.fn(), setVariant: vi.fn(), setSkin: vi.fn(),
    };
    function Receiver() {
      const [channel, setChannel] = useState<Channel>("radio");
      return <MemoryRouter initialEntries={["/air"]}><AirView prefs={{ ...prefs, channel, setChannel }} /></MemoryRouter>;
    }
    const { container } = render(<Receiver />);
    const card = within(container.querySelector<HTMLElement>(".onair--card")!);
    const controls = within(container.querySelector<HTMLElement>(".system-audio")!);
    const status = () => container.querySelector(".set")!.getAttribute("data-status");
    const choose = async (name: string) => {
      await act(async () => { fireEvent.click(card.getByRole("radio", { name })); });
    };
    await act(async () => { fireEvent.click(card.getByRole("button", { name: "Tune in" })); });
    fireEvent.click(controls.getByRole("button", { name: "Mute" }));
    const deck = decks.find(audio => audio.getAttribute("src") === "/radio-warm.mp3")!;
    const loads: { source: string | null; resolve: () => void; reject: (reason: unknown) => void }[] = [];
    deck.play.mockImplementation(() => {
      deck.readiness = deck.HAVE_NOTHING;
      deck.isPaused = false;
      return new Promise<void>((resolve, reject) => loads.push({ source: deck.getAttribute("src"), resolve, reject }));
    });
    const trace = (step: string) => {
      if (process.env.PATEFONA_TRACE_AM_HANDOFF) {
        const channel = card.getAllByRole("radio").find(radio => radio.getAttribute("aria-checked") === "true")?.textContent;
        const tone = controls.getAllByRole("radio").find(radio => radio.getAttribute("aria-checked") === "true")?.textContent;
        console.info(step, { channel, tone, status: status(), source: deck.getAttribute("src"), readyState: deck.readyState, muted: deck.muted,
          radioLevel: localStorage.getItem("patefona:volume:radio"), kidsLevel: localStorage.getItem("patefona:volume:kids") });
      }
    };
    const startCurrentLoad = async () => {
      await act(async () => {
        deck.readiness = deck.HAVE_FUTURE_DATA;
        deck.dispatchEvent(new Event("playing"));
        loads.at(-1)!.resolve();
      });
    };

    trace("Radio muted");
    fireEvent.click(controls.getByRole("radio", { name: "AM 1926" }));
    expect(loads[0].source).toBe("/radio-am");
    act(() => { deck.dispatchEvent(new Event("ended")); });
    expect(status()).toBe("reconnecting");
    expect(card.queryByRole("alert")).toBeNull();
    expect(card.getByText("Reconnecting…")).toHaveAttribute("role", "status");
    trace("AM ended before the first frame");
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(loads.map(load => load.source)).toEqual(["/radio-am", "/radio-am"]);
    expect(deck.muted).toBe(true);
    await act(async () => { loads[0].reject(new DOMException("Retry replaced the first load", "AbortError")); });
    trace("Bare AM retry pending");

    await choose("Music Box 0+");
    expect(card.getByRole("radio", { name: "Music Box 0+" })).toHaveAttribute("aria-checked", "true");
    expect(controls.queryByRole("radio", { name: "AM 1926" })).toBeNull();
    expect(controls.getByRole("radio", { name: "Valve" })).toHaveAttribute("aria-checked", "true");
    expect(loads[2].source).toBe("/radio-kids-warm.mp3");
    expect(deck.muted).toBe(false);
    expect(status()).toBe("loading");
    trace("Kids buffering");

    act(() => { deck.dispatchEvent(new Event("playing")); });
    trace("Late AM playing event");
    expect(status(), "Kids has not received a frame yet").toBe("loading");
    await act(async () => { loads[1].reject(new DOMException("Retired AM load failed", "NotSupportedError")); });
    await act(() => vi.advanceTimersByTimeAsync(700));
    expect(status()).toBe("loading");
    expect(loads).toHaveLength(3);
    trace("Late AM play rejection did not schedule another load");
    await startCurrentLoad();
    expect(status()).toBe("playing");
    trace("Kids plays after its own first frames");

    await choose("Radio");
    expect(card.getByRole("radio", { name: "Radio" })).toHaveAttribute("aria-checked", "true");
    expect(loads[3].source).toBe("/radio-warm.mp3");
    expect(deck.muted).toBe(true);
    await startCurrentLoad();
    expect(status()).toBe("playing");
    trace("Radio restored muted");
    fireEvent.click(controls.getByRole("button", { name: "Unmute" }));
    expect(deck.muted).toBe(false);
    expect(localStorage.getItem("patefona:volume:radio")).toBe("63");
    expect(localStorage.getItem("patefona:volume:kids")).toBe("27");
    expect(volumeWrites).not.toHaveBeenCalled();
    trace("Radio saved level restored without writing system volume");
  });
  it("treats a network error on the first /radio-am start as soft and a decode error as final", async () => {
    vi.useFakeTimers();
    native("iPhone", "iPhone Safari", 1);
    const { result } = renderHook(() => useRadio("radio"));
    await act(() => result.current.play());
    decks[0].play.mockImplementation(async () => {});
    const fail = (code: number) => {
      Object.defineProperty(decks[0], "error", { value: { code, message: "" }, configurable: true });
      act(() => { decks[0].dispatchEvent(new Event("error")); });
    };
    act(() => result.current.setTone("am"));
    fail(2);
    expect(result.current.lamp).toBe("am");
    expect(result.current.amFallback).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(700));
    fail(4);
    expect(result.current.lamp).toBe("warm");
    expect(result.current.amFallback).toBe(true);
  });
  it("returns to the tone actually on and clears the AM notice on a channel switch", async () => {
    native("iPhone", "iPhone Safari", 1);
    const { result, rerender } = renderHook(({ channel }) => useRadio(channel), { initialProps: { channel: "radio" as Channel } });
    await act(() => result.current.play());
    act(() => result.current.setTone("clean"));
    act(() => result.current.setTone("am"));
    rerender({ channel: "kids" });
    expect(result.current.lamp).toBe("warm");
    rerender({ channel: "radio" });
    decks[0].play.mockImplementation(async () => {});
    act(() => result.current.setTone("am"));
    act(() => { decks[0].dispatchEvent(new Event("error")); });
    expect(result.current.lamp).toBe("warm");
    expect(result.current.amFallback).toBe(true);
    rerender({ channel: "kids" });
    expect(result.current.amFallback).toBe(false);
  });
  it("has no AM for Kids and drops the lamp when switching to Kids", async () => {
    native("MacIntel", "Desktop Safari", 0);
    const { result, rerender } = renderHook(({ channel }) => useRadio(channel), { initialProps: { channel: "kids" as Channel } });
    expect(result.current.amAvailable).toBe(false);
    act(() => result.current.setTone("am"));
    expect(result.current.lamp).not.toBe("am");
    rerender({ channel: "radio" });
    act(() => result.current.setTone("am"));
    expect(result.current.lamp).toBe("am");
    rerender({ channel: "kids" });
    expect(result.current.lamp).toBe("warm");
  });
  it("keeps the in-graph DSP AM on Web Audio devices and never requests /radio-am", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 Chrome/120 Safari/537.36");
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const node = (): Record<string, unknown> => ({
      connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), frequency: {}, Q: {}, curve: null,
      gain: { value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn() },
    });
    vi.stubGlobal("AudioContext", vi.fn(function () {
      const base: Record<string, unknown> = {
        sampleRate: 8000, currentTime: 0, state: "running", destination: node(),
        resume: async () => {}, suspend: async () => {}, close: async () => {},
        createBuffer: () => ({ getChannelData: () => new Float32Array(8000 * 9) }),
      };
      return new Proxy(base, { get: (target, key: string) => key in target ? target[key] : node });
    }));
    const { result } = renderHook(() => useRadio("radio"));
    expect(result.current.dspAvailable).toBe(true);
    await act(() => result.current.play());
    act(() => result.current.setTone("am"));
    expect(result.current.lamp).toBe("am");
    expect(decks.map(deck => deck.getAttribute("src"))).not.toContain("/radio-am");
    expect(decks[0].getAttribute("src")).toBe("/radio.mp3");
  });
});
