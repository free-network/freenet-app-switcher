'use strict';

const $ = (sel) => document.querySelector(sel);
const list = $('#sites');
const fg = $('#fg');
const bg = $('#bg');
const preview = $('#preview');

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

preview.append(...Array.from({ length: 9 }, () => el('span')));

// Material Symbols (Apache-2.0), 960-unit viewBox.
const ICONS = {
  up: 'M440-160v-487L216-423l-56-57 320-320 320 320-56 57-224-224v487h-80Z',
  down: 'M440-800v487L216-537l-56 57 320 320 320-320-56-57-224 224v-487h-80Z',
  image: 'M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v560q0 33-23.5 56.5T760-120H200Zm0-80h560v-560H200v560Zm40-80h480L570-480 450-320l-90-120-120 160Zm-40 80v-560 560Z',
  clear: 'm256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z',
  delete: 'M280-120q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM360-280h80v-360h-80v360Zm160 0h80v-360h-80v360ZM280-720v520-520Z',
};

function svgIcon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 -960 960 960');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

// Icon button; `label` is its accessible name and tooltip.
function iconButton(icon, label, onClick, disabled = false) {
  const b = el('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label }, svgIcon(icon));
  if (disabled) b.disabled = true;
  b.addEventListener('click', onClick);
  return b;
}

const key = siteKey;

async function move(k, delta) {
  const sites = await getSites();
  const i = sites.findIndex((s) => key(s) === k);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= sites.length) return;
  [sites[i], sites[j]] = [sites[j], sites[i]];
  await saveSites(sites);
}

async function rename(k, name) {
  const sites = await getSites();
  const site = sites.find((s) => key(s) === k);
  if (!site || !name.trim() || site.name === name.trim()) return;
  site.name = name.trim();
  await saveSites(sites);
}

async function uploadIcon(id, file, report) {
  if (!file.type.startsWith('image/')) return report(`${file.name} is not an image.`);
  if (file.size > MAX_ICON_BYTES) return report(`${file.name} is larger than ${MAX_ICON_BYTES / 1024} KB.`);
  await setIcon(id, await blobToDataUrl(file), true);
}

async function renderSites() {
  const sites = await getSites();
  const icons = await getIcons(sites.map((s) => s.id));
  const { gateway } = await chrome.storage.local.get('gateway');
  $('#empty').hidden = sites.length > 0;

  list.replaceChildren(...sites.map((s, i) => {
    const icon = icons[s.id];
    let img;
    if (icon) {
      img = el('img', { class: 'icon', src: icon.data, alt: '' });
    } else {
      img = el('span', { class: 'icon', 'aria-hidden': 'true' }, (s.name.trim()[0] || '?').toUpperCase());
      img.style.background = letterColor(s.id);
    }

    const name = el('input', { type: 'text', value: s.name, 'aria-label': `Name of ${s.name}` });
    name.addEventListener('change', () => rename(key(s), name.value));
    const label = s.path ? `${s.id}/${s.path}` : s.id;
    const idLine = gateway
      ? el('a', { class: 'id', href: appUrl(gateway, s.id, s.path), target: '_blank' }, label)
      : el('span', { class: 'id' }, label);
    const error = el('span', { class: 'error', role: 'alert' });

    const file = el('input', { type: 'file', accept: 'image/*', hidden: '' });
    file.addEventListener('change', () => {
      error.textContent = '';
      if (file.files[0]) uploadIcon(s.id, file.files[0], (msg) => (error.textContent = msg));
    });

    return el('li', { 'data-id': s.id, 'data-path': s.path || '' },
      img,
      el('span', { class: 'meta' }, name, idLine, error),
      file,
      el('span', { class: 'actions' },
        iconButton('up', `Move ${s.name} up`, () => move(key(s), -1), i === 0),
        iconButton('down', `Move ${s.name} down`, () => move(key(s), 1), i === sites.length - 1),
        iconButton('image', `Upload icon for ${s.name}`, () => file.click()),
        ...(icon?.pinned ? [iconButton('clear', `Clear uploaded icon for ${s.name}`, () => clearIcon(s.id))] : []),
        iconButton('delete', `Remove ${s.name}`, () => removeSite(s.id, s.path)),
      ),
    );
  }));
}

// The page itself uses the button colours as its primary colours.
function showColors({ fg: f, bg: b }) {
  preview.style.background = b;
  preview.style.setProperty('--fg', f);
  document.documentElement.style.setProperty('--primary', b);
  document.documentElement.style.setProperty('--on-primary', f);
  const ratio = contrastRatio(f, b);
  $('#contrast').textContent = ratio < 3
    ? `Low contrast (${ratio.toFixed(1)}:1). The dots may be hard to see; 3:1 or more is recommended.`
    : '';
}

