import { test, expect } from "./fixtures";

declare global {
  interface Window {
    broadcastCodeProbe: {
      contexts: AudioContext[];
      microphones: number;
      sounds: { duration: number; peak: number }[];
    };
  }
}

test("the scope-less radio feed sends one real lazy-loaded sound without requesting a microphone", async ({ page }) => {
  const codecRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/ggwave-[^/]+\.js$/.test(new URL(request.url()).pathname)) codecRequests.push(request.url());
  });
  await page.addInitScript(() => {
    const probe: Window["broadcastCodeProbe"] = { contexts: [], microphones: 0, sounds: [] };
    window.broadcastCodeProbe = probe;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: () => {
      probe.microphones++;
      return Promise.reject(new Error("The sender must not request a microphone"));
    } });
    window.AudioContext = new Proxy(window.AudioContext, {
      construct(target, args) {
        const context = Reflect.construct(target, args) as AudioContext;
        probe.contexts.push(context);
        const create = context.createBufferSource.bind(context);
        context.createBufferSource = () => {
          const source = create();
          const start = source.start.bind(source);
          source.start = (...startArgs) => {
            const buffer = source.buffer;
            if (buffer) {
              let peak = 0;
              for (const sample of buffer.getChannelData(0)) peak = Math.max(peak, Math.abs(sample));
              probe.sounds.push({ duration: buffer.duration, peak });
            }
            start(...startArgs);
          };
          return source;
        };
        return context;
      },
    });
  });

  await page.goto("/studio");
  const drawer = page.getByRole("button", { name: /Broadcast code by sound/ });
  await expect(drawer).toBeVisible();
  expect(codecRequests).toEqual([]);
  const before = await page.evaluate(() => window.broadcastCodeProbe.contexts.length);
  await drawer.click();
  await expect(drawer).toHaveAttribute("aria-expanded", "true");
  expect(codecRequests).toEqual([]);
  expect(await page.evaluate(() => window.broadcastCodeProbe.contexts.length)).toBe(before);

  await page.getByRole("button", { name: "Play radio code" }).click();
  const stage = page.locator(".broadcast-code [data-stage]");
  await expect(stage).toHaveAttribute("data-stage", "playing", { timeout: 10_000 });
  await expect(page.getByLabel("Transmitted code")).toHaveText(/^PF1:radio:jazz:c44ec9f2303:[0-9a-z]+$/);
  await expect(page.locator(".broadcast-code__snapshot")).toContainText("Smoke test orchestra — Pictures at an Exhibition");
  expect(codecRequests).toHaveLength(1);
  await expect(stage).toHaveAttribute("data-stage", "done", { timeout: 15_000 });
  await expect.poll(() => page.evaluate((index) => window.broadcastCodeProbe.contexts.slice(index).map(context => context.state), before))
    .toEqual(["closed"]);
  const probe = await page.evaluate(() => ({ microphones: window.broadcastCodeProbe.microphones, sounds: window.broadcastCodeProbe.sounds }));
  expect(probe.microphones).toBe(0);
  expect(probe.sounds).toHaveLength(1);
  expect(probe.sounds[0].duration).toBeGreaterThan(0.5);
  expect(probe.sounds[0].duration).toBeLessThanOrEqual(10);
  expect(probe.sounds[0].peak).toBeGreaterThan(0.01);
  expect(probe.sounds[0].peak).toBeLessThanOrEqual(1);
});
