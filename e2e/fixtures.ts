import { test as base, expect } from "@playwright/test";

// Audible PCM exercises actual media decoding and Web Audio without making
// smoke tests depend on Icecast. Live-stream verification is a separate check.
function toneWav() {
  const sampleRate = 22050;
  const samples = sampleRate * 20;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let n = 0; n < samples; n++) bytes.writeInt16LE(Math.round(Math.sin(n * Math.PI * 880 / sampleRate) * 6000), 44 + n * 2);
  return bytes;
}

const audio = toneWav();

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      localStorage.setItem("patefona:prefs", JSON.stringify({
        lang: "en", theme: "light", variant: "atelier", skin: "tr1948", channel: "radio",
      }));
    });
    await page.route(/\/nowplaying[^/]*\.json(?:\?.*)?$/, async (route) => {
      // Match virtual station time. A reload can discard the requesting document.
      const t = await page.evaluate(() => Math.floor(Date.now() / 1000)).catch((error) => {
        if (page.isClosed() || String(error).includes("Execution context was destroyed")) return null;
        throw error;
      });
      if (t === null) return route.abort();
      await route.fulfill({ json: {
        t, d: 843, k: "music", p: "jazz", ref: "c44ec9f2303",
        title: "Smoke test orchestra — Pictures at an Exhibition", h: "a".repeat(64),
      } });
    });
    await page.route(/\/status-json\.xsl(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: { icestats: { source: { title: "Smoke test orchestra", listenurl: "/radio.mp3" } } } });
    });
    await page.route(/\/radio[^/]*\.mp3(?:\?.*)?$/, (route) => route.fulfill({ contentType: "audio/wav", body: audio }));
    // Covers are hosted build inputs. Exercise the designed text-cover fallback
    // deterministically; screenshot review checks the actual preview separately.
    await page.route("**/covers/**", (route) => route.abort());
    await page.route("**/tv/now.json*", (route) => route.fulfill({ json: { id: "smoke-film", title: "Sherlock Jr. (1924)", duration: 120 } }));
    await use(page);
  },
});

export { expect };
