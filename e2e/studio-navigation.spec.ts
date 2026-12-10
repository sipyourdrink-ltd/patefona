// Use a real saved preference across navigations. The shared smoke fixture
// deliberately resets the channel to Radio on every page load.
import { expect, test, type Page } from "@playwright/test";

const header = 'header.top a[href="/studio"]';
const footer = 'footer.site-footer a[href="/studio"]';

async function expectStudioLinks(page: Page, label: string) {
  for (const selector of [header, footer]) {
    await expect(page.locator(selector)).toBeVisible({ timeout: 3000 });
    await expect(page.locator(selector)).toHaveAccessibleName(label);
  }
}

for (const mobile of [false, true]) {
  test.describe(mobile ? "phone" : "desktop", () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: mobile });
    for (const lang of ["ru", "en"]) {
      for (const [channel, name] of [["tv", "EMPTY-V"], ["tv1948", "EMPTY-V: 1948"], ["radio", "Radio"]]) {
        test(`both Studio links survive returning to / with saved ${channel} in ${lang}`, async ({ page }) => {
          const label = lang === "ru" ? "Аппаратная" : "Control Room";
          const initial = channel === "radio" ? "tv" : "radio";
          await page.goto(`/air?lang=${lang}&channel=${initial}`);
          const choice = page.locator(".onair--card").getByRole("radio", { name, exact: true });
          if (mobile) await choice.tap(); else await choice.click();
          await expect(choice).toHaveAttribute("aria-checked", "true");
          await expect.poll(() => page.evaluate(() =>
            JSON.parse(localStorage.getItem("patefona:prefs") ?? "{}").channel)).toBe(channel);
          await page.goto("/");
          await expect(page).toHaveURL(/\/air$/);
          await expect(choice).toHaveAttribute("aria-checked", "true");
          await expectStudioLinks(page, label);
          for (const selector of [header, footer]) {
            const link = page.locator(selector);
            if (mobile) await link.tap(); else await link.click();
            await expect(page).toHaveURL(/\/studio$/);
            await expect(page.locator(".studio-wheel")).toBeVisible();
            await expect(page.locator(header)).toHaveAttribute("aria-current", "page");
            await page.goBack();
            await expect(choice).toHaveAttribute("aria-checked", "true");
          }
        });
      }
    }
  });
}

test("the Kids channel has no Studio links or direct access", async ({ page }) => {
  await page.goto("/studio?channel=kids");
  await expect(page).toHaveURL(/\/air$/);
  await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
});

test("dedicated TV excludes Studio even after leaving the temporary TV layout", async ({ page }) => {
  // Supply the device marker in the initial HTML, before React mounts.
  await page.route(/\/(?:air|studio)\?/, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("<html", '<html data-device="tv"');
    await route.fulfill({ response, body });
  });
  await page.goto("/studio?channel=radio");
  await expect(page.locator("html")).toHaveAttribute("data-device", "tv");
  await expect(page).toHaveURL(/\/air$/);
  await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
  await page.goto("/air?channel=radio&layout=tv");
  await expect(page.locator(".tv-ctl")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tv-ctl")).toHaveCount(0);
  await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
});

test("leaving TV layout restores both Studio links without changing the TV channel", async ({ page }) => {
  await page.goto("/air?channel=tv1948&lang=en&layout=tv");
  await expect(page.locator(".tv-ctl")).toBeVisible();
  await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".tv-ctl")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-channel", "tv1948");
  await expectStudioLinks(page, "Control Room");
});

test("a runtime TV marker also revokes an already open Studio route", async ({ page }) => {
  await page.goto("/studio?lang=en&channel=radio");
  await expect(page.locator(".studio-wheel")).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.device = "tv"; });
  await expect(page).toHaveURL(/\/air$/);
  await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
  await page.evaluate(() => { delete document.documentElement.dataset.device; });
  await expectStudioLinks(page, "Control Room");
});