const opacity = $('#opacity');
function showOpacity(o) {
  preview.style.opacity = String(o);
  $('#opacity-value').textContent = `${Math.round(o * 100)}%`;
}

const padding = $('#padding');
function showPadding(px) {
  const size = `${buttonSize(px)}px`;
  preview.style.width = preview.style.height = size;
  $('#padding-value').textContent = `${px} px`;
}

async function renderColors() {
  const { colors, opacity: o, padding: px } = await getSettings();
  fg.value = colors.fg;
  bg.value = colors.bg;
  opacity.value = String(Math.round(o * 100));
  padding.value = String(px);
  showColors(colors);
  showOpacity(o);
  showPadding(px);
}

// Preview on input, save on change (sync storage has write rate limits).
opacity.addEventListener('input', () => showOpacity(clampOpacity(opacity.value / 100)));
opacity.addEventListener('change', () => chrome.storage.sync.set({ opacity: clampOpacity(opacity.value / 100) }));
padding.addEventListener('input', () => showPadding(clampPadding(padding.value)));
padding.addEventListener('change', () => chrome.storage.sync.set({ padding: clampPadding(padding.value) }));

for (const input of [fg, bg]) {
  input.addEventListener('input', () => showColors({ fg: fg.value, bg: bg.value }));
  input.addEventListener('change', () => chrome.storage.sync.set({ colors: { fg: fg.value, bg: bg.value } }));
}
$('#reset-look').addEventListener('click', () =>
  chrome.storage.sync.set({ colors: DEFAULT_COLORS, opacity: DEFAULT_OPACITY, padding: DEFAULT_PADDING }));
$('#reset-position').addEventListener('click', () => chrome.storage.sync.set({ position: DEFAULT_POSITION }));

// A URL with a sub-page asks whether to save the whole app or just that page.
const scope = $('#add-scope');
const updateScope = () => {
  const show = !!parseAppUrl($('#add-id').value)?.path;
  scope.hidden = !show;
  scope.disabled = !show; // disabled radios skip the "required" check
};
$('#add-id').addEventListener('input', updateScope);

$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = $('#add-error');
  error.textContent = '';
  const parsed = parseAppUrl($('#add-id').value);
  if (!parsed) {
    error.textContent = 'Not a Freenet app URL (…/v1/contract/web/<id>/) or contract id.';
    return;
  }
  const name = $('#add-name').value.trim();
  if (!name) {
    error.textContent = 'Enter a name.';
    return;
  }
  const path = parsed.path && new FormData(e.target).get('scope') === 'page' ? parsed.path : '';
  try {
    await addSite(parsed.id, name, path);
    e.target.reset();
    updateScope();
  } catch (err) {
    error.textContent = err.message;
  }
});

// ---- backup ----
const backupStatus = $('#backup-status');
const backupError = $('#backup-error');

$('#export').addEventListener('click', async () => {
  backupStatus.textContent = backupError.textContent = '';
  const data = buildExport(await chrome.storage.sync.get(null), await chrome.storage.local.get(null));
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = el('a', { href: url, download: `freenet-app-switcher-${data.exportedAt.slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  backupStatus.textContent = `Exported ${data.settings.sites.length} apps.`;
});

const importFile = $('#import-file');
$('#import').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  backupStatus.textContent = backupError.textContent = '';
  const file = importFile.files[0];
  importFile.value = '';
  if (!file) return;
  let parsed;
  try {
    parsed = parseExport(JSON.parse(await file.text()));
  } catch (e) {
    backupError.textContent = `Could not import ${file.name}: ${e instanceof SyntaxError ? 'not a JSON file.' : e.message}`;
    return;
  }
  const n = parsed.sync.sites.length;
  if (!confirm(`Replace all your apps and button settings with the ${n} apps from ${file.name}?`)) return;
  try {
    await applyImport(parsed);
    backupStatus.textContent = `Imported ${n} apps from ${file.name}.`;
  } catch (e) {
    backupError.textContent = `Import failed: ${e.message}`;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && (changes.colors || changes.opacity || changes.padding)) renderColors();
  if ((area === 'sync' && changes.sites) || (area === 'local' && Object.keys(changes).some((k) => k.startsWith('icon:') || k === 'gateway'))) {
    renderSites();
  }
});

renderSites();
renderColors();
