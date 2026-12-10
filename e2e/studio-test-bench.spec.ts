import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

declare global {
  interface Window {
    studioProbe: { contexts: AudioContext[]; media: HTMLAudioElement[]; vibration: (number | number[])[] };
  }
}

async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const probe: Window["studioProbe"] = { contexts: [], media: [], vibration: [] };
    window.studioProbe = probe;
    window.AudioContext = new Proxy(window.AudioContext, {
      construct(target, args) {
        const context = Reflect.construct(target, args) as AudioContext;
        probe.contexts.push(context);
        return context;
      },
    });
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const audio = Reflect.construct(target, args) as HTMLAudioElement;
        probe.media.push(audio);
        return audio;
      },
    });
  });
}

test("keys run locally and a measured reference tone leaves the playing receiver alone", async ({ page }) => {
  await observeAudio(page);
  await page.goto("/air");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in", exact: true }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  const station = await page.evaluate(() => {
    const audio = window.studioProbe.media.find((node) => !node.paused)!;
    return { index: window.studioProbe.media.indexOf(audio), src: audio.currentSrc, volume: audio.volume, muted: audio.muted };
  });
  await page.locator('nav a[href="/studio"]').first().click();
  const initialContexts = await page.evaluate(() => window.studioProbe.contexts.length);
  const drawer = page.getByRole("button", { name: /Studio test bench/ });
  await drawer.focus();
  await page.keyboard.press("Space");
  await expect(drawer).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Key vibration" })).toHaveCount(0);
  await page.getByRole("button", { name: /Cue pips/ }).press("Enter");
  await expect(page.locator(".studio-bench [data-stage]")).toHaveAttribute("data-stage", "done");
  await expect(page.getByTestId("bench-peak")).toHaveText("—");
  expect(await page.evaluate(() => window.studioProbe.contexts.length)).toBe(initialContexts);

  await page.getByRole("button", { name: "Test sound" }).click();
  expect(await page.evaluate(() => window.studioProbe.contexts.length)).toBe(initialContexts);
  await page.getByRole("button", { name: /Line tone/ }).press("Enter");
  await expect(page.getByTestId("bench-peak")).toHaveText(/-2[4-6] dBFS/);
  const needle = page.locator('.studio-bench__meter [style*="rotate("]');
  await expect(needle).toHaveCount(1);
  await expect(needle).not.toHaveAttribute("style", /rotate\(-25deg\)/);
  await expect(page.locator(".studio-bench [data-stage]")).toHaveAttribute("data-stage", "done");
  await expect.poll(() => page.evaluate(() => window.studioProbe.contexts.at(-1)?.state)).toBe("closed");
  expect(await page.evaluate(({ index }) => {
    const node = window.studioProbe.media[index];
    return [node.currentSrc, node.volume, node.muted, node.paused];
  }, station)).toEqual([station.src, station.volume, station.muted, false]);
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
});

test("mute, retrigger and navigation release every test audio context", async ({ page }) => {
  await observeAudio(page);
  await page.goto("/studio");
  const startedWith = await page.evaluate(() => window.studioProbe.contexts.length);
  await page.getByRole("button", { name: /Studio test bench/ }).click();
  const sound = page.getByRole("button", { name: "Test sound" });
  const call = page.getByRole("button", { name: /Call sign PF/ });
  await sound.click();
  await call.click();
  await expect(page.getByTestId("bench-peak")).toHaveText(/dBFS/);
  await page.getByRole("button", { name: /Cue pips/ }).click();
  await expect(page.locator(".studio-bench [data-stage]")).toHaveText(/Cue pips · Testing/);
  await sound.click();
  await expect(page.locator(".studio-bench [data-stage]")).toHaveAttribute("data-stage", "stopped");
  await sound.click();
  await call.click();
  await page.locator('nav a[href="/shelf"]').first().click();
  await expect.poll(() => page.evaluate((index) => window.studioProbe.contexts.slice(index).map((c) => c.state), startedWith))
    .toEqual(["closed", "closed", "closed"]);
});

test("leaving Studio silences the bench before a suspended Shelf loads, without pausing Radio", async ({ page }) => {
  await observeAudio(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { value: 1 });
    Object.defineProperty(navigator, "vibrate", { value: (pattern: number | number[]) => {
      window.studioProbe.vibration.push(pattern); return true;
    } });
  });
  const chunk = /\/ShelfView-[^/]+\.js$/;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(chunk, async (route) => { await held; await route.continue(); });
  await page.goto("/air");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in", exact: true }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  const radio = await page.evaluateHandle(() => window.studioProbe.media.find((node) => !node.paused)!);
  await page.locator('nav a[href="/studio"]').first().click();
  await page.getByRole("button", { name: /Studio test bench/ }).click();
  await page.getByRole("button", { name: "Key vibration" }).click();
  await page.getByRole("button", { name: "Test sound" }).click();
  await page.getByRole("button", { name: /Call sign PF/ }).click();
  await expect(page.getByTestId("bench-peak")).toHaveText(/dBFS/);
  expect(await page.evaluate(() => Array.isArray(window.studioProbe.vibration.at(-1)))).toBe(true);
  try {
    const pending = page.waitForRequest(chunk);
    await page.locator('nav a[href="/shelf"]').first().click();
    await pending;
    await expect(page).toHaveURL(/\/shelf$/);
    await expect.poll(() => page.evaluate(() => [
      window.studioProbe.contexts.at(-1)?.state, window.studioProbe.vibration.at(-1),
    ]), { timeout: 500, intervals: [30] }).toEqual(["closed", 0]);
    expect(await radio.evaluate((node) => node.paused)).toBe(false);
  } finally { release(); }
});

test.describe("touch controls in Russian", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });

  test("haptics require opt-in and reset cancels them without animating the pattern", async ({ page }) => {
    await observeAudio(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern: number | number[]) => {
        window.studioProbe.vibration.push(pattern); return true;
      } });
    });
    await page.goto("/studio?lang=ru");
    await page.getByRole("button", { name: /Испытательный стенд/ }).tap();
    const key = page.getByRole("button", { name: /Позывной PF/ });
    await key.tap();
    expect(await page.evaluate(() => window.studioProbe.vibration)).toEqual([]);
    await page.getByRole("button", { name: "Виброотклик" }).tap();
    await key.tap();
    const pattern = await page.evaluate(() => window.studioProbe.vibration.at(-1));
    expect(Array.isArray(pattern) && pattern.length).toBe(15);
    await expect(page.locator(".studio-bench__strip rect")).toHaveCount(8);
    await expect(page.locator('.studio-bench__strip [data-printed="true"]')).toHaveCount(0);
    await expect(page.locator(".studio-bench__meter svg")).toHaveCount(0);
    await page.getByRole("button", { name: "Звук стенда" }).tap();
    await key.tap();
    await expect(page.getByTestId("bench-peak")).toHaveText(/-2[4-6] dBFS/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Сброс" }).tap();
    expect(await page.evaluate(() => window.studioProbe.vibration.at(-1))).toBe(0);
    await expect(page.getByRole("button", { name: "Виброотклик" })).toHaveAttribute("aria-pressed", "false");
  });
});
