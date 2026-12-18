import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachLiveVhs } from "../lib/liveVhs";

let frames: Map<number, FrameRequestCallback>;
let sequence: number;
let intersect: IntersectionObserverCallback;
let disconnected: ReturnType<typeof vi.fn>;
let reduced: boolean;
let preference: MediaQueryList;
let now: number;
const disposers: (() => void)[] = [];

beforeEach(() => {
  frames = new Map(); sequence = 0; now = 0; reduced = false;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
  disconnected = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { intersect = callback; }
    observe() {} disconnect = disconnected;
  });
  preference = Object.assign(new EventTarget(), { get matches() { return reduced; } }) as MediaQueryList;
  Object.defineProperty(preference, "matches", { get: () => reduced });
  vi.spyOn(window, "matchMedia").mockReturnValue(preference);
});

afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture() {
  const video = document.createElement("video");
  const state = { readyState: 2, videoWidth: 1920, videoHeight: 1080, currentTime: 0, paused: false, ended: false };
  for (const key of Object.keys(state) as (keyof typeof state)[])
    Object.defineProperty(video, key, { get: () => state[key] });
  const context = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, NO_ERROR: 0,
    createProgram: vi.fn(() => ({})), createBuffer: vi.fn(() => ({})), createTexture: vi.fn(() => ({})), createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(), compileShader: vi.fn(), getShaderParameter: vi.fn(() => true), attachShader: vi.fn(),
    linkProgram: vi.fn(), getProgramParameter: vi.fn(() => true), useProgram: vi.fn(),
    bindBuffer: vi.fn(), bufferData: vi.fn(), getAttribLocation: vi.fn(() => 0), enableVertexAttribArray: vi.fn(), vertexAttribPointer: vi.fn(),
    activeTexture: vi.fn(), bindTexture: vi.fn(), texParameteri: vi.fn(), getUniformLocation: vi.fn((_, name: string) => name),
    uniform1i: vi.fn(), uniform1f: vi.fn(), uniform2f: vi.fn(), viewport: vi.fn(), texImage2D: vi.fn(), drawArrays: vi.fn(),
    isContextLost: vi.fn(() => false), getError: vi.fn(() => 0), deleteTexture: vi.fn(), deleteBuffer: vi.fn(), deleteProgram: vi.fn(), deleteShader: vi.fn(),
  };
  const canvas = document.createElement("canvas");
  const getContext = vi.fn(() => context);
  Object.defineProperty(canvas, "getContext", { value: getContext });
  const unavailable = vi.fn();
  const attach = () => {
    const dispose = attachLiveVhs(video, canvas, unavailable);
    disposers.push(dispose);
    return dispose;
  };
  return { video, state, context, canvas, getContext, unavailable, attach };
}

function tick(time: number) {
  now = time;
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach(callback => callback(time));
}

it("draws actual video pixels into a bounded, aspect-preserving canvas without media mutations", () => {
  const f = fixture(); f.attach();
  expect([f.canvas.width, f.canvas.height]).toEqual([853, 480]);
  expect(f.context.texImage2D.mock.calls[0].at(-1)).toBe(f.video);
  expect(f.canvas.hidden).toBe(false);
  expect(f.video.play).not.toHaveBeenCalled();
  expect(f.video.pause).not.toHaveBeenCalled();
  expect(f.video.load).not.toHaveBeenCalled();
  expect(f.video.getAttribute("src")).toBeNull();
  expect(f.unavailable).not.toHaveBeenCalled();
});

