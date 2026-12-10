import { expect, test } from "./fixtures";

test("one radio session stays controllable while browsing without OS media keys", async ({ page }, info) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "mediaSession", { value: undefined }));
  let starts = 0;
  page.on("request", req => { if (/\/radio(?:-warm)?\.mp3/.test(req.url())) starts++; });
  await page.goto("/air?channel=radio&lang=en");
  const card = page.locator(".onair--card");
  const bar = page.getByRole("region", { name: "Receiver controls" });
  await card.getByRole("button", { name: "Tune in" }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  const initial = starts;
  expect(initial).toBeGreaterThan(0);
  await expect(bar).toHaveCount(0);
  await page.locator('nav a[href="/shelf"]').click();
  await expect(bar).toContainText("Pictures at an Exhibition");
  await expect(card).toBeHidden();
  await expect(page.locator(".shelf__item").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("radio-shelf.png") });
  await page.mouse.wheel(0, 650);
  await expect.poll(() => bar.evaluate(node => node.getBoundingClientRect().top)).toBe(0);
  expect(starts).toBe(initial);
  await bar.getByRole("button", { name: "Pause broadcast" }).press("Space");
  await expect(page.locator(".set")).toHaveAttribute("data-status", "paused");
  await expect(bar).toContainText("Broadcast paused");
  await expect(bar).not.toContainText("Pictures at an Exhibition");
  await page.locator('nav a[href="/find"]').click();
  expect(starts).toBe(initial);
  await bar.getByRole("button", { name: "Resume" }).click();
  await expect(bar).toContainText("Pictures at an Exhibition");
  await bar.getByRole("link").click();
  await expect(page).toHaveURL(/\/air$/);
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await expect(bar).toHaveCount(0);
  await card.getByRole("radio", { name: "EMPTY-V: 1948" }).click();
  await page.locator('nav a[href="/shelf"]').click();
  await expect(bar).toHaveCount(0);
  await page.locator('nav a[href="/air"]').click();
  await card.getByRole("radio", { name: "Radio", exact: true }).click();
  await page.locator('nav a[href="/shelf"]').click();
  await expect(bar).toHaveCount(0);
});

test("a delayed takeover cannot label the outgoing deck with the incoming track", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "AudioContext", { value: undefined, configurable: true });
    Object.defineProperty(window, "webkitAudioContext", { value: undefined, configurable: true });
  });
  await page.route("**/nowplaying-kids.json", r => r.fulfill({ json: { title: "Standby recording" } }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/radio-kids-warm.mp3*", async route => { await gate; await route.fallback(); });
  await page.goto("/air?channel=radio&lang=en");
  const card = page.locator(".onair--card");
  await card.getByRole("button", { name: "Tune in" }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  const requested = page.waitForRequest("**/radio-kids-warm.mp3*");
  await card.getByRole("radio", { name: "Music Box 0+" }).click();
  await requested;
  const bar = page.locator(".listening-bar");
  try {
    await expect(card).toContainText("Standby recording");
    await page.locator('nav a[href="/find"]').click();
    await expect(bar).toContainText("Connecting");
    await expect(bar).not.toContainText("Standby recording");
    await bar.getByRole("button", { name: "Cancel connection" }).click();
  } finally {
    release();
  }
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(bar).toContainText("Broadcast paused");
  await expect(page.locator(".set")).toHaveAttribute("data-status", "paused");
});

test.describe("touch receiver", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  test("Russian touch controls stay in reach for Kids with long metadata", async ({ page }, info) => {
    await page.route("**/nowplaying-kids.json", r => r.fulfill({ json: { title: "Колыбельная " + "а".repeat(300) } }));
    await page.goto("/air?lang=ru&channel=kids&theme=dark");
    const shelf = page.locator('nav a[href="/shelf"]');
    await shelf.tap();
    const bar = page.locator(".listening-bar");
    await expect(bar).toHaveCount(0);
    await page.locator('nav a[href="/air"]').tap();
    await page.locator(".onair--card").getByRole("button", { name: "Включить эфир" }).tap();
    await shelf.tap();
    await expect(bar).toContainText("Колыбельная");
    await expect(bar).toContainText("Music Box 0+");
    await expect(page.locator(".shelf__item").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("kids-mobile.png") });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 720 });
      const fits = await bar.evaluate(el => document.documentElement.scrollWidth <= innerWidth
        && [...el.querySelectorAll("a,button")].every(c => {
          const r = c.getBoundingClientRect();
          return r.height >= 48 && r.width >= 48 && r.right <= innerWidth && r.left >= 0;
        }));
      expect(fits, String(width)).toBe(true);
    }
    await bar.getByRole("button", { name: "Поставить на паузу" }).tap();
    await expect(bar).toContainText("Эфир на паузе");
    await bar.getByRole("button", { name: "Продолжить" }).tap();
    await expect(bar).toContainText("Колыбельная");
  });
});

test("an unavailable stream can be retried from the same page", async ({ page }) => {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement && this.src.includes("/radio")) {
        HTMLMediaElement.prototype.play = play;
        return Promise.reject(new DOMException("Unavailable", "NotAllowedError"));
      }
      return play.call(this);
    };
  });
  await page.goto("/air?channel=radio&lang=en");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "off");
  await page.locator('nav a[href="/find"]').click();
  const bar = page.locator(".listening-bar");
  await expect(bar).toContainText("The radio stream is offline right now");
  await bar.getByRole("button", { name: "Retry connection" }).click();
  await expect(bar).toContainText("Pictures at an Exhibition");
  await expect(page).toHaveURL(/\/find$/);
});
