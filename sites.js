'use strict';
// Shared by content.js, options.js and background.js (plain script, no module
// loader). Pure helpers are exported for node --test at the bottom.

const DEFAULT_POSITION = { edge: 'b', at: 1 };
const DEFAULT_COLORS = { fg: '#ffffff', bg: '#3a7bcb' };
const DEFAULT_OPACITY = 1;
const MIN_OPACITY = 0.2; // below this the button is too easy to lose
// The button is the 3×3 dot grid (3×6px dots, 2×4px gaps) plus its inner
// margin (padding) on each side; the default gives a 50px button.
const DOTS_SIZE = 26;
const DEFAULT_PADDING = 12;
const MIN_PADDING = 2;
const MAX_PADDING = 16;
const BUTTON_SIZE = DOTS_SIZE + 2 * DEFAULT_PADDING;
const MARGIN = 8;
const CORNER_SNAP = 64;
const KEY_STEP = 0.05;
const MAX_ICON_BYTES = 512 * 1024;

// ---- contract ids ----

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(s) {
  const bytes = [];
  for (const c of s) {
    let carry = B58.indexOf(c);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const c of s) {
    if (c !== '1') break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

// The node accepts an id only if it decodes to exactly 32 bytes.
function isContractId(s) {
  return typeof s === 'string' && s.length > 0 && base58Decode(s)?.length === 32;
}

const WEB_PATH = /^\/v[12]\/contract\/web\/([^/?#]+)\/?/;
// Shell/sandbox plumbing, never part of a page's identity.
const INTERNAL_PARAMS = ['__sandbox', 'authToken'];

// Bare id, or any URL whose path is /v1|v2/contract/web/<id>/<path>.
// -> {id, path} where path is everything after "<id>/" (sub-path, query and
// hash; "" for the app root), or null.
function parseAppUrl(input) {
  const s = String(input ?? '').trim();
  if (isContractId(s)) return { id: s, path: '' };
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  const m = url.pathname.match(WEB_PATH);
  if (!m || !isContractId(m[1])) return null;
  for (const k of INTERNAL_PARAMS) url.searchParams.delete(k);
  return { id: m[1], path: url.pathname.slice(m[0].length) + url.search + url.hash };
}

function parseContractId(input) {
  return parseAppUrl(input)?.id ?? null;
}

function appUrl(origin, id, path = '') {
  return `${origin}/v1/contract/web/${id}/${path}`;
}

// Page titles often carry a suffix ("Room list - River", "Hive · open source
// that stays open"). A title longer than this is cut at its first spaced
// dash or dot.
const MAX_TITLE = 20;
// Hyphen, en dash, em dash, middle dot, bullet; with spaces (not "Ghost-key", "v1.2").
const TITLE_DASH = /\s+[-–—·•]\s+/;

function shortTitle(title) {
  const t = String(title ?? '').trim();
  if (t.length <= MAX_TITLE) return t;
  const first = t.split(TITLE_DASH)[0].trim();
  return first || t;
}

const samePage = (a, b) => a.id === b.id && (a.path || '') === (b.path || '');
const siteKey = (s) => `${s.id}/${s.path || ''}`;

// Moves the entry with `key` by `delta` places (clamped). Pure.
function moveSite(sites, key, delta) {
  const i = sites.findIndex((s) => siteKey(s) === key);
  if (i < 0) return sites;
  const j = Math.min(sites.length - 1, Math.max(0, i + delta));
  const out = sites.slice();
  out.splice(j, 0, ...out.splice(i, 1));
  return out;
}

// Orders `sites` like `keys` (from the dragged DOM order); entries missing
// from `keys` (e.g. added on another device mid-drag) keep their place at the end.
function orderSites(sites, keys) {
  const rank = new Map(keys.map((k, i) => [k, i]));
  return sites
    .map((s, i) => [s, rank.has(siteKey(s)) ? rank.get(siteKey(s)) : keys.length + i])
    .sort((a, b) => a[1] - b[1])
    .map(([s]) => s);
}


// ---- icons ----

// links: [{href, sizes}] from <link rel~=icon>. Largest wins; "any" (SVG) beats
// every fixed size. Falls back to favicon.ico at the app root.
function pickIcon(links, appRoot) {
  const size = (sizes) => {
    if (/\bany\b/i.test(sizes || '')) return Infinity;
    const all = [...(sizes || '').matchAll(/(\d+)x(\d+)/gi)].map((m) => +m[1] * +m[2]);
    return all.length ? Math.max(...all) : 0;
  };
  let best = null;
  for (const l of links) {
    if (!l.href) continue;
    if (!best || size(l.sizes) > size(best.sizes)) best = l;
  }
  return best ? best.href : new URL('favicon.ico', appRoot).href;
}

// ---- button position ----

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Pointer (x, y) in a w×h viewport -> {edge, at}. Corners lock; elsewhere the
// pointer is projected onto the nearest edge.
function snapToBorder(x, y, w, h, size = BUTTON_SIZE) {
  const nearL = x < CORNER_SNAP;
  const nearR = x > w - CORNER_SNAP;
  const nearT = y < CORNER_SNAP;
  const nearB = y > h - CORNER_SNAP;
  if ((nearL || nearR) && (nearT || nearB)) return { edge: nearT ? 't' : 'b', at: nearL ? 0 : 1 };

  const along = (p, len) => clamp01((p - size / 2 - MARGIN) / (len - size - 2 * MARGIN));
  const d = { t: y, b: h - y, l: x, r: w - x };
  const edge = Object.keys(d).reduce((a, b) => (d[b] < d[a] ? b : a));
  return { edge, at: edge === 't' || edge === 'b' ? along(x, w) : along(y, h) };
}

// {edge, at} -> inline style for a position:fixed element. calc() keeps it
// right on resize without a JS resize handler.
function positionToCss({ edge, at }, size = BUTTON_SIZE) {
  const span = () => `calc(${MARGIN}px + (100% - ${size + 2 * MARGIN}px) * ${at})`;
  const style = { top: 'auto', right: 'auto', bottom: 'auto', left: 'auto' };
  if (edge === 't' || edge === 'b') {
    style[edge === 't' ? 'top' : 'bottom'] = `${MARGIN}px`;
    style.left = span();
  } else {
    style[edge === 'l' ? 'left' : 'right'] = `${MARGIN}px`;
    style.top = span();
  }
  return style;
}

// Shift+arrow handling. Arrows along the current edge slide the button; at a
// corner, an arrow pointing along the adjacent edge moves onto that edge.
function keyMove({ edge, at }, key) {
  const horizontal = edge === 't' || edge === 'b';
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[key];
  if (step === undefined) return null;
  const alongKey = horizontal ? key === 'ArrowLeft' || key === 'ArrowRight' : key === 'ArrowUp' || key === 'ArrowDown';
  if (alongKey) return { edge, at: clamp01(Math.round((at + step * KEY_STEP) * 20) / 20) };
  if (at !== 0 && at !== 1) return { edge, at };
  // At a corner: leave onto the perpendicular edge if the arrow points away.
  if (horizontal) {
    if ((edge === 't' && step < 0) || (edge === 'b' && step > 0)) return { edge, at };
    return { edge: at === 0 ? 'l' : 'r', at: edge === 't' ? KEY_STEP : 1 - KEY_STEP };
  }
  if ((edge === 'l' && step < 0) || (edge === 'r' && step > 0)) return { edge, at };
  return { edge: at === 0 ? 't' : 'b', at: edge === 'l' ? KEY_STEP : 1 - KEY_STEP };
}

// ---- colours ----

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 0xff, n & 0xff].map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

function clampPadding(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(MAX_PADDING, Math.max(MIN_PADDING, n)) : DEFAULT_PADDING;
}

const buttonSize = (padding) => DOTS_SIZE + 2 * clampPadding(padding);

function clampOpacity(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(MIN_OPACITY, n)) : DEFAULT_OPACITY;
}

function letterColor(id) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 55% 45%)`;
}

// ---- storage ----

const iconKey = (id) => `icon:${id}`;

async function getSites() {
  const { sites = [] } = await chrome.storage.sync.get('sites');
  return sites;
}

async function saveSites(sites) {
  await chrome.storage.sync.set({ sites });
}

// Entries: {id, path, name}; path "" is the whole app, anything else a page.
async function addSite(id, name, path = '') {
  const sites = await getSites();
  if (sites.some((s) => samePage(s, { id, path }))) throw new Error('This is already in the list.');
  sites.push({ id, path, name });
  await saveSites(sites);
}

async function removeSite(id, path = '') {
  await saveSites((await getSites()).filter((s) => !samePage(s, { id, path })));
}

async function getSettings() {
  const s = await chrome.storage.sync.get({
    position: DEFAULT_POSITION, colors: DEFAULT_COLORS, opacity: DEFAULT_OPACITY, padding: DEFAULT_PADDING,
  });
  return { ...s, opacity: clampOpacity(s.opacity), padding: clampPadding(s.padding) };
}

// -> {id: {data, pinned}}
async function getIcons(ids) {
  const got = await chrome.storage.local.get(ids.map(iconKey));
  return Object.fromEntries(ids.filter((id) => got[iconKey(id)]).map((id) => [id, got[iconKey(id)]]));
}

async function setIcon(id, data, pinned = false) {
  await chrome.storage.local.set({ [iconKey(id)]: { data, pinned } });
}

async function clearIcon(id) {
  await chrome.storage.local.remove(iconKey(id));
}

async function pruneIcons() {
  const ids = new Set((await getSites()).map((s) => s.id));
  const all = await chrome.storage.local.get(null);
  const stale = Object.keys(all).filter((k) => k.startsWith('icon:') && !ids.has(k.slice(5)));
  if (stale.length) await chrome.storage.local.remove(stale);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// ---- import / export ----

const EXPORT_FORMAT = 'freenet-app-switcher';
const EXPORT_VERSION = 1;
const MAX_NAME = 200;
// A data URL of MAX_ICON_BYTES, base64-encoded, plus its header.
const MAX_ICON_URL = Math.ceil((MAX_ICON_BYTES * 4) / 3) + 100;

// sync: chrome.storage.sync contents; local: chrome.storage.local contents.
function buildExport(sync, local, now = new Date()) {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    settings: {
      sites: sync.sites ?? [],
      position: sync.position ?? DEFAULT_POSITION,
      colors: sync.colors ?? DEFAULT_COLORS,
      opacity: clampOpacity(sync.opacity ?? DEFAULT_OPACITY),
      padding: clampPadding(sync.padding ?? DEFAULT_PADDING),
    },
    icons: Object.fromEntries(Object.entries(local)
      .filter(([k]) => k.startsWith('icon:'))
      .map(([k, v]) => [k.slice(5), v])),
  };
}

// Validates an export (untrusted file contents) -> {sync, icons}. Throws an
// Error saying what is wrong.
function parseExport(data) {
  const bad = (msg) => {
    throw new Error(msg);
  };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(data) || data.format !== EXPORT_FORMAT) bad('This is not a Freenet App Switcher export.');
  if (data.version !== EXPORT_VERSION) bad(`Unsupported export version: ${data.version}.`);
  const st = data.settings;
  if (!isObj(st)) bad('The export has no settings.');

  if (!Array.isArray(st.sites)) bad('The app list is missing.');
  const keys = new Set();
  const sites = st.sites.map((x, i) => {
    const where = `App ${i + 1}`;
    if (!isObj(x) || !isContractId(x.id)) bad(`${where} has no valid contract id.`);
    const path = x.path ?? '';
    // The path must survive a round trip through a URL unchanged: no "../",
    // no absolute paths, nothing that would leave the app.
    const back = typeof path === 'string' && !path.startsWith('/') ? parseAppUrl(appUrl('http://x', x.id, path)) : null;
    if (!back || back.id !== x.id || back.path !== path) bad(`${where} has an invalid page path.`);
    const name = typeof x.name === 'string' ? x.name.trim() : '';
    if (!name || name.length > MAX_NAME) bad(`${where} needs a name of 1–${MAX_NAME} characters.`);
    const site = { id: x.id, path, name };
    if (keys.has(siteKey(site))) bad(`${where} is a duplicate.`);
    keys.add(siteKey(site));
    return site;
  });

  let position = DEFAULT_POSITION;
  if (st.position !== undefined) {
    const { edge, at } = st.position ?? {};
    if (!['t', 'r', 'b', 'l'].includes(edge) || typeof at !== 'number' || !(at >= 0 && at <= 1)) {
      bad('The button position is invalid.');
    }
    position = { edge, at };
  }

  let colors = DEFAULT_COLORS;
  if (st.colors !== undefined) {
    const hex = /^#[0-9a-f]{6}$/i;
    if (!isObj(st.colors) || !hex.test(st.colors.fg) || !hex.test(st.colors.bg)) bad('The colours are invalid.');
    colors = { fg: st.colors.fg.toLowerCase(), bg: st.colors.bg.toLowerCase() };
  }

  const icons = {};
  if (data.icons !== undefined) {
    if (!isObj(data.icons)) bad('The icons are invalid.');
    const ids = new Set(sites.map((x) => x.id));
    for (const [id, icon] of Object.entries(data.icons)) {
      if (!ids.has(id)) continue; // icon of an app not in the list: nothing to show it on
      if (!isObj(icon) || typeof icon.data !== 'string' || !/^data:image\/[\w.+-]+[;,]/.test(icon.data)) {
        bad(`The icon for ${id} is not an image.`);
      }
      if (icon.data.length > MAX_ICON_URL) bad(`The icon for ${id} is too large.`);
      icons[id] = { data: icon.data, pinned: icon.pinned === true };
    }
  }

  return {
    sync: { sites, position, colors, opacity: clampOpacity(st.opacity ?? DEFAULT_OPACITY), padding: clampPadding(st.padding ?? DEFAULT_PADDING) },
    icons,
  };
}

// Replaces all settings and icons with a parsed export.
async function applyImport({ sync, icons }) {
  await chrome.storage.sync.set(sync);
  const local = await chrome.storage.local.get(null);
  const old = Object.keys(local).filter((k) => k.startsWith('icon:'));
  if (old.length) await chrome.storage.local.remove(old);
  const entries = Object.entries(icons).map(([id, v]) => [iconKey(id), v]);
  if (entries.length) await chrome.storage.local.set(Object.fromEntries(entries));
}

if (typeof module !== 'undefined') {
  module.exports = {
    DEFAULT_POSITION, BUTTON_SIZE, MARGIN, CORNER_SNAP,
    buildExport, parseExport, DEFAULT_COLORS, DEFAULT_OPACITY, DEFAULT_PADDING,
    base58Decode, isContractId, parseAppUrl, parseContractId, appUrl, shortTitle, samePage, siteKey, moveSite, orderSites, pickIcon,
    snapToBorder, positionToCss, keyMove, contrastRatio, clampOpacity, clampPadding, buttonSize, letterColor,
  };
}
