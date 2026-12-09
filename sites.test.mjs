import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const s = createRequire(import.meta.url)('./sites.js');

const RIVER = 'raAqMhMG7KUpXBU2SxgCQ3Vh4PYjttxdSWd9ftV7RLv';
const SITE = 'E4m5WbaC4cdbpDjL82WfYUnrM9iMnfaaN8Tsn7UHPMjZ';

test('base58Decode', () => {
  assert.deepEqual([...s.base58Decode('1')], [0]);
  assert.deepEqual([...s.base58Decode('11z')], [0, 0, 57]);
  assert.deepEqual([...s.base58Decode('5Q')], [255]);
  assert.equal(s.base58Decode('0OIl'), null);
});

test('parseContractId', () => {
  assert.equal(s.parseContractId(RIVER), RIVER);
  assert.equal(s.parseContractId(`  ${SITE}\n`), SITE);
  assert.equal(s.parseContractId(`http://127.0.0.1:7509/v1/contract/web/${SITE}/`), SITE);
  assert.equal(s.parseContractId(`https://web.freenet.org/v2/contract/web/${SITE}/news/a.html?x=1#y`), SITE);
  assert.equal(s.parseContractId(`http://localhost:7509/v1/contract/web/${SITE}`), SITE);
  assert.equal(s.parseContractId(`http://[::1]:7509/v1/contract/web/${SITE}?__sandbox=1`), SITE);
  // not a web path
  assert.equal(s.parseContractId(`http://127.0.0.1:7509/v1/contract/${SITE}/`), null);
  // wrong length / alphabet
  assert.equal(s.parseContractId(SITE.slice(0, -2)), null);
  assert.equal(s.parseContractId(SITE + '1'), null);
  assert.equal(s.parseContractId(SITE.replace('E', '0')), null);
  assert.equal(s.parseContractId(''), null);
  assert.equal(s.parseContractId(null), null);
  assert.equal(s.parseContractId('not a url'), null);
});

test('parseAppUrl: root vs sub-page', () => {
  const base = `http://127.0.0.1:7509/v1/contract/web/${SITE}`;
  assert.deepEqual(s.parseAppUrl(SITE), { id: SITE, path: '' });
  assert.deepEqual(s.parseAppUrl(base), { id: SITE, path: '' });
  assert.deepEqual(s.parseAppUrl(`${base}/`), { id: SITE, path: '' });
  assert.deepEqual(s.parseAppUrl(`${base}/?__sandbox=1&authToken=x`), { id: SITE, path: '' });
  assert.deepEqual(s.parseAppUrl(`${base}/about/faq/`), { id: SITE, path: 'about/faq/' });
  assert.deepEqual(s.parseAppUrl(`${base}/apps/?x=1&__sandbox=1#mail`), { id: SITE, path: 'apps/?x=1#mail' });
  assert.deepEqual(s.parseAppUrl(`${base}/#room`), { id: SITE, path: '#room' });
  assert.equal(s.parseAppUrl('nope'), null);
  assert.equal(s.appUrl('http://h', SITE, 'about/faq/'), `http://h/v1/contract/web/${SITE}/about/faq/`);
  assert.ok(s.samePage({ id: SITE }, { id: SITE, path: '' }));
  assert.ok(!s.samePage({ id: SITE, path: 'a/' }, { id: SITE, path: '' }));
});

test('moveSite / orderSites', () => {
  const sites = ['a', 'b', 'c', 'd'].map((id) => ({ id, path: '', name: id }));
  const ids = (l) => l.map((x) => x.id).join('');
  assert.equal(ids(s.moveSite(sites, 'a/', 1)), 'bacd');
  assert.equal(ids(s.moveSite(sites, 'a/', 3)), 'bcda');
  assert.equal(ids(s.moveSite(sites, 'd/', -9)), 'dabc');
  assert.equal(ids(s.moveSite(sites, 'x/', 1)), 'abcd');
  assert.equal(ids(sites), 'abcd'); // not mutated
  assert.equal(ids(s.orderSites(sites, ['c/', 'a/', 'd/', 'b/'])), 'cadb');
  assert.equal(ids(s.orderSites(sites, ['d/', 'b/'])), 'dbac');
});

