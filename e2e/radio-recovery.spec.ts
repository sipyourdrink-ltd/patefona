import { expect, test } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("resumes the native radio after a long outage and obeys Pause while offline", async ({ context, page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "iPhone" });
    const decks: HTMLAudioElement[] = [];
    Object.assign(window, { radioDecks: decks });
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const deck = new target(...args);
        decks.push(deck);
        return deck;
      },
    });
  });
  let online = true;
  const requests: string[] = [];
  await page.route(/\/radio-warm\.mp3(?:\?.*)?$/, route => {
    requests.push(new URL(route.request().url()).pathname);
    return online ? route.fallback() : route.abort("internetdisconnected");
  });

  await page.clock.install();
  await page.goto("/air?lang=en&channel=radio");
  const receiver = page.locator(".set");
  const controls = page.locator(".set__caption");
  const tuneIn = controls.getByRole("button", { name: "Tune in" });
  await tuneIn.tap();
  await expect(receiver).toHaveAttribute("data-status", "playing");
  expect(requests).toEqual(["/radio-warm.mp3"]);

  async function goOfflineAndDrain() {
    online = false;
    await context.setOffline(true);
    // Let the actual media fixture run out, as it would after the live buffer drains.
    await page.evaluate(() => {
      const { radioDecks } = window as unknown as { radioDecks: HTMLAudioElement[] };
      const deck = radioDecks.find(item => !item.paused)!;
      deck.playbackRate = 16;
    });
    await expect(receiver).toHaveAttribute("data-status", "reconnecting");
  }

  await goOfflineAndDrain();
  await page.clock.runFor(120_000);
  await expect(receiver).toHaveAttribute("data-status", "reconnecting");
  expect(requests).toEqual(["/radio-warm.mp3"]);

  online = true;
  await context.setOffline(false);
  await expect(receiver).toHaveAttribute("data-status", "playing");
  expect(requests).toEqual(["/radio-warm.mp3", "/radio-warm.mp3"]);

  await goOfflineAndDrain();
  await controls.getByRole("button", { name: "Pause" }).tap();
  await expect(receiver).toHaveAttribute("data-status", "paused");
  online = true;
  await context.setOffline(false);
  await page.clock.runFor(20_000);
  await expect(receiver).toHaveAttribute("data-status", "paused");
  expect(requests).toHaveLength(2);

  await tuneIn.tap();
  await expect(receiver).toHaveAttribute("data-status", "playing");
  expect(requests).toHaveLength(3);
});
