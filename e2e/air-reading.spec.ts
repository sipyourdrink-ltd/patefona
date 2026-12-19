import { test, expect } from "./fixtures";

for (const lang of ["ru", "en"]) for (const width of [390, 1548]) {
  test(`radio programme reading, ${lang} at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 960 });
    await page.route(/\/nowplaying\.json/, route => route.fulfill({ json: {
      t: Date.now() / 1000, d: 233, k: "music", p: "road", ref: "gbc457f2bad", scope: "world",
      title: "MONTAUK TRIO - YOU WANTED SOMEONE TO PLAY WITH (1923)", h: "706113d8a992",
    } }));
    await page.goto(`/air?channel=radio&lang=${lang}&skin=ap1926&variant=atelier`);
    const card = page.locator(".onair__now");
    await expect(card).toContainText("#706113d8a992");
    await expect(card).toContainText("MONTAUK TRIO");
    await expect(card).toContainText(lang === "en" ? "Programme reading" : "Книга программы");
    await expect(card).toContainText(lang === "en" ? "Ilf & Petrov · Little Golden America" : "Ильф и Петров · «Одноэтажная Америка»");
    await expect(card.locator(".radio-reading a")).toHaveAttribute("href", /#глава9$/);
    await expect(page.locator(".why__note")).toContainText(lang === "en" ? "foxtrots" : "Фокстроты");
    await expect(page.locator(".why__facts")).toContainText("51228-R");
    await expect(page.locator(".why__facts a[href*='gbia0527209b']")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const [left, right, timer, overflow] = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const viewport = document.documentElement.clientWidth;
      return [rect(".why").left, viewport - rect(".onair").right, rect(".air .sleep-timer").left - rect(".onair").left, document.documentElement.scrollWidth - viewport];
    });
    expect(Math.abs(left - right)).toBeLessThan(1);
    expect(Math.abs(timer)).toBeLessThan(1);
    expect(overflow).toBe(0);
    await page.screenshot({ fullPage: true, path: info.outputPath("reading.png") });
    await page.reload();
    await expect(card.locator(".radio-reading")).toBeVisible();
    await page.locator('.onair__actions [role="radio"]').last().click();
    await expect(page.locator(".radio-reading")).toHaveCount(0);
  });
}

for (const lang of ["ru", "en"] as const) for (const width of [390, 1548]) {
  test(`individual reading on the whole shelf, ${lang} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    const title = "Gounod - Morceaux religieux No. 4";
    const card = page.locator(".onair__now");
    const reading = card.locator(".radio-reading");
    await page.route(/\/nowplaying\.json/, route => route.fulfill({ json: {
      t: Date.now() / 1000, d: 86, k: "music", p: "shelf", ref: "cb57482ad7f", scheduled_ref: "cb57482ad7f", scheduled_kind: "music", scope: "world",
      title, recording_title: title, literary_status: "unreviewed", h: "03b967fa176f",
    } }));
    await page.goto(`/air?channel=radio&lang=${lang}&skin=ap1926&variant=atelier`);
    await expect(card).toContainText("#03b967fa176f");
    await expect(reading).toContainText(lang === "ru" ? "Выбор редакции" : "Editor’s pick");
    await expect(reading).toContainText(lang === "ru" ? "Рождественская песнь" : "A Christmas Carol");
    await expect(reading).toContainText(lang === "ru" ? "пудинг" : "pudding");
    await expect(reading.locator("a")).toHaveAttribute("href", /pg46-images.html#link3$/);
    await expect(card).toContainText("CC BY-SA 4.0");
    await expect(card).toContainText("Acta Organologica");
    await expect(page.locator(".why__note")).toContainText(lang === "ru" ? "Гуно" : "Gounod");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.reload();
    await expect(reading).toContainText(lang === "ru" ? "Диккенс" : "Dickens");
    await page.locator('.onair__actions [role="radio"]').last().click();
    await expect(reading).toHaveCount(0);
  });
}

test("legacy road music never lends a book to a scheduled jingle", async ({ page }) => {
  await page.route(/\/nowplaying\.json/, route => route.fulfill({ json: {
    t: Date.now() / 1000, d: 233, k: "music", scheduled_kind: "jingle",
    p: "road", ref: "gbc457f2bad", scope: "world",
    title: "MONTAUK TRIO - YOU WANTED SOMEONE TO PLAY WITH (1923)",
  } }));
  await page.goto("/air?channel=radio&lang=en");
  await expect(page.locator(".onair__music")).toContainText("MONTAUK TRIO");
  await expect(page.locator(".onair__now")).not.toContainText("Little Golden America");
  await expect(page.locator(".radio-reading")).toHaveCount(0);
});
