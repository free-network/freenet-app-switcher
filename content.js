'use strict';
// Runs in every frame on /v1|v2/contract/web/* (all_frames). The node serves a
// "shell" page at the top level and the app itself in a sandboxed iframe
// (?__sandbox=1). See DESIGN.md, "Background".
(() => {
  const LOG = '[freenet-app-switcher]';
  const currentId = () => parseContractId(location.href);
  if (!currentId()) return;

  if (window === window.top) {
    if (document.contentType === 'text/html') initShell();
  } else if (window.parent === window.top && new URLSearchParams(location.search).has('__sandbox')) {
    initAppFrame();
  }

  // ---------------------------------------------------------------- app frame
  // Keeps icon:<id> current for saved apps. The frame has an opaque origin; the
  // node serves sandbox content with Access-Control-Allow-Origin: *.

  function initAppFrame() {
    const id = currentId();
    const appRoot = appUrl(new URL(location.href).origin, id);
    let running = false;
    let again = false;

    async function fetchIcon(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) throw new Error(`not an image (${blob.type})`);
      if (blob.size > MAX_ICON_BYTES) throw new Error(`too large (${blob.size} bytes)`);
      return blobToDataUrl(blob);
    }

    async function refreshOnce() {
      if (!(await getSites()).some((s) => s.id === id)) return;
      const existing = (await getIcons([id]))[id];
      if (existing?.pinned) return;
      const links = [...document.querySelectorAll('link[rel~="icon" i]')].map((l) => ({
        href: l.href,
        sizes: l.getAttribute('sizes'),
      }));
      const url = pickIcon(links, appRoot);
      let data;
      try {
        data = await fetchIcon(url);
      } catch (e) {
        console.warn(LOG, `icon fetch failed for ${url}, keeping the current icon:`, e);
        return;
      }
      // The user may have uploaded an icon while this was fetching.
      const now = (await getIcons([id]))[id];
      if (now?.pinned || data === now?.data) return;
      await setIcon(id, data);
    }

    // Serialise refreshes; a request during a run schedules exactly one more.
    async function refresh() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          await refreshOnce();
        } while (again);
      } finally {
        running = false;
      }
    }

    let timer;
    const debounced = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    };
    if (document.head) {
      new MutationObserver(debounced).observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['href', 'rel', 'sizes'],
      });
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' || !changes.sites) return;
      const had = (changes.sites.oldValue || []).some((s) => s.id === id);
      const has = (changes.sites.newValue || []).some((s) => s.id === id);
      if (has && !had) refresh();
    });
    refresh();
  }

  // -------------------------------------------------------------------- shell

  function initShell() {
    const STYLE = `
      .btn {
        all: unset; box-sizing: border-box; width: 100%; height: 100%;
        border-radius: 50%; background: var(--fas-bg); cursor: pointer;
        display: grid; grid-template-columns: repeat(3, 6px); gap: 4px; place-content: center;
        touch-action: none; user-select: none; -webkit-user-select: none;
        box-shadow: 0 2px 6px rgb(0 0 0 / 0.35); position: relative; z-index: 1;
      }
      .shield { position: fixed; inset: 0; z-index: 0; }
      .shield.dragging { cursor: grabbing; }
      .shield[hidden] { display: none; }
      .btn span { width: 6px; height: 6px; border-radius: 50%; background: var(--fas-fg); }
      .btn { opacity: var(--fas-opacity, 1); transition: opacity 150ms; }
      .btn:hover, .btn:focus-visible, .btn[aria-expanded="true"], .btn.dragging { opacity: 1; }
      @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }
      .btn:hover { background: color-mix(in srgb, var(--fas-bg) 82%, var(--fas-fg)); }
      .btn:focus-visible { box-shadow: 0 0 0 2px var(--fas-fg), 0 0 0 4px var(--fas-bg); }
      .btn.dragging { cursor: grabbing; }
      .panel {
        position: fixed; box-sizing: border-box; width: 296px; overflow: auto; padding: 10px;
        border-radius: 12px; color-scheme: light dark; background: Canvas; color: CanvasText;
        box-shadow: 0 6px 24px rgb(0 0 0 / 0.35); font: 13px/1.3 system-ui, sans-serif;
      }
      .panel[hidden] { display: none; }
    ` + SWITCHER_CSS;
    const el = switcherEl;

    const host = document.createElement('freenet-app-switcher');
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647;';
    // Open shadow root: the only page script here is the node's own shell (the
    // app is sandboxed and can't reach it), and tests need to see inside.
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const shield = el('div', { class: 'shield', hidden: '' });
    const btn = el('button', {
      class: 'btn', type: 'button', 'aria-label': 'Freenet apps', 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    }, ...Array.from({ length: 9 }, () => el('span')));
    const grid = el('div', { class: 'grid' });
    const panel = el('div', { class: 'panel', role: 'dialog', 'aria-label': 'Freenet apps', hidden: '' }, grid);
    root.append(style, shield, btn, panel);
    document.documentElement.append(host);

    // The app's own root <title>, for saving the whole app from a sub-page
    // (document.title is the sub-page's). Same request the shell's iframe makes.
    async function fetchAppTitle(id) {
      const res = await fetch(`${appUrl(location.origin, id)}?__sandbox=1`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new DOMParser().parseFromString(await res.text(), 'text/html').title.trim();
    }

    const switcher = createSwitcher(root, grid, {
      here: () => parseAppUrl(location.href),
      origin: () => location.origin,
      pageTitle: () => document.title,
      appTitle: fetchAppTitle,
      openSettings: () => {
        close(false);
        chrome.runtime.sendMessage({ type: 'openOptions' });
      },
      emptyText: 'No apps yet.',
    });

    // The toolbar popup saves through this tab: it can't fetch the app root
    // itself without host permissions.
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type !== 'appTitle' || msg.id !== parseContractId(location.href)) return;
      fetchAppTitle(msg.id).then((title) => sendResponse({ title }), (e) => sendResponse({ error: String(e) }));
      return true; // async response
    });

    let position = DEFAULT_POSITION;
    // storage.onChanged also reports this tab's own writes, possibly after
    // newer local moves (fast Shift+arrow presses); those echoes are ignored.
    // Firefox reports every write, even of an unchanged value, so unchanged
    // positions are not written and each write is counted.
    const ownWrites = new Map(); // JSON -> {n, expiry}
    let lastSaved = null;
    const savePosition = () => {
      const k = JSON.stringify(position);
      if (k === lastSaved) return;
      lastSaved = k;
      const w = ownWrites.get(k);
      ownWrites.set(k, { n: (w?.n ?? 0) + 1, expiry: Date.now() + 5000 });
      chrome.storage.sync.set({ position });
    };
    const isOwnWrite = (value) => {
      const k = JSON.stringify(value);
      const w = ownWrites.get(k);
      if (!w) return false;
      if (--w.n <= 0) ownWrites.delete(k);
      return w.expiry > Date.now();
    };
    let drag = null;
    let suppressClick = false;

    let size = BUTTON_SIZE;
    const applyPosition = (pos) => Object.assign(host.style, positionToCss(pos, size));
    const applyPadding = (padding) => {
      size = buttonSize(padding);
      host.style.width = host.style.height = `${size}px`;
      applyPosition(drag?.pos ?? position);
    };
    applyPadding(DEFAULT_PADDING);
    const applyOpacity = (o) => host.style.setProperty('--fas-opacity', String(clampOpacity(o)));
    const applyColors = ({ fg, bg }) => {
      host.style.setProperty('--fas-fg', fg);
      host.style.setProperty('--fas-bg', bg);
    };

    function placePanel() {
      const r = btn.getBoundingClientRect();
      const W = innerWidth;
      const H = innerHeight;
      const below = r.top + r.height / 2 <= H / 2;
      Object.assign(panel.style, {
        left: r.left + r.width / 2 <= W / 2 ? `${Math.max(MARGIN, r.left)}px` : 'auto',
        right: r.left + r.width / 2 > W / 2 ? `${Math.max(MARGIN, W - r.right)}px` : 'auto',
        top: below ? `${r.bottom + MARGIN}px` : 'auto',
        bottom: below ? 'auto' : `${H - r.top + MARGIN}px`,
        maxHeight: `${(below ? H - r.bottom : r.top) - 2 * MARGIN}px`,
      });
    }

    const isOpen = () => !panel.hidden;

    // The shield is up while the panel is open (an outside click, including
    // one over the app iframe, lands on it and closes the panel) and during a
    // press on the button (see "drag").
    const syncShield = () => {
      shield.hidden = !drag && !isOpen();
      shield.classList.toggle('dragging', !!drag?.moved);
    };

    function open() {
      panel.hidden = false;
      syncShield();
      btn.setAttribute('aria-expanded', 'true');
      placePanel();
      grid.querySelector('.tile')?.focus({ focusVisible: false });
    }

    function close(returnFocus) {
      if (!isOpen()) return;
      panel.hidden = true;
      syncShield();
      btn.setAttribute('aria-expanded', 'false');
      switcher.reset();
      if (returnFocus) btn.focus();
    }

    btn.addEventListener('click', () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      isOpen() ? close(false) : open();
    });

    // ---- drag ----
    // While pressed, a transparent shield covers the viewport: once the pointer
    // is over the app iframe (an out-of-process frame in Chrome) the shell would
    // otherwise get no pointer events at all, pointer capture or not.
    const endDrag = () => {
      drag = null;
      syncShield();
      btn.classList.remove('dragging');
    };
    shield.addEventListener('pointerdown', () => {
      if (!drag) close(false);
    });
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, moved: false, pos: position };
      syncShield();
      btn.setPointerCapture(e.pointerId);
    });
    root.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
        drag.moved = true;
        close(false);
        syncShield();
        btn.classList.add('dragging');
      }
      drag.pos = snapToBorder(e.clientX, e.clientY, innerWidth, innerHeight, size);
      applyPosition(drag.pos);
    });
    root.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag;
      endDrag();
      if (!d.moved) return;
      // Swallow the click that follows a drag released over the button; reset
      // afterwards in case it was released elsewhere and no click comes.
      suppressClick = true;
      setTimeout(() => (suppressClick = false));
      position = d.pos;
      savePosition();
    });
    root.addEventListener('pointercancel', () => {
      if (!drag) return;
      endDrag();
      applyPosition(position);
    });

    btn.addEventListener('keydown', (e) => {
      if (!e.shiftKey) return;
      const next = keyMove(position, e.key);
      if (!next) return;
      e.preventDefault();
      position = next;
      applyPosition(position);
      savePosition();
    });

    // ---- closing ----
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) close(true);
    }, true);
    document.addEventListener('pointerdown', (e) => {
      if (isOpen() && !e.composedPath().includes(host)) close(false);
    }, true);
    // Switching tabs or windows.
    window.addEventListener('blur', () => close(false));

    // ---- state ----
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      if (changes.position && !drag && !isOwnWrite(changes.position.newValue)) {
        position = changes.position.newValue || DEFAULT_POSITION;
        lastSaved = JSON.stringify(position);
        applyPosition(position);
      }
      if (changes.colors) applyColors(changes.colors.newValue || DEFAULT_COLORS);
      if (changes.opacity) applyOpacity(changes.opacity.newValue ?? DEFAULT_OPACITY);
      if (changes.padding) applyPadding(changes.padding.newValue ?? DEFAULT_PADDING);
    });

    // Lets the settings page and the popup link to apps on the gateway last used here.
    chrome.storage.local.set({ gateway: location.origin });
    getSettings().then((s) => {
      position = s.position;
      lastSaved = JSON.stringify(position);
      applyPosition(position);
      applyColors(s.colors);
      applyOpacity(s.opacity);
      applyPadding(s.padding);
    });
    switcher.render();
  }
})();
