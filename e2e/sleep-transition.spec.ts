import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

declare global {
  interface Window {
    sleepAudioProbe: {
      offset: number;
      filters: BiquadFilterNode[];
      connections: [AudioNode, AudioNode | AudioParam][];
      analyser?: AnalyserNode;
      sources: HTMLMediaElement[];
    };
  }
}

async function observeReceiver(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("patefona:volume:radio", "60");
    const probe: Window["sleepAudioProbe"] = { offset: 0, filters: [], connections: [], sources: [] };
    window.sleepAudioProbe = probe;
    const now = Date.now.bind(Date);
    Date.now = () => now() + probe.offset;
    const filter = AudioContext.prototype.createBiquadFilter;
    AudioContext.prototype.createBiquadFilter = function () {
      const node = filter.call(this);
      probe.filters.push(node);
      return node;
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (...args: Parameters<AudioNode["connect"]>) {
      probe.connections.push([this, args[0]]);
      return Reflect.apply(connect, this, args);
    };
    const analyser = AudioContext.prototype.createAnalyser;
    AudioContext.prototype.createAnalyser = function () {
      return probe.analyser = analyser.call(this);
    };
    const source = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (element) {
      probe.sources.push(element);
      return source.call(this, element);
    };
  });
}

async function sample(page: Page) {
  return page.evaluate(() => {
    const probe = window.sleepAudioProbe;
    const shelf = probe.filters.find(node => node.type === "highshelf" && node.frequency.value === 7000);
    const presence = probe.filters.find(node => node.type === "peaking" && node.frequency.value === 3000);
    const sleep = probe.connections.find(([from]) => from === shelf)?.[1] as GainNode | undefined;
    const user = probe.connections.find(([from]) => from === sleep)?.[1] as GainNode | undefined;
    let rms = 0;
    if (probe.analyser) {
      const values = new Float32Array(probe.analyser.fftSize);
      probe.analyser.getFloatTimeDomainData(values);
      rms = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    }
    return {
      presence: presence?.gain.value, shelf: shelf?.gain.value,
      sleep: sleep?.gain.value, user: user?.gain.value, rms,
      sources: probe.sources.length, src: probe.sources[0]?.currentSrc,
      paused: probe.sources[0]?.paused,
      storedVolume: localStorage.getItem("patefona:volume:radio"),
    };
  });
}

const jump = (page: Page, offset: number) => page.evaluate(value => {
  // Only move wall time; Web Audio and decoded media keep their real clocks.
  // The focus event follows the same catch-up path as returning to a suspended tab.
  window.sleepAudioProbe.offset = value;
  window.dispatchEvent(new Event("focus"));
}, offset);

test("the receiver progressively softens and fades actual audio, then restores only the sleep layer on cancel", async ({ page }) => {
  await observeReceiver(page);
  await page.goto("/air?channel=radio&lang=en");
  const timer = page.getByRole("combobox", { name: "Sleep timer" });
  await timer.selectOption("15");
  expect(await page.evaluate(() => window.sleepAudioProbe.sources.length)).toBe(0);
  await expect(page.locator(".sleep-timer")).toHaveAttribute("data-sleep-mode", "soften");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await expect.poll(async () => (await sample(page)).rms).toBeGreaterThan(0.01);
  const baseline = await sample(page);
  expect(baseline.sleep).toBe(1);
  expect(baseline.user).toBeCloseTo(0.6);

  await jump(page, 13 * 60_000);
  await expect.poll(async () => (await sample(page)).presence).toBeLessThan(-0.9);
  const softened = await sample(page);
  expect(softened.presence).toBeGreaterThan(-1.1);
  expect(softened.shelf).toBeLessThan(-1);
  expect(softened.shelf).toBeGreaterThan(-1.2);
  expect(softened.sleep).toBe(1);

  await jump(page, 14.5 * 60_000);
  await expect.poll(async () => (await sample(page)).rms).toBeLessThan(baseline.rms * 0.05);
  const faded = await sample(page);
  expect(faded.sleep).toBeGreaterThan(0.02);
  expect(faded.sleep).toBeLessThan(0.04);
  expect(faded.user).toBeCloseTo(0.6);
  expect(faded.storedVolume).toBe("60");
  expect(faded.src).toBe(baseline.src);
  expect(faded.sources).toBe(1);

  const volume = page.getByRole("slider", { name: "Volume" });
  await volume.focus();
  await volume.press("ArrowLeft");
  await expect(volume).toHaveAttribute("aria-valuenow", "59");
  await timer.selectOption("0");
  expect((await sample(page)).sleep).toBeLessThan(0.2);
  await expect.poll(async () => (await sample(page)).sleep).toBe(1);
  await expect.poll(async () => (await sample(page)).rms).toBeGreaterThan(baseline.rms * 0.9);
  const restored = await sample(page);
  expect(restored.presence).toBe(0);
  expect(restored.shelf).toBe(0);
  expect(restored.user).toBeCloseTo(0.59);
  expect(restored.storedVolume).toBe("59");
  expect(restored.sources).toBe(1);
  expect(restored.paused).toBe(false);
  await expect(page.locator(".set")).toHaveAttribute("data-lamp", "warm");
  await expect(page.locator(".set")).toHaveAttribute("data-bg", "off");
});

test("the final audio ramp and absolute deadline stop the existing receiver without changing its saved level", async ({ page }) => {
  await observeReceiver(page);
  await page.goto("/air?channel=radio&lang=en");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  await expect.poll(async () => (await sample(page)).rms).toBeGreaterThan(0.01);
  await page.getByRole("combobox", { name: "Sleep timer" }).selectOption("15");
  await jump(page, 15 * 60_000 - 1200);
  await expect.poll(async () => (await sample(page)).sleep).toBeLessThan(0.002);
  await expect(page.locator(".set")).toHaveAttribute("data-status", "paused");
  await expect(page.getByRole("combobox", { name: "Sleep timer" })).toHaveValue("0");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  const stopped = await sample(page);
  expect(stopped.paused).toBe(true);
  expect(stopped.sources).toBe(1);
  expect(stopped.storedVolume).toBe("60");
  await expect(page.getByRole("slider", { name: "Volume" })).toHaveAttribute("aria-valuenow", "60");
});
