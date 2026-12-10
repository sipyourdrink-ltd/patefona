import { test, expect } from "./fixtures";

const instant = new Date("2026-12-12T12:00:10Z");
const epoch = instant.getTime() / 1000;
const mount = (scope: string, flavor: string) => "/radio-" + scope + (flavor === "warm" ? "-warm" : "") + ".mp3";
const regionPath = /\/nowplaying-(eu|world|kids)\.json$/;
const icePath = /\/status-json\.xsl$/;

test("the same channel has independent grid, playout, mount and audio-return rows", async ({ page }) => {
  await page.clock.install({ time: instant });
  await page.addInitScript(() => {
    const audio: HTMLAudioElement[] = [];
    Object.assign(window, { signalTestMedia: audio });
    window.Audio = new Proxy(window.Audio, { construct(target, args) {
      const node = Reflect.construct(target, args) as HTMLAudioElement;
      audio.push(node);
      return node;
    } });
  });
  const queries: string[] = [];
  await page.route(regionPath, (route) => {
    const path = new URL(route.request().url()).pathname;
    queries.push(path);
    return route.fulfill({ json: { title: "Late quartet", t: epoch - 40, d: 600, p: "mountain", h: "abcd0123456789" } });
  });
  await page.route(icePath, (route) => {
    queries.push("/status-json.xsl");
    const source = ["eu", "world", "kids"].flatMap(scope => ["warm", "clean"].map(flavor => ({ listenurl: mount(scope, flavor), title: scope + " " + flavor })));
    return route.fulfill({ json: { icestats: { source } } });
  });
  await page.goto("/air?lang=en");
  await page.locator(".onair--card").getByRole("button", { name: "Tune in", exact: true }).click();
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  const receiver = () => page.evaluate(() => {
    const audio = (window as typeof window & { signalTestMedia: HTMLAudioElement[] }).signalTestMedia;
    const active = audio.find((node) => !node.paused);
    return active && [audio.indexOf(active), active.currentSrc, active.volume, active.muted];
  });
  const before = await receiver();
  expect(before).toBeTruthy();
  await page.locator('nav a[href="/studio"]').first().click();
  const panel = page.getByRole("region", { name: "Radio signal path" });
  const row = (n: number) => panel.locator(".signal-row").nth(n);
  await expect(panel.locator(".signal-tv a")).toHaveAttribute("href", "https://tv.patefona.com/tv/live.m3u8");
  await expect(panel.locator(".signal-tv")).toContainText("960×720");
  await expect(row(0)).toContainText("The Whole Shelf");
  await expect(row(1)).toContainText("Declared programme differs");
  await expect(row(1)).toContainText("#abcd012345");
  await expect(row(1)).toContainText("11:59:30");
  await expect(row(2)).toContainText("eu warm");
  await expect(row(3)).toContainText("No independent measurement");
  await page.locator('[data-cw-btn="0"]').click();
  await expect(row(0)).toContainText("The Whole Shelf");
  const prefs = await page.evaluate(() => localStorage.getItem("patefona:prefs"));
  await panel.getByLabel("Signal path").selectOption("clean");
  await expect(row(2)).toContainText("eu clean");
  await panel.getByLabel("Channel").selectOption("kids");
  await expect(row(0)).toContainText("Morning Playroom");
  await expect(row(1)).toContainText("/nowplaying-kids.json");
  await expect(row(2)).toContainText("kids clean");
  expect(queries.toSorted()).toEqual(["/nowplaying-eu.json", "/nowplaying-kids.json", "/status-json.xsl"]);
  expect(await page.evaluate(() => localStorage.getItem("patefona:prefs"))).toBe(prefs);
  expect(await receiver()).toEqual(before);
  await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
  await page.clock.fastForward(92_000);
  await expect(row(1)).toHaveAttribute("data-state", "stale");
  await expect(row(2)).toHaveAttribute("data-state", "stale");
  await expect(row(3)).toHaveAttribute("data-state", "unmeasured");
  expect(queries).toHaveLength(3);
});

test("a hung playout read times out while the independent distribution read succeeds", async ({ page }) => {
  await page.clock.install({ time: instant });
  await page.route(regionPath, () => {});
  await page.route(icePath, (route) => route.fulfill({ json: { icestats: { source: { listenurl: "/radio-eu-warm.mp3", title: "Quartet" } } } }));
  await page.goto("/studio?lang=en");
  const panel = page.getByRole("region", { name: "Radio signal path" });
  await expect(panel.locator(".signal-row").nth(2)).toHaveAttribute("data-state", "listed");
  await expect(panel.locator(".signal-row").nth(1)).toHaveAttribute("data-state", "loading");
  await page.clock.fastForward(8100);
  await expect(panel.locator(".signal-row").nth(1)).toHaveAttribute("data-state", "missing");
  await expect(panel.locator(".signal-row").nth(3)).toHaveAttribute("data-state", "unmeasured");
});

test("a delayed previous channel and duplicate mount cannot fill the new selection", async ({ page }) => {
  await page.clock.install({ time: instant });
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  await page.route(regionPath, async (route) => {
    const eu = route.request().url().includes("-eu.");
    if (eu) await delayed;
    await route.fulfill({ json: { title: eu ? "Old EU channel" : "Wrong channel", scope: eu ? "eu" : "kids", t: epoch, d: 90 } }).catch(() => {});
  });
  await page.route(icePath, (route) => route.fulfill({ json: { icestats: { source: [1, 2].map(i => ({ listenurl: "/radio-world-warm.mp3", title: "Duplicate " + i })) } } }));
  await page.goto("/studio?lang=en");
  const panel = page.getByRole("region", { name: "Radio signal path" });
  await panel.getByLabel("Channel").selectOption("world");
  await expect(panel).toContainText("Channel mismatch");
  release();
  await expect(panel).toContainText("Ambiguous mount");
  await expect(panel).not.toContainText("Old EU channel");
  await expect(panel).not.toContainText("Wrong channel");
  await expect(panel).not.toContainText("Duplicate 1");
});

test.describe("mobile Russian observations", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("a failed status read and missing slot time stay separate from audio", async ({ page }) => {
    await page.route(regionPath, (route) => route.fulfill({ json: { title: "Архивная запись" } }));
    await page.route(icePath, (route) => route.fulfill({ status: 503, body: "{}" }));
    await page.goto("/studio?lang=ru");
    const panel = page.getByRole("region", { name: "Тракт радиосигнала" });
    await expect(panel).toContainText("Время слота неизвестно");
    await expect(panel.locator(".signal-row").nth(2)).toHaveAttribute("data-state", "missing");
    await expect(panel).toContainText("Нет независимого замера");
    await expect(panel).toContainText("КВН-49");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.route(icePath, (route) => route.fulfill({ json: { icestats: { source: { listenurl: "/radio-eu-warm.mp3", title: "Квартет" } } } }));
    await panel.getByRole("button", { name: "Обновить" }).tap();
    await expect(panel).toContainText("Название ICY · Квартет");
  });
});