test('shortTitle: long titles are cut at the first spaced dash', () => {
  assert.equal(s.shortTitle('River - Decentralized group chat'), 'River');
  assert.equal(s.shortTitle('Freenet Documentation – Manual – Tutorial'), 'Freenet Documentation');
  assert.equal(s.shortTitle('Ghostkey Vault — Ghostkey Manager'), 'Ghostkey Vault');
  assert.equal(s.shortTitle('Hive · open source that stays open'), 'Hive');
  assert.equal(s.shortTitle('Delta • Decentralized notes app'), 'Delta');
  assert.equal(s.shortTitle('Notes v1.2.3 for the Freenet network'), 'Notes v1.2.3 for the Freenet network');
  assert.equal(s.shortTitle('Short - title'), 'Short - title'); // not too long
  assert.equal(s.shortTitle('A rather long title without any dash'), 'A rather long title without any dash');
  assert.equal(s.shortTitle('Ghost-key-vault-with-many-hyphens-in-it'), 'Ghost-key-vault-with-many-hyphens-in-it');
  assert.equal(s.shortTitle(' - leading dash in a long title here'), '- leading dash in a long title here');
  assert.equal(s.shortTitle('  Atlas  '), 'Atlas');
  assert.equal(s.shortTitle(undefined), '');
});

test('pickIcon', () => {
  const root = `http://h/v1/contract/web/${SITE}/`;
  assert.equal(s.pickIcon([], root), `${root}favicon.ico`);
  assert.equal(
    s.pickIcon([{ href: 'http://h/a.png', sizes: '16x16' }, { href: 'http://h/b.png', sizes: '32x32 64x64' }], root),
    'http://h/b.png',
  );
  assert.equal(s.pickIcon([{ href: 'http://h/b.png', sizes: '512x512' }, { href: 'http://h/a.svg', sizes: 'any' }], root), 'http://h/a.svg');
  assert.equal(s.pickIcon([{ href: 'http://h/a.svg', sizes: '' }, { href: '', sizes: '64x64' }], root), 'http://h/a.svg');
});

test('snapToBorder: corners lock', () => {
  assert.deepEqual(s.snapToBorder(10, 10, 1000, 800), { edge: 't', at: 0 });
  assert.deepEqual(s.snapToBorder(990, 20, 1000, 800), { edge: 't', at: 1 });
  assert.deepEqual(s.snapToBorder(30, 790, 1000, 800), { edge: 'b', at: 0 });
  assert.deepEqual(s.snapToBorder(999, 799, 1000, 800), { edge: 'b', at: 1 });
});

test('snapToBorder: nearest edge projection', () => {
  const w = 1000, h = 800;
  const usable = (len) => len - 40 - 2 * s.MARGIN; // 40px button (explicit size)
  const t = s.snapToBorder(500, 100, w, h, 40);
  assert.equal(t.edge, 't');
  assert.ok(Math.abs(t.at - (500 - 28) / usable(w)) < 1e-9);
  assert.equal(s.snapToBorder(500, 700, w, h, 40).edge, 'b');
  assert.equal(s.snapToBorder(100, 400, w, h, 40).edge, 'l');
  const r = s.snapToBorder(900, 400, w, h, 40);
  assert.equal(r.edge, 'r');
  assert.ok(Math.abs(r.at - (400 - 28) / usable(h)) < 1e-9);
});

test('snapToBorder: clamped to keep the button on screen', () => {
  // y=70 is outside the corner zone but less than half a button from the top
  const p = s.snapToBorder(2, 70, 1000, 800, 40);
  assert.equal(p.edge, 'l');
  assert.equal(p.at, (70 - 28) / (800 - 56));
  assert.equal(s.snapToBorder(70, 2, 1000, 800, 40).at, (70 - 28) / (1000 - 56));
  for (let i = 0; i < 1000; i++) {
    const w = 100 + Math.random() * 2000, h = 100 + Math.random() * 2000;
    const { at } = s.snapToBorder(Math.random() * w, Math.random() * h, w, h);
    assert.ok(at >= 0 && at <= 1, `at=${at}`);
  }
});

