'use strict';
// The app grid shared by the in-page panel (content.js, the reference
// implementation) and the toolbar popup (popup.js). Plain script; load after
// sites.js. Each side passes an `env` for what differs:
//
//   here()          {id, path} of the current app page, or null (no add/remove)
//   origin()        gateway origin for tile links
//   pageTitle()     the current page's title
//   appTitle(id)    Promise of the app root's <title> (for saving a whole app
//                   from a sub-page, whose own title is the sub-page's)
//   navigate        optional (url, newTab) => void; without it tiles are plain links
//   openSettings()
//   emptyText       shown when no apps are saved

const SWITCHER_LOG = '[freenet-app-switcher]';

const SWITCHER_CSS = `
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
    width: 40px; height: 40px; border-radius: 8px; object-fit: contain; flex: none;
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

function switcherEl(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

// root: the Document or ShadowRoot that contains `grid` (pointer events and
// hit tests run there). Returns {render, reset, busy}.
function createSwitcher(root, grid, env) {
  const el = switcherEl;
  const fail = (e) => console.error(SWITCHER_LOG, e);
  let choosing = false; // showing "whole app or this page?"

  function iconEl(site, icon) {
    if (icon) return el('img', { class: 'icon', src: icon.data, alt: '', draggable: 'false' });
    const letter = el('span', { class: 'icon', 'aria-hidden': 'true' }, (site.name.trim()[0] || '?').toUpperCase());
    letter.style.background = letterColor(site.id);
    return letter;
  }

  // `label` is the full action ("Add this page"): accessible name, tooltip and
  // data-action. Only its first word is shown, so it fits the tile.
  function actionTile(glyph, label, onClick) {
    const b = el('button', { class: 'tile', type: 'button', 'data-action': label, 'aria-label': label, title: label },
      el('span', { class: 'icon action', 'aria-hidden': 'true' }, glyph),
      el('span', { class: 'name', 'aria-hidden': 'true' }, label.split(' ')[0]));
    b.addEventListener('click', onClick);
    return b;
  }

  async function save(id, path) {
    let name = env.pageTitle().trim();
    if (!path) {
      try {
        name = (await env.appTitle(id)).trim() || name;
      } catch (e) {
        console.warn(SWITCHER_LOG, 'could not read the app root title, using the page title:', e);
      }
    }
    await addSite(id, shortTitle(name) || id.slice(0, 8), path);
  }

  function actionsFor(here, sites) {
    if (!here) return [];
    const onPage = here.path !== '';
    if (sites.some((s) => samePage(s, here))) {
      return [actionTile('−', onPage ? 'Remove this page' : 'Remove this app', () => removeSite(here.id, here.path).catch(fail))];
    }
    if (!onPage) return [actionTile('+', 'Add this app', () => save(here.id, '').catch(fail))];
    if (sites.some((s) => samePage(s, { id: here.id, path: '' }))) {
      return [actionTile('+', 'Add this page', () => save(here.id, here.path).catch(fail))];
    }
    if (!choosing) {
      return [actionTile('+', 'Add this app', () => {
        choosing = true;
        render().then(() => grid.querySelector('[data-choice]')?.focus());
      })];
    }
    const choice = (label, value, fn) => {
      const b = el('button', { type: 'button', 'data-choice': value }, label);
      b.addEventListener('click', () => {
        choosing = false;
        fn ? fn().catch(fail) : render();
      });
      return b;
    };
    return [el('div', { class: 'choice', role: 'group', 'aria-label': 'Save the whole app or just this page?' },
      el('p', {}, 'You are on a page inside this app. Save:'),
      choice('The whole app', 'app', () => save(here.id, '')),
      choice('Just this page', 'page', () => save(here.id, here.path)),
      choice('Cancel', 'cancel'))];
  }

  async function render() {
    const sites = await getSites();
    const icons = await getIcons(sites.map((s) => s.id));
    const here = env.here();
    const origin = env.origin();
    const tiles = sites.map((s) => {
      const url = appUrl(origin, s.id, s.path);
      const a = el('a', { class: 'tile', href: url, title: s.name, 'data-key': siteKey(s), draggable: 'false' },
        iconEl(s, icons[s.id]), el('span', { class: 'name' }, s.name));
      if (here && samePage(s, here)) a.setAttribute('aria-current', 'page');
      if (env.navigate) {
        const go = (e, newTab) => {
          e.preventDefault();
          if (!suppressTileClick) env.navigate(url, newTab);
        };
        a.addEventListener('click', (e) => go(e, e.ctrlKey || e.metaKey || e.shiftKey));
        a.addEventListener('auxclick', (e) => e.button === 1 && go(e, true));
      }
      return a;
    });
    if (!tiles.length) tiles.push(el('div', { class: 'empty' }, env.emptyText));

    // Keep focus on the same tile or action across re-renders.
    const focused = root.activeElement;
    const refocus = focused?.dataset?.key ? `[data-key="${CSS.escape(focused.dataset.key)}"]`
      : focused?.dataset?.action ? `[data-action="${CSS.escape(focused.dataset.action)}"]` : null;
    grid.replaceChildren(
      ...tiles,
      el('div', { class: 'sep' }),
      ...actionsFor(here, sites),
      actionTile('⚙', 'Settings', () => env.openSettings()),
    );
    if (refocus) grid.querySelector(refocus)?.focus();
  }

  // ---- rearranging tiles ----
  // Drag a tile onto another tile's place (pointer events, so touch works too),
  // or Shift+arrows on a focused tile. The dragged tile follows the pointer (a
  // transform on top of its slot); the others slide to their new slots (FLIP
  // via element.animate()).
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

  // Glides the dropped tile from under the pointer into its slot.
  async function settle(tile) {
    const from = tile.style.transform;
    tile.style.transform = '';
    if (!from || reducedMotion.matches) return;
    await tile.animate([{ transform: from }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'ease-out' })
      .finished.catch(() => {});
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
    // A tile still sliding away passes under the pointer; ignore it, or the two
    // would swap back and forth.
    if (over && over !== tile && over.parentNode === grid && !over.getAnimations().length) reorder(tile, over);
    follow(e);
  });
  root.addEventListener('pointerup', async () => {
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
    } catch (e) {
      fail(e);
    } finally {
      settling = false;
      render(); // held back while settling (see onChanged)
    }
  });
  root.addEventListener('pointercancel', () => {
    if (!tileDrag) return;
    tileDrag.tile.classList.remove('dragging');
    tileDrag.tile.style.transform = '';
    tileDrag = null;
    render(); // restore the stored order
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
      fail(err);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.sites && !tileDrag?.moved && !settling) render();
    if (area === 'local' && Object.keys(changes).some((k) => k.startsWith('icon:'))) render();
  });

  return {
    render,
    // Leaves the "whole app or this page?" prompt (e.g. when the panel closes).
    reset() {
      if (!choosing) return;
      choosing = false;
      render();
    },
  };
}
