import { test, expect } from "./fixtures";

for (const viewport of [{ width: 1548, height: 1200 }, { width: 390, height: 844 }]) {
  test.describe(`${viewport.width}px routed pages`, () => {
    test.use({ viewport });

    for (const route of ["studio", "showcase"]) {
      test(`${route} keeps balanced outer gutters inside its language boundary`, async ({ page }) => {
        const lang = viewport.width > 760 ? "en" : "ru";
        await page.goto(`/${route}?channel=radio&lang=${lang}&skin=ap1926`);
        const article = page.locator(`.${route}-page`);
        await expect(article).toBeVisible();
        await expect(article.locator("..")).toHaveAttribute("lang", lang);

        const geometry = await article.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const width = document.documentElement.clientWidth;
          return { left: rect.left, right: width - rect.right, width: rect.width,
            pageWidth: document.documentElement.scrollWidth, viewport: width };
        });
        expect(geometry.left).toBeGreaterThanOrEqual(16);
        expect(geometry.right).toBeGreaterThanOrEqual(16);
        expect(Math.abs(geometry.left - geometry.right)).toBeLessThanOrEqual(1);
        expect(geometry.width).toBeLessThanOrEqual(1120);
        if (viewport.width > 760) expect(geometry.width).toBeGreaterThan(1000);
        expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewport);
      });
    }
  });
}
