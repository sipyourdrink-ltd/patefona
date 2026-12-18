import type { GgWave } from "ggwave";

export const BROADCAST_CODE_MAX_BYTES = 64;
export const BROADCAST_CODE_MAX_SECONDS = 10;
export const BROADCAST_CODE_RECEIVER = "https://ggwave-js.ggerganov.com/";
const PAYLOAD = /^PF1:(radio|eu|world):[a-z][a-z0-9_]{0,23}:[A-Za-z0-9_-]{1,40}:[0-9a-z]+$/;

export interface BroadcastCode {
  payload: string;
  title: string;
  endsAt: number;
}

/** A public metadata snapshot, not an authenticated broadcast receipt. */
export function broadcastCodeFromMetadata(value: unknown, at = Date.now() / 1000): BroadcastCode {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Missing radio metadata");
  const item = value as Record<string, unknown>;
  const { scope, p, ref, t, d, title } = item;
  if ((scope !== undefined && scope !== "eu" && scope !== "world") || typeof p !== "string" || !/^[a-z][a-z0-9_]{0,23}$/.test(p)
    || typeof ref !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(ref)
    || typeof t !== "number" || !Number.isFinite(t) || t <= 0
    || typeof d !== "number" || !Number.isFinite(d) || d <= 0 || d > 86_400
    || !Number.isFinite(at) || t > at + 5 || t + d <= at
    || typeof title !== "string" || !title.trim() || title.length > 500) throw new Error("Invalid or expired radio metadata");
  const startMs = Math.round(t * 1000);
  if (!Number.isSafeInteger(startMs)) throw new Error("Invalid radio timestamp");
  // The playout producer omits scope. Preserve that unknown region instead of guessing EU/world.
  const payload = `PF1:${scope ?? "radio"}:${p}:${ref}:${startMs.toString(36)}`;
  if (payload.length > BROADCAST_CODE_MAX_BYTES) throw new Error("Radio code is too long");
  return { payload, title: title.trim(), endsAt: t + d };
}

let codec: Promise<GgWave> | undefined;
function loadCodec() {
  // Neither importing this helper nor opening its drawer downloads WebAssembly.
  codec ??= import("ggwave").then(({ default: factory }) => factory()).then((module) => {
    module.disableLog();
    return module;
  }).catch((error) => { codec = undefined; throw error; });
  return codec;
}

export async function encodeBroadcastCode(payload: string, sampleRate: number): Promise<Float32Array> {
  if (!PAYLOAD.test(payload) || payload.length > BROADCAST_CODE_MAX_BYTES) throw new Error("Invalid radio code");
  if (!Number.isFinite(sampleRate) || sampleRate < 8_000 || sampleRate > 96_000) throw new Error("Unsupported sample rate");
  const module = await loadCodec();
  const parameters = module.getDefaultParameters();
  parameters.operatingMode = module.GGWAVE_OPERATING_MODE_TX;
  parameters.sampleRateOut = sampleRate;
  const instance = module.init(parameters);
  if (instance < 0) throw new Error("Audio encoder unavailable");
  try {
    // Default variable framing, no DSS: interoperable with the official browser receiver.
    const waveform = module.encode(instance, payload, module.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST, 10);
    // The binding returns a view into shared WASM memory. Copy before free/another encode.
    const bytes = new Uint8Array(waveform.byteLength);
    bytes.set(new Uint8Array(waveform.buffer, waveform.byteOffset, waveform.byteLength));
    if (!bytes.length || bytes.length % 4) throw new Error("Invalid encoded sound");
    const samples = new Float32Array(bytes.buffer);
    if (samples.length / sampleRate > BROADCAST_CODE_MAX_SECONDS
      || !samples.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1)) throw new Error("Invalid encoded sound");
    return samples;
  } finally {
    module.free(instance);
  }
}

/** Create/resume under the user's click; play only after metadata and codec are ready. */
export function openBroadcastCodeAudio() {
  const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) throw new Error("Web Audio unavailable");
  const context = new Audio();
  let source: AudioBufferSourceNode | undefined;
  let closed = false;
  let complete: (() => void) | undefined;
  function stop() {
    if (closed) return;
    closed = true;
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* It may already have ended. */ }
      source.disconnect();
    }
    if (context.state !== "closed") void context.close().catch(() => {});
    complete?.();
  }
  let ready: Promise<void>;
  try {
    ready = context.resume().then(() => {
      if (closed || context.state !== "running") throw new Error("Audio unavailable");
    }, (error) => { stop(); throw error; });
  } catch (error) { stop(); throw error; }
  return {
    ready,
    sampleRate: context.sampleRate,
    play(samples: Float32Array) {
      if (closed || source || context.state !== "running") throw new Error("Audio unavailable");
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.getChannelData(0).set(samples);
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const ended = new Promise<void>((resolve) => { complete = resolve; });
      source.onended = stop;
      source.start();
      return ended;
    },
    stop,
  };
}

export type BroadcastCodeAudio = ReturnType<typeof openBroadcastCodeAudio>;
