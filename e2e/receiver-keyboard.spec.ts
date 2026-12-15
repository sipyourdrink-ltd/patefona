import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function expectSelection(group: Locator, name: string) {
  const checked = group.getByRole("radio", { checked: true });
  await expect(checked).toHaveAccessibleName(name);
  await expect(checked).toBeFocused();
  await expect(checked).toHaveAttribute("tabindex", "0");
  await expect(group.locator('[role="radio"]:not([tabindex="-1"])')).toHaveCount(1);
}

function mediaRequests(page: Page) {
  const streams: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "media") streams.push(new URL(request.url()).pathname);
  });
  return streams;
}

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(`front button moves focus to the selected rear jack and Escape returns it (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto("/air?channel=radio&lang=en");
    const opener = page.locator(".set__body .rack-flip");
    const selected = page.locator(".rear-chassis").getByRole("radio", { checked: true });
    await page.locator(".set__caption .btn").press("Tab");
    await expect(opener).toBeFocused();
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press(key);
      await expect(selected).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.locator("#rearCalBtn")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(opener).toBeFocused();
      await expect(page.locator(".set__rear")).toHaveCount(0);
    }
  });
}

test("the rear panel focuses service without jacks and leaves outside focus alone", async ({ page }) => {
  await page.goto("/air?channel=tv&lang=en");
  await page.locator(".set__body .rack-flip").press("Enter");
  await expect(page.locator("#rearCalBtn")).toBeFocused();
  const outside = page.locator(".onair__actions").getByRole("radio", { checked: true });
  await outside.press("Escape");
  await expect(outside).toBeFocused();
  await expect(page.locator(".set")).toHaveAttribute("data-side", "rear");
});

test("channel arrows wrap while stopped and retune a playing receiver", async ({ page }) => {
  const streams = mediaRequests(page);
  await page.goto("/air?channel=radio&lang=en");
  const channels = page.getByRole("radiogroup", { name: "Broadcast channel" });
  const receiver = page.locator(".set");
  const toggle = page.locator(".onair__actions").getByRole("button");
  await channels.getByRole("radio", { name: "Radio", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expectSelection(channels, "Music Box 0+");
  await page.keyboard.press("ArrowDown");
  await expectSelection(channels, "EMPTY-V");
  await page.keyboard.press("ArrowUp");
  await expectSelection(channels, "Music Box 0+");
  await page.keyboard.press("ArrowLeft");
  await expectSelection(channels, "Radio");
  await expect(receiver).toHaveAttribute("data-status", "paused");
  expect(streams).toEqual([]);

  await page.keyboard.press("Shift+Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Space");
  await expect(receiver).toHaveAttribute("data-status", "playing");
  await page.keyboard.press("Tab");
  await expectSelection(channels, "Radio");
  await page.keyboard.press("ArrowRight");
  await expectSelection(channels, "Music Box 0+");
  await expect(receiver).toHaveAttribute("data-channel", "kids");
  await expect.poll(() => streams).toContain("/radio-kids.mp3");
  await expect(receiver).toHaveAttribute("data-status", "playing");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(receiver).toHaveAttribute("data-status", "paused");
});

test("tone and background use one tab stop each, leaving volume arrows to the slider", async ({ page }) => {
  await page.goto("/air?channel=radio&lang=en");
  const tone = page.getByRole("radiogroup", { name: "Tone" });
  const background = page.getByRole("radiogroup", { name: "Background Mode equalizer" });
  const volume = page.getByRole("slider", { name: "Volume" });
  await tone.getByRole("radio", { name: "Valve" }).focus();
  await page.keyboard.press("ArrowRight");
  await expectSelection(tone, "AM 1926");
  await page.keyboard.press("ArrowDown");
  await expectSelection(tone, "Clean");
  await page.keyboard.press("Tab");
  await expectSelection(background, "Off");
  await page.keyboard.press("ArrowUp");
  await expectSelection(background, "Cafe");
  await page.keyboard.press("Tab");
  await expect(volume).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(volume).toHaveAttribute("aria-valuenow", "81");
  await page.keyboard.press("Shift+Tab");
  await expectSelection(background, "Cafe");
  await page.keyboard.press("Shift+Tab");
  await expectSelection(tone, "Clean");
  await expect(page.locator(".set")).toHaveAttribute("data-status", "idle");
});

test("tone arrows skip unavailable AM on Kids without Web Audio", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
  await page.goto("/air?channel=kids&lang=en");
  const tone = page.getByRole("radiogroup", { name: "Tone" });
  await expect(tone.getByRole("radio", { name: "AM 1926" })).toBeDisabled();
  await tone.getByRole("radio", { name: "Valve" }).focus();
  await page.keyboard.press("ArrowRight");
  await expectSelection(tone, "Clean");
  await page.keyboard.press("ArrowLeft");
  await expectSelection(tone, "Valve");
});

test("the hardware-volume cabinet retunes by keyboard and keeps mute", async ({ page }) => {
  const streams = mediaRequests(page);
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "iPhone" }));
  await page.goto("/air?channel=radio&lang=en");
  const controls = page.locator(".set__deck");
  const tone = controls.getByRole("radiogroup", { name: "Tone" });
  await page.locator(".set__caption").getByRole("button", { name: "Tune in" }).press("Enter");
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await controls.getByRole("button", { name: "Mute", exact: true }).press("Space");
  await page.keyboard.press("Shift+Tab");
  await expect(tone.getByRole("radio", { name: "Valve" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expectSelection(tone, "Clean");
  await expect.poll(() => streams).toContain("/radio.mp3");
  await page.keyboard.press("Tab");
  await expect(controls.getByRole("button", { name: "Unmute" })).toBeFocused();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
});
