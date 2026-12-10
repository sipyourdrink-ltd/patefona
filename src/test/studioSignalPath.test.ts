import { describe, expect, it } from "vitest";
import { distributionReading, mountPath, playoutReading, snapshotTime, type Sample } from "../lib/studioSignalPath";

const now = 1_798_000_000;
const item = { title: "String quartet", t: now - 15, d: 60, p: "shelf", h: "abcdef0123456789" };
const sample = (data: unknown, asOf = now): Sample => ({ received: now, asOf, data });
const sources = (source: unknown) => sample({ icestats: { source } });

describe("public signal path observations", () => {
  it("uses the declared slot interval and only the validated hash prefix", () => {
    expect(playoutReading(sample(item), "eu", now)).toMatchObject({ state: "declared", hash: "abcdef0123" });
    expect(playoutReading(sample(item), "eu", item.t - 1).state).toBe("future");
    expect(playoutReading(sample(item), "eu", item.t + item.d).state).toBe("expired");
    expect(playoutReading(sample({ ...item, h: "/private/route" }), "eu", now).hash).toBeUndefined();
  });
  it("keeps an explicit channel conflict separate from no title and unknown timing", () => {
    expect(playoutReading(sample({ ...item, scope: "world" }), "kids", now)).toEqual({ state: "mismatch" });
    expect(playoutReading(sample({ title: "Untimed title" }), "world", now)).toMatchObject({ state: "undated", title: "Untimed title" });
    expect(playoutReading(sample({ ...item, d: Infinity }), "world", now).state).toBe("undated");
    expect(playoutReading(sample(null), "kids", now).state).toBe("missing");
    expect(playoutReading(sample(item, now - 90), "eu", now).state).toBe("stale");
  });
  it("keeps all six mount paths separate and rejects aliases, duplicates, other channels and suffix matches", () => {
    const all = (["eu", "world", "kids"] as const).flatMap((scope) => (["warm", "clean"] as const).map((flavor) => {
      const path = mountPath(scope, flavor);
      return { listenurl: "https://patefona.com" + path, title: path };
    }));
    for (const s of all) expect(distributionReading(sources(all), s.title, now)).toMatchObject({ state: "listed", title: s.title });
    const path = "/radio-world-warm.mp3";
    const exact = { listenurl: path, title: "World" };
    expect(distributionReading(sources(exact), path, now).state).toBe("listed");
    expect(distributionReading(sources([exact, exact]), path, now)).toEqual({ state: "ambiguous" });
    for (const listenurl of ["/radio-warm.mp3", "/radio-world.mp3", "/radio-kids-warm.mp3", "/archive" + path]) {
      expect(distributionReading(sources({ listenurl, title: "Wrong" }), path, now)).toEqual({ state: "otherMounts" });
    }
    expect(distributionReading(sources([]), path, now).state).toBe("missing");
    expect(distributionReading(sources({ listenurl: path }), path, now).state).toBe("noTitle");
  });
  it("uses cached response age conservatively and never treats stream_start as an ICY title timestamp", () => {
    const date = new Date((now - 5) * 1000).toUTCString();
    expect(snapshotTime(new Headers({ date, age: "125" }), now)).toBe(now - 125);
    expect(snapshotTime(new Headers({ date: "invalid", age: "-1" }), now)).toBe(now);
    const data = { icestats: { source: { listenurl: "/radio-eu.mp3", title: "Quartet", stream_start: "1999" } } };
    expect(distributionReading(sample(data), "/radio-eu.mp3", now).state).toBe("listed");
    expect(distributionReading(sample(data, now - 90), "/radio-eu.mp3", now).state).toBe("stale");
  });
});