it("caps updates at 25 fps, avoids duplicate frames and cancels all work on disposal", () => {
  const f = fixture(); const dispose = f.attach();
  f.state.currentTime = 1; tick(20);
  expect(f.context.drawArrays).toHaveBeenCalledTimes(1);
  tick(40);
  expect(f.context.drawArrays).toHaveBeenCalledTimes(2);
  tick(80);
  expect(f.context.drawArrays).toHaveBeenCalledTimes(2);
  f.state.currentTime = 2; tick(120);
  expect(f.context.drawArrays).toHaveBeenCalledTimes(3);
  dispose();
  expect(f.canvas.hidden).toBe(true);
  expect(frames.size).toBe(0);
  expect(disconnected).toHaveBeenCalledOnce();
  expect(f.context.deleteTexture).toHaveBeenCalledOnce();
  expect(f.context.deleteProgram).toHaveBeenCalledOnce();
  f.video.dispatchEvent(new Event("playing"));
  tick(200);
  expect(f.context.drawArrays).toHaveBeenCalledTimes(3);
});

it("prefers decoded-frame callbacks and cancels them when paused", () => {
  const f = fixture();
  const request = vi.fn((callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; });
  const cancel = vi.fn((id: number) => frames.delete(id));
  Object.assign(f.video, { requestVideoFrameCallback: request, cancelVideoFrameCallback: cancel });
  f.attach();
  expect(request).toHaveBeenCalledOnce();
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  f.state.paused = true;
  f.video.dispatchEvent(new Event("pause"));
  expect(cancel).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});

it("stops offscreen, hidden-tab and native-fullscreen work, and resumes without touching playback", () => {
  const f = fixture(); f.attach();
  intersect([{ isIntersecting: false }] as IntersectionObserverEntry[], {} as IntersectionObserver);
  expect(f.canvas.hidden).toBe(true);
  expect(frames.size).toBe(0);
  intersect([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
  expect(f.canvas.hidden).toBe(false);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(frames.size).toBe(0);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(frames.size).toBe(1);
  f.video.dispatchEvent(new Event("webkitbeginfullscreen"));
  expect(f.canvas.hidden).toBe(true);
  expect(frames.size).toBe(0);
  f.video.dispatchEvent(new Event("webkitendfullscreen"));
  expect(f.canvas.hidden).toBe(false);
  expect(frames.size).toBe(1);
});

it("keeps chroma treatment but disables synthetic jitter/noise as reduced-motion changes", () => {
  const f = fixture(); reduced = true; f.attach();
  expect(f.context.uniform1f).toHaveBeenCalledWith("motion", 0);
  expect(f.context.uniform1f).toHaveBeenCalledWith("clock", 0);
  f.state.currentTime = 86403; tick(40);
  expect(f.context.drawArrays).toHaveBeenCalledTimes(2);
  reduced = false; preference.dispatchEvent(new Event("change"));
  expect(f.context.uniform1f).toHaveBeenLastCalledWith("motion", 1);
  expect(f.context.uniform1f).toHaveBeenCalledWith("clock", 3);
  expect(f.canvas.dataset.motion).toBe("on");
});

it("waits for a decoded frame and hides the previous image if the source empties", () => {
  const f = fixture(); f.state.readyState = 0; f.attach();
  expect(f.canvas.hidden).toBe(true);
  expect(frames.size).toBe(0);
  f.state.readyState = 2; f.video.dispatchEvent(new Event("loadeddata"));
  expect(f.canvas.hidden).toBe(false);
  f.state.readyState = 0; f.video.dispatchEvent(new Event("emptied"));
  expect(f.canvas.hidden).toBe(true);
  expect(frames.size).toBe(0);
});

it.each(["missing", "shader", "cors", "context", "draw"])("reveals native video and releases resources after %s failure", failure => {
  const f = fixture();
  if (failure === "missing") f.getContext.mockReturnValue(null as unknown as typeof f.context);
  if (failure === "shader") f.context.getShaderParameter.mockReturnValue(false);
  if (failure === "cors") f.context.texImage2D.mockImplementation(() => { throw new DOMException("Tainted source", "SecurityError"); });
  if (failure === "draw") f.context.getError.mockReturnValue(1285);
  f.attach();
  if (failure === "context") f.canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  expect(f.canvas.hidden).toBe(true);
  expect(frames.size).toBe(0);
  expect(f.unavailable).toHaveBeenCalledOnce();
  f.video.dispatchEvent(new Event("playing"));
  expect(frames.size).toBe(0);
});
