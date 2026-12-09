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

function button(label, onClick, attrs = {}) {
  const b = el('button', { type: 'button', ...attrs }, label);
  b.addEventListener('click', onClick);
  return b;
}

const key = (s) => `${s.id}/${s.path || ''}`;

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
      button('↑', () => move(key(s), -1), { 'aria-label': `Move ${s.name} up`, ...(i === 0 ? { disabled: '' } : {}) }),
      button('↓', () => move(key(s), 1), { 'aria-label': `Move ${s.name} down`, ...(i === sites.length - 1 ? { disabled: '' } : {}) }),
      file,
      button('Icon…', () => file.click(), { 'aria-label': `Upload icon for ${s.name}` }),
      ...(icon?.pinned ? [button('Clear icon', () => clearIcon(s.id), { 'aria-label': `Clear uploaded icon for ${s.name}` })] : []),
      button('Remove', () => removeSite(s.id, s.path), { 'aria-label': `Remove ${s.name}` }),
    );
  }));
}

function showColors({ fg: f, bg: b }) {
  preview.style.background = b;
  preview.style.setProperty('--fg', f);
  const ratio = contrastRatio(f, b);
  $('#contrast').textContent = ratio < 3
    ? `Low contrast (${ratio.toFixed(1)}:1). The dots may be hard to see; 3:1 or more is recommended.`
    : '';
}

async function renderColors() {
  const { colors } = await getSettings();
  fg.value = colors.fg;
  bg.value = colors.bg;
  showColors(colors);
}

for (const input of [fg, bg]) {
  input.addEventListener('input', () => showColors({ fg: fg.value, bg: bg.value }));
  input.addEventListener('change', () => chrome.storage.sync.set({ colors: { fg: fg.value, bg: bg.value } }));
}
$('#reset-colors').addEventListener('click', () => chrome.storage.sync.set({ colors: DEFAULT_COLORS }));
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

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.colors) renderColors();
  if ((area === 'sync' && changes.sites) || (area === 'local' && Object.keys(changes).some((k) => k.startsWith('icon:') || k === 'gateway'))) {
    renderSites();
  }
});

renderSites();
renderColors();
