import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function trackBox(page: Page) {
  const track = page.locator(".slider__track");
  await track.scrollIntoViewIfNeeded();
  return (await track.boundingBox())!;
}

async function expectLevel(page: Page, level: number) {
  const thumb = page.getByRole("slider", { name: "Volume", exact: true });
  await expect(thumb).toHaveAttribute("aria-valuenow", String(level));
  await expect(page.locator(".vol-readout")).toHaveText(level ? level + "%" : "M");
  const track = (await page.locator(".slider__track").boundingBox())!;
  const fill = (await page.locator(".slider__fill").boundingBox())!;
  const knob = (await thumb.boundingBox())!;
  const x = track.x + track.width * level / 100;
  // Radix keeps the entire knob inside the rail at both end stops.
  expect(x).toBeGreaterThanOrEqual(knob.x - 1);
  expect(x).toBeLessThanOrEqual(knob.x + knob.width + 1);
  expect(Math.abs(knob.y + knob.height / 2 - track.y - track.height / 2)).toBeLessThan(1);
  expect(Math.abs(fill.x + fill.width - x)).toBeLessThan(1);
}

for (const mobile of [false, true]) {
  test.describe(mobile ? "touch receiver" : "desktop receiver", () => {
    test.use({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1080 },
      hasTouch: mobile,
      reducedMotion: mobile ? "reduce" : "no-preference",
    });

    test("the 5% volume thumb clears the label in dark English", async ({ page }) => {
      await page.goto("/air?lang=en&theme=dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      const label = page.locator(".ctl--volume .ctl__label");
      await expect(label).toHaveText("Volume");
      await expect(label).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      const track = await trackBox(page);
      const x = Math.round(track.x + track.width * 0.05);
      const y = track.y + track.height / 2;
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);

      const thumb = page.getByRole("slider", { name: "Volume", exact: true });
      await expect(thumb).toHaveAttribute("aria-valuenow", "5");
      const knob = (await thumb.boundingBox())!;
      const caption = (await label.boundingBox())!;
      expect(knob.x - (caption.x + caption.width), "thumb clearance from Volume label in CSS pixels").toBeGreaterThan(0);
      await expectLevel(page, 5);
    });

    test("the volume rail responds at both ends and each quarter", async ({ page }) => {
      await page.goto("/air");
      const box = await trackBox(page);
      const y = box.y + box.height / 2;
      for (const level of [0, 25, 50, 75, 100]) {
        const point = Math.round(box.x + box.width * level / 100);
        const x = Math.min(Math.ceil(box.x + box.width) - 1, Math.max(Math.ceil(box.x), point));
        if (mobile) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await expectLevel(page, level);
      }
      if (mobile) {
        const session = await page.context().newCDPSession(page);
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: box.x + box.width / 4, y: y - 30 }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await expectLevel(page, 25);
      } else {
        await page.mouse.click(box.x + box.width / 2, y - 12);
        await expectLevel(page, 50);
      }
    });

    test("the complete patch cord stays in front of the cover in every jack", async ({ page }) => {
      await page.goto("/air");
      await page.locator(".set__body .rack-flip").click();
      const svg = page.locator(".rear-svg");
      const face = page.locator(".set__rear");
      await expect(face).toHaveCSS("opacity", "1");
      for (const mode of ["clean", "warm", "am"]) {
        const jack = page.locator('[data-rear-lamp="' + mode + '"]');
        await jack.click();
        await expect(jack).toHaveAttribute("aria-checked", "true");
        await svg.scrollIntoViewIfNeeded();
        const coverage = await svg.evaluate((element) => {
          const body = element.querySelector<SVGPathElement>(".rear-cord-body")!;
          const shadow = body.previousElementSibling as SVGPathElement;
          const sag = body.getPointAtLength(body.getTotalLength() / 2);
          const center = sag.matrixTransform(body.getScreenCTM()!);
          const lowerEdge = new DOMPoint(sag.x, sag.y + Number(shadow.getAttribute("stroke-width")) / 2)
            .matrixTransform(shadow.getScreenCTM()!);
          const plug = element.querySelector<SVGCircleElement>(".rear-cord-plug")!;
          const tip = new DOMPoint(plug.cx.baseVal.value, plug.cy.baseVal.value).matrixTransform(plug.getScreenCTM()!);
          return {
            clearance: element.parentElement!.getBoundingClientRect().bottom - lowerEdge.y,
            cableVisible: document.elementFromPoint(center.x, center.y)?.matches(".rear-cord-body, .rear-cord-weave"),
            plugVisible: document.elementFromPoint(tip.x, tip.y) === plug,
          };
        });
        expect(coverage.clearance, mode).toBeGreaterThan(0);
        expect(coverage.cableVisible, mode).toBe(true);
        expect(coverage.plugVisible, mode).toBe(true);
      }
      await page.locator("#rearCalBtn").click();
      await expect(page.locator("#rearLogLine")).not.toBeEmpty();
      await face.locator(".rack-flip").click();
      await expect(page.locator(".set__body .rack-flip")).toBeVisible();
    });
  });
}

test.describe("high-DPI touch receiver", () => {
  test.use({ viewport: { width: 720, height: 540 }, deviceScaleFactor: 2, hasTouch: true, reducedMotion: "reduce" });

  test("fractional taps inside the volume rail reach both ends and leave mute usable", async ({ page }) => {
    await page.goto("/air?lang=en&theme=dark");
    const thumb = page.getByRole("slider", { name: "Volume", exact: true });
    await thumb.press("Home");
    await page.evaluate(() => document.fonts.ready);
    const box = await trackBox(page);
    const y = box.y + box.height / 2;
    // A touch just inside the rail can round outside it during browser hit testing.
    await page.touchscreen.tap(box.x + box.width - 0.125, y);
    await expectLevel(page, 100);
    const mute = page.locator(".vol-readout");
    await mute.tap();
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await mute.tap();
    await expectLevel(page, 100);
    await page.touchscreen.tap(box.x + 0.125, y);
    await expectLevel(page, 0);
  });
});

test("drag capture, keyboard and channel gain agree after a horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/air");
  await page.addStyleTag({ content: "body { min-width: 1440px; }" });
  await page.evaluate(() => window.scrollTo(120, 0));
  const box = await trackBox(page);
  expect(await page.evaluate(() => window.scrollX)).toBeGreaterThan(0);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 15, y - 30);
  await expectLevel(page, 100);
  await page.mouse.move(box.x + box.width / 4, y - 30);
  await page.mouse.up();
  await expectLevel(page, 25);

  const thumb = page.getByRole("slider", { name: "Volume", exact: true });
  await thumb.press("ArrowRight");
  await expectLevel(page, 26);
  await thumb.press("Home");
  await expectLevel(page, 0);
  await thumb.press("End");
  await expectLevel(page, 100);
  await page.getByRole("radio", { name: "EMPTY-V: 1948", exact: true }).click();
  await thumb.press("Home");
  await thumb.press("PageUp");
  await expectLevel(page, 10);
  await expect.poll(() => page.locator(".hls-video").evaluate((video: HTMLVideoElement) => video.volume)).toBe(0.1);
  await page.getByRole("radio", { name: "Radio", exact: true }).click();
  await expectLevel(page, 100);
});
