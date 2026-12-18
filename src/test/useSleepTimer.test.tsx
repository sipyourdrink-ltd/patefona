import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSleepTimer } from "../lib/useSleepTimer";
import { SleepTimer } from "../components/SleepTimer";
import type { Lang } from "../lib/usePreferences";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-18T20:00:00Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("starts idle and pauses exactly once at the selected deadline", () => {
  const pause = vi.fn();
  const { result } = renderHook(() => useSleepTimer(pause));
  expect(result.current.running).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  act(() => result.current.start(15));
  act(() => vi.advanceTimersByTime(14 * 60_000 + 59_999));
  expect(pause).not.toHaveBeenCalled();
  expect(result.current.remainingMinutes).toBe(1);
  act(() => vi.advanceTimersByTime(1));
  expect(pause).toHaveBeenCalledTimes(1);
  expect(result.current.minutes).toBe(0);
  expect(result.current.running).toBe(false);
  act(() => vi.advanceTimersByTime(60 * 60_000));
  expect(pause).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels and replaces the deadline without stopping playback early", () => {
  const pause = vi.fn();
  const { result } = renderHook(() => useSleepTimer(pause));
  act(() => result.current.start(15));
  act(() => vi.advanceTimersByTime(10 * 60_000));
  act(() => result.current.start(30));
  act(() => vi.advanceTimersByTime(20 * 60_000));
  expect(result.current.remainingMinutes).toBe(10);
  expect(pause).not.toHaveBeenCalled();
  act(() => result.current.cancel());
  act(() => vi.advanceTimersByTime(60 * 60_000));
  expect(pause).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["focus", "pageshow", "visibilitychange"])("honours an elapsed deadline on %s after browser suspension", event => {
  const pause = vi.fn();
  const { result } = renderHook(() => useSleepTimer(pause));
  act(() => result.current.start(15));
  // Move wall time without running timers, as a suspended tab can do.
  vi.setSystemTime(new Date("2026-12-18T20:30:00Z"));
  act(() => {
    (event === "visibilitychange" ? document : window).dispatchEvent(new Event(event));
    window.dispatchEvent(new Event("focus"));
  });
  expect(pause).toHaveBeenCalledTimes(1);
  expect(result.current.running).toBe(false);
});

it("uses the current receiver callback without extending a running timer", () => {
  const first = vi.fn(), current = vi.fn();
  const { result, rerender } = renderHook(({ pause }) => useSleepTimer(pause), { initialProps: { pause: first } });
  act(() => result.current.start(15));
  act(() => vi.advanceTimersByTime(10 * 60_000));
  rerender({ pause: current });
  act(() => vi.advanceTimersByTime(5 * 60_000));
  expect(first).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledTimes(1);
});

it("clears timers and listeners when radio is left or the app unmounts", () => {
  const pause = vi.fn();
  const { result, rerender, unmount } = renderHook(({ enabled }) => useSleepTimer(pause, enabled), { initialProps: { enabled: true } });
  act(() => result.current.start(15));
  rerender({ enabled: false });
  act(() => { result.current.start(30); vi.advanceTimersByTime(60 * 60_000); });
  expect(pause).not.toHaveBeenCalled();
  expect(result.current.minutes).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  rerender({ enabled: true });
  act(() => result.current.start(15));
  unmount();
  vi.setSystemTime(new Date("2026-12-19T20:30:00Z"));
  window.dispatchEvent(new Event("focus"));
  expect(pause).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not accept arbitrary, negative or non-finite durations", () => {
  const { result } = renderHook(() => useSleepTimer(vi.fn()));
  act(() => { for (const duration of [-1, 0, 14, 15.5, Infinity, NaN]) result.current.start(duration); });
  expect(result.current.running).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each<Lang>(["en", "ru", "zh-Hans", "hi"])("offers a labelled keyboard control in %s", lang => {
  const pause = vi.fn();
  function Control() { return <SleepTimer timer={useSleepTimer(pause)} lang={lang} />; }
  render(<Control />);
  const select = screen.getByRole("combobox");
  expect(select).toHaveAccessibleName();
  expect(select).toHaveAccessibleDescription();
  fireEvent.change(select, { target: { value: "15" } });
  expect(select).toHaveValue("15");
  act(() => vi.advanceTimersByTime(15 * 60_000));
  expect(select).toHaveValue("0");
  expect(pause).toHaveBeenCalledTimes(1);
});
