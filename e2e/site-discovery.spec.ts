import { expect, test } from "./fixtures";

const apex = "https://patefona.com";

test("public SPA pages render one canonical without changing player navigation", async ({ page }) => {
  const canonical = page.locator('head link[rel="canonical"]');
  // The shared fixture preselects English unless the URL overrides it.
  const documents = [
    ["/?lang=en", "/"],
    ["/#air", "/"],
    ["/air?channel=radio", "/"],
    ["/about/", "/about"],
    ["/?lang=en#about", "/about"],
    ["/streams?lang=en", "/streams"],
    ["/credits", "/credits"],
    ["/terms", "/terms"],
    ["/privacy", "/privacy"],
  ];

  for (const [url, path] of documents) {
    await test.step(url, async () => {
      const response = await page.goto(url);
      expect(response?.status()).toBe(200);
      await expect(canonical).toHaveCount(1);
      await expect(canonical).toHaveAttribute("href", apex + path + "?lang=en");
    });
  }

  await page.locator('footer a[href="/about"]').click();
  await expect(canonical).toHaveCount(1);
  await expect(canonical).toHaveAttribute("href", apex + "/about?lang=en");
  await page.getByRole("link", { name: "Patefona", exact: true }).click();
  await expect(page).toHaveURL(/\/air$/);
  await expect(canonical).toHaveAttribute("href", apex + "/?lang=en");
  await page.locator('header a[href="/studio"]').click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.locator(".studio-wheel")).toBeVisible();
  await expect(canonical).toHaveCount(0);
});

test("the guide tab never inherits the About canonical", async ({ page }) => {
  const canonical = page.locator('head link[rel="canonical"]');
  await page.goto("/about?tab=mcp&lang=en");
  await expect(page.locator("main article")).toBeVisible();
  await expect(canonical).toHaveCount(0);

  await page.goto("/about?lang=en");
  await expect(canonical).toHaveCount(1);
  await expect(canonical).toHaveAttribute("href", apex + "/about?lang=en");
  await page.evaluate(() => { window.location.hash = "about?tab=mcp&lang=en"; });
  await expect(page).toHaveURL(/\/about\?tab=mcp&lang=en$/);
  await expect(canonical).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/about\?lang=en$/);
  await expect(canonical).toHaveCount(1);
  await expect(canonical).toHaveAttribute("href", apex + "/about?lang=en");
});

test("the public crawler policy points to the deployed sitemap once", async ({ request }) => {
  const response = await request.get("/robots.txt");
  expect(response.ok()).toBe(true);
  const directives = (await response.text()).split(/\r?\n/).filter(line => /^sitemap:/i.test(line));
  expect(directives).toEqual([`Sitemap: ${apex}/sitemap.xml`]);
});

test("Alex Chernysh authors and publishes the site and station under the Sip Your Drink brand", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const data = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  expect(data).not.toBeNull();
  const graph = JSON.parse(data![1])["@graph"];
  const byId = (id: string) => graph.filter((entity: Record<string, unknown>) => entity["@id"] === id);
  const brand = { "@id": "https://sipyourdrink.ltd/#brand" };
  const author = { "@id": "https://alexchernysh.com/#person" };
  expect(byId(apex + "/#station")).toEqual([expect.objectContaining({
    "@type": ["RadioStation", "WebApplication"], author, publisher: author,
  })]);
  expect(byId(apex + "/#website")).toEqual([expect.objectContaining({
    author, publisher: author, about: { "@id": apex + "/#station" },
  })]);
  expect(byId(brand["@id"])).toEqual([expect.objectContaining({ "@type": "Brand", name: "Sip Your Drink" })]);
  expect(byId("https://sipyourdrink.ltd/#organization")).toEqual([]);
  expect(byId(author["@id"])).toEqual([expect.objectContaining({ "@type": "Person", name: "Alex Chernysh", brand })]);
});

