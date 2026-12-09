'use strict';
// Toolbar popup: the in-page switcher's grid (switcher.js) as a scrollable
// 3×3 view. Differences from the panel are all in `env` below.

// Used only before any app page has been visited (no `gateway` recorded yet).
const DEFAULT_GATEWAY = 'http://127.0.0.1:7509';

(async () => {
  const style = document.createElement('style');
  style.textContent = SWITCHER_CSS;
  document.head.append(style);
  const grid = document.getElementById('grid');

  // activeTab grants the current tab's URL and title while the popup is open.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const here = tab?.url ? parseAppUrl(tab.url) : null;
  const { gateway } = await chrome.storage.local.get('gateway');
  const origin = here ? new URL(tab.url).origin : gateway || DEFAULT_GATEWAY;

  const switcher = createSwitcher(document, grid, {
    here: () => here,
    origin: () => origin,
    pageTitle: () => tab?.title || '',
    // Asked of the tab's own switcher, which can fetch the app root same-origin.
    async appTitle(id) {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'appTitle', id });
      if (!res || res.error) throw new Error(res?.error || 'no answer from the page');
      return res.title;
    },
    // In the current tab if it's a Freenet app page, else a new tab.
    async navigate(url, newTab) {
      try {
        if (newTab || !here) await chrome.tabs.create({ url });
        else await chrome.tabs.update(tab.id, { url });
        window.close();
      } catch (e) {
        console.error(SWITCHER_LOG, e);
      }
    },
    openSettings() {
      chrome.runtime.openOptionsPage();
      window.close();
    },
    emptyText: 'No apps yet. Open a Freenet app and use “Add this app”, or add one in Settings.',
  });
  await switcher.render();
})().catch((e) => console.error('[freenet-app-switcher]', e));
