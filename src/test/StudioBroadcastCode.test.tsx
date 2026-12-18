import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StudioBroadcastCode } from "../components/StudioBroadcastCode";
import * as broadcast from "../lib/broadcastCode";

const now = Date.parse("2026-12-18T20:00:10Z");
const metadata = { t: now / 1000 - 10, d: 120, k: "music", p: "jazz", ref: "g123", title: "An archive recording", h: "a".repeat(64) };
let finish!: () => void;
let audio: broadcast.BroadcastCodeAudio;
let encode: ReturnType<typeof vi.spyOn>;
let fetcher: ReturnType<typeof vi.fn>;
let microphone: ReturnType<typeof vi.fn>;
let originalUrl: string;

beforeEach(() => {
  originalUrl = location.href;
  history.replaceState(null, "", "/studio");
  vi.spyOn(Date, "now").mockReturnValue(now);
  microphone = vi.fn();
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: microphone }, configurable: true });
  const ended = new Promise<void>((resolve) => { finish = resolve; });
  audio = { ready: Promise.resolve(), sampleRate: 48_000, play: vi.fn(() => ended), stop: vi.fn() };
  vi.spyOn(broadcast, "openBroadcastCodeAudio").mockReturnValue(audio);
  encode = vi.spyOn(broadcast, "encodeBroadcastCode").mockResolvedValue(new Float32Array([0, 0.01, 0]));
  fetcher = vi.fn(async () => Response.json(metadata));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  history.replaceState(null, "", originalUrl);
  Reflect.deleteProperty(navigator, "mediaDevices");
});

function open(lang: "ru" | "en" = "en") {
  const rendered = render(<StudioBroadcastCode lang={lang} />);
  const drawer = screen.getByRole("button", { name: lang === "en" ? /Broadcast code by sound/ : /Код эфира звуком/ });
  fireEvent.click(drawer);
  return { ...rendered, drawer };
}

it("does no fetching, encoding, audio or microphone work until the explicit playback click", () => {
  open();
  expect(fetcher).not.toHaveBeenCalled();
  expect(encode).not.toHaveBeenCalled();
  expect(broadcast.openBroadcastCodeAudio).not.toHaveBeenCalled();
  expect(microphone).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: /Open receiver/ })).toHaveAttribute("href", broadcast.BROADCAST_CODE_RECEIVER);
});

it("emits exactly the displayed snapshot once, then gets fresh metadata for a second click", async () => {
  open();
  const play = screen.getByRole("button", { name: "Play radio code" });
  fireEvent.click(play); fireEvent.click(play);
  await waitFor(() => expect(audio.play).toHaveBeenCalledOnce());
  const snapshot = broadcast.broadcastCodeFromMetadata(metadata);
  expect(encode).toHaveBeenCalledWith(snapshot.payload, 48_000);
  expect(screen.getByLabelText("Transmitted code")).toHaveTextContent(snapshot.payload);
  expect(screen.getByText(metadata.title)).toBeVisible();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: "no-store", credentials: "omit", redirect: "error" });
  expect(play).toBeDisabled();
  expect(microphone).not.toHaveBeenCalled();
  await act(async () => { finish(); });
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(screen.getByRole("status")).toHaveTextContent("Sent.");
  fetcher.mockResolvedValue(Response.json({ ...metadata, ref: "g456", title: "Another recording" }));
  fireEvent.click(play);
  await screen.findByText("Another recording");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText("Transmitted code")).toHaveTextContent(":g456:");
});

it("rejects invalid metadata without encoding or playing and keeps the Russian controls usable", async () => {
  fetcher.mockResolvedValue(Response.json({ ...metadata, scope: "kids" }));
  open("ru");
  fireEvent.click(screen.getByRole("button", { name: "Проиграть код радио" }));
  await screen.findByText(/Не удалось передать текущий код/);
  expect(encode).not.toHaveBeenCalled();
  expect(audio.play).not.toHaveBeenCalled();
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(microphone).not.toHaveBeenCalled();
});

it.each(["stop", "close", "hide", "navigate", "unmount"])("cancels a pending codec after %s without a late sound", async (action) => {
  let ready!: (samples: Float32Array) => void;
  encode.mockReturnValue(new Promise<Float32Array>((resolve) => { ready = resolve; }));
  const view = open();
  fireEvent.click(screen.getByRole("button", { name: "Play radio code" }));
  await waitFor(() => expect(encode).toHaveBeenCalledOnce());
  if (action === "stop") fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  if (action === "close") fireEvent.click(view.drawer);
  if (action === "hide") {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
  }
  if (action === "navigate") history.replaceState(null, "", "/shelf");
  if (action === "unmount") view.unmount();
  await act(async () => { ready(new Float32Array([0, 0.01, 0])); });
  expect(audio.play).not.toHaveBeenCalled();
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
});

it("aborts a pending request on close and ignores its late response", async () => {
  let respond!: (response: Response) => void;
  fetcher.mockReturnValue(new Promise<Response>((resolve) => { respond = resolve; }));
  const { drawer } = open();
  fireEvent.click(screen.getByRole("button", { name: "Play radio code" }));
  fireEvent.click(drawer);
  await act(async () => { respond(Response.json(metadata)); });
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  expect(encode).not.toHaveBeenCalled();
  expect(audio.play).not.toHaveBeenCalled();
  expect(audio.stop).toHaveBeenCalledOnce();
});

it("times out a suspended audio context and never sends when it resumes late", async () => {
  vi.useFakeTimers();
  let resume!: () => void;
  audio.ready = new Promise<void>((resolve) => { resume = resolve; });
  open();
  fireEvent.click(screen.getByRole("button", { name: "Play radio code" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
  expect(screen.getByRole("status")).toHaveTextContent("Could not send");
  expect(audio.stop).toHaveBeenCalledOnce();
  await act(async () => { resume(); });
  expect(encode).not.toHaveBeenCalled();
  expect(audio.play).not.toHaveBeenCalled();
});

it("does not transmit an item that expired during codec loading", async () => {
  let ready!: (samples: Float32Array) => void;
  encode.mockReturnValue(new Promise<Float32Array>((resolve) => { ready = resolve; }));
  open();
  fireEvent.click(screen.getByRole("button", { name: "Play radio code" }));
  await waitFor(() => expect(encode).toHaveBeenCalledOnce());
  vi.spyOn(Date, "now").mockReturnValue((metadata.t + metadata.d) * 1000);
  await act(async () => { ready(new Float32Array([0, 0.01, 0])); });
  expect(screen.getByRole("status")).toHaveTextContent("Could not send");
  expect(audio.play).not.toHaveBeenCalled();
});

it("stops an active sound when the document is hidden", async () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Play radio code" }));
  await waitFor(() => expect(audio.play).toHaveBeenCalledOnce());
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(screen.getByRole("status")).toHaveTextContent("Stopped.");
  await act(async () => { finish(); });
  expect(screen.getByRole("status")).toHaveTextContent("Stopped.");
});
