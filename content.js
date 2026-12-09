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
      .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
      .tile {
        all: unset; box-sizing: border-box; min-width: 0; padding: 10px 4px; border-radius: 8px;
        display: flex; flex-direction: column; align-items: center; gap: 6px; cursor: pointer;
        text-align: center; color: CanvasText;
      }
      .tile:hover, .tile:focus-visible { background: color-mix(in srgb, CanvasText 10%, transparent); }
      .tile:focus-visible { outline: 2px solid Highlight; }
      .tile[aria-current] .name { font-weight: 600; }
      a.tile { touch-action: none; -webkit-user-drag: none; user-select: none; -webkit-user-select: none; }
      a.tile.dragging {
        position: relative; z-index: 1; pointer-events: none; cursor: grabbing;
        background: Canvas; box-shadow: 0 6px 16px rgb(0 0 0 / 0.3); scale: 1.05;
      }
      .icon {
        width: 40px; height: 40px; border-radius: 8px; object-fit: contain;
        display: grid; place-items: center; color: #fff; font-size: 18px; font-weight: 600;
      }
      .icon.action { background: color-mix(in srgb, CanvasText 12%, transparent); color: CanvasText; }
      .name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .sep { grid-column: 1 / -1; height: 1px; margin: 4px 0; background: color-mix(in srgb, CanvasText 15%, transparent); }
      .choice { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; padding: 4px; }
      .choice p { flex-basis: 100%; margin: 0 0 2px; }
      .choice button {
        all: unset; padding: 6px 10px; border-radius: 6px; cursor: pointer;
        background: color-mix(in srgb, CanvasText 10%, transparent);
      }
      .choice button:hover, .choice button:focus-visible { background: color-mix(in srgb, CanvasText 20%, transparent); }
      .choice button:focus-visible { outline: 2px solid Highlight; }
      .empty { grid-column: 1 / -1; padding: 8px; opacity: 0.7; text-align: center; }
    `;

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

    function el(tag, attrs = {}, ...children) {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      e.append(...children);
      return e;
    }

    function iconEl(site, icon) {
      if (icon) return el('img', { class: 'icon', src: icon.data, alt: '', draggable: 'false' });
      const letter = el('span', { class: 'icon', 'aria-hidden': 'true' }, (site.name.trim()[0] || '?').toUpperCase());
      letter.style.background = letterColor(site.id);
      return letter;
    }

    function actionTile(glyph, label, onClick) {
      const b = el('button', { class: 'tile', type: 'button', 'data-action': label },
        el('span', { class: 'icon action', 'aria-hidden': 'true' }, glyph), el('span', { class: 'name' }, label));
      b.addEventListener('click', onClick);
      return b;
    }

    // The app's own root <title>, for saving the whole app from a sub-page
    // (document.title is the sub-page's). Same request the shell's iframe makes.
    async function fetchAppTitle(id) {
      const res = await fetch(`${appUrl(location.origin, id)}?__sandbox=1`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new DOMParser().parseFromString(await res.text(), 'text/html').title.trim();
    }

    async function save(id, path) {
      let name = document.title.trim();
      if (!path) {
        try {
          name = (await fetchAppTitle(id)) || name;
        } catch (e) {
          console.warn(LOG, 'could not read the app root title, using the page title:', e);
        }
      }
      await addSite(id, name || id.slice(0, 8), path);
    }

    let choosing = false; // showing "whole app or this page?"

    async function renderGrid() {
      const sites = await getSites();
      const icons = await getIcons(sites.map((s) => s.id));
      const here = parseAppUrl(location.href);
      const tiles = sites.map((s) => {
        const a = el('a', {
          class: 'tile', href: appUrl(location.origin, s.id, s.path), title: s.name,
          'data-key': siteKey(s), draggable: 'false',
        }, iconEl(s, icons[s.id]), el('span', { class: 'name' }, s.name));
        if (samePage(s, here)) a.setAttribute('aria-current', 'page');
        return a;
      });
      if (!tiles.length) tiles.push(el('div', { class: 'empty' }, 'No apps yet.'));

      const fail = (e) => console.error(LOG, e);
      const onPage = here.path !== '';
      const appSaved = sites.some((s) => samePage(s, { id: here.id, path: '' }));
      let actions;
      if (sites.some((s) => samePage(s, here))) {
        actions = [actionTile('−', onPage ? 'Remove this page' : 'Remove this app', () => removeSite(here.id, here.path).catch(fail))];
      } else if (!onPage) {
        actions = [actionTile('+', 'Add this app', () => save(here.id, '').catch(fail))];
      } else if (appSaved) {
        actions = [actionTile('+', 'Add this page', () => save(here.id, here.path).catch(fail))];
      } else if (!choosing) {
        actions = [actionTile('+', 'Add this app', () => {
          choosing = true;
          renderGrid().then(() => grid.querySelector('[data-choice]')?.focus());
        })];
      } else {
        const choice = (label, value, fn) => {
          const b = el('button', { type: 'button', 'data-choice': value }, label);
          b.addEventListener('click', () => {
            choosing = false;
            fn ? fn().catch(fail) : renderGrid();
          });
          return b;
        };
        actions = [el('div', { class: 'choice', role: 'group', 'aria-label': 'Save the whole app or just this page?' },
          el('p', {}, 'You are on a page inside this app. Save:'),
          choice('The whole app', 'app', () => save(here.id, '')),
          choice('Just this page', 'page', () => save(here.id, here.path)),
          choice('Cancel', 'cancel'))];
      }
      const focused = root.activeElement;
      const refocus = focused?.dataset?.key ? `[data-key="${CSS.escape(focused.dataset.key)}"]`
        : focused?.dataset?.action ? `[data-action="${CSS.escape(focused.dataset.action)}"]` : null;
      grid.replaceChildren(
        ...tiles,
        el('div', { class: 'sep' }),
        ...actions,
        actionTile('⚙', 'Settings', () => {
          close(false);
          chrome.runtime.sendMessage({ type: 'openOptions' });
        }),
      );
      if (refocus) grid.querySelector(refocus)?.focus();
    }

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
      if (choosing) {
        choosing = false;
        renderGrid();
      }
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

    // ---- rearranging tiles ----
    // Drag a tile onto another tile's place (pointer events, so touch works
    // too), or Shift+arrows on a focused tile. The shield is up while the panel
    // is open, so moves over the app iframe still arrive here.
    // The dragged tile follows the pointer (a transform on top of its slot);
    // the others slide to their new slots (FLIP via element.animate()).
    let tileDrag = null;
    let settling = false; // dropped tile gliding into place; re-render after
    let suppressTileClick = false;
    const SLIDE_MS = 160;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const allTiles = () => [...grid.querySelectorAll('a.tile')];
    const tileKeys = () => allTiles().map((t) => t.dataset.key);

    // Moves `tile` next to `over`, sliding the tiles in between.
    function reorder(tile, over) {
      const others = allTiles().filter((t) => t !== tile);
      const before = new Map(others.map((t) => [t, t.getBoundingClientRect()]));
      const tiles = allTiles();
      tiles.indexOf(tile) < tiles.indexOf(over) ? over.after(tile) : over.before(tile);
      if (reducedMotion.matches) return;
      for (const t of others) {
        const a = before.get(t);
        const b = t.getBoundingClientRect();
        if (a.left === b.left && a.top === b.top) continue;
        t.animate(
          [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }],
          { duration: SLIDE_MS, easing: 'ease-out' },
        );
      }
    }

    // Keeps the grabbed point of the tile under the pointer.
    function follow(e) {
      const { tile, grabX, grabY } = tileDrag;
      tile.style.transform = 'none';
      const slot = tile.getBoundingClientRect();
      tile.style.transform = `translate(${e.clientX - grabX - slot.left}px, ${e.clientY - grabY - slot.top}px)`;
    }

    grid.addEventListener('pointerdown', (e) => {
      const tile = e.target.closest('a.tile');
      if (!tile || e.button !== 0) return;
      const r = tile.getBoundingClientRect();
      tileDrag = { tile, x: e.clientX, y: e.clientY, grabX: e.clientX - r.left, grabY: e.clientY - r.top, moved: false };
      tile.setPointerCapture(e.pointerId);
    });
    root.addEventListener('pointermove', (e) => {
      if (!tileDrag) return;
      const { tile } = tileDrag;
      if (!tileDrag.moved) {
        if (Math.hypot(e.clientX - tileDrag.x, e.clientY - tileDrag.y) < 5) return;
        tileDrag.moved = true;
        tile.classList.add('dragging'); // pointer-events: none, so hit tests see what's below
      }
      const over = root.elementFromPoint(e.clientX, e.clientY)?.closest?.('a.tile');
      // A tile still sliding away passes under the pointer; ignore it, or the
      // two would swap back and forth.
      if (over && over !== tile && over.parentNode === grid && !over.getAnimations().length) reorder(tile, over);
      follow(e);
    });

    // Glides the dropped tile from under the pointer into its slot.
    async function settle(tile) {
      const from = tile.style.transform;
      tile.style.transform = '';
      if (!from || reducedMotion.matches) return;
      await tile.animate([{ transform: from }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'ease-out' })
        .finished.catch(() => {});
    }

    const endTileDrag = async () => {
      if (!tileDrag) return;
      const { tile, moved } = tileDrag;
      tileDrag = null;
      tile.classList.remove('dragging');
      if (!moved) return;
      suppressTileClick = true; // the click that ends a drag must not navigate
      setTimeout(() => (suppressTileClick = false));
      settling = true;
      try {
        await Promise.all([saveSites(orderSites(await getSites(), tileKeys())), settle(tile)]);
      } finally {
        settling = false;
        renderGrid(); // held back while settling (see onChanged)
      }
    };
    root.addEventListener('pointerup', () => endTileDrag().catch((e) => console.error(LOG, e)));
    root.addEventListener('pointercancel', () => {
      if (!tileDrag) return;
      tileDrag.tile.classList.remove('dragging');
      tileDrag.tile.style.transform = '';
      tileDrag = null;
      renderGrid(); // restore the stored order
    });
    grid.addEventListener('click', (e) => {
      if (suppressTileClick && e.target.closest('a.tile')) e.preventDefault();
    }, true);

    grid.addEventListener('keydown', async (e) => {
      const tile = e.target.closest('a.tile');
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
      if (!tile || !e.shiftKey || !delta) return;
      e.preventDefault();
      try {
        await saveSites(moveSite(await getSites(), tile.dataset.key, delta));
      } catch (err) {
        console.error(LOG, err);
      }
    });

    // ---- closing ----
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) close(true);
    }, true);
    document.addEventListener('pointerdown', (e) => {
      if (isOpen() && !e.composedPath().includes(host)) close(false);
    }, true);
    // Clicks inside the app iframe never reach this document; the window blurs.
    window.addEventListener('blur', () => close(false));

    // ---- state ----
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync') {
        if (changes.position && !drag && !isOwnWrite(changes.position.newValue)) {
          position = changes.position.newValue || DEFAULT_POSITION;
          lastSaved = JSON.stringify(position);
          applyPosition(position);
        }
        if (changes.colors) applyColors(changes.colors.newValue || DEFAULT_COLORS);
        if (changes.opacity) applyOpacity(changes.opacity.newValue ?? DEFAULT_OPACITY);
        if (changes.padding) applyPadding(changes.padding.newValue ?? DEFAULT_PADDING);
        if (changes.sites && !tileDrag?.moved && !settling) renderGrid();
      } else if (area === 'local' && Object.keys(changes).some((k) => k.startsWith('icon:'))) {
        renderGrid();
      }
    });

    // Lets the settings page link to apps on the gateway last used here.
    chrome.storage.local.set({ gateway: location.origin });
    getSettings().then((s) => {
      position = s.position;
      lastSaved = JSON.stringify(position);
      applyPosition(position);
      applyColors(s.colors);
      applyOpacity(s.opacity);
      applyPadding(s.padding);
    });
    renderGrid();
  }
})();
