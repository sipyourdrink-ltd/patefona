import { readFileSync, writeFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import type { Page, TestInfo } from "@playwright/test";

test("radio schedule crosses the station day, with recording and programme in separate fields", async ({ page }, info) => {
  await page.clock.install({ time: new Date("2026-12-10T23:59:40Z") });
  await page.goto("/air?channel=radio&lang=en");
  const strip = page.locator(".next");
  await expect(strip.locator(".next__music")).toHaveText([
    "Jazz on Bones", "Songs Under Surveillance", "Keep Away", "Electric Sheep", "End of the Line",
  ]);
  await expect(strip.locator("[aria-current=time]")).toContainText("Jazz on Bones");
  await expect(strip).not.toContainText("Pictures at an Exhibition");
  await expect(page.locator(".set__track")).toContainText("Pictures at an Exhibition");
  const marks = page.locator(".dial__mark");
  await expect(marks).toHaveCount(5);
  expect(await marks.evaluateAll((nodes) => nodes.every((node, index) =>
    index === 0 || nodes[index - 1].getBoundingClientRect().right <= node.getBoundingClientRect().left))).toBe(true);
  await strip.screenshot({ path: info.outputPath("radio-schedule.png") });
  await page.clock.fastForward(50_000);
  await expect(strip.locator(".next__item").nth(0)).toContainText("Jazz on Bones");
  await expect(strip.locator(".next__item").nth(1)).toContainText("Songs Under Surveillance");
  await expect(strip.locator(".next__item").nth(1)).toContainText("Scheduled");
  await expect(strip.locator(".next__item").nth(2)).toContainText("Keep Away");
  await page.goto("/air?channel=tv1948&lang=en");
  await expect(strip.locator(".next__music")).toHaveText(["Sherlock Jr. (1924)"]);
  await expect(strip).toContainText("This channel publishes only the film on air.");
});

for (const zone of ["UTC", "Europe/Moscow", "Asia/Jerusalem"]) {
  test.describe(zone, () => {
    test.use({ timezoneId: zone });
    test("the same UTC instant selects the same programme across midnight", async ({ page }, info) => {
      await page.clock.install({ time: new Date("2026-12-11T23:59:45Z") });
      await page.clock.pauseAt(new Date("2026-12-11T23:59:50Z"));
      await page.goto("/studio?lang=en");
      const current = page.locator(".cw-chip[aria-current=time]");
      await expect(page.locator(".studio-wheel__tz")).toHaveText("UTC · 24 H");
      await expect(current).toContainText("22:00");
      await current.click();
      await expect(page.locator("#studioClockDetail .eyebrow")).toContainText("22:00–00:00 UTC");
      await page.clock.fastForward(9_999);
      await expect(current).toContainText("22:00");
      await page.clock.fastForward(1);
      await expect(current).toContainText("00:00");
      await expect(current).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#studioClockDetail .eyebrow")).toContainText("00:00–02:00 UTC");
      await page.clock.fastForward(2 * 60 * 60 * 1000);
      await expect(current).toContainText("02:00");
      await expect(page.locator("#studioClockDetail .eyebrow")).toContainText("02:00–04:00 UTC");
      if (zone === "UTC") await page.locator(".studio-wheel-grid").screenshot({ path: info.outputPath("studio-utc.png") });
    });
  });
}

test("homepage decorations respect Jerusalem lighting, preferences, language, and mobile layout", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date("2026-12-10T14:53:50Z") });
  await page.goto("/air?lang=en");
  const bank = page.locator(".hn-bank");
  await expect(bank.getByRole("img")).toHaveAccessibleName("6 of 8 lights");
  await expect(bank.locator(".hn-tube small")).toHaveText(["08", "07", "06", "05", "S", "04", "03", "02", "01"]);
  await page.clock.fastForward(30_000);
  await expect(bank.getByRole("img")).toHaveAccessibleName("7 of 8 lights");
  await expect(bank.locator(".hn-lit")).toHaveCount(8);
  await expect(page.locator(".hn-oil")).toBeHidden();
  await expect(page.locator(".hn-stamp")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await bank.screenshot({ path: info.outputPath("homepage-lamps-mobile.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: info.outputPath("homepage-hanukkah.png"), fullPage: true });
  await page.getByRole("button", { name: "Hide decorations" }).click();
  await expect(bank).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Show decorations" })).toBeVisible();
  await page.getByRole("button", { name: "Show decorations" }).click();
  await page.goto("/air?lang=ru&hn=preview&hn-lights=2");
  await expect(bank.getByRole("img")).toHaveAccessibleName("2 из 8 ламп");
  await bank.click();
  await expect(page).toHaveURL(/\/hanukkah\?lang=ru/);
  await expect(page.locator(".hn-garland.hn-decor")).toHaveCount(0);
  await page.clock.setSystemTime(new Date("2026-12-12T15:16:00Z"));
  await page.goto("/air?lang=en");
  await expect(page.locator(".hn-decor")).toHaveCount(0);
  await page.goto("/hanukkah?lang=en");
  await expect(page.locator(".hn-tubes").first()).toHaveAccessibleName("8 of 8 lights");
});

for (const sharedMaster of [true, false]) {
  const label = sharedMaster ? "a shared master" : "separate source manifests";
  test(`TV decodes Clean and AM on the same video with ${label}`, ({ page }, info) => checkTvTrackSwitch(page, info, sharedMaster));
}

async function checkTvTrackSwitch(page: Page, info: TestInfo, sharedMaster: boolean) {
  const clean = readFileSync(new URL("./media/fullscreen.mpegts", import.meta.url));
  // MPEG-TS/AAC mono, 16 kHz: ffmpeg -f lavfi -i sine=frequency=1320:sample_rate=16000:duration=16 -c:a aac -b:a 12k -f mpegts
  const alternate = readFileSync(new URL("./media/tv-am-tone.mpegts", import.meta.url));
  const headers = { "access-control-allow-origin": "*" };
  const media = (file: string) => ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:17", "#EXT-X-MEDIA-SEQUENCE:0", "#EXTINF:16.064,", file, "#EXT-X-ENDLIST", ""].join("\n");
  const master = [
    "#EXTM3U", "#EXT-X-VERSION:4",
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="paths",NAME="Clean",DEFAULT=YES,AUTOSELECT=YES,URI="clean.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="paths",NAME="AM 1926",DEFAULT=NO,AUTOSELECT=NO,URI="alternate.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=150000,CODECS="avc1.42c00d,mp4a.40.2",AUDIO="paths"', "picture.m3u8", "",
  ].join("\n");
  const requests: string[] = [];
  await page.route(/\/tv\/(?:am\/)?[^/]+\.(?:m3u8|ts)$/, async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    requests.push(name);
    if (name.endsWith(".ts")) {
      await route.fulfill({ contentType: "video/mp2t", headers, body: name === "alternate.ts" ? alternate : clean });
    } else {
      await route.fulfill({ contentType: "application/vnd.apple.mpegurl", headers, body: name === "master.m3u8" || sharedMaster && name === "live.m3u8" ? master : media(name === "alternate.m3u8" ? "alternate.ts" : "clean.ts") });
    }
  });
  // Read the receiver's actual Web Audio analyser, without introducing a second
  // media source or routing the test's measurement to the speakers.
  await page.addInitScript(() => {
    const source = AudioContext.prototype.createMediaElementSource;
    let bound = 0;
    AudioContext.prototype.createMediaElementSource = function (element) {
      const node = source.call(this, element);
      Object.assign(window, { receiverSourceCount: ++bound });
      return node;
    };
    const create = AudioContext.prototype.createAnalyser;
    AudioContext.prototype.createAnalyser = function () {
      const node = create.call(this);
      Object.assign(window, { receiverAnalyser: node });
      return node;
    };
  });
  const frequency = () => page.evaluate(() => {
    const node = (window as Window & { receiverAnalyser?: AnalyserNode }).receiverAnalyser;
    if (!node) return 0;
    const bins = new Float32Array(node.frequencyBinCount);
    node.getFloatFrequencyData(bins);
    let peak = 0;
    for (let i = 1; i < bins.length; i++) if (bins[i] > bins[peak]) peak = i;
    return peak * node.context.sampleRate / node.fftSize;
  });
  await page.goto("/air?channel=tv1948&lang=en");
  const set = page.locator(".set");
  const am = set.locator(".lamp__opts").getByRole("radio", { name: "AM 1926" });
  const cleanPath = set.locator(".lamp__opts").getByRole("radio", { name: "Clean" });
  const video = set.locator(".hls-video");
  const original = await video.elementHandle();
  await am.click();
  await expect(am).toHaveAttribute("aria-checked", "true");
  expect(requests).toEqual([]);
  await cleanPath.click();
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  await expect(set).toHaveAttribute("data-status", "playing");
  await expect.poll(frequency).toBeCloseTo(440, -2);
  const cleanHz = await frequency();
  const events = await video.evaluateHandle((node: HTMLVideoElement) => {
    const counts = { loadstart: 0, emptied: 0 };
    node.addEventListener("loadstart", () => { counts.loadstart++; });
    node.addEventListener("emptied", () => { counts.emptied++; });
    return counts;
  });
  if (sharedMaster) {
    await video.evaluate((node: HTMLVideoElement) => { node.currentTime = 6; });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(6);
  }
  const beforeSwitch = await video.evaluate((node: HTMLVideoElement) => node.currentTime);
  await set.locator(".bg__opts").getByRole("radio").nth(1).click();
  await expect(set).toHaveAttribute("data-bg", "my_room");
  if (sharedMaster) {
    await am.click();
    await cleanPath.click();
  }
  await am.click();
  await expect.poll(frequency).toBeCloseTo(1320, -2);
  const alternateHz = await frequency();
  const afterAm = await video.evaluate((node: HTMLVideoElement) => node.currentTime);
  if (sharedMaster) {
    expect(afterAm).toBeGreaterThanOrEqual(beforeSwitch - 0.25);
    expect(await events.jsonValue()).toEqual({ loadstart: 0, emptied: 0 });
  }
  await expect(set).toHaveAttribute("data-status", "playing");
  expect(requests).toContain("alternate.ts");
  expect(await video.evaluate((node, before) => node === before, original)).toBe(true);
  const level = await video.evaluate((node: HTMLVideoElement) => node.volume);
  await set.locator(".rack-flip").click();
  await expect(set).toHaveAttribute("data-status", "playing");
  await set.locator('[data-rear-lamp="clean"]').click();
  await expect.poll(frequency).toBeCloseTo(440, -2);
  expect(await video.evaluate((node: HTMLVideoElement) => node.volume)).toBe(level);
  const sources = await page.evaluate(() => (window as Window & { receiverSourceCount: number }).receiverSourceCount);
  expect(sources).toBe(1);
  const afterClean = await video.evaluate((node: HTMLVideoElement) => node.currentTime);
  if (sharedMaster) {
    expect(afterClean).toBeGreaterThanOrEqual(afterAm - 0.25);
    expect(await events.jsonValue()).toEqual({ loadstart: 0, emptied: 0 });
  }
  const signalEvidence = info.outputPath("decoded-tv-signal.json");
  writeFileSync(signalEvidence, JSON.stringify({ cleanHz, alternateHz, restoredHz: await frequency(), sources, requests, level, beforeSwitch, afterAm, afterClean, events: await events.jsonValue() }, null, 2));
  await info.attach("decoded-tv-signal", { path: signalEvidence, contentType: "application/json" });
}
