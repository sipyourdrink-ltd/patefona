import { execFileSync } from "node:child_process";
import { test, expect } from "./fixtures";

test("Radio supplies the dial, standby card, report and TV-layout rail without requesting the video grid", async ({ page }) => {
  let program = "watched";
  const videoRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/data/schedule/")) videoRequests.push(request.url());
  });
  await page.route("**/nowplaying.json", (route) => route.fulfill({
    json: { title: "Radio recording", p: program, t: Math.floor(Date.now() / 1000) },
  }));
  await page.clock.install();
  await page.goto("/?channel=radio#tv");
  await expect(page.locator(".tv-rail__program")).toHaveText("Songs Under Surveillance");
  await expect(page.locator(".tv-rail__now")).toHaveText("Radio recording");
  await expect(page.locator(".tv-rail__next")).toHaveCount(0);
  await page.getByRole("button", { name: "Exit", exact: true }).click();
  await expect(page.locator("#onair-program")).toHaveText("Songs Under Surveillance");
  await expect(page.locator(".dial__mark--now i")).toHaveText("Songs Under Surveillance");
  await expect(page.locator("#screenCard")).toContainText("Songs Under Surveillance");
  await expect(page.locator(".next")).toHaveCount(0);
  await page.locator(".report-trigger").click();
  const report = new URL((await page.locator(".report-pop a").first().getAttribute("href"))!);
  expect(report.searchParams.get("body")).toContain("Programme: watched");
  await page.keyboard.press("Escape");
  program = "";
  await page.clock.fastForward(16_000);
  await expect(page.locator("#onair-program")).toHaveText("Radio");
  await expect(page.locator(".dial__mark--now i")).toHaveText("Radio");
  expect(videoRequests).toEqual([]);
});

test("Radio and EMPTY-V 1948 restore independent mute and level settings in two tabs", async ({ page }) => {
  await page.goto("/air?channel=radio");
  await page.evaluate(() => {
    localStorage.setItem("patefona:volume:radio", "60");
    localStorage.setItem("patefona:volume:tv1948", "40");
  });
  await page.reload();
  const tv = await page.context().newPage();
  try {
    await tv.route("**/tv/now.json", (route) => route.fulfill({ json: { title: "1948 film" } }));
    await tv.goto("/air?channel=tv1948&lang=en");
    const radioMute = page.locator(".vol-readout");
    const tvMute = tv.locator(".vol-readout");
    await expect(radioMute).toHaveText("60%");
    await expect(tvMute).toHaveText("40%");
    await radioMute.click();
    await expect(radioMute).toHaveAttribute("aria-pressed", "true");
    await expect(tvMute).toHaveText("40%");
    await tvMute.click();
    await expect(tvMute).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(radioMute).toHaveAttribute("aria-pressed", "true");
    await radioMute.click();
    await expect(radioMute).toHaveText("60%");
    await expect(tvMute).toHaveAttribute("aria-pressed", "true");
    await tvMute.click();
    await expect(tvMute).toHaveText("40%");
  } finally { await tv.close(); }
});

for (const skin of ["tr1948", "ap1926"]) {
  test(`dial pointer clears the live Radio label in the ${skin} skin`, async ({ page }) => {
    for (const theme of ["light", "dark"]) {
      await page.goto(`/air?channel=radio&lang=ru&variant=atelier&skin=${skin}&theme=${theme}`);
      const dial = page.locator(".dial");
      const label = dial.locator(".dial__mark--now");
      await expect(label.locator("b")).not.toHaveText("");
      await page.evaluate(() => document.fonts.ready);
      for (const width of [1440, 900, 769, 390]) {
        await page.setViewportSize({ width, height: 1080 });
        if (width === 390) {
          await expect(dial).toBeHidden();
          continue;
        }
        await expect(dial).toBeVisible();
        const gap = await dial.evaluate((element) => {
          const pointer = element.querySelector<HTMLElement>(".dial__ptr")!;
          const mark = element.querySelector(".dial__mark--now")!;
          return { left: pointer.style.left, clear: pointer.getBoundingClientRect().top - mark.getBoundingClientRect().bottom };
        });
        expect(gap.left).toBe("10%");
        expect(gap.clear).toBeGreaterThanOrEqual(1);
        const visible = await label.screenshot({ animations: "disabled" });
        const withoutPointer = await label.screenshot({ animations: "disabled", style: ".dial__ptr {visibility:hidden!important}" });
        expect(visible.equals(withoutPointer)).toBe(true);
      }
    }
  });
}

test("native fullscreen and TV-layout exit keep the same playing HLS element and sound level", async ({ page }) => {
  // Generate a short, local HLS input so the test exercises the real decoder and Hls.js.
  const segment = execFileSync("ffmpeg", [
    "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=10",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "24",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-threads", "1",
    "-g", "10", "-c:a", "aac", "-f", "mpegts", "pipe:1",
  ], { maxBuffer: 8 * 1024 * 1024 });
  const headers = { "access-control-allow-origin": "*" };
  await page.route("**/tv/live.m3u8", (route) => route.fulfill({
    contentType: "application/vnd.apple.mpegurl", headers,
    body: "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:24\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:24,\nparity.ts\n#EXT-X-ENDLIST\n",
  }));
  await page.route("**/tv/parity.ts", (route) => route.fulfill({ contentType: "video/mp2t", headers, body: segment }));
  await page.addInitScript(() => localStorage.setItem("patefona:volume:tv1948", "40"));
  await page.goto("/air?channel=tv1948");
  await expect(page.getByRole("button", { name: "Fullscreen" })).toHaveCount(0);
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  const video = page.locator(".hls-video");
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0.1);
  const original = await video.elementHandle();
  const before = await video.evaluate((node: HTMLVideoElement) => ({ source: node.currentSrc, time: node.currentTime }));
  await page.getByRole("button", { name: "TV mode", exact: true }).click();
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe("set__tube");
  expect(await video.evaluate((node: HTMLVideoElement) => [getComputedStyle(node).objectFit, node.controls, node.volume])).toEqual(["contain", false, 0.4]);
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.getByRole("button", { name: "Exit", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Exit", exact: true }).click();
  await expect(page.locator(".onair--card")).toBeVisible();
  expect(await video.evaluate((node, old) => node === old, original)).toBe(true);
  expect(await video.evaluate((node: HTMLVideoElement) => [node.currentSrc, node.paused, node.volume])).toEqual([before.source, false, 0.4]);
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(before.time);
});
