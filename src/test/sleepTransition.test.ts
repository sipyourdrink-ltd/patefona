import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SleepTransitionGraph, sleepEnvelopeAt } from "../lib/sleepTransition";

const instant = Date.parse("2026-12-18T20:00:00Z");
function parameter(value = 0) {
  return {
    value, cancelAndHoldAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
  };
}
function context() {
  const listeners = new EventTarget();
  return {
    currentTime: 12.5, state: "running", sampleRate: 48_000,
    addEventListener: listeners.addEventListener.bind(listeners),
    removeEventListener: listeners.removeEventListener.bind(listeners),
    dispatchEvent: listeners.dispatchEvent.bind(listeners),
    createBiquadFilter: () => ({ type: "lowpass", frequency: parameter(), Q: parameter(), gain: parameter(), connect: vi.fn(), disconnect: vi.fn() }),
    createGain: () => ({ gain: parameter(1), connect: vi.fn(), disconnect: vi.fn() }),
  };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(instant); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("sleep audio scheduling", () => {
  it("is neutral until selected, then schedules EQ and the whole fade on the audio clock", () => {
    const ctx = context();
    const graph = new SleepTransitionGraph(ctx as unknown as BaseAudioContext);
    expect(graph.presence.gain.value).toBe(0);
    expect(graph.shelf.gain.value).toBe(0);
    expect(graph.output.gain.value).toBe(1);
    expect(graph.output.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    graph.setDeadline(instant + 15 * 60_000);
    expect(graph.presence.frequency.value).toBe(3000);
    expect(graph.shelf.frequency.value).toBe(7000);
    expect(graph.presence.gain.setValueAtTime).toHaveBeenCalledWith(0, 612.5);
    expect(graph.presence.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(-1.6, 912.5);
    expect(graph.shelf.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(-1.8, 912.5);
    expect(graph.output.gain.setValueAtTime).toHaveBeenCalledWith(1, 852.5);
    expect(graph.output.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.001, 912.25);
    expect(graph.output.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 912.5);
    // These ramps survive main-thread timer throttling without per-frame JavaScript work.
    expect(vi.getTimerCount()).toBe(0);
    graph.dispose();
  });

  it("holds the current audio value and restores neutral processing over two seconds on cancel", () => {
    const ctx = context();
    const graph = new SleepTransitionGraph(ctx as unknown as BaseAudioContext, instant + 15 * 60_000);
    ctx.currentTime = 882.5;
    vi.setSystemTime(instant + 14.5 * 60_000);
    vi.clearAllMocks();
    graph.setDeadline(null);
    for (const param of [graph.presence.gain, graph.shelf.gain, graph.output.gain]) {
      expect(param.cancelAndHoldAtTime).toHaveBeenCalledWith(882.5);
      expect(param.setValueAtTime).not.toHaveBeenCalled();
    }
    expect(graph.output.gain.linearRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(1, 884.5);
    expect(graph.presence.gain.linearRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(0, 884.5);
    expect(graph.shelf.gain.linearRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(0, 884.5);
    expect(graph.output.gain.exponentialRampToValueAtTime).not.toHaveBeenCalled();
    graph.dispose();
  });

  it("replaces an old deadline without an immediate gain jump or an old stop event", () => {
    const ctx = context();
    const graph = new SleepTransitionGraph(ctx as unknown as BaseAudioContext, instant + 15 * 60_000);
    ctx.currentTime = 882.5;
    vi.setSystemTime(instant + 14.5 * 60_000);
    vi.clearAllMocks();
    graph.setDeadline(Date.now() + 30 * 60_000);
    expect(graph.output.gain.cancelAndHoldAtTime).toHaveBeenCalledWith(882.5);
    expect(graph.output.gain.linearRampToValueAtTime).toHaveBeenNthCalledWith(1, 1, 884.5);
    expect(graph.output.gain.setValueAtTime).not.toHaveBeenCalledWith(1, 882.5);
    expect(graph.output.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 2682.5);
    graph.dispose();
  });

  it("resynchronizes an audio clock that was suspended while wall time advanced", () => {
    const ctx = context();
    const deadline = instant + 15 * 60_000;
    const graph = new SleepTransitionGraph(ctx as unknown as BaseAudioContext, deadline);
    vi.setSystemTime(deadline - 45_000);
    ctx.currentTime = 20;
    vi.clearAllMocks();
    ctx.dispatchEvent(new Event("statechange"));
    expect(graph.output.gain.cancelAndHoldAtTime).toHaveBeenCalledWith(20);
    const catchup = vi.mocked(graph.output.gain.linearRampToValueAtTime).mock.calls[0];
    expect(catchup[0]).toBeGreaterThan(0.15);
    expect(catchup[0]).toBeLessThan(0.2);
    expect(catchup[1]).toBeCloseTo(20.1);
    expect(graph.output.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 65);
    graph.dispose();
    vi.clearAllMocks();
    ctx.dispatchEvent(new Event("statechange"));
    expect(graph.output.gain.cancelAndHoldAtTime).not.toHaveBeenCalled();
  });

  it("starts a late-created graph attenuated and makes an elapsed deadline silent immediately", () => {
    const ctx = context();
    const graph = new SleepTransitionGraph(ctx as unknown as BaseAudioContext, instant + 30_000);
    const initial = vi.mocked(graph.output.gain.setValueAtTime).mock.calls[0];
    expect(initial[0]).toBeGreaterThan(0.02);
    expect(initial[0]).toBeLessThan(0.04);
    expect(initial[1]).toBe(12.5);
    vi.setSystemTime(instant + 40_000);
    vi.clearAllMocks();
    graph.refresh();
    expect(graph.output.gain.setValueAtTime).toHaveBeenCalledExactlyOnceWith(0, 12.5);
    expect(graph.output.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    graph.dispose();
  });

  it("preserves the current value on browsers without cancelAndHoldAtTime", () => {
    const ctx = context();
    const graph = new SleepTransitionGraph(ctx as unknown as BaseAudioContext, instant + 30_000);
    Object.defineProperty(graph.output.gain, "cancelAndHoldAtTime", { value: undefined });
    graph.output.gain.value = 0.04;
    vi.clearAllMocks();
    graph.setDeadline(null);
    expect(graph.output.gain.cancelScheduledValues).toHaveBeenCalledWith(12.5);
    expect(graph.output.gain.setValueAtTime).toHaveBeenCalledWith(0.04, 12.5);
    expect(graph.output.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 14.5);
    graph.dispose();
  });
});

it("keeps the gain bounded, strictly decreases through the last minute, and reaches exact zero", () => {
  const deadline = instant + 60_000;
  expect(sleepEnvelopeAt(null, instant)).toEqual({ softness: 0, gain: 1 });
  expect(sleepEnvelopeAt(deadline, instant).gain).toBe(1);
  let previous = 1;
  for (let ms = 100; ms <= 60_000; ms += 100) {
    const { gain, softness } = sleepEnvelopeAt(deadline, instant + ms);
    expect(gain).toBeLessThan(previous);
    expect(gain).toBeGreaterThanOrEqual(0);
    expect(softness).toBeGreaterThanOrEqual(0);
    expect(softness).toBeLessThanOrEqual(1);
    previous = gain;
  }
  expect(previous).toBe(0);
  expect(sleepEnvelopeAt(deadline, deadline + 10_000).gain).toBe(0);
});
