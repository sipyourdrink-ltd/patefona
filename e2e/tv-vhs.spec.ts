import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function playFilm(page: Page) {
  const headers = { "access-control-allow-origin": "*" };
  await page.route("**/tv/live.m3u8", route => route.fulfill({
    contentType: "application/vnd.apple.mpegurl", headers,
    body: "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:17\n#EXTINF:16.064,\nfilm.ts\n#EXT-X-ENDLIST\n",
  }));
  await page.route("**/tv/film.ts", route => route.fulfill({
    contentType: "video/mp2t", headers,
    body: readFileSync(new URL("./media/fullscreen.mpegts", import.meta.url)),
  }));
  await page.goto("/air?channel=tv1948&lang=en&skin=plain");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  const video = page.locator("video.hls-video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.1);
  const original = await video.elementHandle();
  const start = await video.evaluate((v: HTMLVideoElement) => {
    for (const name of ["emptied", "loadstart", "pause"]) v.addEventListener(name, () => { v.dataset.interruption = name; });
    return { src: v.currentSrc, time: v.currentTime, volume: v.volume, muted: v.muted };
  });
  return async () => {
    expect(await video.evaluate((v: HTMLVideoElement, first) => ({
      same: v === first, src: v.currentSrc, paused: v.paused, volume: v.volume, muted: v.muted,
      interruption: v.dataset.interruption || null,
    }), original)).toEqual({ same: true, src: start.src, paused: false, volume: start.volume, muted: start.muted, interruption: null });
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(start.time);
  };
}

// Compare composited pixels, not DOM flags or a copy of the unfiltered video.
async function difference(page: Page, before: Buffer, after: Buffer) {
  return page.evaluate(async ([a, b]) => {
    async function pixels(encoded: string) {
      const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      ctx.drawImage(image, 0, 0); image.close();
      return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
    }
    const [original, changed] = await Promise.all([pixels(a), pixels(b)]);
    let total = 0, bleed = 0;
    for (let i = 0; i < original.length; i += 4) {
      for (let c = 0; c < 3; c++) total += Math.abs(original[i + c] - changed[i + c]);
      if (original[i + 2] > original[i] * 2 && original[i + 2] > original[i + 1] * 2
        && changed[i] > original[i] + 10 && changed[i + 1] > original[i + 1] + 10) bleed++;
    }
    return { meanDifference: total / (original.length * 0.75), bleedPixels: bleed };
  }, [before.toString("base64"), after.toString("base64")]);
}

test("VHS changes live chroma, toggles with the keyboard, and preserves video/audio continuity", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const checkContinuity = await playFilm(page);
  const toggle = page.getByRole("button", { name: "VHS picture" });
  const tube = page.locator(".set__tube");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(tube.locator(".tv-vhs-canvas")).toHaveCount(0);
  const original = await tube.screenshot();
  await toggle.focus(); await toggle.press("Space");
  const canvas = tube.locator(".tv-vhs-canvas");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-motion", "still");
  await expect(canvas).toHaveCSS("object-fit", "contain");
  await expect(canvas).toHaveCSS("pointer-events", "none");
  const treated = await tube.screenshot();
  const delta = await difference(page, original, treated);
  expect(delta.meanDifference).toBeGreaterThan(1);
  expect(delta.bleedPixels).toBeGreaterThan(50);
  await checkContinuity();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(canvas).toHaveAttribute("data-motion", "on");
  await toggle.press("Space");
  await expect(canvas).toHaveCount(0);
  const restored = await tube.screenshot();
  expect((await difference(page, original, restored)).meanDifference).toBeLessThan(0.5);
  await checkContinuity();
  for (const [name, image] of [["original", original], ["vhs", treated], ["restored", restored]] as const)
    await info.attach(name, { body: image, contentType: "image/png" });
  await info.attach("composited-pixel-difference", { body: JSON.stringify(delta), contentType: "application/json" });
});

test("VHS stays independent of the selected era and survives container fullscreen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const checkContinuity = await playFilm(page);
  await page.getByRole("button", { name: "VHS picture" }).click();
  const canvas = page.locator(".tv-vhs-canvas");
  for (const name of ["TV-radiogram 1948", "Control room 1926", "Plain player"]) {
    await page.getByRole("radio", { name, exact: true }).click();
    const curve = await page.locator(".hls-video").evaluate(v => getComputedStyle(v).filter);
    await expect(canvas).toHaveCSS("filter", curve);
  }
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect(page.locator(".set__tube:fullscreen .tv-vhs-canvas")).toBeVisible();
  await page.evaluate(() => document.exitFullscreen());
  await checkContinuity();
});

test("the live VHS control fits a 390px TV screen and remains outside the picture", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const checkContinuity = await playFilm(page);
  await page.getByRole("button", { name: "TV mode", exact: true }).click();
  const toggle = page.getByRole("button", { name: "VHS picture" });
  await toggle.click();
  await expect(page.locator(".tv-vhs-canvas")).toBeVisible();
  expect(await toggle.evaluate(button => {
    const control = button.getBoundingClientRect();
    const tube = document.querySelector(".set__tube")!.getBoundingClientRect();
    return { overflow: document.documentElement.scrollWidth > innerWidth, outside: control.top >= tube.bottom,
      reachable: control.left >= 0 && control.right <= innerWidth && control.height >= 44 };
  })).toEqual({ overflow: false, outside: true, reachable: true });
  await info.attach("mobile-live-vhs", { body: await page.screenshot(), contentType: "image/png" });
  await checkContinuity();
});

for (const failure of ["unsupported", "tainted"] as const) {
  test(`VHS ${failure} fallback leaves the native picture playing and reports the inactive state`, async ({ page }) => {
    await page.addInitScript(mode => {
      if (mode === "unsupported") {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (...args: unknown[]) {
          if (args[0] === "webgl") return null;
          return Reflect.apply(original, this, args);
        } as typeof original;
      } else {
        const original = WebGLRenderingContext.prototype.texImage2D;
        WebGLRenderingContext.prototype.texImage2D = function (...args: unknown[]) {
          if (args.at(-1) instanceof HTMLVideoElement) throw new DOMException("Tainted video fixture", "SecurityError");
          return Reflect.apply(original, this, args);
        } as typeof original;
      }
    }, failure);
    const checkContinuity = await playFilm(page);
    const toggle = page.getByRole("button", { name: "VHS picture" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("status").filter({ hasText: "VHS is unavailable" })).toBeVisible();
    await expect(page.locator(".tv-vhs-canvas")).toHaveCount(0);
    await expect(page.locator(".hls-video")).toBeVisible();
    await checkContinuity();
  });
}

test("a lost GPU context removes the stale overlay and permits an explicit retry", async ({ page }) => {
  const checkContinuity = await playFilm(page);
  const toggle = page.getByRole("button", { name: "VHS picture" });
  await toggle.click();
  const canvas = page.locator(".tv-vhs-canvas");
  await expect(canvas).toBeVisible();
  await canvas.evaluate((c: HTMLCanvasElement) => c.getContext("webgl")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(canvas).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await checkContinuity();
  await toggle.click();
  await expect(canvas).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await checkContinuity();
});
