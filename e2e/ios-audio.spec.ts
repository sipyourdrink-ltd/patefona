import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// Chromium capability simulation. Safari and Brave on physical iPhones still
// need a listening check. An advancing clock cannot establish audibility.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function installYoutubeFixture(page: Page, initiallyMuted = true) {
  await page.addInitScript((initiallyMuted) => {
    const refuse = initiallyMuted && localStorage.getItem("patefona:volume:tv") === "0";
    const trace = { muted: initiallyMuted && !refuse, attempts: 0, writes: 0, commands: 0, refuse, deferMute: false };
    Object.assign(window, { trace, YT: { Player: class {
      private destroyed = false;
      constructor(private frame: HTMLIFrameElement, private options: { events: {
        onReady(event: unknown): void; onStateChange(event: unknown): void; onAutoplayBlocked(): void;
      } }) { queueMicrotask(() => options.events.onReady({ target: this })); }
      getIframe() { return this.frame; }
      playVideo() {
        if (++trace.attempts === 1) this.options.events.onAutoplayBlocked();
        else this.options.events.onStateChange({ data: 1 });
      }
      pauseVideo() { this.options.events.onStateChange({ data: 2 }); }
      setVolume() { trace.writes++; }
      isMuted() {
        if (this.destroyed) throw new Error("Player destroyed");
        return trace.muted;
      }
      mute() { trace.commands++; if (!trace.refuse && !trace.deferMute) trace.muted = true; }
      unMute() { trace.commands++; if (!trace.refuse) trace.muted = false; }
      destroy() { this.destroyed = true; this.frame.remove(); }
    } } });
  }, initiallyMuted);
  await page.route("https://www.youtube-nocookie.com/**", route =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><body>Fixture</body>" }));
}

