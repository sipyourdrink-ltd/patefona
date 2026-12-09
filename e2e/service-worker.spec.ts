import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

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
