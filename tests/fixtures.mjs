import { test as base, chromium, firefox, expect } from '@playwright/test';
import { withExtension } from 'playwright-webextext';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Built by global setup (build.mjs).
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const EXT = { chromium: path.join(DIST, 'chrome'), firefox: path.join(DIST, 'firefox') };
const GECKO_ID = JSON.parse(await readFile(path.join(EXT.firefox, 'manifest.json'), 'utf8')).browser_specific_settings.gecko.id;
// Pinned so the options page has a known moz-extension:// URL.
const FIREFOX_UUID = '6f0a3b1e-5c2d-4e8f-9a7b-1c2d3e4f5a6b';

export const test = base.extend({
  // One browser profile with the extension per worker (= per browser project).
  extContext: [
    async ({ browserName, headless }, use) => {
      const userDataDir = await mkdtemp(path.join(tmpdir(), `fas-${browserName}-`));
      let ctx;
      if (browserName === 'chromium') {
        ctx = await chromium.launchPersistentContext(userDataDir, {
          channel: 'chromium',
          headless,
          args: [`--disable-extensions-except=${EXT.chromium}`, `--load-extension=${EXT.chromium}`],
        });
      } else if (browserName === 'firefox') {
        ctx = await withExtension(firefox, EXT.firefox).launchPersistentContext(userDataDir, {
          headless,
          firefoxUserPrefs: { 'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: FIREFOX_UUID }) },
        });
      } else {
        throw new Error(`Playwright cannot load extensions into ${browserName}`);
      }
      await use(ctx);
      await ctx.close();
      await rm(userDataDir, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],

  extBase: [
    async ({ extContext, browserName }, use) => {
      if (browserName === 'chromium') {
        const sw = extContext.serviceWorkers()[0] ?? (await extContext.waitForEvent('serviceworker'));
        await use(`chrome-extension://${new URL(sw.url()).host}`);
      } else {
        await use(`moz-extension://${FIREFOX_UUID}`);
      }
    },
    { scope: 'worker' },
  ],

  page: async ({ extContext }, use) => {
    const page = await extContext.newPage();
    await use(page);
    await page.close();
  },
});

export { expect };

export const gateway = () => process.env.FREENET_GATEWAY;
export const appUrl = (id) => `${gateway()}/v1/contract/web/${id}/`;

// Locators (Playwright CSS pierces the open shadow root).
export const ui = (page) => {
  const host = page.locator('freenet-app-switcher');
  const panel = host.locator('.panel');
  return {
    host,
    button: host.locator('.btn'),
    panel,
    tiles: panel.locator('a.tile'),
    tile: (name) => panel.locator('a.tile', { hasText: name }),
    action: (label) => panel.locator(`[data-action="${label}"]`),
  };
};

// Opens an app and waits until the app frame has rendered and its title has
// reached the shell.
export async function openApp(page, id) {
  await page.goto(appUrl(id));
  await expect(page.frameLocator('#app').locator('body')).toBeVisible();
  await expect(ui(page).button).toBeVisible();
}
