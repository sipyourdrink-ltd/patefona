import { expect, test } from "./fixtures";
import { readFileSync } from "node:fs";
import { I18N } from "../src/lib/i18n-full";
const HOME_LOCALES = JSON.parse(readFileSync(new URL("../src/lib/home-locales.json", import.meta.url), "utf8"));
const HOME_ALTERNATES: Record<string, string> = { ru: "https://patefona.com/?lang=ru", en: "https://patefona.com/?lang=en", "zh-Hans": "https://patefona.com/zh-hans/", hi: "https://patefona.com/hi/", "x-default": "https://patefona.com/" };

for (const lang of ["ru", "en", "zh-Hans", "hi"] as const) {
  test(`${lang} home translates controls, keeps preferences private and fits narrow screens`, async ({ page }) => {
    const copy = I18N[lang];
    await page.addInitScript(() => {
      (window as unknown as { preferenceWrites: number }).preferenceWrites = 0;
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "patefona:prefs") (window as unknown as { preferenceWrites: number }).preferenceWrites++;
        return set.call(this, key, value);
      };
    });
    await page.goto(HOME_LOCALES[lang].href + (lang === "ru" || lang === "en" ? "&channel=radio" : "?lang=ru&channel=radio"));
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page).toHaveTitle(copy.docTitle);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", HOME_ALTERNATES[lang]);
    for (const [code, href] of Object.entries(HOME_ALTERNATES)) await expect(page.locator(`link[hreflang="${code}"]`)).toHaveAttribute("href", href);
    await expect(page.locator(".home-languages p")).toHaveText(HOME_LOCALES[lang].boundary);
    expect(await page.evaluate(() => (window as unknown as { preferenceWrites: number }).preferenceWrites)).toBe(0);
    await expect(page.getByRole("radiogroup", { name: copy.themeAria })).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: copy.lamp, exact: true })).toBeVisible();
    await expect(page.locator(".site-footer")).toContainText(copy.footerBefore.trim());
    await page.locator(".set__body .rack-flip").focus();
    await expect(page.locator(".set__body .rack-flip")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: copy.rearCalAria })).toBeVisible();
    await expect(page.locator('.rear-chassis [role="radio"][aria-checked="true"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".set__body .rack-flip")).toBeFocused();
    await page.locator(".report-trigger").click();
    await expect(page.locator(".report-pop")).toContainText(copy.reportPublicHint);
    await page.getByRole("button", { name: copy.reportCloseAria }).click();
    await expect(page.locator(".report-pop")).toBeHidden();
    await expect(page.locator(".report-trigger")).toBeFocused();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${lang} ${width}`).toBe(true);
    }
    const theme = page.getByRole("radiogroup", { name: copy.themeAria });
    await theme.getByRole("radio", { name: copy.theme_dark, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.locator(".onair__actions").getByRole("button").click();
    await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
    await page.locator(".onair__actions").getByRole("button").click();
    await expect(page.locator(".set")).toHaveAttribute("data-status", "paused");
  });
}

test("language links keep one playing receiver and all explicit settings", async ({ page }) => {
  await page.goto("/air?lang=en&channel=radio&theme=dark&variant=console&skin=ap1926#main");
  await page.locator(".onair__actions").getByRole("button").click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await page.locator(".set").evaluate(element => { (window as unknown as { receiver: Element }).receiver = element; });
  let media = 0;
  page.on("request", request => { if (request.resourceType() === "media") media++; });
  for (const lang of ["zh-Hans", "hi", "ru", "en"] as const) {
    await expect(page.locator(".home-languages nav")).toHaveCount(0);
    await page.locator(".top__end select.lang").selectOption(lang);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
    expect(await page.locator(".set").evaluate(element => element === (window as unknown as { receiver: Element }).receiver)).toBe(true);
    const url = new URL(page.url());
    expect(url.searchParams.get("channel")).toBe("radio");
    expect(url.searchParams.get("skin")).toBe("ap1926");
    expect(url.searchParams.get("theme")).toBe("dark");
    expect(url.hash).toBe("#main");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("patefona:prefs")!));
    expect(saved).toMatchObject({ lang, channel: "radio", theme: "dark", variant: "console", skin: "ap1926" });
  }
  expect(media).toBe(0);
});

test("native documents provide locale metadata and language links before JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    for (const lang of ["zh-Hans", "hi"] as const) {
      await page.goto(HOME_LOCALES[lang].href);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", HOME_ALTERNATES[lang]);
      await expect(page.locator("noscript p")).toHaveText(HOME_LOCALES[lang].noscript);
      await expect(page.locator("noscript nav a")).toHaveCount(4);
      for (const [code, href] of Object.entries(HOME_ALTERNATES)) await expect(page.locator(`link[hreflang="${code}"]`)).toHaveAttribute("href", href);
    }
  } finally { await context.close(); }
});

test.describe("native documents with the installed worker", () => {
  test.use({ serviceWorkers: "allow" });
  test("both physical locale entries remain native when offline", async ({ page, context }) => {
    await page.goto("/hi/");
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
    await context.setOffline(true);
    for (const lang of ["zh-Hans", "hi"] as const) {
      await page.goto(HOME_LOCALES[lang].href);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", HOME_ALTERNATES[lang]);
      await expect(page.locator(".home-languages p")).toHaveText(HOME_LOCALES[lang].boundary);
    }
  });
});

test("TV mode keeps one visible language selector in its rail", async ({ page }) => {
  await page.goto("/air?tv=1&channel=radio&lang=en");
  await expect(page.locator("select.lang")).toHaveCount(1);
  const selector = page.locator(".tv-rail select.lang");
  await expect(selector).toBeVisible();
  await selector.selectOption("hi");
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(selector).toBeVisible();
  await expect(page).toHaveURL(/tv=1/);
});
