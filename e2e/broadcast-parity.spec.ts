import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";

const broadcastForm = "https://github.com/sipyourdrink-ltd/patefona/issues/new?template=broadcast.yml";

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
  await expect(page.locator(".tv-rail__next p")).toHaveCount(2);
  await page.getByRole("button", { name: "Exit", exact: true }).click();
  await expect(page.locator("#onair-program")).toHaveText("Songs Under Surveillance");
  await expect(page.locator(".dial__mark--now i")).toHaveText("Songs Under Surveillance");
  await expect(page.locator("#screenCard")).toContainText("Songs Under Surveillance");
  await expect(page.locator(".next__item")).toHaveCount(5);
  await page.locator(".report-trigger").click();
  await expect(page.getByRole("dialog").getByRole("link")).toHaveAttribute("href", broadcastForm);
  await page.keyboard.press("Escape");
  program = "";
  await page.clock.fastForward(16_000);
  await expect(page.locator("#onair-program")).toHaveText("Radio");
  await expect(page.locator(".dial__mark--now i")).not.toBeEmpty();
  expect(videoRequests).toEqual([]);
});

test("keyboard feedback opens the blank GitHub form without sending player context", async ({ page, context }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0) Firefox/130.0" });
  });
  // Intercept the new tab's first request. The fixture supplies a programme, track, reference, hash and time.
  await context.route("https://github.com/**", route => route.fulfill({ contentType: "text/plain", body: "Offline fixture" }));
  await page.goto("/air?lang=en&channel=radio");
  await expect(page.locator(".onair__music")).toContainText("Smoke test orchestra");
  await page.locator(".report-trigger").press("Enter");
  const report = page.getByRole("dialog");
  const link = report.getByRole("link");
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute("href", broadcastForm);
  await expect(report.getByRole("button", { name: "Close report form" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  const outgoing = context.waitForEvent("request", request => request.url().startsWith("https://github.com/"));
  await page.keyboard.press("Enter");
  const request = await outgoing;
  expect(request.url()).toBe(broadcastForm);
  expect(request.method()).toBe("GET");
  expect(request.postData()).toBeNull();
  expect(await request.headerValue("referer")).toBeNull();
});

for (const { lang, channel, closeLabel, action, warning } of [
  { lang: "ru", channel: "kids", closeLabel: "Закрыть форму сигнала", action: "Открыть форму на GitHub", warning: "Обращения на GitHub видны всем. Не указывайте названия, время и личные данные." },
  { lang: "en", channel: "radio", closeLabel: "Close report form", action: "Open GitHub form", warning: "GitHub issues are public. Leave out titles, times and personal details." },
]) {
  test(`report close is reachable at 390px for ${lang} ${channel}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/air?lang=${lang}&channel=${channel}`);
    const trigger = page.locator(".report-trigger");
    await trigger.click();

    const report = page.getByRole("dialog");
    const close = report.getByRole("button", { name: closeLabel, exact: true });
    const link = report.getByRole("link", { name: action, exact: true });
    await expect(report.getByText(warning, { exact: true })).toBeVisible();
    await expect(link).toHaveAccessibleDescription(warning);
    await expect(link).toHaveAttribute("href", broadcastForm);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(report).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    await expect(close.locator('svg[aria-hidden="true"][focusable="false"] path').first()).toBeVisible();
    await close.click();
    await expect(report).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

for (const { lang, channel, width, height, title, side } of [
  { lang: "ru", channel: "kids", width: 390, height: 844, title: "Offline example", side: "bottom" },
  { lang: "en", channel: "radio", width: 320, height: 640, title: "Offline example", side: "bottom" },
  { lang: "ru", channel: "kids", width: 390, height: 844, title: "Smoke test orchestra — Pictures at an Exhibition", side: "top" },
]) {
  test(`report link stays above the player for ${lang} ${channel} at ${width}px opening ${side}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.route(/\/nowplaying[^/]*\.json(?:\?.*)?$/, route => route.fulfill({
      json: { t: Math.floor(Date.now() / 1000), title, p: "jazz", ref: "offline" },
    }));
    await page.goto(`/air?lang=${lang}&channel=${channel}`);
    await expect(page.locator(".onair__music")).toHaveText(title);
    await page.evaluate(() => document.fonts.ready);
    const trigger = page.locator(".report-trigger");
    const report = page.getByRole("dialog");
    const link = report.getByRole("link");

    const checkPlacement = async (placement?: "top" | "bottom") => {
      await trigger.click();
      await expect(report).toHaveAttribute("data-side", placement ?? /^(top|bottom)$/);
      await expect(link).toHaveCount(1);
      await expect(link).toBeInViewport({ ratio: 1 });
      await expect.poll(() => link.evaluate(anchor => {
        const box = anchor.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit?.closest("a") === anchor;
      })).toBe(true);
      await page.keyboard.press("Escape");
      await expect(report).toHaveCount(0);
      await expect(trigger).toBeFocused();
    };

    // At the natural scroll position, fonts and the now-playing card can
    // change which way Radix opens. The link must work either way.
    await checkPlacement();
    if (side === "top") {
      // Keep the trigger above the mobile tabs with little room below it.
      const bottom = await trigger.evaluate(button => button.getBoundingClientRect().bottom);
      await page.setViewportSize({ width, height: Math.min(height, Math.ceil(bottom) + 80) });
      await checkPlacement("top");
      await page.setViewportSize({ width, height });
    }
    await trigger.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
    await checkPlacement("bottom");
  });
}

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
  // Synthetic 4:3 H.264 picture with a frame border and 440 Hz AAC audio.
  const segment = readFileSync(new URL("./media/fullscreen.mpegts", import.meta.url));
  const headers = { "access-control-allow-origin": "*" };
  await page.route("**/tv/live.m3u8", (route) => route.fulfill({
    contentType: "application/vnd.apple.mpegurl", headers,
    body: "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:16\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:16.064,\nparity.ts\n#EXT-X-ENDLIST\n",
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
