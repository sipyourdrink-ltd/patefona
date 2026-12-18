import { expect, test } from "./fixtures";

test("the digital deck reads the playing receiver without retuning it", async ({ page }) => {
  const media: string[] = [];
  page.on("request", r => { if (r.resourceType() === "media") media.push(new URL(r.url()).pathname); });
  await page.goto("/air?lang=en&channel=radio&skin=ap1926#main");
  const receiver = page.locator(".set");
  await receiver.locator(".set__caption .btn").click();
  await expect(receiver).toHaveAttribute("data-status", "playing");
  const original = [...media];
  expect(original.length).toBeGreaterThan(0);
  await page.getByRole("radio", { name: "Control room 1926" }).press("ArrowRight");
  const classic = page.getByRole("radio", { name: "Digital deck 1998" });
  await expect(classic).toBeFocused();
  await expect(page.locator(".classic-clock")).toHaveAttribute("datetime", /^\d\d:\d\d:\d\d$/);
  await expect(receiver.locator(".classic-track")).toContainText("Pictures at an Exhibition");
  await expect.poll(() => receiver.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels.some((value, i) => i % 4 === 1 && value > 180);
  })).toBe(true);
  await receiver.getByRole("slider").press("ArrowRight");
  await expect(receiver.locator(".vol-readout")).toHaveText("81%");
  await receiver.locator(".vol-readout").click();
  await expect(receiver.locator(".vol-readout")).toHaveAttribute("aria-pressed", "true");
  await expect(receiver.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  await receiver.locator(".vol-readout").click();
  await expect(receiver.getByRole("slider")).toHaveAttribute("aria-valuenow", "81");
  expect(await page.evaluate(() => localStorage.getItem("patefona:volume:radio"))).toBe("81");
  const flip = receiver.getByRole("button", { name: "Rear panel" });
  await flip.press("Enter");
  await expect(receiver.locator(".rear-chassis").getByRole("radio", { checked: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(flip).toBeFocused();
  await classic.press("ArrowDown");
  await expect(page.locator("html")).toHaveAttribute("data-skin", "plain");
  await expect(receiver).toHaveAttribute("data-status", "playing");
  expect(media).toEqual(original);
  await classic.click();
  await receiver.locator(".set__caption .btn").click();
  await expect(receiver).toHaveAttribute("data-status", "paused");
});

test("Back reapplies a shared era without changing the listener's last choice or restarting audio", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", r => { if (r.resourceType() === "media") requests.push(r.url()); });
  await page.goto("/air?lang=en&skin=classic&channel=radio#main");
  await page.locator(".set__caption .btn").click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  const playing = [...requests];
  await page.locator('nav a[href="/about"]').first().click();
  await expect(page.locator(".listening-bar")).toBeVisible();
  await page.getByRole("radio", { name: "Plain player" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-skin", "plain");
  await page.goBack();
  await expect(page).toHaveURL(/skin=classic&channel=radio#main$/);
  await expect(page.locator(".classic-clock")).toBeVisible();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("patefona:prefs")!).skin)).toBe("plain");
  expect(requests).toEqual(playing);
});

test("switching a playing channel updates the explicit link before reloading", async ({ page }) => {
  await page.goto("/air?lang=en&channel=radio#main");
  await page.getByRole("radio", { name: "Digital deck 1998" }).click();
  await page.locator(".set__caption .btn").click();
  const receiver = page.locator(".set");
  await expect(receiver).toHaveAttribute("data-status", "playing");
  await page.locator(".onair__actions [role=radio]").last().click();
  await expect(receiver).toHaveAttribute("data-channel", "kids");
  await expect(receiver).toHaveAttribute("data-status", "playing");
  await expect(page).toHaveURL(/lang=en&channel=kids&skin=classic#main$/);
  await page.reload();
  await expect(receiver).toHaveAttribute("data-channel", "kids");
  await expect(page.locator(".classic-clock")).toBeVisible();
});

test("an artist credited at the end of the title is not repeated below it", async ({ page }) => {
  const title = "Overture · CC BY-SA 2.0: Played by Neal and Nancy O'Doan";
  await page.route(/\/nowplaying[^/]*\.json/, route => route.fulfill({ json: {
    t: Math.floor(Date.now() / 1000), d: 843, k: "music", p: "jazz", ref: "c44ec9f2303", title,
  } }));
  await page.goto("/air?lang=en&channel=radio&skin=classic");
  await expect(page.locator(".classic-track")).toHaveText(title);
  await expect(page.locator(".onair__music")).toHaveText(title);
  await expect(page.locator(".onair__now .performer")).toHaveCount(0);
  await expect(page.locator(".classic-artist")).toBeHidden();
  await page.getByRole("radio", { name: "Plain player" }).click();
  await expect(page.locator(".onair__now .performer")).toContainText("Neal");
});

test("both transport keys can cancel a pending connection", async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/radio[^/]*\.mp3/, async route => {
    await wait;
    await route.fallback();
  });
  await page.goto("/air?lang=en&skin=classic&channel=radio");
  try {
    await page.locator(".set__caption .btn").click();
    const cancel = page.getByRole("button", { name: "Cancel connection" });
    await expect(cancel).toHaveCount(2);
    await cancel.last().press("Space");
    await expect(page.locator(".set")).toHaveAttribute("data-status", "paused");
  } finally {
    release();
  }
});

test.describe("narrow phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 740 } });

  test("the digital deck fits each language and channel on a touch screen", async ({ page }) => {
    await page.goto("/air?skin=classic&channel=radio");
    for (const lang of ["en", "zh-Hans", "hi", "ru"]) {
      await page.locator("select.lang").selectOption(lang);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.locator(".set")).toHaveAttribute("data-channel", lang === "en" ? "radio" : "kids");
      await expect(page.locator(".skins [aria-checked=true]")).toContainText("1998");
      for (const [i, channel] of ["tv", "tv1948", "radio", "kids"].entries()) {
        await page.locator(".onair__actions [role=radio]").nth(i).tap();
        await expect(page.locator(".set")).toHaveAttribute("data-channel", channel);
        await expect(page.locator(".classic-clock")).toBeVisible();
        const clipped = await page.evaluate(() => {
          const controls = document.querySelectorAll(".skins button, .set__body button, .onair button, .set__body [role=slider]");
          return [...controls].filter(node => {
            const box = node.getBoundingClientRect();
            return box.width && (box.left < -1 || box.right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 1);
          }).map(node => node.textContent);
        });
        expect(clipped, lang + " " + channel).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
  });

  test("the touch slider and mute button still map to the same volume after rotation", async ({ page }) => {
    await page.goto("/air?skin=classic&channel=radio");
    const slider = page.locator(".set .slider");
    const readout = page.locator(".set .vol-readout");
    for (const width of [320, 740]) {
      await page.setViewportSize({ width, height: width === 320 ? 740 : 320 });
      await slider.scrollIntoViewIfNeeded();
      const bounds = (await slider.boundingBox())!;
      await page.touchscreen.tap(bounds.x + bounds.width * .25, bounds.y + bounds.height / 2);
      await expect(readout).toHaveText(/2[45]%/);
      await readout.tap();
      await expect(readout).toHaveText("M");
      await readout.tap();
      await expect(readout).toHaveText(/2[45]%/);
    }
  });
});
