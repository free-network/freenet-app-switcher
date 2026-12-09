import { test as base, chromium, firefox, expect } from '@playwright/test';
import { withExtension } from 'playwright-webextext';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Built by global setup (build.mjs).
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const EXT = { chromium: path.join(DIST, 'chrome'), firefox: path.join(DIST, 'firefox') };
// Firefox Remote Debugging Protocol client (the one playwright-webextext uses
// to install the add-on). Needed because Playwright's Firefox cannot open or
// see extension pages: the add-on's moz-extension:// UUID and its tabs are
// read over RDP instead.
const rdpRemote = createRequire(import.meta.url)('playwright-webextext/dist/firefox_remote.js');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export const test = base.extend({
  // One browser profile with the extension per worker (= per browser project).
  browserState: [
    async ({ browserName, headless }, use) => {
      const userDataDir = await mkdtemp(path.join(tmpdir(), `fas-${browserName}-`));
      let ctx;
      let rdp = null;
      if (browserName === 'chromium') {
        ctx = await chromium.launchPersistentContext(userDataDir, {
          channel: 'chromium',
          headless,
          args: [`--disable-extensions-except=${EXT.chromium}`, `--load-extension=${EXT.chromium}`],
        });
      } else if (browserName === 'firefox') {
        const port = await freePort();
        ctx = await withExtension(firefox, EXT.firefox).launchPersistentContext(userDataDir, {
          headless,
          args: ['--start-debugger-server', String(port)],
        });
        rdp = (await rdpRemote.connect(port)).client;
      } else {
        throw new Error(`Playwright cannot load extensions into ${browserName}`);
      }
      await use({ ctx, rdp });
      rdp?.disconnect();
      await ctx.close();
      await rm(userDataDir, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],

  // Firefox only: RDP client (null in Chromium).
  rdp: [async ({ browserState }, use) => use(browserState.rdp), { scope: 'worker' }],
  extContext: [async ({ browserState }, use) => use(browserState.ctx), { scope: 'worker' }],

  extBase: [
    async ({ browserState: { ctx, rdp }, browserName }, use) => {
      if (browserName === 'chromium') {
        const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
        await use(`chrome-extension://${new URL(sw.url()).host}`);
      } else {
        const { addons } = await rdp.request('listAddons');
        const addon = addons.find((a) => a.url === pathToFileURL(EXT.firefox + path.sep).href);
        if (!addon) throw new Error(`add-on from ${EXT.firefox} is not installed`);
        await use(addon.manifestURL.replace(/\/manifest\.json$/, ''));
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
