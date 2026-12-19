import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { App } from "../App";
import { useRadio } from "../lib/useRadio";
import { reloadPage } from "../components/reloadPage";

vi.mock("../components/reloadPage", () => ({ reloadPage: vi.fn() }));

// A tab that kept playing across a deploy still runs the old bundle; opening a
// lazy view whose hashed chunk was pruned rejects the dynamic import.
vi.mock("../views/AboutView", () => ({
  get AboutView(): never {
    throw Object.assign(new TypeError("Failed to fetch dynamically imported module: /assets/AboutView-old.js"), { name: "ChunkLoadError" });
  },
}));

vi.mock("../views/AirView", () => ({
  AirView: () => {
    const radio = useRadio("radio");
    return <section data-testid="broadcast"><button onClick={() => void radio.play()}>Play</button><span data-testid="status">{radio.status}</span></section>;
  },
}));

let audio: HTMLAudioElement;
const reload = vi.mocked(reloadPage);
let session: { playbackState: string };
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); reload.mockClear();
  window.history.replaceState({}, "", "/air?lang=en");
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent() { return true; },
  })) as typeof window.matchMedia;
  session = { playbackState: "none" };
  Object.defineProperty(navigator, "mediaSession", { configurable: true, value: session });
  vi.stubGlobal("AudioContext", undefined);
  vi.stubGlobal("webkitAudioContext", undefined);
  vi.stubGlobal("Audio", vi.fn(function () {
    audio = document.createElement("audio");
    let paused = true;
    Object.defineProperties(audio, {
      paused: { get: () => paused }, ended: { get: () => false },
      readyState: { get: () => audio.HAVE_FUTURE_DATA }, currentTime: { get: () => Date.now() / 1000 },
    });
    audio.play = vi.fn(async () => { paused = false; audio.dispatchEvent(new Event("playing")); });
    audio.pause = vi.fn(() => { paused = true; });
    audio.load = vi.fn();
    return audio;
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.addEventListener("error", swallow);
});
const swallow = (event: ErrorEvent) => event.preventDefault();
afterEach(() => { window.removeEventListener("error", swallow); cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(path: string) {
  act(() => { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate")); });
}

describe("lazy view chunk failure", () => {
  it("keeps the radio playing and offers a reload when a lazy chunk is gone", async () => {
    render(<BrowserRouter><App /></BrowserRouter>);
    await act(async () => { screen.getByRole("button", { name: "Play" }).click(); });
    expect(screen.getByTestId("status")).toHaveTextContent("playing");
    session.playbackState = "playing";
    const pause = audio.pause as ReturnType<typeof vi.fn>;
    pause.mockClear();

    open("/about?lang=en");
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    expect(screen.getByTestId("broadcast")).toBeInTheDocument();
    expect(screen.getByTestId("status")).toHaveTextContent("playing");
    expect(pause).not.toHaveBeenCalled();
    expect(audio.paused).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    act(() => screen.getByRole("button", { name: "Reload" }).click());
    expect(reload).toHaveBeenCalledOnce();
  });

  it("auto-reloads once when nothing is playing, never in a loop", async () => {
    render(<BrowserRouter><App /></BrowserRouter>);
    open("/about?lang=en");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(reload).toHaveBeenCalledOnce();
    cleanup();
    render(<BrowserRouter><App /></BrowserRouter>);
    open("/about?lang=en");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(reload).toHaveBeenCalledOnce();
  });
});