for (const wide of [false, true]) {
  const label = wide ? "TV layout" : "cabinet";
  const root = wide ? ".tv-ctl" : ".set__deck";
  const query = wide ? "&layout=tv" : "";

  test.describe(label, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "platform", { value: "iPhone" });
        Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile Safari/604.1" });
        const evidence = { writes: 0, audio: [] as HTMLAudioElement[] };
        Object.assign(window, { evidence });
        Object.defineProperty(HTMLMediaElement.prototype, "volume", {
          get: () => 1, set: () => { evidence.writes++; }, configurable: true,
        });
        window.Audio = new Proxy(window.Audio, {
          construct(target, args) {
            const audio = new target(...args);
            evidence.audio.push(audio);
            return audio;
          },
        });
      });
    });

    test("hardware volume, native radio retune and real mute through pause", async ({ page }, info) => {
      await page.goto("/air?lang=en&channel=radio" + query);
      const controls = page.locator(root);
      const play = page.locator(wide ? root : ".set__caption").getByRole("button", { name: "Tune in" });
      await play.tap();
      await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
      await info.attach("radio-controls", { body: await controls.screenshot(), contentType: "image/png" });
      await expect(controls.getByRole("slider")).toHaveCount(0);
      await expect(controls).not.toContainText("%");
      await expect(controls).toContainText("Use hardware buttons for volume");
      const sample = () => page.evaluate(() => {
        const { audio, writes } = (window as unknown as { evidence: { audio: HTMLAudioElement[]; writes: number } }).evidence;
        const running = audio.filter(item => !item.paused);
        return { writes, active: running.length, index: audio.indexOf(running[0]), path: running[0] && new URL(running[0].src).pathname, muted: running[0]?.muted };
      });
      const start = await sample();
      expect(start).toMatchObject({ writes: 0, active: 1, path: "/radio-warm.mp3", muted: false });
      await controls.getByRole("button", { name: "Mute", exact: true }).tap();
      expect((await sample()).muted).toBe(true);
      if (wide) await controls.getByRole("combobox", { name: "Tone" }).selectOption("clean");
      else await controls.getByRole("radio", { name: "Clean" }).tap();
      await expect.poll(sample).toEqual({ ...start, path: "/radio.mp3", muted: true });
      await page.locator(wide ? root : ".set__caption").getByRole("button", { name: "Pause" }).tap();
      await expect.poll(async () => (await sample()).active).toBe(0);
      await play.tap();
      await expect.poll(sample).toEqual({ ...start, path: "/radio.mp3", muted: true });
      await controls.getByRole("button", { name: "Unmute" }).tap();
      await expect.poll(sample).toEqual({ ...start, path: "/radio.mp3" });
    });

    test("native HLS clean/AM changes track in place without losing mute", async ({ page }, info) => {
      // Emulate a shared HLS presentation. The existing receiver-programming
      // tests cover actual decoded signal, this case covers WebKit's API.
      await page.addInitScript(() => {
        const tracks = [{ label: "Clean", enabled: true }, { label: "AM 1926", enabled: false }];
        const video = HTMLVideoElement.prototype;
        Object.defineProperties(video, {
          src: {
            get(this: HTMLVideoElement) { return this.dataset.mockSrc ?? ""; },
            set(this: HTMLVideoElement, value: string) { this.dataset.mockSrc = value; },
          },
          audioTracks: { get: () => tracks },
          canPlayType: { value: () => "probably" },
          readyState: { get: () => 4 },
          paused: { get: () => false },
          play: { value(this: HTMLVideoElement) {
            this.dispatchEvent(new Event("playing"));
            return Promise.resolve();
          } },
        });
      });
      await page.goto("/air?lang=en&channel=tv1948" + query);
      const controls = page.locator(root);
      const toolbar = page.locator(wide ? root : ".set__caption");
      const video = page.locator(".hls-video");
      const first = await video.elementHandle();
      const state = () => video.evaluate((node, original) => {
        const media = node as HTMLVideoElement & { audioTracks: { enabled: boolean }[] };
        return [media === original, media.muted, ...media.audioTracks.map(t => t.enabled)];
      }, first);
      await toolbar.getByRole("button", { name: "Tune in" }).tap();
      await expect(controls.getByRole("slider")).toHaveCount(0);
      await controls.getByRole("button", { name: "Mute", exact: true }).tap();
      expect(await state()).toEqual([true, true, true, false]);
      if (wide) await controls.getByRole("combobox", { name: "Tone" }).selectOption("am");
      else await controls.getByRole("radio", { name: "AM 1926" }).tap();
      expect(await state()).toEqual([true, true, false, true]);
      await controls.getByRole("button", { name: "Unmute" }).tap();
      expect(await state()).toEqual([true, false, false, true]);
      if (wide) await controls.getByRole("combobox", { name: "Tone" }).selectOption("clean");
      else await controls.getByRole("radio", { name: "Clean" }).tap();
      expect(await state()).toEqual([true, false, true, false]);
      expect(await page.evaluate(() => (window as any).evidence.writes)).toBe(0);
      await info.attach("hls-controls", { body: await controls.screenshot(), contentType: "image/png" });
    });

    test("tracks mute changes made inside the playing YouTube frame", async ({ page }) => {
      await installYoutubeFixture(page, false);
      await page.goto("/air?channel=tv&lang=en&video=cKfDDdFM7s0" + query);
      const controls = page.locator(root);
      const play = page.locator(wide ? root : ".set__caption").getByRole("button", { name: "Tune in" });
      await play.tap();
      await expect(play).toBeVisible();
      await play.tap();
      await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
      await expect(controls.getByRole("button", { name: "Mute", exact: true })).toBeVisible();
      // The native control does not emit a YouTube playback-state change.
      await page.evaluate(() => { (window as any).trace.muted = true; });
      const unmute = controls.getByRole("button", { name: "Unmute", exact: true });
      await expect(unmute).toBeVisible();
      await unmute.tap();
      expect(await page.evaluate(() => (window as any).trace)).toMatchObject({
        muted: false, commands: 1, attempts: 2, writes: 0,
      });
      // If the iframe changes between reads, a button still labelled Mute must not unmute it.
      const mute = controls.getByRole("button", { name: "Mute", exact: true });
      await expect(mute).toBeVisible();
      expect(await mute.evaluate(button => {
        const trace = (window as any).trace;
        trace.muted = true;
        (button as HTMLButtonElement).click();
        return [trace.muted, trace.commands];
      })).toEqual([true, 1]);
    });

    for (const source of ["synchronous", "delayed", "iframe", "refused"] as const) {
      test(`preserves the confirmed TV mute on channel change (${source})`, async ({ page }) => {
        await installYoutubeFixture(page, false);
        const url = "/air?channel=tv&lang=en&video=cKfDDdFM7s0" + query;
        await page.goto(url);
        const controls = page.locator(root);
        const play = page.locator(wide ? root : ".set__caption").getByRole("button", { name: "Tune in" });
        await play.tap();
        await expect(play).toBeVisible();
        await play.tap();
        await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
        const channel = wide ? controls.getByRole("combobox", { name: "Broadcast channel" })
          : page.locator(".onair--card").getByRole("radio", { name: "Radio", exact: true });
        if (source === "iframe") {
          // Change the native control just before React handles the real channel switch.
          // Both run within one browser event, so the polling timer cannot observe it.
          await channel.evaluate(control => control.addEventListener(
            control.tagName === "SELECT" ? "change" : "click",
            () => { (window as any).trace.muted = true; }, { capture: true, once: true },
          ));
        } else {
          await page.evaluate(mode => {
            (window as any).trace.deferMute = mode === "delayed";
            (window as any).trace.refuse = mode === "refused";
          }, source);
          await controls.getByRole("button", { name: "Mute", exact: true }).tap();
          if (source === "delayed") {
            expect(await page.evaluate(() => localStorage.getItem("patefona:volume:tv"))).toBeNull();
            await page.evaluate(() => { (window as any).trace.muted = true; });
          }
        }
        if (wide) await channel.selectOption("radio"); else await channel.tap();
        await expect(controls.getByRole("button", { name: "Mute", exact: true })).toBeVisible();
        const saved = source !== "refused";
        expect(await page.evaluate(() => [localStorage.getItem("patefona:volume:tv"), localStorage.getItem("patefona:volume:radio")])).toEqual([saved ? "0" : null, null]);
        await page.goto(url);
        expect(await page.evaluate(() => (window as any).trace.attempts)).toBe(0);
        await play.tap();
        await expect.poll(() => page.evaluate(() => (window as any).trace)).toMatchObject({
          muted: saved, commands: saved ? 1 : 0, attempts: 1, writes: 0,
        });
      });
    }

    test("YouTube respects iframe mute, blocked playback and refused commands", async ({ page }, info) => {
      await installYoutubeFixture(page);
      await page.goto("/air?channel=tv&lang=en&video=cKfDDdFM7s0" + query);
      const controls = page.locator(root);
      const play = page.locator(wide ? root : ".set__caption").getByRole("button", { name: "Tune in" });
      const trace = () => page.evaluate(() => (window as any).trace);
      await play.tap();
      await expect.poll(trace).toMatchObject({ attempts: 1, commands: 0, writes: 0 });
      await expect(play).toBeVisible();
      await play.tap();
      await expect(page.locator(".set")).toHaveAttribute("data-status", "playing");
      await expect(controls).toContainText("unavailable for YouTube");
      await expect(controls.getByRole("slider")).toHaveCount(0);
      await controls.getByRole("button", { name: "Unmute" }).tap();
      await expect.poll(trace).toMatchObject({ commands: 1, muted: false, writes: 0 });
      const mute = controls.getByRole("button", { name: "Mute", exact: true });
      await mute.tap();
      await expect.poll(trace).toMatchObject({ commands: 2, muted: true });
      await page.evaluate(() => { (window as any).trace.refuse = true; });
      await controls.getByRole("button", { name: "Unmute" }).tap();
      await expect(controls).toContainText("Use the YouTube player");
      expect(await trace()).toMatchObject({ commands: 3, muted: true, writes: 0 });
      await info.attach("youtube-controls", { body: await controls.screenshot(), contentType: "image/png" });

      // A saved mute must survive a provider refusing the first command,
      // a second tap, and retries without playing a loud frame.
      expect(await page.evaluate(() => localStorage.getItem("patefona:volume:tv"))).toBe("0");
      await page.reload();
      await play.tap();
      await expect.poll(trace).toMatchObject({ commands: 1, attempts: 0, muted: false });
      await play.tap();
      await expect(play).toBeVisible();
      expect(await trace()).toMatchObject({ attempts: 0, muted: false });
      await page.evaluate(() => { (window as any).trace.refuse = false; });
      await play.tap();
      await expect.poll(trace).toMatchObject({ attempts: 1, muted: true });
    });
  });
}

