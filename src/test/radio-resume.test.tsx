import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRadio } from "../lib/useRadio";

type Deck = HTMLAudioElement & { isPaused: boolean; play: ReturnType<typeof vi.fn> };
let decks: Deck[];
function createDeck() {
  const audio = document.createElement("audio") as Deck;
  audio.isPaused = true;
  Object.defineProperties(audio, {
    paused: { get: () => audio.isPaused },
    readyState: { get: () => audio.HAVE_FUTURE_DATA },
    currentTime: { get: () => 0, set: () => {} },
    ended: { get: () => false },
  });
  audio.play = vi.fn(async () => {
    audio.isPaused = false;
    audio.dispatchEvent(new Event("playing"));
  });
  audio.pause = vi.fn(() => { audio.isPaused = true; });
  audio.load = vi.fn();
  decks.push(audio);
  return audio;
}
const streamDown = async () => { throw new DOMException("stream unavailable", "NotSupportedError"); };
const streamUp = async () => {
  decks[0].isPaused = false;
  decks[0].dispatchEvent(new Event("playing"));
};

beforeEach(() => {
  decks = [];
  localStorage.clear();
  vi.useFakeTimers();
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
  act(() => { decks[0].dispatchEvent(new Event("ended")); });
  // Far longer than the whole fast retry budget (~36 s).
  await act(() => vi.advanceTimersByTimeAsync(120000));
  return hook;
}

describe("radio outage longer than the fast retry budget", () => {
  it("resumes without a gesture once the stream is back", async () => {
    const { result } = await outage();
    expect(result.current.status).not.toBe("off");
    decks[0].play.mockImplementation(streamUp);
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(result.current.status).toBe("playing");
  });
  it("retries promptly when the tab becomes visible again", async () => {
    const { result } = await outage();
    decks[0].play.mockImplementation(streamUp);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(result.current.status).toBe("playing");
  });
  it("does not resume after the listener pressed stop", async () => {
    const { result } = await outage();
    act(() => result.current.pause());
    const calls = decks[0].play.mock.calls.length;
    decks[0].play.mockImplementation(streamUp);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { window.dispatchEvent(new Event("online")); });
    await act(() => vi.advanceTimersByTimeAsync(120000));
    expect(decks[0].play.mock.calls.length).toBe(calls);
    expect(result.current.status).toBe("paused");
  });
});
