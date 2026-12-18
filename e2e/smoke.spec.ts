import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";

test("air loads its styled front panel, live metadata and working audio graph", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/air");
  await expect(page.locator(".set")).toBeVisible();
  await expect(page.locator(".onair--card")).toBeVisible();
  await expect(page.locator(".set")).toHaveAttribute("data-channel", "radio");
  expect(await page.locator(".set__body").evaluate((node) => getComputedStyle(node).transform)).toBe("none");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.locator(".onair--card")).toContainText(/Smoke test orchestra/);
  const onAir = page.locator(".onair--card");
  await onAir.getByRole("button", { name: "Tune in", exact: true }).click();
  await expect(onAir.getByRole("button", { name: "Pause broadcast", exact: true })).toBeVisible();
  const canvas = page.getByTestId("oscillograph");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => canvas.evaluate((node: HTMLCanvasElement) => {
    const pixels = node.getContext("2d")?.getImageData(0, 0, node.width, node.height).data;
    if (!pixels) return 0;
    let signal = 0;
    for (let y = 0; y < node.height; y++) {
      if (Math.abs(y - node.height / 2) <= 3) continue;
      for (let x = 0; x < node.width; x++) if (pixels[(y * node.width + x) * 4 + 1] > 150) signal++;
    }
    return signal;
  })).toBeGreaterThan(15);
  await page.locator('nav a[href="/shelf"]').first().click();
  await page.locator('nav a[href="/air"]').first().click();
  await expect(onAir.getByRole("button", { name: "Pause broadcast", exact: true })).toBeVisible();
  await onAir.getByRole("button", { name: "Pause broadcast", exact: true }).click();
  await expect(onAir.getByRole("button", { name: /Tune in|Resume/, exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("theme, chassis and era controls change and persist their selected states", async ({ page }) => {
  await page.goto("/air");
  await page.getByRole("radio", { name: /Dark/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("radio", { name: /Console/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-variant", "console");
  await page.getByRole("radio", { name: "Control room 1926", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-skin", "ap1926");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("patefona:prefs") || "{}"));
  expect(stored).toMatchObject({ theme: "dark", variant: "console", skin: "ap1926" });
  await page.getByRole("radio", { name: /Folio/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-variant", "editorial");
  await page.getByRole("radio", { name: /Plain/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-skin", "plain");
});

test("legacy channel links normalize without saving a passive visitor preference", async ({ browser, baseURL }) => {
  for (const [url, channel] of [["/#kids", "kids"], ["/#tv/cKfDDdFM7s0?t=20", "tv"], ["/?channel=radio#kids", "radio"]]) {
    const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await page.route(/\/nowplaying[^/]*\.json(?:\?.*)?$/, (route) => route.fulfill({ json: { t: Math.floor(Date.now() / 1000), d: 843, k: "music", p: "jazz", title: "Smoke test orchestra" } }));
      await page.goto(url);
      await expect(page).toHaveURL(new RegExp(`/air\\?channel=${channel}(?:&|$)`));
      await expect(page.locator("html")).toHaveAttribute("data-channel", channel);
      expect(await page.evaluate(() => localStorage.getItem("patefona:prefs"))).toBeNull();
    } finally {
      await context.close();
    }
  }
});

test("navigation offers the six permanent destinations", async ({ page }) => {
  await page.goto("/air");
  await expect(page.locator(".top .nav a")).toHaveCount(6);
  for (const route of ["shelf", "find", "about", "studio", "showcase", "air"]) {
    await page.locator(`nav a[href="/${route}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/${route}(?:[?#]|$)`));
    await expect(page.getByRole("main")).toBeVisible();
  }
});

test("MCP guide opens as HTML without navigating to the MCP transport", async ({ page, baseURL }) => {
  const origin = new URL("/", baseURL).origin;
  const serverCard = JSON.parse(readFileSync(new URL("../app/site/.well-known/mcp.json", import.meta.url), "utf8"));
  await page.route((url) => url.origin !== origin || /^\/(?:api\/)?mcp\/?$/.test(url.pathname),
    (route) => route.abort());

  await page.goto("/about");
  const footerLink = page.locator("footer").getByRole("link", { name: "MCP", exact: true });
  await expect(footerLink).toHaveAttribute("href", "/about?tab=mcp");
  const guide = await page.goto(await footerLink.getAttribute("href") as string);
  expect(guide?.status()).toBe(200);
  expect(guide?.headers()["content-type"]).toMatch(/^text\/html\b/i);

  const article = page.locator("main article");
  await expect(article.getByRole("heading", { name: "MCP & AI Agents" })).toBeVisible();
  await expect(article.locator("code").filter({ hasText: serverCard.remotes[0].url }).first()).toBeVisible();
  for (const href of ["/.well-known/mcp.json", "/.well-known/agent-skills/index.json", "/SKILL.md", "/llms.txt"]) {
    await expect(article.locator(`a[href="${href}"]`).first()).toBeVisible();
  }

  await page.goto("/?lang=en#mcp");
  await expect(page).toHaveURL(new URL("/about?lang=en&tab=mcp", origin).href);
  await expect(article.getByRole("heading", { name: "MCP & AI Agents" })).toBeVisible();
  expect((await page.reload())?.status()).toBe(200);
  await expect(article.getByRole("heading", { name: "MCP & AI Agents" })).toBeVisible();
});

test("all 31 catalogue links resolve by key and a shelf opens playable scene records", async ({ page }) => {
  await page.goto("/shelf");
  await expect(page.locator(".shelf .tile")).toHaveCount(31);
  await page.locator('.shelf a[href="/shelf/OST1"]').click();
  await expect(page).toHaveURL(/\/shelf\/OST1/);
  await expect(page.locator(".tracks .track").first()).toBeVisible();
  await expect(page.locator('.tracks a[href*="video="]').first()).toHaveAttribute("href", /channel=tv.*video=[\w-]{11}/);
  await expect(page.locator("main")).not.toContainText("undefined");
});

test("scene search uses English translations and has an explicit empty state", async ({ page }) => {
  await page.goto("/find");
  await page.getByRole("searchbox").fill("Kafka");
  await page.locator("form.search").getByRole("button", { name: /Find|Search/i }).click();
  await expect(page.locator(".find-result").first()).toBeVisible();
  await expect(page.locator(".archive-hits")).toContainText(/Kafka/);
  await page.getByRole("searchbox").fill("zzzz-no-such-book-9999");
  await page.locator("form.search").getByRole("button", { name: /Find|Search/i }).click();
  await expect(page.locator(".find-result")).toHaveCount(0);
  await expect(page.locator("#results-title")).toBeVisible();
  await expect(page.locator("#results-title")).not.toBeEmpty();
});

test("catalogue failure is visible and retryable", async ({ page }) => {
  await page.route("**/data/catalog.json*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.goto("/shelf");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert").getByRole("button")).toBeEnabled();
});

test("Studio clock has twelve selectable wedges and a single live daypart", async ({ page }) => {
  await page.goto("/studio");
  await expect(page.locator(".cw-slice")).toHaveCount(12);
  await expect(page.locator(".cw-slice.is-live")).toHaveCount(1);
  await page.locator('[data-cw-btn="0"]').click();
  await expect(page.locator('[data-cw-btn="0"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".studio-wheel__win")).toHaveText("00:00–02:00");
  await expect(page.locator(".studio-door")).toHaveCount(4);
});

test("Showcase renders 48 bilingual items and filters without losing media controls", async ({ page }) => {
  await page.goto("/showcase");
  await expect(page.locator(".sc-card")).toHaveCount(48);
  await expect(page.locator('.sc-script[lang="ru"]')).toHaveCount(48);
  await expect(page.locator('.sc-script[lang="en"]')).toHaveCount(48);
  await expect(page.locator("audio.sc-audio").first()).toHaveAttribute("controlslist", "nodownload");
  await page.locator('[data-sc-filter="holiday"]').click();
  await expect(page.locator('.sc-card:not([data-sc-kind="holiday"])')).toHaveCount(0);
  await expect(page.locator(".sc-card").first()).toBeVisible();
  await page.locator('[data-sc-filter="all"]').click();
  await expect(page.locator(".sc-card")).toHaveCount(48);
});

test("Hanukkah gallery has ten keyboard-controlled exhibits and correctly ordered lights", async ({ page }) => {
  await page.goto("/hanukkah?hn=preview&hn-lights=8");
  await expect(page.getByRole("tab")).toHaveCount(10);
  await expect(page.locator(".hn-tube")).toHaveCount(9);
  expect(await page.locator(".hn-tube small").allTextContents()).toEqual(["08", "07", "06", "05", "S", "04", "03", "02", "01"]);
  await page.getByRole("tab").first().focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab").last()).toHaveAttribute("aria-selected", "true");
  await page.locator("#exhibit-action").click();
  await expect(page.locator("#exhibit-result")).not.toBeEmpty();
});

test("RU/EN toggle changes the current page and document language", async ({ page }) => {
  await page.goto("/studio");
  await page.locator(".lang").selectOption("ru");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.locator("#h-studio")).toHaveText("Открытая аппаратная");
  await page.locator(".lang").selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("YouTube iframe ancestors remain free of transforms, filters and masks in every chassis", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).YT = { Player: class {
      frame: HTMLIFrameElement;
      options: any;
      constructor(frame: HTMLIFrameElement, options: any) {
        this.frame = frame; this.options = options;
        queueMicrotask(() => options.events.onReady({ target: this }));
      }
      getIframe() { return this.frame; }
      playVideo() { this.options.events.onStateChange?.({ data: 1 }); }
      pauseVideo() { this.options.events.onStateChange?.({ data: 2 }); }
      setVolume() {} mute() {} unMute() {} seekTo() {} destroy() { this.frame.remove(); }
    } };
  });
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Test video</title><body>Test video</body>" }));
  await page.goto("/air?channel=tv&video=cKfDDdFM7s0");
  await page.getByRole("button", { name: /Tune in|Resume|Play/i }).first().click();
  await expect(page.locator('iframe[src*="youtube-nocookie.com"]')).toBeVisible();
  for (const variant of [/Atelier/i, /Console/i, /Folio/i]) {
    await page.getByRole("radio", { name: variant }).click();
    const violations = await page.locator('iframe[src*="youtube-nocookie.com"]').evaluate((iframe) => {
      const bad: string[] = [];
      for (let node = iframe.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        for (const property of ["transform", "filter", "backdrop-filter", "mask-image", "clip-path"]) {
          const value = style.getPropertyValue(property);
          if (value && value !== "none") bad.push(`${node.className || node.tagName}:${property}=${value}`);
        }
      }
      return bad;
    });
    expect(violations).toEqual([]);
  }
});

test("mobile and reduced-motion layouts retain readable controls without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/air");
  await expect(page.locator('.top .nav a[href="/shelf"]')).toBeVisible();
  await page.locator('.top .nav a[href="/shelf"]').click();
  await expect(page).toHaveURL(/\/shelf$/);
  for (const route of ["air", "shelf", "studio", "showcase", "hanukkah"]) {
    await page.goto(`/${route}`);
    await expect(page.getByRole("main")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), route).toBe(true);
  }
  await page.goto("/air");
  await expect(page.locator(".onair--card").getByRole("button", { name: "Tune in", exact: true })).toBeInViewport();
  const transition = await page.locator(".set__body").evaluate((node) => getComputedStyle(node).transitionDuration);
  expect(transition.split(",").every((duration) => parseFloat(duration) <= 0.001)).toBe(true);
});

test("mobile live metadata wraps long archive URLs within the viewport", async ({ page }) => {
  const title = "PnoTeq Walter Ditters Sonata Amaj mvt2 · CC BY-SA 3.0: Kaila Rochelle and Kenneth Babb http://commons.wikimedia.org/wiki/User_talk:Kbwickicom001";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/nowplaying[^/]*\.json(?:\?.*)?$/, (route) => route.fulfill({ json: { t: Math.floor(Date.now() / 1000), d: 843, k: "music", p: "jazz", title } }));
  await page.goto("/air");
  await expect(page.locator(".onair__music")).toContainText(title);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const selector of [".onair", ".onair__music", ".performer", ".ident__plate"]) {
    for (const box of await page.locator(selector).evaluateAll((nodes) => nodes.map((node) => ({ left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right })))) {
      expect(box.left, selector).toBeGreaterThanOrEqual(0);
      expect(box.right, selector).toBeLessThanOrEqual(390);
    }
  }
});
