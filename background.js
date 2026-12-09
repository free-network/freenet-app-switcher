'use strict';
// Chrome runs this as a service worker (needs importScripts); Firefox loads
// sites.js first through manifest background.scripts.
if (typeof importScripts === 'function') importScripts('sites.js');

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'openOptions') chrome.runtime.openOptionsPage();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.sites) pruneIcons();
});

pruneIcons();