test("muted Radio cannot leak during delayed Kids takeover or commit", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "iPhone" });
    localStorage.setItem("patefona:volume:kids", "80");
    const leaks: string[] = [];
    Object.assign(window, { leaks });
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "muted")!;
    Object.defineProperty(HTMLMediaElement.prototype, "muted", {
      ...descriptor,
      set(this: HTMLMediaElement, value: boolean) {
        if (!value && !this.paused && this.src.endsWith("/radio-warm.mp3")) leaks.push(this.src);
        descriptor.set!.call(this, value);
      },
    });
  });
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/radio-kids-warm.mp3*", async route => { await gate; await route.fallback(); });
  await page.goto("/air?channel=radio&lang=en");
  const card = page.locator(".onair--card");
  await card.getByRole("button", { name: "Tune in" }).tap();
  const receiver = page.locator(".set");
  await expect(receiver).toHaveAttribute("data-status", "playing");
  const mute = page.locator(".set__deck").getByRole("button", { name: "Mute", exact: true });
  await mute.tap();
  const requested = page.waitForRequest("**/radio-kids-warm.mp3*");
  await card.getByRole("radio", { name: "Music Box 0+" }).tap();
  await requested;
  try {
    await expect(receiver).toHaveAttribute("data-status", "loading");
    await expect(mute).toBeVisible();
    expect(await page.evaluate(() => (window as any).leaks)).toEqual([]);
  } finally { resume(); }
  await expect(receiver).toHaveAttribute("data-status", "playing");
  expect(await page.evaluate(() => (window as any).leaks)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("patefona:volume:radio"))).toBe("0");
});
