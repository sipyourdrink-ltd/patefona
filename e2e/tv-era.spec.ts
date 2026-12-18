import { readFileSync } from "node:fs";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./fixtures";

async function playFilm(page: Page) {
  const segment = readFileSync(new URL("./media/fullscreen.mpegts", import.meta.url));
  const headers = { "access-control-allow-origin": "*" };
  await page.route("**/tv/live.m3u8", route => route.fulfill({
    contentType: "application/vnd.apple.mpegurl", headers,
    body: "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:17\n#EXTINF:16.064,\nfilm.ts\n#EXT-X-ENDLIST\n",
  }));
  await page.route("**/tv/film.ts", route => route.fulfill({ contentType: "video/mp2t", headers, body: segment }));
  await page.goto("/air?channel=tv1948&lang=en&skin=plain");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  const video = page.locator("video.hls-video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.1);
  const original = await video.elementHandle();
  const start = await video.evaluate((v: HTMLVideoElement) => {
    for (const name of ["emptied", "loadstart", "pause"]) {
      v.addEventListener(name, () => { v.dataset.interruption = name; });
    }
    return { src: v.currentSrc, time: v.currentTime, volume: v.volume, muted: v.muted };
  });
  return async () => {
    const end = await video.evaluate((v: HTMLVideoElement, first) => ({
      same: v === first, src: v.currentSrc, paused: v.paused, volume: v.volume, muted: v.muted,
      interruption: v.dataset.interruption || null,
    }), original);
    expect(end).toEqual({ same: true, src: start.src, paused: false, volume: start.volume, muted: start.muted, interruption: null });
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(start.time);
  };
}

// Reading the video into a canvas would bypass CSS. Sample the browser's composited
// picture instead. The 4:3 film has a stationary yellow border on a blue field.
async function picture(tube: Locator, name: string, info: TestInfo) {
  const png = await tube.screenshot({ animations: "disabled" });
  await info.attach(name, { body: png, contentType: "image/png" });
  return tube.evaluate(async (_, encoded) => {
    const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
    const frame = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const { width, height } = frame;
    const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
    ctx.drawImage(frame, 0, 0);
    frame.close();
    // Stay clear of the bezel, corners and vertical letterboxing. Both horizontal
    // stripes must survive in every era, even when the picture box is widescreen.
    const pixels = ctx.getImageData(Math.floor(width * 0.35), 0, Math.floor(width * 0.3), height);
    const rows = Array.from({ length: height }, (_, y) => {
      let red = 0, green = 0, blue = 0;
      for (let x = 0; x < pixels.width; x++) {
        const i = (y * pixels.width + x) * 4;
        red += pixels.data[i]; green += pixels.data[i + 1]; blue += pixels.data[i + 2];
      }
      return { brightness: (red + green + blue) / (3 * pixels.width), warmth: (red - blue) / pixels.width };
    });
    const edge = Math.floor(height / 4);
    const brightest = (region: typeof rows) => region.reduce((a, b) => a.brightness > b.brightness ? a : b);
    // Fractional layout can leave a sliver of the page at either screenshot edge.
    return [brightest(rows.slice(4, edge)), brightest(rows.slice(-edge, -4))];
  }, png.toString("base64"));
}

test("TV eras change the decoded picture, retain the entire film and preserve playback", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const checkContinuity = await playFilm(page);
  const tube = page.locator(".set__tube");
  const era = page.getByRole("radiogroup", { name: "Player era" });
  const plain = await picture(tube, "plain", info);
  await era.getByRole("radio", { name: "TV-radiogram 1948" }).click();
  const silver = await picture(tube, "1948", info);
  expect(await tube.locator("video").evaluate(v => v.getAnimations().length)).toBe(0);
  await era.getByRole("radio", { name: "Control room 1926" }).click();
  const amber = await picture(tube, "1926", info);
  await checkContinuity();
  await info.attach("frame-colours", { body: JSON.stringify({ plain, silver, amber }), contentType: "application/json" });
  for (const i of [0, 1]) {
    for (const frame of [plain, silver, amber]) expect.soft(frame[i].brightness, "film border").toBeGreaterThan(65);
    expect.soft(plain[i].warmth, "original yellow border").toBeGreaterThan(110);
    expect.soft(silver[i].warmth, "silver kinescope").toBeLessThan(-5);
    expect.soft(amber[i].warmth, "warm nitrate print").toBeGreaterThan(20);
  }
  await expect(tube.locator("video")).toHaveCSS("object-fit", "contain");
  await era.getByRole("radio", { name: "Digital deck 1998" }).click();
  await expect(tube.locator("video")).toHaveCSS("filter", "none");
  await expect(tube.locator("video")).toHaveCSS("object-fit", "contain");
  await checkContinuity();
  await era.getByRole("radio", { name: "Plain player" }).click();
  await expect(tube.locator("video")).toHaveCSS("filter", "none");
  await checkContinuity();
});

