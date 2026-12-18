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
  await expect(page.locator(".tv-language select.lang")).toBeVisible();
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
  await expect(page.locator(".tv-language select.lang")).toBeVisible();
  await expect(page.locator("select.lang")).toHaveCount(1);
  await page.evaluate(() => { delete document.documentElement.dataset.device; });
  await expectStudioLinks(page, "Control Room");
});

for (const flag of ["tv=1", "tv", "tv=0"]) {
  test(`published TV flag ${flag} opens the receiver and can be exited on desktop`, async ({ page }) => {
    await page.goto(`/?${flag}&channel=tv1948`);
    await expect(page.locator(".tv-ctl select").first()).toHaveValue("tv1948", { timeout: 3000 });
    await expect(page.locator(".tv-ctl")).toBeVisible();
    await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
    await page.locator(".tv-rail__top button").click();
    await expect(page.locator(".tv-ctl")).toHaveCount(0);
    await expect(page).toHaveURL(/\/air\?channel=tv1948$/);
    await expectStudioLinks(page, "Аппаратная");
    await page.reload();
    await expectStudioLinks(page, "Аппаратная");
  });
}

const tvBrowsers = {
  "Xiaomi Mi Box 4": "Mozilla/5.0 (Linux; Android 9; MIBOX4 Build/PI) AppleWebKit/537.36 Chrome/106.0.0.0 Safari/537.36",
  "Xiaomi Mi Box 3": "Mozilla/5.0 (Linux; Android 8; MIBOX3 Build/OPR6) AppleWebKit/537.36 Chrome/106.0.0.0 Safari/537.36",
  "Samsung Tizen": "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 TV Safari/537.36",
  "LG webOS": "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 WebAppManager Safari/537.36",
  "Android TV": "Mozilla/5.0 (Linux; Android 11; SHIELD Android TV Build/RQ1A) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
  "Fire TV": "Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7633) AppleWebKit/537.36 Silk/112.6 Safari/537.36",
};
for (const [name, userAgent] of Object.entries(tvBrowsers)) {
  test.describe(name, () => {
    test.use({ userAgent });
    test("dedicated hardware boots the TV layout and keeps Studio inaccessible", async ({ page }) => {
      await page.goto("/");
      await expect(page.locator(".tv-ctl")).toBeVisible({ timeout: 3000 });
      await page.keyboard.press("Escape");
      await expect(page.locator(".tv-ctl")).toBeVisible();
      await expect(page.locator(`${header}, ${footer}`)).toHaveCount(0);
      await page.goto("/studio");
      await expect(page).toHaveURL(/\/air$/);
      await expect(page.locator(".tv-ctl")).toBeVisible();
      await expect(page.locator(`${header}, ${footer}, .studio-wheel`)).toHaveCount(0);
    });
  });
}

for (const [name, userAgent] of Object.entries({
  "Xiaomi phone": "Mozilla/5.0 (Linux; Android 11; Mi 11 Build/RKQ1) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
  "Android phone": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
  "Fire tablet": "Mozilla/5.0 (Linux; Android 9; KFTRWI Build/PS7326) AppleWebKit/537.36 Silk/112.6 Safari/537.36",
})) {
  test.describe(name, () => {
    test.use({ userAgent });
    test("a saved TV channel still permits both Studio links and the route", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("patefona:prefs", JSON.stringify({ lang: "en", channel: "tv1948" })));
      await page.goto("/");
      await expectStudioLinks(page, "Control Room");
      await expect(page.locator("html")).toHaveAttribute("data-channel", "tv1948");
      await page.locator(header).click();
      await expect(page.locator(".studio-wheel")).toBeVisible();
    });
  });
}
