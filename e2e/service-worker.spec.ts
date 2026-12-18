import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("a listener with an old shell can select the 1998 receiver and reopen it offline", async ({ page, context }) => {
  await page.route("**/legacy.html", route => route.fulfill({ contentType: "text/html", body: "<title>Legacy</title>" }));
  await page.goto("/legacy.html");
  await page.evaluate(async () => {
    const old = await caches.open("patefona-shell-v1");
    await old.put("/index.html", new Response("Legacy"));
    localStorage.setItem("patefona:prefs", JSON.stringify({ skin: "ap1926", lang: "en" }));
  });
  await page.goto("/air");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
  await expect.poll(() => page.evaluate(() => caches.has("patefona-shell-v1"))).toBe(false);
  await expect(page.locator("html")).toHaveAttribute("data-skin", "ap1926");
  await page.getByRole("radio", { name: "Digital deck 1998" }).click();
  await expect(page.locator(".classic-clock")).toBeVisible();
  await context.setOffline(true);
  await page.goto("/air");
  await expect(page.locator(".classic-clock")).toBeVisible();
  await page.goto("/air?skin=plain");
  await expect(page.locator("html")).toHaveAttribute("data-skin", "plain");
  await page.goto("/air?skin=classic");
  await expect(page.locator(".classic-clock")).toBeVisible();
});

test("the installed worker caches the app and refreshes data without storing live responses", async ({ context, page }) => {
  const dataPath = "/data/pwa-test.json";
  const livePaths = ["/radio-pwa.mp3", "/nowplaying-pwa.json", "/api/pwa.json", "/tv-proxy/pwa.json"];
  const external = "https://pwa-fixture.invalid/data.json";
  let version = 1;
  let offline = false;

  await context.route((url) => url.pathname === dataPath || livePaths.includes(url.pathname) || url.href === external, (route) => {
    if (offline) return route.abort("internetdisconnected");
    return route.fulfill({
      json: { version },
      headers: { "access-control-allow-origin": "*", "cache-control": "no-store" },
    });
  });
  await page.goto("/about");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
  const origin = new URL(page.url()).origin;
  const registration = await page.evaluate(async () => {
    const active = await navigator.serviceWorker.ready;
    return { scope: active.scope, script: active.active?.scriptURL };
  });
  expect(registration).toEqual({ scope: origin + "/", script: origin + "/sw.js" });

  const readVersion = (url: string) => page.evaluate(async (path) => (await (await fetch(path)).json()).version, url);
  expect(await readVersion(dataPath)).toBe(1);
  version = 2;
  expect(await readVersion(dataPath)).toBe(2);
  await expect.poll(() => page.evaluate(async (path) => {
    const hit = await (await caches.open("patefona-data")).match(path);
    return hit && (await hit.json()).version;
  }, dataPath)).toBe(2);

  for (const path of [...livePaths, external]) {
    expect(await readVersion(path)).toBe(2);
    expect(await page.evaluate(async (url) => Boolean(await caches.match(url)), path)).toBe(false);
  }

  offline = true;
  await context.setOffline(true);
  await page.goto("/find");
  await expect(page.locator("#scene-query")).toBeVisible();
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
    const response = await fetch(link.href);
    const manifest = await response.json();
    const icons = await Promise.all(manifest.icons.map(async (icon: { src: string }) => (await fetch(icon.src)).ok));
    return { path: new URL(link.href).pathname, scope: manifest.scope, icons };
  });
  expect(manifest).toEqual({ path: "/manifest.webmanifest", scope: "/", icons: [true, true, true, true] });
  expect(await readVersion(dataPath)).toBe(2);

  for (const path of [...livePaths, external]) {
    await expect(page.evaluate(async (url) => (await fetch(url)).status, path)).rejects.toThrow();
  }
  const directNavigation = await context.newPage();
  await expect(directNavigation.goto("/api/pwa.json")).rejects.toThrow();
});

test("the controlled 404 route keeps its status online and has a 404 document offline", async ({ context, page, request }) => {
  const staticPage = await request.get("/404.html");
  expect(staticPage.status()).toBe(200);
  const errorDocument = await staticPage.body();
  const unknown = "/service-worker-fixture-unknown";
  const missingAsset = "/assets/__service_worker_fixture_missing__.js";
  const ordinaryMissingPaths = ["/404/", unknown, missingAsset];
  let offline = false;

  // Use nginx when available. Vite preview needs a fixture for the origin 404.
  const origin404 = await request.get("/404");
  if (origin404.status() !== 404 || !(await origin404.body()).equals(errorDocument)) {
    await context.route((url) => ["/404", ...ordinaryMissingPaths].includes(url.pathname), (route) => {
      if (offline) return route.abort("internetdisconnected");
      return route.fulfill({ status: 404, contentType: "text/html; charset=utf-8", body: errorDocument });
    });
  }
  await page.goto("/about");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");

  const tab = await context.newPage();
  for (const path of ["/404", "/404?lang=en", ...ordinaryMissingPaths, "/404.html"]) {
    const response = (await tab.goto(path))!;
    expect.soft(response.status(), `Online ${path}`).toBe(path === "/404.html" ? 200 : 404);
    expect.soft((await response.body()).equals(errorDocument), `Body of ${path}`).toBe(true);
  }

  offline = true;
  await context.setOffline(true);
  for (const path of ["/404", "/404.html", "/404?lang=ru"]) {
    const response = (await tab.goto(path))!;
    expect.soft(response.status(), `Offline ${path}`).toBe(path === "/404.html" ? 200 : 404);
    expect.soft(response.fromServiceWorker(), `Offline worker response for ${path}`).toBe(true);
    expect.soft((await response.body()).equals(errorDocument), `Offline body of ${path}`).toBe(true);
  }
  await expect(tab.goto(unknown)).rejects.toThrow();
  await expect(tab.goto("/404/")).rejects.toThrow();
});

test("preserves the precached /index aliases online and offline", async ({ context, page, request }) => {
  const shell = await request.get("/index.html");
  expect(shell.status()).toBe(200);
  const shellBody = await shell.body();
  await page.goto("/about");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");

  const tab = await context.newPage();
  for (const offline of [false, true]) {
    await context.setOffline(offline);
    for (const path of ["/index", "/index?utm_source=sw-regression", "/index.html", "/"]) {
      const response = (await tab.goto(path))!;
      const navigation = `${offline ? "Offline" : "Online"} ${path}`;
      expect.soft(response.status(), navigation).toBe(200);
      expect.soft(response.fromServiceWorker(), navigation).toBe(true);
      expect.soft((await response.body()).equals(shellBody), navigation).toBe(true);
    }
  }
});
