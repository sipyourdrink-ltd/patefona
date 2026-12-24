import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRadio } from "../lib/useRadio";

type Deck = HTMLAudioElement & { isPaused: boolean; startPlaying: () => void; play: ReturnType<typeof vi.fn> };
let decks: Deck[];
function createDeck() {
  const audio = document.createElement("audio") as Deck;
  audio.isPaused = true;
  let position = 0;
  let playingSince = 0;
  const mediaTime = () => audio.isPaused ? position : position + (Date.now() - playingSince) / 1000;
  Object.defineProperties(audio, {
    paused: { get: () => audio.isPaused },
    readyState: { get: () => audio.HAVE_FUTURE_DATA },
    currentTime: { get: mediaTime, set: (value: number) => {
      position = value;
      playingSince = Date.now();
    } },
    ended: { get: () => false },
  });
  audio.startPlaying = () => {
    if (audio.isPaused) playingSince = Date.now();
    audio.isPaused = false;
    audio.dispatchEvent(new Event("playing"));
  };
  audio.play = vi.fn(async () => { audio.startPlaying(); });
  audio.pause = vi.fn(() => {
    position = mediaTime();
    audio.isPaused = true;
  });
  audio.load = vi.fn(() => { audio.currentTime = 0; });
  decks.push(audio);
  return audio;
}
const streamDown = async () => { throw new DOMException("stream unavailable", "NotSupportedError"); };
const streamUp = async () => { decks[0].startPlaying(); };

beforeEach(() => {
  decks = [];
  localStorage.clear();
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  vi.stubGlobal("Audio", vi.fn(createDeck));
  vi.stubGlobal("AudioContext", undefined);
  vi.stubGlobal("webkitAudioContext", undefined);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function outage() {
  const hook = renderHook(() => useRadio("radio"));
  await act(() => hook.result.current.play());
  expect(hook.result.current.status).toBe("playing");
  decks[0].play.mockImplementation(streamDown);
  act(() => {
    decks[0].pause();
    decks[0].dispatchEvent(new Event("ended"));
  });
  // Far longer than the whole fast retry budget (~36 s).
  await act(() => vi.advanceTimersByTimeAsync(120000));
  return hook;
}

describe("radio outage longer than the fast retry budget", () => {
  it("resumes without a gesture once the stream is back", async () => {
    const { result } = await outage();
    expect(result.current.status).not.toBe("off");
    const calls = decks[0].play.mock.calls.length;
    expect(calls).toBeGreaterThan(7); // initial play plus six fast retries
    decks[0].play.mockImplementation(streamUp);
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(result.current.status).toBe("playing");
    expect(decks[0].play.mock.calls.length).toBe(calls + 1);
    expect(decks[0].currentTime).toBeGreaterThan(8);
  });
  it("retries promptly when the tab becomes visible again", async () => {
    const { result } = await outage();
    const deck = decks[0];
    const plays = deck.play.mock.calls.length;
    const loads = vi.mocked(deck.load).mock.calls.length;
    deck.play.mockImplementation(streamUp);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(deck.play).toHaveBeenCalledTimes(plays);
    expect(deck.load).toHaveBeenCalledTimes(loads);

    visibility.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(() => vi.advanceTimersByTimeAsync(100));
    act(() => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("pageshow"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // The burst must not postpone the original 150 ms accelerated wait.
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(deck.play).toHaveBeenCalledTimes(plays + 1);
    expect(deck.load).toHaveBeenCalledTimes(loads + 1);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(result.current.status).toBe("playing");
    expect(deck.play).toHaveBeenCalledTimes(plays + 1);
    expect(deck.load).toHaveBeenCalledTimes(loads + 1);
  });
  it("does not restart an in-flight slow recovery on foreground events", async () => {
    const { result } = await outage();
    const deck = decks[0];
    const plays = deck.play.mock.calls.length;
    const loads = vi.mocked(deck.load).mock.calls.length;
    let completePlay: (() => void) | undefined;
    deck.play.mockImplementation(() => new Promise<void>((resolve) => {
      completePlay = () => {
        deck.startPlaying();
        resolve();
      };
    }));
    // With the fixed 37.5 s slow interval, the next retry starts at 148.6 s.
    // Leave play pending, well inside the 10 s startup watchdog window.
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(completePlay).toBeDefined();
    expect(result.current.status).toBe("reconnecting");
    expect(deck.play).toHaveBeenCalledTimes(plays + 1);
    expect(deck.load).toHaveBeenCalledTimes(loads + 1);
    const recoverySrc = deck.src;

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    act(() => { window.dispatchEvent(new Event("focus")); });
    await act(() => vi.advanceTimersByTimeAsync(200));
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(deck.play).toHaveBeenCalledTimes(plays + 1);
    expect(deck.load).toHaveBeenCalledTimes(loads + 1);
    expect(deck.src).toBe(recoverySrc);

    await act(async () => { completePlay?.(); });
    expect(result.current.status).toBe("playing");
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(result.current.status).toBe("playing");
    expect(deck.play).toHaveBeenCalledTimes(plays + 1);
    expect(deck.load).toHaveBeenCalledTimes(loads + 1);
    expect(deck.src).toBe(recoverySrc);
  });
  it("does not resume after the listener pressed stop", async () => {
    const { result } = await outage();
    act(() => result.current.pause());
    const calls = decks[0].play.mock.calls.length;
    const stoppedAt = decks[0].currentTime;
    decks[0].play.mockImplementation(streamUp);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { window.dispatchEvent(new Event("online")); });
    await act(() => vi.advanceTimersByTimeAsync(120000));
    expect(decks[0].play.mock.calls.length).toBe(calls);
    expect(result.current.status).toBe("paused");
    expect(decks[0].currentTime).toBe(stoppedAt);
  });
});