for (const [lang, channel, terms, privacy] of [
  ["ru", "kids", "Условия использования", "Политика приватности"],
  ["en", "radio", "Terms of Use", "Privacy Policy"],
]) {
  test(`legal notices stay reachable in the ${lang} ${channel} footer`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/air?lang=${lang}&channel=${channel}`);
    for (const [path, title] of [["/terms", terms], ["/privacy", privacy]]) {
      await page.locator(`footer a[href="${path}"]`).click();
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
      await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", apex + path + "?lang=" + lang);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
    }
  });
}

test("legacy guide links select the requested language without persisting it", async ({ page }) => {
  await page.goto("/?lang=ru");
  await page.evaluate(() => localStorage.removeItem("patefona:prefs"));
  await page.evaluate(() => { window.location.hash = "mcp?lang=en"; });
  await expect(page).toHaveURL(/\/about\?lang=en&tab=mcp$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: "MCP & AI Agents", exact: true })).toBeVisible();
  await expect(page.locator('head link[rel="canonical"], head link[hreflang]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("patefona:prefs"))).toBeNull();
  await page.goto("/#mcp?lang=ru");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.getByRole("heading", { name: "Для ИИ-агентов и MCP", exact: true })).toBeVisible();
  await page.goto("/#mcp?lang=en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: "MCP & AI Agents", exact: true })).toBeVisible();
});

test("the trailing slash receiver renders and links to the matching language", async ({ page }) => {
  for (const lang of ["ru", "en"]) {
    await page.goto(`/air/?lang=${lang}`);
    await expect(page.locator("main .onair__program")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", apex + "/?lang=" + lang);
  }
});

test("language alternatives stay reciprocal on public articles and disappear on private views", async ({ page }) => {
  const canonical = page.locator('head link[rel="canonical"]');
  const alternatives = page.locator('head link[rel="alternate"][hreflang]');
  for (const path of ["/", "/terms", "/privacy", "/about", "/streams", "/credits"]) {
    for (const lang of ["ru", "en"]) {
      await page.goto(`${path}?lang=${lang}`);
      await expect(alternatives).toHaveCount(path === "/" ? 5 : 3);
      for (const code of ["ru", "en", "x-default"]) {
        const link = page.locator(`head link[rel="alternate"][hreflang="${code}"]`);
        await expect(link).toHaveAttribute("href", apex + path + (code === "x-default" ? "" : "?lang=" + code));
      }
      await expect(canonical).toHaveAttribute("href", apex + path + "?lang=" + lang);
    }
  }
  await page.goto("/about?lang=en&channel=radio");
  await page.locator(".lang").selectOption("ru");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(canonical).toHaveAttribute("href", apex + "/about?lang=ru");
  await expect(page).toHaveURL(/\/about\?lang=ru&channel=radio$/);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await page.locator('footer a[href="/about?tab=mcp"]').click();
  await expect(alternatives).toHaveCount(0);
  await expect(canonical).toHaveCount(0);
});

test("the Russian alternate overrides saved English without changing the saved preference", async ({ page }) => {
  // Use the fixture's saved English to test a real visitor following each published link.
  const root = page.locator("html");
  const canonical = page.locator('head link[rel="canonical"]');
  for (const path of ["/", "/terms", "/privacy", "/about", "/streams", "/credits"]) {
    await page.goto(path);
    await expect(root).toHaveAttribute("lang", "en");
    const saved = await page.evaluate(() => localStorage.getItem("patefona:prefs"));
    expect(JSON.parse(saved!).lang).toBe("en");
    for (const [code, lang] of [["ru", "ru"], ["en", "en"], ["ru", "ru"], ["x-default", "en"]]) {
      const link = page.locator(`head link[rel="alternate"][hreflang="${code}"]`);
      await expect(link).toHaveCount(1);
      const url = new URL((await link.getAttribute("href"))!);
      expect(url.origin).toBe(apex);
      expect(url.pathname).toBe(path);
      await page.goto(url.pathname + url.search);
      await expect(root).toHaveAttribute("lang", lang);
      await expect(canonical).toHaveAttribute("href", apex + path + "?lang=" + lang);
      expect(await page.evaluate(() => localStorage.getItem("patefona:prefs"))).toBe(saved);
    }
  }
});
