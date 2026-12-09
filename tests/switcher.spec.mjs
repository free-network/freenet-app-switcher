// Full app flow against a real freenet node on mainnet (see freenet-node.mjs).
// Tests run in order and share one browser profile per browser project.
import { test, expect, ui, openApp, appUrl, gateway } from './fixtures.mjs';
import { APPS } from './apps.mjs';
import { readFile } from 'node:fs/promises';

test.describe.configure({ mode: 'serial' });

const MARGIN = 8;
const SIZE = 50; // default inner margin 12px

// Waits for the app's own <title> to reach the shell, then returns it.
async function appTitle(page) {
  const frame = page.frames().find((f) => f.url().includes('__sandbox=1'));
  const title = await frame.evaluate(() => document.title);
  await expect(page).toHaveTitle(title);
  return title;
}

async function box(page) {
  return ui(page).button.boundingBox();
}

async function drag(page, x, y) {
  const b = await box(page);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
  await page.mouse.up();
}

const near = (a, b, tol = 2) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThanOrEqual(tol);

function dataUrlText(src) {
  const [meta, data] = src.split(',', 2);
  return meta.endsWith(';base64') ? Buffer.from(data, 'base64').toString('utf8') : decodeURIComponent(data);
}

let siteTitle;
let atlasTitle;

test('button appears on app pages only, once, in the default corner', async ({ page }) => {
  await openApp(page, APPS.site);
  const s = ui(page);
  await expect(s.host).toHaveCount(1);
  await expect(s.panel).toBeHidden();
  // Not injected into the app frame itself.
  await expect(page.frameLocator('#app').locator('freenet-app-switcher')).toHaveCount(0);

  const vp = page.viewportSize();
  const b = await box(page);
  near(b.x + b.width, vp.width - MARGIN);
  near(b.y + b.height, vp.height - MARGIN);

  await page.goto(`${gateway()}/`);
  await expect(page.locator('body')).toBeVisible();
  await expect(ui(page).host).toHaveCount(0);
});

test('add the current app from the panel; its icon comes from inside the app', async ({ page }) => {
  await openApp(page, APPS.site);
  siteTitle = await appTitle(page);
  const s = ui(page);

  await s.button.click();
  await expect(s.panel).toBeVisible();
  await expect(s.panel).toContainText('No apps yet.');
  await s.action('Add this app').click();

  await expect(s.tiles).toHaveCount(1);
  await expect(s.tile(siteTitle)).toHaveAttribute('href', appUrl(APPS.site));
  await expect(s.tile(siteTitle)).toHaveAttribute('aria-current', 'page');
  await expect(s.action('Remove this app')).toBeVisible();
  // Short visible text; the full action is the accessible name.
  await expect(s.action('Remove this app').locator('.name')).toHaveText('Remove');
  await expect(s.panel.getByRole('button', { name: 'Remove this app' })).toBeVisible();

  // The app frame fetches the app's own <link rel=icon> (an SVG), not the
  // shell's rabbit.
  const img = s.tile(siteTitle).locator('img.icon');
  await expect(img).toHaveAttribute('src', /^data:image\/svg\+xml/);
  const iconHref = await page.frameLocator('#app').locator('link[rel~="icon"]').first().evaluate((l) => l.href);
  const real = await (await page.request.get(iconHref)).text();
  expect(dataUrlText(await img.getAttribute('src'))).toBe(real);
});

