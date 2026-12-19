import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";

const fixture = JSON.parse(readFileSync(new URL("../tests/fixtures/literary-reference.json", import.meta.url), "utf8"));

for (const lang of ["ru", "en"] as const) {
  for (const width of [390, 1280]) {
    test(`radio literary evidence remains explicit in ${lang} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/nowplaying.json", (route) => route.fulfill({ json: {
        t: Math.floor(Date.now() / 1000), d: 180, k: "music", p: "jazz", ref: "gfixture001", scope: "eu",
        title: "Example aria · [adaptation] Example Play", recording_title: "Example aria",
        literary_status: "matched", literary: { ...fixture, recording_id: "gfixture001", revision: "a".repeat(64) },
      } }));
      await page.goto(`/air?channel=radio&lang=${lang}`);
      const card = page.locator(".onair__now .radio-reading");
      await expect(card).toContainText(fixture[`book_title_${lang}`]);
      await expect(card).toContainText(fixture[`author_${lang}`]);
      await expect(card).toContainText(lang === "ru" ? "По литературному произведению" : "Based on a literary work");
      await expect(card.locator("a")).toHaveAttribute("href", fixture.sources[0].url);
      const why = page.locator("section.why");
      await expect(why.locator(".scene__book")).toContainText(fixture[`book_title_${lang}`]);
      const evidence = why.locator(".literary-reference");
      await expect(evidence).toHaveAttribute("data-relation", "adaptation");
      await expect(evidence).toHaveAttribute("lang", lang);
      await expect(evidence.locator(".literary-reference__basis")).toHaveText(fixture[`basis_${lang}`]);
      await expect(evidence.locator(".literary-reference__editorial")).toContainText(fixture[`editorial_${lang}`]);
      await evidence.locator(".literary-reference__sources > summary").click();
      await expect(evidence.getByRole("link", { name: "Fixture evidence" })).toBeVisible();
      await expect(evidence.getByRole("link", { name: "Fixture evidence" })).toHaveAttribute("href", fixture.sources[0].url);
      await expect(why.locator("blockquote")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  }
}