test('positionToCss', () => {
  assert.deepEqual(s.positionToCss({ edge: 'b', at: 1 }), {
    top: 'auto', right: 'auto', bottom: '8px', left: 'calc(8px + (100% - 66px) * 1)',
  });
  assert.deepEqual(s.positionToCss({ edge: 'l', at: 0.25 }, 40), {
    top: 'calc(8px + (100% - 56px) * 0.25)', right: 'auto', bottom: 'auto', left: '8px',
  });
});

test('keyMove', () => {
  assert.deepEqual(s.keyMove({ edge: 'b', at: 0.5 }, 'ArrowLeft'), { edge: 'b', at: 0.45 });
  assert.deepEqual(s.keyMove({ edge: 'b', at: 0.98 }, 'ArrowRight'), { edge: 'b', at: 1 });
  assert.deepEqual(s.keyMove({ edge: 'b', at: 0.5 }, 'ArrowUp'), { edge: 'b', at: 0.5 });
  // corner hand-over, all four corners both ways
  assert.deepEqual(s.keyMove({ edge: 'b', at: 1 }, 'ArrowUp'), { edge: 'r', at: 0.95 });
  assert.deepEqual(s.keyMove({ edge: 'b', at: 1 }, 'ArrowDown'), { edge: 'b', at: 1 });
  assert.deepEqual(s.keyMove({ edge: 't', at: 0 }, 'ArrowDown'), { edge: 'l', at: 0.05 });
  assert.deepEqual(s.keyMove({ edge: 'r', at: 1 }, 'ArrowLeft'), { edge: 'b', at: 0.95 });
  assert.deepEqual(s.keyMove({ edge: 'l', at: 0 }, 'ArrowRight'), { edge: 't', at: 0.05 });
  assert.deepEqual(s.keyMove({ edge: 'r', at: 0 }, 'ArrowLeft'), { edge: 't', at: 0.95 });
  assert.equal(s.keyMove({ edge: 'b', at: 0.5 }, 'Enter'), null);
});

test('inner margin: clampPadding / buttonSize, used by snapping and CSS', () => {
  assert.equal(s.buttonSize(7), 40);
  assert.equal(s.buttonSize(12), 50);
  assert.equal(s.clampPadding(0), 2);
  assert.equal(s.clampPadding(99), 16);
  assert.equal(s.clampPadding('9.6'), 10);
  assert.equal(s.clampPadding(undefined), 12);
  // A 60px button: positions account for half its size plus the edge margin.
  assert.deepEqual(s.snapToBorder(70, 10, 1000, 800, 60), { edge: 't', at: (70 - 38) / (1000 - 76) });
  assert.equal(s.snapToBorder(100, 400, 1000, 800, 60).at, (400 - 38) / (800 - 76));
  assert.equal(s.positionToCss({ edge: 't', at: 0.5 }, 60).left, 'calc(8px + (100% - 76px) * 0.5)');
});

test('clampOpacity', () => {
  assert.equal(s.clampOpacity(0.5), 0.5);
  assert.equal(s.clampOpacity(0), 0.2);
  assert.equal(s.clampOpacity(7), 1);
  assert.equal(s.clampOpacity('0.35'), 0.35);
  assert.equal(s.clampOpacity(undefined), 1);
  assert.equal(s.clampOpacity('x'), 1);
});