test('panel closes with Escape and with a click outside it', async ({ page }) => {
  await openApp(page, APPS.site);
  const s = ui(page);

  await s.button.click();
  await expect(s.panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(s.panel).toBeHidden();
  await expect(s.button).toBeFocused();

  await s.button.click();
  await expect(s.panel).toBeVisible();
  // A click over the app (anywhere outside the panel) closes it.
  await page.mouse.click(20, 20);
  await expect(s.panel).toBeHidden();
  // ...and only closes it: the next click reaches the app again.
  await page.frameLocator('#app').locator('body').click({ position: { x: 5, y: 5 } });
});

test('second app: letter fallback without an icon, then switch apps', async ({ page }) => {
  await openApp(page, APPS.atlas);
  atlasTitle = await appTitle(page);
  const s = ui(page);

  await s.button.click();
  await expect(s.action('Add this app')).toBeVisible();
  await s.action('Add this app').click();
  await expect(s.tiles).toHaveCount(2);
  await expect(s.tiles.nth(0)).toContainText(siteTitle);
  await expect(s.tiles.nth(1)).toContainText(atlasTitle);
  // Atlas has no icon and no favicon.ico: first letter on a generated colour.
  await expect(s.tile(atlasTitle).locator('span.icon')).toHaveText(atlasTitle.trim()[0].toUpperCase());
  await expect(s.tile(atlasTitle).locator('img')).toHaveCount(0);

  await s.tile(siteTitle).click();
  await expect(page).toHaveURL(appUrl(APPS.site));
  await expect(page.frameLocator('#app').locator('body')).toBeVisible();
  await expect(ui(page).button).toBeVisible();
});

test('rearrange tiles by dragging them, and with Shift+arrows', async ({ page }) => {
  await openApp(page, APPS.atlas);
  const s = ui(page);
  await s.button.click();
  const names = () => s.tiles.locator('.name').allTextContents();
  await expect.poll(names).toEqual([siteTitle, atlasTitle]);

  // Drag Atlas onto the site's place.
  const from = await s.tile(atlasTitle).boundingBox();
  const to = await s.tile(siteTitle).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // Mid-drag the tile is carried along under the pointer.
  const mid = { x: (from.x + to.x) / 2 + from.width / 2, y: from.y + from.height / 2 + 15 };
  await page.mouse.move(mid.x, mid.y, { steps: 6 });
  const carried = await s.tile(atlasTitle).boundingBox();
  near(carried.x + carried.width / 2, mid.x, 6);
  near(carried.y + carried.height / 2, mid.y, 6);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(names).toEqual([atlasTitle, siteTitle]);
  // ...and settles into its new slot.
  await expect.poll(async () => {
    const b = await s.tile(atlasTitle).boundingBox(); // null while the grid re-renders
    return b && [Math.round(b.x), Math.round(b.y)];
  }).toEqual([Math.round(to.x), Math.round(to.y)]);
  await expect(page).toHaveURL(appUrl(APPS.atlas)); // the drop did not follow the link
  await expect(s.panel).toBeVisible();

  // Stored: same order after a reload.
  await page.reload();
  await expect(s.button).toBeVisible();
  await s.button.click();
  await expect.poll(names).toEqual([atlasTitle, siteTitle]);

  // Keyboard: the focused tile moves and keeps focus.
  await s.tile(atlasTitle).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(names).toEqual([siteTitle, atlasTitle]);
  await expect(s.tile(atlasTitle)).toBeFocused();
  await page.keyboard.press('Escape');
});

test('drag: glued to the border, locks into corners, persists', async ({ page, extContext }) => {
  await openApp(page, APPS.site);
  const s = ui(page);
  const vp = page.viewportSize();

  // Free spot on the top edge.
  await drag(page, vp.width / 2, 30);
  let b = await box(page);
  near(b.y, MARGIN);
  near(b.x + b.width / 2, vp.width / 2);
  await expect(s.panel).toBeHidden(); // a drag is not a click

  // Near the top-left corner: locks into it.
  await drag(page, 40, 50);
  b = await box(page);
  near(b.x, MARGIN);
  near(b.y, MARGIN);

  // Released mid-screen: projected onto the nearest edge (right).
  await drag(page, vp.width - 200, vp.height / 2);
  b = await box(page);
  near(b.x + b.width, vp.width - MARGIN);
  near(b.y + b.height / 2, vp.height / 2);

  // Persisted: survives reload and shows in other tabs.
  await page.reload();
  await expect(s.button).toBeVisible();
  near((await box(page)).y + SIZE / 2, vp.height / 2);
  const other = await extContext.newPage();
  await openApp(other, APPS.atlas);
  near((await ui(other).button.boundingBox()).x + SIZE, vp.width - MARGIN);
  await other.close();

  // A plain click still opens the panel.
  await s.button.click();
  await expect(s.panel).toBeVisible();
  await page.keyboard.press('Escape');
});

test('keyboard: Shift+arrows move the button along the border', async ({ page }) => {
  await openApp(page, APPS.site);
  const s = ui(page);
  const vp = page.viewportSize();
  const usable = vp.height - SIZE - 2 * MARGIN;

  await s.button.focus();
  const before = await box(page);
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(async () => (await box(page)).y).toBeLessThan(before.y);
  near((await box(page)).y, before.y - 0.05 * usable);
  await expect(s.panel).toBeHidden();

  // Slide to the bottom-right corner, then onto the bottom edge.
  for (let i = 0; i < 25; i++) await page.keyboard.press('Shift+ArrowDown');
  near((await box(page)).y + SIZE, vp.height - MARGIN);
  await page.keyboard.press('Shift+ArrowLeft');
  const b = await box(page);
  near(b.y + SIZE, vp.height - MARGIN);
  near(b.x, MARGIN + 0.95 * (vp.width - SIZE - 2 * MARGIN));
});

const SETTINGS_SKIP = 'Playwright cannot open or drive moz-extension:// pages in Firefox; covered in Chromium';

test('the Settings tile opens the settings page', async ({ page, extContext, extBase, browserName, rdp }) => {
  await openApp(page, APPS.site);
  const s = ui(page);
  await s.button.click();
  const url = `${extBase}/options.html`;
  if (browserName === 'firefox') {
    // The tab is invisible to Playwright; Firefox's own tab list shows it.
    await s.action('Settings').click();
    await expect.poll(async () => (await rdp.request('listTabs')).tabs.map((t) => t.url)).toContain(url);
    return;
  }
  const [opts] = await Promise.all([extContext.waitForEvent('page'), s.action('Settings').click()]);
  await opts.waitForLoadState();
  expect(opts.url()).toBe(url);
  await expect(opts.locator('h1')).toHaveText('Freenet App Switcher');
  await opts.close();
});

test('settings: rename, reorder, colours, reset position', async ({ page, extContext, extBase, browserName }) => {
  test.skip(browserName === 'firefox', SETTINGS_SKIP);
  await openApp(page, APPS.site);
  const s = ui(page);
  const opts = await extContext.newPage();
  await opts.goto(`${extBase}/options.html`);

  const rows = opts.locator('#sites li');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('input[type=text]')).toHaveValue(siteTitle);
  // The tab that opened settings recorded the gateway, so ids link to apps.
  await expect(rows.nth(0).locator('a.id')).toHaveAttribute('href', appUrl(APPS.site));

  // Rename, live in the app tab.
  const name = rows.nth(0).locator('input[type=text]');
  await name.fill('Freenet Site');
  await name.press('Enter');
  await name.blur();
  await expect(s.tile('Freenet Site')).toHaveCount(1); // panel closed; content still live

  // Reorder.
  await opts.getByRole('button', { name: `Move ${atlasTitle} up` }).click();
  await expect(s.tiles.nth(0)).toContainText(atlasTitle);
  await expect(s.tiles.nth(1)).toContainText('Freenet Site');

  // Colours apply to the button in the app tab; low contrast warns.
  await opts.locator('#fg').fill('#000000');
  await opts.locator('#bg').fill('#ffff00');
  await expect(s.button).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await expect(s.button.locator('span').first()).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(opts.locator('#contrast')).toHaveText('');
  await opts.locator('#fg').fill('#ffffff');
  await expect(opts.locator('#contrast')).toContainText('Low contrast');
  await opts.getByRole('button', { name: 'Reset appearance' }).click();
  await expect(s.button).toHaveCSS('background-color', 'rgb(58, 123, 203)');
  await expect(opts.locator('#contrast')).toHaveText('');

  // The settings page takes the button colours as its own primary colour.
  await opts.locator('#bg').fill('#ff8800');
  await expect(opts.getByRole('button', { name: 'Add', exact: true })).toHaveCSS('background-color', 'rgb(255, 136, 0)');
  await opts.getByRole('button', { name: 'Reset appearance' }).click();

  // Opacity: idle button fades, full opacity while pointed at.
  const setOpacity = (v) => opts.locator('#opacity').evaluate((el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
  await setOpacity('50');
  await expect(opts.locator('#opacity-value')).toHaveText('50%');
  await expect(s.button).toHaveCSS('opacity', '0.5');
  await page.bringToFront();
  await s.button.hover();
  await expect(s.button).toHaveCSS('opacity', '1');
  // (Not asserting the fade back: the mouse can only leave onto the app's
  // out-of-process iframe, where Playwright's synthetic input leaves :hover set.)
  await opts.getByRole('button', { name: 'Reset appearance' }).click();
  await expect(s.button).toHaveCSS('opacity', '1');
  await expect(opts.locator('#opacity-value')).toHaveText('100%');

  // Inner margin: the button grows around the dots and stays in its corner.
  const setRange = (sel, v) => opts.locator(sel).evaluate((el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
  const vp0 = page.viewportSize();
  await opts.getByRole('button', { name: 'Reset button position' }).click(); // into the corner
  await setRange('#padding', '16');
  await expect(opts.locator('#padding-value')).toHaveText('16 px');
  await expect.poll(async () => {
    const b = await box(page);
    return [Math.round(b.width), Math.round(b.height)];
  }).toEqual([58, 58]);
  const big = await box(page);
  near(big.x + big.width, vp0.width - MARGIN);
  near(big.y + big.height, vp0.height - MARGIN);
  await opts.getByRole('button', { name: 'Reset appearance' }).click();
  await expect.poll(async () => Math.round((await box(page)).width)).toBe(SIZE);

  // Reset position: back to bottom-right.
  await opts.getByRole('button', { name: 'Reset button position' }).click();
  const vp = page.viewportSize();
  await expect.poll(async () => {
    const b = await box(page);
    return [Math.round(b.x + b.width), Math.round(b.y + b.height)];
  }).toEqual([vp.width - MARGIN, vp.height - MARGIN]);
  await opts.close();
});

test('settings: add by URL with validation, uploaded icon wins, remove prunes', async ({ page, extBase, browserName }) => {
  test.skip(browserName === 'firefox', SETTINGS_SKIP);
  const opts = page;
  await opts.goto(`${extBase}/options.html`);
  const err = opts.locator('#add-error');

  await opts.locator('#add-id').fill('definitely not an app');
  await opts.locator('#add-name').fill('Nope');
  await opts.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(err).toContainText('Not a Freenet app URL');

  // A URL to a page inside the app asks: whole app or just that page.
  const scope = opts.locator('#add-scope');
  await expect(scope).toBeHidden();
  await opts.locator('#add-id').fill(`${appUrl(APPS.ghostkey)}some/page.html?x=1`);
  await expect(scope).toBeVisible();
  await opts.locator('#add-name').fill('Ghostkey');
  await opts.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(opts.locator('#sites li')).toHaveCount(2); // blocked until a choice is made
  await opts.getByLabel('The whole app').check();
  await opts.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(err).toHaveText('');
  await expect(scope).toBeHidden();
  await expect(opts.locator(`#sites li[data-id="${APPS.ghostkey}"]`)).toHaveAttribute('data-path', '');
  await expect(opts.locator('#sites li')).toHaveCount(3);
  await expect(opts.locator('#add-id')).toHaveValue('');

  // Same app again, as a bare id.
  await opts.locator('#add-id').fill(APPS.ghostkey);
  await opts.locator('#add-name').fill('Ghostkey again');
  await opts.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(err).toContainText('already in the list');

  // Upload a PNG icon for the site: it is pinned, so visiting the site keeps it.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const siteRow = opts.locator(`#sites li[data-id="${APPS.site}"][data-path=""]`);
  await siteRow.locator('input[type=file]').setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: png });
  await expect(siteRow.locator('img.icon')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(siteRow.getByRole('button', { name: /Clear uploaded icon/ })).toBeVisible();

  const app = await page.context().newPage();
  await openApp(app, APPS.site);
  await app.waitForTimeout(3000); // give the app frame time to (not) overwrite it
  await ui(app).button.click();
  await expect(ui(app).tile('Freenet Site').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await app.keyboard.press('Escape');

  // Clearing the upload: the next visit fetches the app's own icon again.
  await siteRow.getByRole('button', { name: /Clear uploaded icon/ }).click();
  await expect(siteRow.locator('img.icon')).toHaveCount(0);
  await app.reload();
  await expect(app.frameLocator('#app').locator('body')).toBeVisible();
  await expect(siteRow.locator('img.icon')).toHaveAttribute('src', /^data:image\/svg\+xml/);

  // Remove the site: gone from the app panel (live) and its icon is pruned.
  await opts.getByRole('button', { name: 'Remove Freenet Site' }).click();
  await expect(opts.locator('#sites li')).toHaveCount(2);
  await ui(app).button.click();
  await expect(ui(app).tile('Freenet Site')).toHaveCount(0);
  await expect(ui(app).action('Add this app')).toBeVisible();
  await expect.poll(() => opts.evaluate((k) => chrome.storage.local.get(k).then((r) => r[k] ?? null), `icon:${APPS.site}`))
    .toBeNull();
  await app.close();
});

test('remove the current app from the panel', async ({ page }) => {
  await openApp(page, APPS.atlas);
  const s = ui(page);
  await s.button.click();
  await expect(s.tile(atlasTitle)).toBeVisible();
  const before = await s.tiles.count();
  await s.action('Remove this app').click();
  await expect(s.tile(atlasTitle)).toHaveCount(0);
  await expect(s.action('Add this app')).toBeVisible();
  await expect(s.tiles).toHaveCount(before - 1);
});

test('sub-page: choose whole app or just the page; the app keeps its root title', async ({ page }) => {
  const FAQ = 'about/faq/';
  // Start without the site saved (the settings tests remove it; not in Firefox).
  await openApp(page, APPS.site);
  await ui(page).button.click();
  if (await ui(page).action('Remove this app').count()) await ui(page).action('Remove this app').click();
  await expect(ui(page).action('Add this app')).toBeVisible();
  const before = await ui(page).tiles.count();

  await page.goto(appUrl(APPS.site) + FAQ);
  await expect(page.frameLocator('#app').locator('body')).toBeVisible();
  const faqTitle = await appTitle(page);
  expect(faqTitle).not.toBe(siteTitle);
  const s = ui(page);

  await s.button.click();
  await s.action('Add this app').click();
  const choice = s.panel.locator('.choice');
  await expect(choice).toBeVisible();
  await expect(choice.locator('[data-choice="app"]')).toBeFocused();
  await choice.locator('[data-choice="cancel"]').click();
  await expect(choice).toHaveCount(0);

  // Just this page: named after the page, links to it.
  await s.action('Add this app').click();
  await choice.locator('[data-choice="page"]').click();
  await expect(s.tile(faqTitle)).toHaveAttribute('href', appUrl(APPS.site) + FAQ);
  await expect(s.tile(faqTitle)).toHaveAttribute('aria-current', 'page');
  await s.action('Remove this page').click();
  await expect(s.tile(faqTitle)).toHaveCount(0);

  // The whole app from a sub-page: named after the app root, not the page.
  await s.action('Add this app').click();
  await choice.locator('[data-choice="app"]').click();
  await expect(s.tile(siteTitle)).toHaveAttribute('href', appUrl(APPS.site));
  await expect(s.tiles.filter({ hasText: faqTitle })).toHaveCount(0);

  // With the app saved, the page can still be added on its own, without asking.
  await s.action('Add this page').click();
  await expect(s.tile(faqTitle)).toHaveAttribute('href', appUrl(APPS.site) + FAQ);
  await expect(s.tiles).toHaveCount(before + 2);

  await s.tile(siteTitle).first().click();
  await expect(page).toHaveURL(appUrl(APPS.site));
  await ui(page).button.click();
  await expect(ui(page).tile(siteTitle).first()).toHaveAttribute('aria-current', 'page');
});

test('settings: export, then import restores apps, icons and button settings', async ({ page, extBase, browserName }) => {
  test.skip(browserName === 'firefox', SETTINGS_SKIP);
  await page.goto(`${extBase}/options.html`);
  const storage = () => page.evaluate(async () => ({
    sync: await chrome.storage.sync.get(null),
    icons: Object.fromEntries(Object.entries(await chrome.storage.local.get(null)).filter(([k]) => k.startsWith('icon:'))),
  }));
  const before = await storage();
  expect(before.sync.sites.length).toBeGreaterThan(0);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export settings' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^freenet-app-switcher-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await readFile(await download.path(), 'utf8');
  const exported = JSON.parse(file);
  expect(exported.format).toBe('freenet-app-switcher');
  expect(exported.settings.sites).toEqual(before.sync.sites);
  await expect(page.locator('#backup-status')).toHaveText(`Exported ${before.sync.sites.length} apps.`);

  // Change everything, then import the file back.
  await page.evaluate(async () => {
    await chrome.storage.sync.set({ sites: [], colors: { fg: '#000000', bg: '#ffff00' }, opacity: 0.3, padding: 3 });
  });
  const input = page.locator('#import-file');
  const upload = (name, text) => input.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });

  // Declining the confirmation changes nothing.
  page.once('dialog', (d) => d.dismiss());
  await upload('backup.json', file);
  await expect.poll(async () => (await storage()).sync.sites).toEqual([]);

  page.once('dialog', (d) => {
    expect(d.message()).toContain(`${before.sync.sites.length} apps from backup.json`);
    d.accept();
  });
  await upload('backup.json', file);
  await expect(page.locator('#backup-status')).toHaveText(`Imported ${before.sync.sites.length} apps from backup.json.`);
  const after = await storage();
  expect(after.sync.sites).toEqual(before.sync.sites);
  expect(after.sync.colors ?? null).toEqual(exported.settings.colors);
  expect(after.sync.opacity).toBe(exported.settings.opacity);
  expect(after.sync.padding).toBe(exported.settings.padding);
  expect(after.icons).toEqual(before.icons);
  await expect(page.locator('#sites li')).toHaveCount(before.sync.sites.length);

  // Bad files are rejected with a reason, and nothing changes.
  await upload('other.json', '{"format":"something-else"}');
  await expect(page.locator('#backup-error')).toContainText('not a Freenet App Switcher export');
  await upload('broken.json', '{ nope');
  await expect(page.locator('#backup-error')).toHaveText('Could not import broken.json: not a JSON file.');
  const evil = { ...exported, settings: { ...exported.settings, sites: [{ id: APPS.site, path: '../../x', name: 'X' }] } };
  await upload('evil.json', JSON.stringify(evil));
  await expect(page.locator('#backup-error')).toContainText('App 1 has an invalid page path');
  expect((await storage()).sync.sites).toEqual(before.sync.sites);
});

test('toolbar popup: scrollable 3×3 grid; tiles open apps on the last gateway', async ({ page, extContext, extBase, browserName }) => {
  test.skip(browserName === 'firefox', SETTINGS_SKIP);
  // Make sure the gateway is recorded, then open the popup as a page.
  await openApp(page, APPS.site);
  const popup = await extContext.newPage();
  await popup.goto(`${extBase}/popup.html`);
  const tiles = popup.locator('#grid a.tile');
  const before = await tiles.count();
  expect(before).toBeGreaterThan(0);

  // More than nine apps: three rows show, the rest scroll.
  const extra = Array.from({ length: 10 }, (_, i) => ({ id: APPS.site, path: `about/p${i}/`, name: `Page ${i}` }));
  await popup.evaluate((extra) => chrome.storage.sync.get('sites').then(({ sites }) =>
    chrome.storage.sync.set({ sites: [...sites, ...extra] })), extra);
  await expect(tiles).toHaveCount(before + 10);
  const { client, scroll, row } = await popup.locator('#grid').evaluate((g) => ({
    client: g.clientHeight, scroll: g.scrollHeight, row: g.querySelector('a.tile').offsetHeight,
  }));
  expect(scroll).toBeGreaterThan(client);
  expect(Math.round(client / row)).toBe(3);
  await expect(popup.locator('#grid a.tile').nth(0)).toBeInViewport();
  await popup.locator('#grid a.tile').last().scrollIntoViewIfNeeded();
  await expect(popup.locator('#grid a.tile').last()).toBeInViewport();

  // Same switcher as on the page: Settings action, keyboard reordering.
  await expect(popup.locator('#grid [data-action="Settings"]')).toBeVisible();
  const order = () => popup.locator('#grid a.tile .name').allTextContents();
  const first = (await order())[0];
  await popup.locator('#grid a.tile').first().focus();
  await popup.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await order())[1]).toBe(first);
  await expect(popup.locator('#grid a.tile').nth(1)).toBeFocused();
  await popup.keyboard.press('Shift+ArrowLeft');
  await expect.poll(async () => (await order())[0]).toBe(first);

  // The popup saves whole apps with the root title it asks the app tab for.
  const answer = await popup.evaluate(async (id) => {
    for (const t of await chrome.tabs.query({})) {
      const r = await chrome.tabs.sendMessage(t.id, { type: 'appTitle', id }).catch(() => null);
      if (r) return r;
    }
    return null;
  }, APPS.site);
  expect(answer).toEqual({ title: siteTitle });

  // A tile opens its app; the popup tab isn't an app page, so a new tab.
  const tile = popup.locator('#grid a.tile', { hasText: 'Page 3' });
  await expect(tile).toHaveAttribute('href', `${appUrl(APPS.site)}about/p3/`);
  const [opened] = await Promise.all([extContext.waitForEvent('page'), tile.click()]);
  await expect(opened).toHaveURL(`${appUrl(APPS.site)}about/p3/`);
  await opened.close();

  // Clean up the extra entries.
  const cleanup = await extContext.newPage();
  await cleanup.goto(`${extBase}/popup.html`);
  await cleanup.evaluate(() => chrome.storage.sync.get('sites').then(({ sites }) =>
    chrome.storage.sync.set({ sites: sites.filter((s) => !/^about\/p\d\/$/.test(s.path)) })));
  await cleanup.close();
});
