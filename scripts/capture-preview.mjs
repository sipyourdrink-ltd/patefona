/** Capture the built app, including the real data/error states. No production writes.
 * pnpm build && pnpm capture
 * Optional: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / PLAYWRIGHT_CHROMIUM_ARGS.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { preview } from 'vite';
import { chromium } from '@playwright/test';

const output = path.resolve(process.env.PATEFONA_SCREENSHOT_DIR || 'artifacts/visual');
const port = Number(process.env.PATEFONA_SCREENSHOT_PORT || 4173);
const origin = `http://127.0.0.1:${port}`;
await mkdir(output, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
  ...(process.env.PLAYWRIGHT_CHROMIUM_ARGS ? { args: JSON.parse(process.env.PLAYWRIGHT_CHROMIUM_ARGS) } : {}),
});
const diagnostics = [];
const routes = ['air', 'shelf', 'find', 'about', 'studio', 'showcase', 'hanukkah'];
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    for (const route of routes) {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${origin}/${route}?lang=ru&theme=${theme}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      // Wait for the route's actual loading state, including lazy-loaded code.
      await page.locator('main > [role="status"][aria-busy="true"]').waitFor({ state: 'hidden' });
      if (route === 'studio') await page.locator('[aria-labelledby="h-studio-wheel"]').scrollIntoViewIfNeeded();
      if (route === 'showcase') await page.locator('.sc-card').first().waitFor();
      await page.screenshot({ path: path.join(output, `${route}-${theme}.png`) });
      await page.screenshot({ path: path.join(output, `${route}-${theme}-full.png`), fullPage: true });
      diagnostics.push({ route, theme, title: await page.title(), errors, horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth) });
      console.log(`${route}-${theme}.png`);
      await page.close();
    }
    await context.close();
  }
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const mobileErrors = [];
  mobile.on('pageerror', (error) => mobileErrors.push(error.message));
  await mobile.goto(`${origin}/air?lang=ru&theme=light`, { waitUntil: 'networkidle' });
  await mobile.evaluate(() => document.fonts.ready);
  await mobile.screenshot({ path: path.join(output, 'air-mobile.png'), fullPage: true });
  diagnostics.push({ route: 'air', theme: 'light', viewport: 'mobile', title: await mobile.title(), errors: mobileErrors, horizontalOverflow: await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth) });
  await mobile.close();
  await writeFile(path.join(output, 'capture-results.json'), JSON.stringify(diagnostics, null, 2) + '\n');
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
