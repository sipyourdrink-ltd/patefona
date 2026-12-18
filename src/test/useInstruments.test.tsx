import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { useOscillograph } from "../lib/useInstruments";

let frames: Map<number, FrameRequestCallback>;
let resize: ResizeObserverCallback;
let observed: ResizeObserver;
let observe: Mock<ResizeObserver["observe"]>;
let disconnect: Mock<ResizeObserver["disconnect"]>;

beforeEach(() => {
  frames = new Map();
  let sequence = 0;
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
    frames.set(++sequence, callback);
    return sequence;
  }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
  observe = vi.fn<ResizeObserver["observe"]>();
  disconnect = vi.fn<ResizeObserver["disconnect"]>();
  vi.stubGlobal("ResizeObserver", class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) { resize = callback; observed = this; }
    observe = observe;
    disconnect = disconnect;
    unobserve = vi.fn();
  });
  vi.stubGlobal("devicePixelRatio", 2);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function frame(time: number) {
  act(() => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback(time));
  });
}

function scope(width = 320, height = 78, withAnalyser = true) {
  const size = { width, height };
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 78;
  Object.defineProperties(canvas, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  });
  const context = {
    setTransform: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    fillStyle: "", strokeStyle: "", lineWidth: 0,
  };
  const getContext = vi.fn(() => context as unknown as CanvasRenderingContext2D);
  Object.defineProperty(canvas, "getContext", { value: getContext });
  const read = vi.fn((samples: Uint8Array) => samples.set([0, 64, 128, 255]));
  const analyserRef = { current: withAnalyser ? { fftSize: 4, getByteTimeDomainData: read } as unknown as AnalyserNode : null };
  return { canvas, size, context, getContext, read, analyserRef, canvasRef: { current: canvas } };
}

it("renders a HiDPI backing store with the original waveform and stroke in CSS pixels", () => {
  const s = scope();
  renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));

  expect(observe).toHaveBeenCalledWith(s.canvas);
  expect([s.canvas.width, s.canvas.height]).toEqual([640, 156]);
  expect(s.context.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
  expect(s.context.fillRect).toHaveBeenLastCalledWith(0, 0, 320, 78);
  expect(s.context.lineWidth).toBe(1.5);
  expect(s.context.moveTo).toHaveBeenLastCalledWith(0, 0);
  expect(s.context.lineTo).toHaveBeenLastCalledWith(320, 78);
  expect(s.read).toHaveBeenCalledOnce();
});

it("follows a cabinet resize without replacing its canvas or analyser", () => {
  const s = scope();
  renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));
  Object.assign(s.size, { width: 480, height: 44 });
  act(() => resize([], observed));
  frame(200);

  expect([s.canvas.width, s.canvas.height]).toEqual([960, 88]);
  expect(s.context.fillRect).toHaveBeenLastCalledWith(0, 0, 480, 44);
  expect(s.context.lineTo).toHaveBeenLastCalledWith(480, 44);
  expect(s.getContext).toHaveBeenCalledOnce();
  expect(s.read).toHaveBeenCalledTimes(2);
});

it("caps density and notices display-density changes without a CSS resize", () => {
  vi.stubGlobal("devicePixelRatio", 4);
  const s = scope(301, 79);
  renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));
  expect([s.canvas.width, s.canvas.height]).toEqual([903, 237]);

  vi.stubGlobal("devicePixelRatio", 1.25);
  frame(200);
  expect([s.canvas.width, s.canvas.height]).toEqual([376, 99]);
  expect(s.context.setTransform).toHaveBeenLastCalledWith(376 / 301, 0, 0, 99 / 79, 0, 0);
  expect(s.context.lineTo).toHaveBeenLastCalledWith(301, 79);

  vi.stubGlobal("devicePixelRatio", 0);
  frame(240);
  expect([s.canvas.width, s.canvas.height]).toEqual([301, 79]);
});

it("waits for a visible nonzero canvas and skips hidden-document reads", () => {
  const s = scope(0, 0);
  renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));
  expect([s.canvas.width, s.canvas.height]).toEqual([320, 78]);
  expect(s.context.stroke).not.toHaveBeenCalled();
  expect(s.read).not.toHaveBeenCalled();

  Object.assign(s.size, { width: 200, height: 44 });
  act(() => resize([], observed));
  frame(200);
  expect([s.canvas.width, s.canvas.height]).toEqual([400, 88]);
  expect(s.read).toHaveBeenCalledOnce();

  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  frame(240);
  expect(s.read).toHaveBeenCalledOnce();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  frame(280);
  expect(s.read).toHaveBeenCalledTimes(2);

  Object.assign(s.size, { width: 0, height: 0 });
  act(() => resize([], observed));
  frame(320);
  expect([s.canvas.width, s.canvas.height]).toEqual([400, 88]);
  expect(s.read).toHaveBeenCalledTimes(2);
});

it("does no work while inactive and releases observers and frames when disabled", () => {
  const s = scope();
  const hook = renderHook(({ active }) => useOscillograph(s.analyserRef, s.canvasRef, active), {
    initialProps: { active: false },
  });
  expect(s.getContext).not.toHaveBeenCalled();
  expect(observe).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);

  hook.rerender({ active: true });
  expect(frames.size).toBe(1);
  expect(s.read).toHaveBeenCalledOnce();
  hook.rerender({ active: false });
  expect(disconnect).toHaveBeenCalledOnce();
  expect(cancelAnimationFrame).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});

it("cancels its last frame and observer on unmount", () => {
  const s = scope();
  const hook = renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));
  frame(200);
  const pending = [...frames.keys()][0];
  hook.unmount();
  expect(cancelAnimationFrame).toHaveBeenCalledWith(pending);
  expect(disconnect).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});

it("uses a removable window-resize fallback when ResizeObserver is unavailable", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const s = scope();
  const hook = renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));
  const listener = add.mock.calls.find(([event]) => String(event) === "resize")?.[1];
  expect(listener).toBeTypeOf("function");
  Object.assign(s.size, { width: 250, height: 48 });
  act(() => window.dispatchEvent(new Event("resize")));
  frame(200);
  expect([s.canvas.width, s.canvas.height]).toEqual([500, 96]);
  hook.unmount();
  expect(remove).toHaveBeenCalledWith("resize", listener);
  expect(frames.size).toBe(0);
});

it("keeps the native-player center line and the reduced-motion cadence", () => {
  vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
  const s = scope(320, 78, false);
  renderHook(() => useOscillograph(s.analyserRef, s.canvasRef));
  expect(s.context.moveTo).toHaveBeenLastCalledWith(0, 39);
  expect(s.context.lineTo).toHaveBeenLastCalledWith(320, 39);
  expect(s.context.stroke).toHaveBeenCalledOnce();
  frame(240);
  expect(s.context.stroke).toHaveBeenCalledOnce();
  frame(320);
  expect(s.context.stroke).toHaveBeenCalledTimes(2);
});