// A fresh native select in each case gives type-ahead a single initial letter.
for (const { key, value, label } of [
  { key: "t", value: "tr1948", label: "TV-radiogram 1948" },
  { key: "c", value: "ap1926", label: "Control room 1926" },
]) {
  test(`TV keyboard selects ${label} and retains it through fullscreen`, async ({ page }) => {
    const checkContinuity = await playFilm(page);
    await page.getByRole("button", { name: "TV mode", exact: true }).click();
    const selector = page.locator(".tv-ctl").getByRole("combobox", { name: "Player era" });
    await expect(selector).toBeVisible();
    await expect(selector).toHaveValue("plain");
    await selector.focus();
    await selector.press(key);
    await expect(selector).toHaveValue(value);
    const video = page.locator(".hls-video");
    const cinema = await video.evaluate(async v => {
      await Promise.all(v.getAnimations().map(animation => animation.finished));
      return getComputedStyle(v).filter;
    });
    expect(cinema).not.toBe("none");
    await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
    await expect(page.locator(".set__tube:fullscreen")).toBeVisible();
    await expect(video).toHaveCSS("filter", cinema);
    await expect(video).toHaveCSS("object-fit", "contain");
    await page.evaluate(() => document.exitFullscreen());
    await page.getByRole("button", { name: "Exit", exact: true }).click();
    await expect(page.getByRole("radio", { name: label, exact: true })).toHaveAttribute("aria-checked", "true");
    await checkContinuity();
  });
}

test("TV mode at 390px keeps all controls accessible outside the picture in every era", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const checkContinuity = await playFilm(page);
  await page.getByRole("button", { name: "TV mode", exact: true }).click();
  const selector = page.locator(".tv-ctl select.tv-era");
  await expect(selector).toBeVisible();
  for (const skin of ["tr1948", "ap1926", "classic", "plain"]) {
    await selector.selectOption(skin);
    await expect(selector).toHaveValue(skin);
    await expect(page.locator(".tv-ctl > *")).toHaveCount(4);
    const layout = await page.locator(".tv-ctl").evaluate(panel => {
      const picture = document.querySelector(".set__tube")!.getBoundingClientRect();
      const screen = document.querySelector(".set__screen")!.getBoundingClientRect();
      const controls = Array.from(panel.children, el => el.getBoundingClientRect());
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        visible: picture.width > 200 && picture.height >= 200 && picture.left >= screen.left && picture.right <= screen.right + 1,
        usable: controls.every(c => c.left >= 0 && c.right <= innerWidth && c.top >= picture.bottom && c.height >= 44),
      };
    });
    expect(layout, skin).toEqual({ overflow: false, visible: true, usable: true });
    const contrast = await page.locator(".hls-fullscreen").evaluate(button => {
      // This control can be transparent over the dark TV panel even in light mode.
      const luminance = (rgb: string) => {
        const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map(n => Number(n) / 255)
          .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const { color, backgroundColor } = getComputedStyle(button);
      const panel = getComputedStyle(button.closest(".set__body")!).backgroundColor;
      const fg = luminance(color);
      const bg = luminance(backgroundColor === "rgba(0, 0, 0, 0)" ? panel : backgroundColor);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
    expect(contrast, `${skin} fullscreen label`).toBeGreaterThanOrEqual(4.5);
    if (skin === "ap1926") await info.attach("mobile-tv", {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
  }
  await checkContinuity();
});

test("YouTube eras change the surround without covering, filtering or replacing the frame", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { YT: { Player: class {
      constructor(private frame: HTMLIFrameElement, options: { events: { onReady(event: unknown): void } }) {
        queueMicrotask(() => options.events.onReady({ target: this }));
      }
      getIframe() { return this.frame; }
      playVideo() {} pauseVideo() {} setVolume() {} mute() {} unMute() {} seekTo() {} destroy() { this.frame.remove(); }
    } } });
  });
  let loads = 0;
  await page.route("https://www.youtube-nocookie.com/**", route => {
    if (route.request().isNavigationRequest()) loads++;
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><body style='background:#456'>Fixture</body>" });
  });
  await page.goto("/air?channel=tv&lang=en&video=cKfDDdFM7s0");
  await page.getByRole("button", { name: /Tune in|Resume|Play/i }).first().click();
  const frame = page.locator('iframe[src*="youtube-nocookie.com"]');
  await expect(frame.contentFrame().getByText("Fixture")).toBeVisible();
  const original = await frame.elementHandle();
  const surrounds = new Set<string>();
  for (const name of ["TV-radiogram 1948", "Control room 1926", "Digital deck 1998", "Plain player"]) {
    await page.getByRole("radio", { name }).click();
    await frame.scrollIntoViewIfNeeded();
    const result = await frame.evaluate((iframe, first) => {
      const tube = iframe.closest(".set__tube")!;
      const violations: string[] = [];
      for (let node: Element | null = iframe; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        for (const prop of ["transform", "filter", "backdrop-filter", "mask-image", "clip-path", "perspective"]) {
          if (style.getPropertyValue(prop) && style.getPropertyValue(prop) !== "none") violations.push(prop);
        }
      }
      const rect = iframe.getBoundingClientRect();
      return {
        same: iframe === first, violations, shadow: getComputedStyle(tube).boxShadow,
        effects: tube.querySelectorAll(".screen-fx, .ident-video, .hls-video, .tv-vhs-canvas").length,
        overlays: ["::before", "::after"].map(pseudo => getComputedStyle(tube, pseudo).content),
        reachable: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === iframe,
      };
    }, original);
    expect(result).toMatchObject({ same: true, violations: [], effects: 0, overlays: ["none", "none"], reachable: true });
    surrounds.add(result.shadow);
  }
  expect(surrounds.size).toBe(4);
  expect(loads).toBe(1);
  await expect(page.getByRole("button", { name: "VHS picture" })).toHaveCount(0);
});
