import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import { AboutView } from "../views/AboutView";
import { makePrefs, renderRoute } from "./helpers";

afterEach(cleanup);

it.each([
  ["ru", "radio"], ["ru", "kids"], ["en", "radio"], ["en", "kids"],
] as const)("links %s/%s listeners to the full receiver playlist", (lang, channel) => {
  const { container } = renderRoute(<AboutView initialTab="streams" prefs={makePrefs({ lang, channel })} />, "/streams");
  const link = container.querySelector<HTMLAnchorElement>('a[download="patefona-streams.m3u"]');
  expect(link?.href).toBe("https://patefona.com/patefona-streams.m3u");
});

it("includes both feeds of each radio service and both TV formats in the advertised M3U", () => {
  const config = readFileSync("app/deploy/nginx.conf", "utf8");
  const body = /location = \/patefona-streams\.m3u \{[^}]*return 200 "([^"]+)";/.exec(config)?.[1];
  const lines = body?.split("\\n").filter(Boolean) ?? [];
  expect(lines.shift()).toBe("#EXTM3U");
  const urls = lines.filter((_, index) => index % 2 === 1);
  expect(lines.filter((line) => line.startsWith("#EXTINF:"))).toHaveLength(urls.length);
  expect(urls).toEqual(expect.arrayContaining([
    ...["radio", "radio-world", "radio-kids"].flatMap((id) => [
      "https://patefona.com/" + id + ".mp3", "https://patefona.com/" + id + "-warm.mp3",
    ]),
    "https://tv.patefona.com/tv/audio.m3u8", "https://tv.patefona.com/tv/live.m3u8",
  ]));
});
