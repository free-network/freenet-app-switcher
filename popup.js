'use strict';
// Toolbar popup: the saved apps as a scrollable 3-column grid.

// Used only before any app page has been visited (no `gateway` recorded yet).
const DEFAULT_GATEWAY = 'http://127.0.0.1:7509';
const grid = document.getElementById('grid');

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

// Where tiles open: in the current tab if it's a Freenet app page (activeTab
// grants its URL while the popup is open), else in a new tab on the last
// gateway used.
async function target() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const here = tab?.url ? parseAppUrl(tab.url) : null;
  if (here) return { tabId: tab.id, origin: new URL(tab.url).origin, here };
  const { gateway } = await chrome.storage.local.get('gateway');
  return { tabId: null, origin: gateway || DEFAULT_GATEWAY, here: null };
}

async function open(url, tabId, newTab) {
  if (newTab || tabId == null) await chrome.tabs.create({ url });
  else await chrome.tabs.update(tabId, { url });
  window.close();
}

async function render() {
  const [sites, t] = await Promise.all([getSites(), target()]);
  const icons = await getIcons(sites.map((s) => s.id));
  if (!sites.length) {
    grid.replaceChildren(el('p', { class: 'empty' },
      'No apps yet. Open a Freenet app and use “Add this app” in its switcher, or add one in Settings.'));
    return;
  }
  grid.replaceChildren(...sites.map((s) => {
    const url = appUrl(t.origin, s.id, s.path);
    let icon;
    if (icons[s.id]) {
      icon = el('img', { class: 'icon', src: icons[s.id].data, alt: '' });
    } else {
      icon = el('span', { class: 'icon', 'aria-hidden': 'true' }, (s.name.trim()[0] || '?').toUpperCase());
      icon.style.background = letterColor(s.id);
    }
    const a = el('a', { class: 'tile', href: url, title: s.name, 'data-key': siteKey(s) },
      icon, el('span', { class: 'name' }, s.name));
    if (t.here && samePage(s, t.here)) a.setAttribute('aria-current', 'page');
    const go = (e, newTab) => {
      e.preventDefault();
      open(url, t.tabId, newTab).catch((err) => console.error('[freenet-app-switcher]', err));
    };
    a.addEventListener('click', (e) => go(e, e.ctrlKey || e.metaKey || e.shiftKey));
    a.addEventListener('auxclick', (e) => e.button === 1 && go(e, true));
    return a;
  }));
}

document.getElementById('settings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === 'sync' && changes.sites) || (area === 'local' && Object.keys(changes).some((k) => k.startsWith('icon:')))) {
    render();
  }
});

render();