test('contrastRatio', () => {
  assert.equal(Math.round(s.contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(s.contrastRatio('#3a7bcb', '#3a7bcb'), 1);
  assert.ok(s.contrastRatio('#ffffff', '#3a7bcb') > 3);
  assert.ok(s.contrastRatio('#ffff00', '#ffffff') < 3);
});

test('export / import round trip', () => {
  const sync = {
    sites: [{ id: SITE, path: '', name: 'Freenet' }, { id: SITE, path: 'about/faq/', name: 'FAQ' }, { id: RIVER, path: '#room', name: 'River' }],
    position: { edge: 'l', at: 0.25 }, colors: { fg: '#000000', bg: '#ffff00' }, opacity: 0.5, padding: 9,
  };
  const local = { gateway: 'http://h', [`icon:${SITE}`]: { data: 'data:image/png;base64,AAAA', pinned: true } };
  const exp = s.buildExport(sync, local, new Date(0));
  assert.equal(exp.format, 'freenet-app-switcher');
  assert.equal(exp.exportedAt, '1970-01-01T00:00:00.000Z');
  assert.deepEqual(Object.keys(exp.icons), [SITE]); // gateway is device state, not exported
  const back = s.parseExport(JSON.parse(JSON.stringify(exp)));
  assert.deepEqual(back.sync, sync);
  assert.deepEqual(back.icons, { [SITE]: { data: 'data:image/png;base64,AAAA', pinned: true } });
});

test('import: defaults for missing optional settings', () => {
  const r = s.parseExport({ format: 'freenet-app-switcher', version: 1, settings: { sites: [] } });
  assert.deepEqual(r.sync, {
    sites: [], position: s.DEFAULT_POSITION, colors: s.DEFAULT_COLORS, opacity: s.DEFAULT_OPACITY, padding: s.DEFAULT_PADDING,
  });
  assert.deepEqual(r.icons, {});
  // out-of-range numbers are clamped, icons of unknown apps dropped
  const r2 = s.parseExport({
    format: 'freenet-app-switcher', version: 1,
    settings: { sites: [{ id: SITE, name: 'A' }], opacity: 0, padding: 99 },
    icons: { [RIVER]: { data: 'data:image/png;base64,AA' } },
  });
  assert.equal(r2.sync.opacity, 0.2);
  assert.equal(r2.sync.padding, 16);
  assert.equal(r2.sync.sites[0].path, '');
  assert.deepEqual(r2.icons, {});
});

test('import: rejects bad files', () => {
  const ok = { format: 'freenet-app-switcher', version: 1, settings: { sites: [{ id: SITE, path: '', name: 'A' }] } };
  const withSettings = (st) => ({ ...ok, settings: { ...ok.settings, ...st } });
  const site = (x) => withSettings({ sites: [{ id: SITE, path: '', name: 'A', ...x }] });
  const rejects = (data, re) => assert.throws(() => s.parseExport(data), re);
  rejects(null, /not a Freenet App Switcher export/);
  rejects([], /not a Freenet App Switcher export/);
  rejects({ ...ok, format: 'other' }, /not a Freenet App Switcher export/);
  rejects({ ...ok, version: 2 }, /Unsupported export version: 2/);
  rejects({ ...ok, settings: null }, /no settings/);
  rejects(withSettings({ sites: 'x' }), /app list is missing/);
  rejects(site({ id: 'nope' }), /App 1 has no valid contract id/);
  rejects(site({ path: '../../evil' }), /App 1 has an invalid page path/);
  rejects(site({ path: '/v1/contract/web/x/' }), /invalid page path/);
  rejects(site({ path: 5 }), /invalid page path/);
  rejects(site({ name: '  ' }), /App 1 needs a name/);
  rejects(site({ name: 'x'.repeat(201) }), /needs a name/);
  rejects(withSettings({ sites: [{ id: SITE, name: 'A' }, { id: SITE, path: '', name: 'B' }] }), /App 2 is a duplicate/);
  rejects(withSettings({ position: { edge: 'x', at: 0 } }), /position is invalid/);
  rejects(withSettings({ position: { edge: 't', at: 2 } }), /position is invalid/);
  rejects(withSettings({ colors: { fg: 'red', bg: '#000000' } }), /colours are invalid/);
  rejects({ ...ok, icons: { [SITE]: { data: 'javascript:alert(1)' } } }, /is not an image/);
  rejects({ ...ok, icons: { [SITE]: { data: 'data:text/html,<script>' } } }, /is not an image/);
  rejects({ ...ok, icons: { [SITE]: { data: `data:image/png;base64,${'A'.repeat(800_000)}` } } }, /too large/);
  rejects({ ...ok, icons: [] }, /icons are invalid/);
});
