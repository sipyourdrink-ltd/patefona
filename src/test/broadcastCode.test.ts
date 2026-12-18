import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BROADCAST_CODE_MAX_SECONDS, broadcastCodeFromMetadata, encodeBroadcastCode, openBroadcastCodeAudio,
} from "../lib/broadcastCode";

const at = Date.parse("2026-12-18T20:00:10Z") / 1000;
// This is the actual app/radio/playout.py producer shape: no scope field.
const metadata = { t: at - 10, d: 120, k: "music", p: "jazz", ref: "g123", title: "An archive recording", h: "a".repeat(64) };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("broadcast code metadata", () => {
  it("keeps the programme, recording, region and fractional start in one bounded ASCII snapshot", () => {
    const result = broadcastCodeFromMetadata({ ...metadata, t: metadata.t + 0.125 }, at);
    expect(result.payload).toMatch(/^PF1:radio:jazz:g123:[a-z0-9]+$/);
    expect(parseInt(result.payload.split(":").at(-1)!, 36)).toBe(1_797_624_000_125);
    expect(result.title).toBe(metadata.title);
    expect(result.endsAt).toBe(metadata.t + 120.125);
    expect(new TextEncoder().encode(result.payload)).toHaveLength(result.payload.length);
    expect(broadcastCodeFromMetadata({ ...metadata, scope: "world" }, at).payload).toContain("PF1:world:");
    expect(broadcastCodeFromMetadata({ ...metadata, scope: "eu" }, at).payload).toContain("PF1:eu:");
  });

  it.each([
    null, [], {}, { ...metadata, scope: "kids" }, { ...metadata, scope: null }, { ...metadata, scope: "" }, { ...metadata, title: "" },
    { ...metadata, t: at - 200 }, { ...metadata, t: at + 10 }, { ...metadata, t: NaN },
    { ...metadata, d: 0 }, { ...metadata, d: Infinity }, { ...metadata, d: 90_000 },
    { ...metadata, ref: "synthetic:sweeper" }, { ...metadata, ref: "bad\ncode" },
    { ...metadata, p: "не-ascii" }, { ...metadata, p: "a".repeat(24), ref: "b".repeat(40) },
  ])("rejects missing, expired, malformed or oversized identity %#", (value) => {
    expect(() => broadcastCodeFromMetadata(value, at)).toThrow();
  });
});

describe("actual ggwave codec", () => {
  it.each([48_000, 44_100])("round-trips the emitted bytes through a default receiver at %i Hz", async (sampleRate) => {
    const payload = broadcastCodeFromMetadata(metadata, at).payload;
    const samples = await encodeBroadcastCode(payload, sampleRate);
    expect(samples.length).toBeGreaterThan(sampleRate / 2);
    expect(samples.length / sampleRate).toBeLessThanOrEqual(BROADCAST_CODE_MAX_SECONDS);
    expect(samples.some((sample) => Math.abs(sample) > 0.01)).toBe(true);

    const { default: factory } = await import("ggwave");
    const receiver = await factory();
    receiver.disableLog();
    const parameters = receiver.getDefaultParameters();
    parameters.sampleRateInp = sampleRate;
    const instance = receiver.init(parameters);
    expect(instance).toBeGreaterThanOrEqual(0);
    try {
      const decoded = receiver.decode(instance, new Int8Array(samples.buffer, samples.byteOffset, samples.byteLength));
      expect(new TextDecoder().decode(decoded)).toBe(payload);
    } finally { receiver.free(instance); }
  });

  it("rejects oversized or non-protocol payloads before calling the encoder", async () => {
    await expect(encodeBroadcastCode("https://example.com", 48_000)).rejects.toThrow("Invalid radio code");
    await expect(encodeBroadcastCode("PF1:world:" + "a".repeat(24) + ":" + "b".repeat(40) + ":123", 48_000)).rejects.toThrow();
    await expect(encodeBroadcastCode(broadcastCodeFromMetadata(metadata, at).payload, 192_000)).rejects.toThrow("Unsupported sample rate");
  });
});

it("closes the local audio graph on completion and tolerates repeated stop", async () => {
  const source = { buffer: null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null };
  const context = {
    state: "running", sampleRate: 48_000, destination: {}, resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined), createBufferSource: () => source,
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  vi.stubGlobal("AudioContext", vi.fn(function () { return context; }));
  const audio = openBroadcastCodeAudio();
  await audio.ready;
  const ended = audio.play(new Float32Array([0, 0.01, 0]));
  expect(source.start).toHaveBeenCalledOnce();
  source.onended?.();
  await ended;
  audio.stop();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
  expect(() => audio.play(new Float32Array([0]))).toThrow();
});
