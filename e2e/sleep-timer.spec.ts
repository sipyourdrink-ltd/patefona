import { expect, test } from "./fixtures";

test("sleep deadline follows the listener to a shelf and pauses the existing receiver", async ({ page }) => {
  await page.goto("/air?channel=radio&lang=en");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in" }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await page.getByRole("combobox", { name: "Sleep timer" }).selectOption("15");
  await page.locator('nav a[href="/shelf"]').click();
  const bar = page.locator(".listening-bar");
  await expect(bar.getByRole("combobox", { name: "Sleep timer" })).toHaveValue("15");
  // Simulate returning to a suspended tab; media and network timers keep their real clocks.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 16 * 60_000;
    window.dispatchEvent(new Event("focus"));
    Date.now = now;
  });
  await expect(page.locator(".set")).toHaveAttribute("data-status", "paused");
  await expect(bar).toContainText("Broadcast paused");
  await expect(bar.getByRole("combobox", { name: "Sleep timer" })).toHaveCount(0);
  await bar.getByRole("link").click();
  await expect(page.getByRole("combobox", { name: "Sleep timer" })).toHaveValue("0");
});

test("timer can be cancelled from the listening bar on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/air?channel=kids&lang=ru");
  await page.locator(".onair--card").getByRole("button", { name: "Включить эфир" }).click();
  await page.getByRole("combobox", { name: "Таймер сна" }).selectOption("30");
  await page.locator('nav a[href="/shelf"]').click();
  const bar = page.locator(".listening-bar");
  await expect(bar).toContainText("Пауза через 30 мин");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await bar.getByRole("combobox", { name: "Таймер сна" }).selectOption("0");
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await expect(bar.getByRole("combobox")).toHaveCount(0);
});
