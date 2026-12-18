import { act, cleanup, renderHook } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRadio } from "../lib/useRadio";
import { useSleepTimer } from "../lib/useSleepTimer";

let audio: HTMLAudioElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-18T20:00:00Z"));
  localStorage.clear();
  vi.stubGlobal("AudioContext", undefined);
  vi.stubGlobal("webkitAudioContext", undefined);
  vi.stubGlobal("Audio", vi.fn(function () {
    audio = document.createElement("audio");
    let paused = true;
    Object.defineProperties(audio, {
      paused: { get: () => paused }, ended: { get: () => false },
      readyState: { get: () => audio.HAVE_FUTURE_DATA },
      currentTime: { get: () => Date.now() / 1000 },
    });
    audio.play = vi.fn(async () => { paused = false; audio.dispatchEvent(new Event("playing")); });
    audio.pause = vi.fn(() => { paused = true; });
    audio.load = vi.fn();
    return audio;
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function useReceiver() {
  const radio = useRadio("radio");
  const timer = useSleepTimer(radio.pause);
  useEffect(() => { radio.setSleepDeadline(timer.deadline); }, [radio.setSleepDeadline, timer.deadline]);
  return { radio, timer };
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("fades a native volume route without changing saved volume, mute, stream, or playback intent", async () => {
  const { result } = renderHook(useReceiver);
  expect(result.current.radio.sleepMode).toBe("fade");
  act(() => result.current.radio.setVolume(0.6));
  await act(() => result.current.radio.play());
  const source = audio.currentSrc || audio.src;
  act(() => result.current.timer.start(15));
  await advance(14.5 * 60_000);
  expect(audio.volume).toBeGreaterThan(0.01);
  expect(audio.volume).toBeLessThan(0.03);
  expect(result.current.radio.volume).toBe(0.6);
  expect(result.current.radio.muted).toBe(false);
  expect(localStorage.getItem("patefona:volume:radio")).toBe("60");
  expect(audio.currentSrc || audio.src).toBe(source);
  expect(audio.play).toHaveBeenCalledOnce();

  act(() => result.current.radio.setVolume(0.3));
  const attenuated = audio.volume;
  act(() => result.current.timer.cancel());
  expect(audio.volume).toBe(attenuated);
  await advance(1_000);
  expect(audio.volume).toBeGreaterThan(0.1);
  expect(audio.volume).toBeLessThan(0.2);
  await advance(1_000);
  expect(audio.volume).toBeCloseTo(0.3);
  expect(result.current.radio.volume).toBe(0.3);
  expect(localStorage.getItem("patefona:volume:radio")).toBe("30");
  expect(audio.paused).toBe(false);
  expect(audio.play).toHaveBeenCalledOnce();
});

it("smoothly restores native output when extended and ignores the replaced deadline", async () => {
  const { result } = renderHook(useReceiver);
  await act(() => result.current.radio.play());
  act(() => result.current.timer.start(15));
  await advance(14.5 * 60_000);
  const faded = audio.volume;
  act(() => result.current.timer.start(30));
  expect(audio.volume).toBe(faded);
  await advance(2_000);
  expect(audio.volume).toBeCloseTo(0.8);
  await advance(30_000);
  expect(result.current.radio.status).toBe("playing");
  expect(result.current.timer.running).toBe(true);
});

it("keeps mute independent, pauses at the final deadline, and never restarts after expiry", async () => {
  const { result } = renderHook(useReceiver);
  await act(() => result.current.radio.play());
  act(() => { result.current.timer.start(15); result.current.radio.setMuted(true); });
  await advance(14.5 * 60_000);
  expect(audio.muted).toBe(true);
  expect(audio.volume).toBe(0);
  act(() => result.current.radio.setMuted(false));
  expect(audio.volume).toBeLessThan(0.04);
  await advance(30_000);
  expect(result.current.radio.status).toBe("paused");
  expect(audio.paused).toBe(true);
  expect(result.current.timer.deadline).toBeNull();
  expect(result.current.radio.volume).toBe(0.8);
  await advance(3_000);
  act(() => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("online")); });
  expect(audio.play).toHaveBeenCalledOnce();
  expect(localStorage.getItem("patefona:volume:radio")).toBe("80");
});

it("offers pause-only on hardware-volume devices and never writes their volume", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const volume = vi.spyOn(HTMLMediaElement.prototype, "volume", "set").mockImplementation(() => {
    throw new DOMException("Hardware-controlled volume");
  });
  const { result } = renderHook(useReceiver);
  expect(result.current.radio.sleepMode).toBe("pause");
  await act(() => result.current.radio.play());
  act(() => result.current.timer.start(15));
  await advance(15 * 60_000);
  expect(result.current.radio.status).toBe("paused");
  expect(volume).not.toHaveBeenCalled();
  expect(audio.play).toHaveBeenCalledOnce();
});

it("starting or cancelling a timer never creates an audio context or starts an idle receiver", async () => {
  const { result, unmount } = renderHook(useReceiver);
  act(() => result.current.timer.start(15));
  await advance(14.5 * 60_000);
  act(() => result.current.timer.cancel());
  await advance(2_000);
  expect(audio.play).not.toHaveBeenCalled();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
