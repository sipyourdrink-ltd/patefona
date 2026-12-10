import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { NowPlaying } from "../lib/useNowPlaying";
import type { Channel, Lang } from "../lib/usePreferences";
import type { AudioStatus } from "../lib/useRadio";
import { useRadioMediaSession } from "../lib/useRadioMediaSession";

interface Inputs {
  channel: Channel;
  lang: Lang;
  now: NowPlaying | null;
  status: AudioStatus;
  confirmedChannel?: "radio" | "kids" | null;
}
const first: Inputs = { channel: "radio", lang: "en", now: { title: "Side A", artist: "Quartet", programme: "Jazz on Bones" }, status: "idle" };
const actions = () => {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
  const session = {
    metadata: null as MediaMetadata | null,
    playbackState: "none" as MediaSessionPlaybackState,
    setActionHandler: vi.fn((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      if (handler) handlers.set(action, handler); else handlers.delete(action);
    }),
  };
  Object.defineProperty(navigator, "mediaSession", { configurable: true, value: session });
  vi.stubGlobal("MediaMetadata", class { constructor(data: MediaMetadataInit) { Object.assign(this, data); } });
  return { handlers, session };
};
function mount(initialProps = first) {
  const play = vi.fn(async () => {});
  const pause = vi.fn();
  const hook = renderHook(({ channel, lang, now, status, confirmedChannel }: Inputs) => {
    const deck = confirmedChannel === undefined ? (channel === "radio" || channel === "kids" ? channel : null) : confirmedChannel;
    return useRadioMediaSession(channel, lang, now, { status, confirmedChannel: deck, play, pause });
  }, { initialProps });
  return { ...hook, play, pause };
}
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "mediaSession");
  vi.unstubAllGlobals();
});

it("acquires the session on a radio gesture, updates real metadata and requires explicit resume", async () => {
  const { handlers, session } = actions();
  const { play, pause, rerender } = mount();
  expect(handlers.size).toBe(0);
  expect(session.metadata).toBeNull();
  rerender({ ...first, status: "playing" });
  expect([...handlers.keys()].sort()).toEqual(["pause", "play", "stop"]);
  expect(session.metadata).toMatchObject({ title: "Side A", artist: "Quartet", album: "Patefona · Radio · Jazz on Bones" });
  expect(session.metadata?.artwork.map(({ sizes }) => sizes)).toEqual(["192x192", "512x512"]);
  expect(session.playbackState).toBe("playing");
  act(() => handlers.get("pause")!({ action: "pause" }));
  expect(pause).toHaveBeenCalledOnce();
  rerender({ ...first, status: "paused", now: { title: "Side B" } });
  expect(play).not.toHaveBeenCalled();
  expect(session.playbackState).toBe("paused");
  expect(session.metadata?.title).toBe("Side B");
  await act(async () => handlers.get("play")!({ action: "play" }));
  expect(play).toHaveBeenCalledOnce();
  rerender({ ...first, status: "playing", now: null, lang: "ru" });
  expect(session.metadata).toMatchObject({ title: "Патефона · Radio", artist: "", album: "Патефона · Radio" });
});

it("stops a reconnecting stream, clears its actions and ignores delayed key presses after stop", () => {
  const { handlers, session } = actions();
  const { rerender, play, pause } = mount({ ...first, status: "playing" });
  const oldPlay = handlers.get("play")!;
  rerender({ ...first, status: "reconnecting" });
  expect(session.playbackState).toBe("none");
  act(() => {
    handlers.get("stop")!({ action: "stop" });
    oldPlay({ action: "play" });
  });
  rerender({ ...first, status: "paused" });
  expect(pause).toHaveBeenCalledOnce();
  expect(handlers.size).toBe(0);
  expect(session.metadata).toBeNull();
  expect(session.playbackState).toBe("none");
  act(() => oldPlay({ action: "play" }));
  expect(play).not.toHaveBeenCalled();
});

it("withholds new station metadata while the old native deck is audible and publishes on commit", () => {
  const { handlers, session } = actions();
  const { rerender } = mount({ ...first, status: "playing", confirmedChannel: "radio" });
  expect(session.metadata?.title).toBe("Side A");
  const next: Inputs = { ...first, channel: "kids", status: "playing", now: { title: "Evening song" } };
  rerender({ ...next, confirmedChannel: "radio" });
  expect(session.playbackState).toBe("playing");
  expect(session.metadata).toBeNull();
  expect([...handlers.keys()].sort()).toEqual(["pause", "play", "stop"]);
  rerender({ ...next, confirmedChannel: "kids" });
  expect(session.metadata?.title).toBe("Evening song");
});

it("cleans up on a channel change, a declined play and unmount without resuming the new station", () => {
  const { handlers, session } = actions();
  const { rerender, unmount, play } = mount({ ...first, status: "playing" });
  const radioPlay = handlers.get("play")!;
  const child = { ...first, channel: "kids", now: { title: "Evening song", programme: "Bedtime" } } as const;
  rerender({ ...child, status: "paused" });
  expect(handlers.size).toBe(0);
  expect(session.metadata).toBeNull();
  rerender({ ...child, status: "playing" });
  expect(session.metadata).toMatchObject({ title: "Evening song", album: "Patefona · Music Box 0+ · Bedtime" });
  act(() => radioPlay({ action: "play" }));
  expect(play).not.toHaveBeenCalled();
  rerender({ ...child, status: "off" });
  expect(handlers.size).toBe(0);
  expect(session.playbackState).toBe("none");
  rerender({ ...child, status: "playing" });
  unmount();
  expect(handlers.size).toBe(0);
  expect(session.metadata).toBeNull();
});

it.each(["tv", "tv1948"] as const)("leaves %s controls alone, including after navigation from radio", (channel) => {
  const { handlers, session } = actions();
  const foreign = new MediaMetadata({ title: "TV film" });
  const callback = vi.fn();
  session.metadata = foreign;
  handlers.set("play", callback);
  const { rerender, play, pause } = mount({ ...first, channel, status: "playing" });
  expect(handlers.get("play")).toBe(callback);
  expect(session.metadata).toBe(foreign);
  rerender({ ...first, status: "playing" });
  const radioPlay = handlers.get("play")!;
  rerender({ ...first, channel, status: "playing" });
  expect(handlers.size).toBe(0);
  expect(session.metadata).toBeNull();
  act(() => radioPlay({ action: "play" }));
  expect(play).not.toHaveBeenCalled();
  expect(pause).not.toHaveBeenCalled();
});

it("allows playback without Media Session and handles partially supported actions and metadata", () => {
  const none = mount({ ...first, status: "playing" });
  none.unmount();
  const { session } = actions();
  const original = session.setActionHandler.getMockImplementation()!;
  session.setActionHandler.mockImplementation((action, handler) => {
    if (action === "stop") throw new DOMException("Unavailable", "NotSupportedError");
    original(action, handler);
  });
  vi.stubGlobal("MediaMetadata", undefined);
  const { unmount, play } = mount({ ...first, status: "playing" });
  expect(session.playbackState).toBe("playing");
  expect(session.metadata).toBeNull();
  unmount();
  expect(session.setActionHandler).toHaveBeenCalledWith("pause", null);
  expect(session.setActionHandler).not.toHaveBeenCalledWith("stop", null);
  expect(play).not.toHaveBeenCalled();
});
