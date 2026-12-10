export type Scope = "eu" | "world" | "kids";
export type Flavor = "warm" | "clean";
export const SNAPSHOT_LIFETIME = 90;
export type Sample = { received: number; asOf: number; data: unknown };
type State = "loading" | "missing" | "undated" | "mismatch" | "future" | "expired" | "stale" | "declared" | "ambiguous" | "otherMounts" | "listed" | "noTitle";
export type Reading = { state: State; title?: string; start?: number; end?: number; program?: string; hash?: string };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function snapshotTime(headers: Headers, received: number) {
  const date = Date.parse(headers.get("date") || "") / 1000;
  const age = Number(headers.get("age"));
  return Math.min(received, Number.isFinite(date) ? date : received,
    Number.isFinite(age) && age >= 0 ? received - age : received);
}

export function playoutReading(sample: Sample | null, scope: Scope, now: number): Reading {
  if (!sample) return { state: "loading" };
  const data = object(sample.data);
  // Each explicit public URL selects its channel. Older producer payloads omit scope.
  if (data.scope != null && data.scope !== scope) return { state: "mismatch" };
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const hash = typeof data.h === "string" && /^[a-f\d]{10,64}$/i.test(data.h) ? data.h.slice(0, 10) : undefined;
  const { t: start, d: duration } = data;
  if (!title) return { state: "missing" };
  if (typeof start !== "number" || typeof duration !== "number" || start <= 0 || duration <= 0
      || !Number.isFinite(start + duration) || start + duration > 8.64e12) return { state: "undated", title, hash };
  const end = start + duration;
  const program = typeof data.p === "string" ? data.p : undefined;
  const state = now < start ? "future" : now >= end ? "expired" : now - sample.asOf >= SNAPSHOT_LIFETIME ? "stale" : "declared";
  return { state, title, start, end, program, hash };
}

export function mountPath(scope: Scope, flavor: Flavor) {
  return "/radio-" + scope + (flavor === "warm" ? "-warm" : "") + ".mp3";
}

function pathOf(source: unknown) {
  const listenurl = object(source).listenurl;
  if (typeof listenurl !== "string" || !/^(?:https?:\/\/|\/)/i.test(listenurl)) return "";
  try {
    const url = new URL(listenurl, "https://patefona.com");
    return /^https?:$/.test(url.protocol) ? url.pathname : "";
  } catch { return ""; }
}

export function distributionReading(sample: Sample | null, path: string, now: number): Reading {
  if (!sample) return { state: "loading" };
  const sources = object(object(sample.data).icestats).source;
  const list = Array.isArray(sources) ? sources : sources ? [sources] : [];
  const matches = list.filter((source) => pathOf(source) === path);
  if (matches.length > 1) return { state: "ambiguous" };
  if (!matches.length) return { state: list.some(pathOf) ? "otherMounts" : "missing" };
  const raw = object(matches[0]).title;
  const title = typeof raw === "string" ? raw.trim() : undefined;
  const state = now - sample.asOf >= SNAPSHOT_LIFETIME ? "stale" : title ? "listed" : "noTitle";
  return { state, title };
}
