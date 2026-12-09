import { test, expect } from "@playwright/test";

test("air page renders player and on-air card", async ({ page }) => {
  await page.goto("/air");
  await expect(page.locator(".set")).toBeVisible();
  await expect(page.locator(".onair--card")).toBeVisible();
  await expect(page.getByRole("button", { name: /tune in|слушать/i }).first()).toBeVisible();
});

test("shelf page lists playlists", async ({ page }) => {
  await page.goto("/shelf");
  await expect(page.locator(".shelf")).toBeVisible();
});

test("theme toggle switches data-theme", async ({ page }) => {
  await page.goto("/air");
  await page.getByRole("radio", { name: /dark|moon/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("find page accepts a query", async ({ page }) => {
  await page.goto("/find");
  await page.getByRole("searchbox").fill("kafka");
  await page.getByRole("button", { name: /find|найти/i }).click();
});
