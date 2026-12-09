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
