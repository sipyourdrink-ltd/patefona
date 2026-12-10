import { test, expect } from "./fixtures";

declare global {
  interface Window {
    radioKeys: {
      actions: () => MediaSessionAction[];
      press: (action: MediaSessionAction) => void;
    };
  }
}

test.beforeEach(async ({ page }) => {
  // Keep the real Chromium MediaSession. Dispatch its registered callbacks
  // directly because headless browsers have no physical lock screen or headset.
  await page.addInitScript(() => {
    const register = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    const actions = new Map<MediaSessionAction, MediaSessionActionHandler>();
    navigator.mediaSession.setActionHandler = (action, handler) => {
      register(action, handler);
      if (handler) actions.set(action, handler); else actions.delete(action);
    };
    window.radioKeys = {
      actions: () => [...actions.keys()].sort(),
      press: (action) => actions.get(action)?.({ action }),
    };
  });
});

test("Radio and Kids publish native metadata and their media keys control only the selected stream", async ({ page }, info) => {
  await page.route("**/nowplaying-kids.json", (route) => route.fulfill({ json: { title: "Kids fixture · Evening song", p: "bedtime" } }));
  await page.goto("/air?channel=radio&lang=en");
  const state = () => page.evaluate(() => ({
    state: navigator.mediaSession.playbackState,
    title: navigator.mediaSession.metadata?.title ?? null,
    album: navigator.mediaSession.metadata?.album ?? null,
    actions: window.radioKeys.actions(),
  }));
  const press = (action: MediaSessionAction) => page.evaluate((key) => window.radioKeys.press(key), action);
  const onAir = page.locator(".onair--card");
  const stopped = { state: "none", title: null, album: null, actions: [] };
  await expect(onAir).toContainText("Pictures at an Exhibition");
  expect(await state()).toEqual(stopped);
  await onAir.getByRole("button", { name: "Tune in", exact: true }).click();
  await expect.poll(state).toMatchObject({
    state: "playing", title: "Smoke test orchestra — Pictures at an Exhibition", album: "Patefona · Radio · Jazz on Bones",
    actions: ["pause", "play", "stop"],
  });
  const radio = await state();
  await page.locator('nav a[href="/shelf"]').first().click();
  await press("pause");
  await expect.poll(state).toMatchObject({ state: "paused" });
  await press("play");
  await expect.poll(state).toMatchObject({ state: "playing" });
  await press("stop");
  await expect.poll(state).toEqual(stopped);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.locator('nav a[href="/air"]').first().click();
  await expect(onAir.getByRole("button", { name: "Tune in", exact: true })).toBeVisible();
  await onAir.getByRole("radio", { name: "Music Box 0+", exact: true }).click();
  await expect(onAir).toContainText("Kids fixture");
  expect(await state()).toEqual(stopped);
  await onAir.getByRole("button", { name: "Tune in", exact: true }).click();
  await expect.poll(state).toMatchObject({ state: "playing", title: "Kids fixture · Evening song", album: /Music Box 0\+/ });
  const kids = await state();
  await onAir.getByRole("radio", { name: "EMPTY-V: 1948", exact: true }).click();
  await expect.poll(state).toEqual(stopped);
  await info.attach("chromium-media-session", {
    contentType: "application/json",
    body: Buffer.from(JSON.stringify({ radio, kids, afterTvSelection: await state() }, null, 2)),
  });
});

for (const outcome of ["commit", "cancel"] as const) {
  test(`a delayed native Kids response cannot publish its track before the deck can play (${outcome})`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "AudioContext", { configurable: true, value: undefined });
      Object.defineProperty(window, "webkitAudioContext", { configurable: true, value: undefined });
    });
    await page.route("**/nowplaying-kids.json", (route) => route.fulfill({ json: { title: "New Kids recording", p: "bedtime" } }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/radio-kids-warm.mp3*", async (route) => { await gate; await route.fallback(); });
    await page.goto("/air?lang=en&channel=radio");
    const card = page.locator(".onair--card");
    const current = () => page.evaluate(() => ({
      title: navigator.mediaSession.metadata?.title ?? null,
      controls: window.radioKeys.actions(),
      state: navigator.mediaSession.playbackState,
    }));
    await card.getByRole("button", { name: "Tune in", exact: true }).click();
    await expect.poll(current).toMatchObject({ state: "playing", title: "Smoke test orchestra — Pictures at an Exhibition" });
    const requested = page.waitForRequest("**/radio-kids-warm.mp3*");
    await card.getByRole("radio", { name: "Music Box 0+", exact: true }).click();
    await requested;
    await expect(card).toContainText("New Kids recording");
    try {
      // The selected-channel feed is already fresh but Kids has received zero audio bytes.
      expect(await current()).toEqual({ state: "playing", title: null, controls: ["pause", "play", "stop"] });
      if (outcome === "cancel") {
        await page.evaluate(() => window.radioKeys.press("stop"));
        await expect.poll(current).toEqual({ state: "none", title: null, controls: [] });
      }
    } finally {
      release();
    }
    if (outcome === "commit") {
      await expect.poll(current).toMatchObject({ state: "playing", title: "New Kids recording" });
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(card.getByRole("button", { name: "Tune in", exact: true })).toBeVisible();
      expect(await current()).toEqual({ state: "none", title: null, controls: [] });
    }
  });
}
