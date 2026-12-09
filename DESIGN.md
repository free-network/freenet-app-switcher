# Freenet App Switcher — Design

A Chrome/Firefox extension that puts a 3×3 dot button on the screen border of every
Freenet web app page. It can be dragged anywhere along the border and locks into corners. It opens a grid of saved apps (icon + name). Apps are added
from the app itself or from the settings page.

Targets the Rust Freenet (freenet.org, freenet-core) only.

## Background: how Freenet serves apps

- Apps are web-container contracts served by a gateway at
  `<origin>/v1/contract/web/<contract id>/` (also `/v2/`).
- The contract id is base58, decoding to 32 bytes.
- The origin varies. The local node defaults to `http://127.0.0.1:7509` (also
  `localhost` and `[::1]`). Hosted-mode nodes such as `https://web.freenet.org`
  and `https://try.freenet.org` serve the same paths.
- **Every app runs inside a shell page.** A top-level load of an app URL returns
  a node-generated *shell*: a full-screen
  `<iframe id="app" sandbox="allow-scripts …">` without `allow-same-origin`,
  which loads the app from the same path with `?__sandbox=1`.
  - The app therefore runs at an **opaque origin** and can't touch the shell.
  - The node refuses top-level loads of `?__sandbox=1` URLs and redirects them
    to the shell.
  - Responses from the sandbox are sent with `Access-Control-Allow-Origin: *`.
  - (Source: freenet-core, `crates/core/src/server/path_handlers.rs` and
    `client_api.rs`.)
- **Title:** an injected `title_sync.js` forwards the app's `<title>` to the
  shell over `postMessage`, so the shell's `document.title` shows the app title
  shortly after load. Until then it shows `Freenet`.
- **Icon:** the shell always has its own `<link rel="icon">`, which is the
  Freenet rabbit as an inline SVG. The app's own `<link rel=icon>` is **not**
  forwarded. An app can only replace the shell icon by posting a
  `{__freenet_shell__, type: 'favicon', href}` message (https: or data: only).
  So the shell's icon is useless for us, and the real icon has to be read from
  inside the iframe.

So the extension identifies apps by **path**, never by host or port, and stores
only the **contract id**.

## Platform

- Manifest V3 and the `chrome.*` namespace. Firefox supports it with promises,
  so there's no polyfill.
- Plain JS, no build step, no runtime dependencies.
- **Two builds, one source.** Chrome MV3 rejects `background.scripts`, and
  Firefox MV3 has no service workers, so one manifest can't serve both.
  `manifest.json` is the Chrome manifest (`service_worker`), and the repo root
  loads unpacked in Chrome as is. `build.mjs` writes `dist/chrome/` and
  `dist/firefox/`; the Firefox copy uses `background.scripts`
  (`sites.js`, `background.js`). In Chrome, `background.js` loads `sites.js`
  with `importScripts`.
- Firefox minimum: 140 (desktop), 142 (Android), because of
  `data_collection_permissions`.
- `browser_specific_settings.gecko.id` is set for Firefox.

## Permissions

- `storage`
- `activeTab`: lets the toolbar popup read the current tab's URL while it is
  open (no install warning), to open apps in that tab when it's a Freenet page.
- Content script matches: `*://*/v1/contract/web/*` and `*://*/v2/contract/web/*`,
  with `all_frames: true`. Leaving out the port matches every port, so every
  local and hosted gateway works with no setup.
  - Cost: the install prompt says the extension can read data on all sites.
- One script, two roles, decided at startup:
  - **Shell role:** `window === top`. Runs the button and panel.
  - **App-frame role:** `window.parent === top`, `location.search` contains
    `__sandbox=1`, and the top window's path has the same contract id. Runs the
    icon refresh only.
  - In any other frame (for example an iframe inside an app), the script does
    nothing.
- No other host permissions. Only the app-frame role fetches over the network:
  its own icon, from its own app. That is allowed because the node sends
  `Access-Control-Allow-Origin: *` on sandbox content.

## Storage

| Area             | Key         | Value                     | Why                                        |
|------------------|-------------|---------------------------|--------------------------------------------|
| `storage.sync`   | `sites`     | `[{id, path, name}]`, in order | The list syncs across devices. `path` is `""` for a whole app, or a page inside it (see "Sub-pages") |
| `storage.sync`   | `position`  | `{edge, at}`, see "Button position" | Default `{edge: "b", at: 1}` (bottom-right corner) |
| `storage.sync`   | `opacity`   | number, 0.2–1             | Idle button opacity; default 1 |
| `storage.sync`   | `padding`   | px, 2–16                  | Inner margin around the dots; default 12 (a 50px button) |
| `storage.sync`   | `colors`    | `{fg, bg}` as `#rrggbb`   | Button colours; default `{fg: "#ffffff", bg: "#3a7bcb"}` (Freenet blue) |
| `storage.local`  | `icon:<id>` | `{data, pinned}`          | Icons are large and per-device; never synced |
| `storage.local`  | `gateway`   | last seen gateway origin  | Lets the settings page open apps           |

- A tile links to `<current origin>/v1/contract/web/<id>/`. The same synced list
  therefore works on a device that uses `127.0.0.1:7509` and on one that uses
  `web.freenet.org`.
- **Limit:** each sync item is capped at 8 KB, which fits about 100 entries in
  `sites`. Past that, split into one key per site (about 500 entries).
- **Limit:** sync writes are last-write-wins per key. Two devices editing the
  list at the same moment can lose one edit.

## Icons

Icons are stored as data URLs. A link to the gateway would break whenever the
node is down or its port changes.

1. **Refresh on visit** (app-frame role). Every time an app loads, the script
   reads the app document's icon: `link[rel~=icon]` (the largest `sizes` wins),
   otherwise `favicon.ico` at the app root. It fetches the icon and writes
   `icon:<id>` only if the data URL differs from the stored one. This keeps
   icons current without writing on every visit.
   - Only saved apps are refreshed. The frame also listens to
     `storage.onChanged` and refreshes as soon as its own id appears in
     `sites`. So "Add this app" in the shell gets the icon right away, without
     the shell and frame messaging each other.
   - It also refreshes when the icon link changes (`MutationObserver` on
     `<head>`), because single-page apps often set their icon after load.
   - The script writes to `chrome.storage` directly, so no message passing to
     the shell is needed.
2. **No pre-fetching of other apps.** Apps that arrive by sync or are added in
   settings show the fallback letter until they are first visited. Fetching
   another app's sandbox URL in the background would make the node fetch that
   contract from the network, and would depend on the internal `__sandbox=1`
   parameter from outside the shell.
3. **Uploaded icon.** The settings page accepts an image file. It's stored in
   `icon:<id>` with a flag (`{data, pinned: true}`) and is never overwritten by
   step 1: the frame checks the pin before fetching and again right before
   writing, since an upload can happen while a fetch is in flight. Clearing the
   upload unpins it.
4. **Fallback.** If there's no icon, the tile shows the name's first letter on a
   colour derived from a hash of the id.
5. **Cleanup.** The background script deletes every `icon:<id>` whose id is
   not in `sites`. It does this on every `sites` change (including removals on
   other devices, once they have synced) and once at startup.

Failed icon fetches are logged with `console.warn` and the tile keeps the
current icon or the fallback. They never block the panel.

## UI

### The button and panel (`content.js`)

- Mounted inside a **Shadow DOM** on a host element with an all-unset style, so
  page CSS can't leak in or out. The shadow root is open: the only script on
  the shell is the node's own (the app is sandboxed and can't reach it), and
  the e2e tests need to see inside.
- The button is a 3×3 grid of dots, `position: fixed` on the viewport border at
  the stored position (see "Button position"), with a high `z-index`.
- **Colours:** the dots use `colors.fg` and the button background uses
  `colors.bg`. They are applied as CSS custom properties (`--fas-fg`,
  `--fas-bg`) on the shadow host, so a change only updates two properties.
  - Hover and focus states are derived from the same two colours with
    `color-mix()`, so they need no extra settings.
  - The focus ring is drawn in both colours (an inner `fg` ring and an outer
    `bg` ring), so it stays visible on any page.
  - Only the button is themed. The panel uses the system colour scheme
    (`prefers-color-scheme`).
- **Opacity:** `--fas-opacity` on the idle button. It is fully opaque while
  hovered, focused, open or dragged (a faint button must still be usable), with
  a 150ms fade unless `prefers-reduced-motion`. Values are clamped to 20–100%
  (`clampOpacity`) so the button can't be lost.
- **Inner margin:** the padding around the 26px dot grid; the button size is
  `26 + 2 × padding` (`buttonSize`). `snapToBorder` and `positionToCss` take the
  size, so the button keeps its edge/corner position when it grows or shrinks.
- The panel is a grid of tiles (icon + name, ellipsised). It opens from the
  button toward the centre of the screen, and is clamped inside the viewport.
- The last tiles are:
  - **"+ Add this app"**, **"+ Add this page"**, **"− Remove this app"** or
    **"− Remove this page"**, depending on what is saved (see "Sub-pages").
    The tile shows only "Add" or "Remove" so it fits; the full action is its
    accessible name and tooltip. Names can be changed in settings.
  - **⚙ Settings**: sends a message to the background script, which calls
    `runtime.openOptionsPage()` (content scripts can't call it themselves).
- **Closing:** Esc, a click outside, choosing a tile, or the window losing
  focus (switching tabs or windows).
  - Clicks over the app iframe never reach the shell document, and focus
    events across the iframe are unreliable (Firefox). So while the panel is
    open a transparent full-screen **shield** (inside the shadow root, under the
    panel and button) takes any outside click and closes the panel. That click
    only dismisses; it doesn't reach the app, as with most menus.
- The shell is a full-screen iframe with `overflow: hidden`, so a
  `position: fixed` host appended to the shell's `<body>` always sits above the
  app. In hosted mode the node adds a bar to the shell; the button's
  `z-index` is above it.
- **Keyboard:** the button is a real `<button>` with an `aria-label`. Tiles are
  links and can be reached with Tab. Focus returns to the button when the panel
  closes, and stays on the same tile or action when the panel re-renders.

### Sub-pages

A saved entry is either a whole app (`path: ""`) or one page inside it
(`path` = everything after `<id>/`: sub-path, query and hash, minus the
internal `__sandbox`/`authToken` parameters; `parseAppUrl` in `sites.js`).
Entries are identified by `id` + `path`; icons stay per app (`icon:<id>`).

On the app root, the action is "Add this app". On a sub-page:

- If the whole app isn't saved, "Add this app" asks inside the panel:
  **The whole app**, **Just this page** or **Cancel**.
- If the whole app is already saved, "Add this page" adds the page directly.
- If this page is saved, "Remove this page".

Names:

- A page is named after the shell's `document.title`, which the node mirrors
  from the app frame.
- The whole app is named after the app's **root** `<title>`, never the
  sub-page's. The shell fetches `<app root>?__sandbox=1` (the same request its
  own iframe makes; it returns the app's root HTML) and reads `<title>` with
  `DOMParser`. If that fails, it logs a warning and uses the page title.
- A title longer than 20 characters is cut at its first spaced dash or dot
  (` - `, ` – `, ` — `, ` · `, ` • `) and the first part kept, dropping
  suffixes like "Room list - River" → "Room list" or "Hive · open source that
  stays open" → "Hive" (`shortTitle`). Bare hyphens and dots ("Ghost-key",
  "v1.2") don't split.
- An empty title falls back to the first 8 characters of the contract id.

### Rearranging tiles

- **Drag:** press a tile and move it 5px; it lifts (shadow, slight scale) and
  is carried along under the pointer, keeping the point where it was grabbed.
  When it passes over another tile, the tiles in between slide to their new
  places (FLIP with `element.animate()`; tiles still sliding are ignored by the
  hit test, or two tiles would swap back and forth). On release the tile
  glides into its slot. The new order is saved at once; re-rendering waits
  until the glide ends. Slides and the glide are skipped under
  `prefers-reduced-motion`; following the pointer is not (it's direct
  manipulation). Pointer events, so touch works too; the shield keeps moves
  over the app iframe coming. The click that ends a drag doesn't follow the
  link.
- **Keyboard:** Shift + ←/→ moves the focused tile one place, Shift + ↑/↓ one
  row (3 places). Focus stays on the moved tile.
- `orderSites` and `moveSite` in `sites.js` are pure and unit-tested. A sites
  change from another tab is applied after the drag, not during it.
- **Live updates:** `storage.onChanged` re-renders the panel, and moves or
  recolours the button when its position or colours change, in every open tab.

### Button position (dragging)

The button is always attached to the viewport border. It can sit anywhere along
an edge, and locks into a corner when dropped near one.

- **Model:** `{edge, at}`.
  - `edge` is `"t" | "r" | "b" | "l"`.
  - `at` is a fraction from 0 to 1 along that edge: left→right for top and
    bottom, top→bottom for left and right. `at` of 0 or 1 puts the button in
    a corner (a drop near a corner snaps to it; elsewhere `at` is clamped).
  - Fractions keep the button in the same relative spot when the window is
    resized, and on synced devices with other screen sizes.
  - The button is inset by a fixed margin (8px) from the edge, and from the
    corner when `at` is 0 or 1.
- **Snapping** (`snapToBorder(x, y, w, h)` in `sites.js`, a pure function):
  1. If the pointer is within `CORNER_SNAP` (64px) of a corner on both axes,
     the result is that corner.
  2. Otherwise the pointer is projected onto the nearest edge, and `at` is its
     position along that edge, clamped so that the button stays fully on
     screen.
- **Drag interaction:**
  - Uses pointer events with `setPointerCapture`, so mouse, touch and pen all
    work.
  - A press becomes a drag only after the pointer moves 5px. Anything less is a
    click and toggles the panel. This keeps clicks from being taken as tiny
    drags.
  - While dragging, the button follows `snapToBorder` live, so it slides along
    the border and visibly locks into corners. The panel closes when a drag
    starts.
  - On release, the position is written to `storage.sync` once, not on every
    move.
  - `storage.onChanged` also reports the tab's own writes, sometimes after
    newer local moves (fast Shift+arrow presses), and Firefox reports even
    writes of an unchanged value. So unchanged positions aren't written, and
    each own write is counted and its echo ignored; changes from other tabs
    still apply.
  - While a press is in progress, the shield covers the viewport. Over the app
    iframe (an out-of-process frame in Chrome) the shell would otherwise get no
    pointer events at all, pointer capture or not.
  - `touch-action: none` and `user-select: none` on the button stop the page
    from scrolling or selecting text during a drag.
- **Keyboard:** while the button has focus, Shift + arrow keys move it along
  the border in steps of 5% (stopping in each corner), so it can be repositioned
  without a pointer.
- **Reset:** the settings page has "Reset button position", which sets it back
  to the default.

### Toolbar popup (`popup.html`, `popup.js`)

Clicking the extension's toolbar icon opens the same switcher as the in-page
panel, as a scrollable 3×3 view: three rows are visible, more apps scroll
vertically. Both use `switcher.js` (see "Shared switcher").

- **Where a tile opens:** if the active tab is a Freenet app page, in that tab
  on its gateway; otherwise in a new tab on the last used gateway (`gateway` in
  `storage.local`), or `http://127.0.0.1:7509` (the node's default) before any
  app page has been visited. Ctrl/⌘/Shift-click or middle-click always opens a
  new tab. The popup closes after opening.
- When the active tab is an app page, the popup offers the same Add/Remove
  actions and sub-page choice as the panel. For a whole app's root title it
  messages the tab (`{type: 'appTitle', id}`); the tab's switcher fetches it
  same-origin, as the popup has no host permissions. Page titles come from
  `tab.title` (activeTab).

### Shared switcher (`switcher.js`)

The in-page panel is the reference implementation; its grid lives in
`switcher.js` and the popup reuses it unchanged: tiles, icons and letter
fallback, Add/Remove and the sub-page choice, drag and Shift+arrow
rearranging with the animations, focus keeping, live re-rendering and the
styles (`SWITCHER_CSS`). `createSwitcher(root, grid, env)` takes an `env` for
what differs (current page, link origin, titles, navigation, settings). The
panel keeps only what is panel-specific: the button, its dragging, the
shield, opening/closing and placement.

### Icon

`icons/icon.svg` (the 3×3 button in the default colours) is the source;
`node make-icons.mjs` renders the 16/32/48/128px PNGs the manifest uses
(Chrome doesn't accept SVG icons). Commit the PNGs.

### Settings page (`options.html`, `options.js`)

- **Look:** Material 3 style in plain CSS (no component library): an app bar
  with a live preview of the button, elevated cards, filled text fields with
  visible labels, filled/tonal/text buttons, and icon buttons (inline Material
  Symbols paths). Surfaces follow the system light/dark scheme like the panel;
  the configured button background and foreground are the page's primary and
  on-primary colours, updated live while picking.

- **Add:** accepts an app URL or a bare contract id; `parseAppUrl` validates
  it. The name is required. A URL to a page inside an app shows a required
  choice: **The whole app** or **Just this page**.
- **Per-entry row:** icon, editable name, id (plus page path) linking to the
  last used gateway, up and down buttons, icon upload or clear, and remove.
- **Reset button position:** the position itself is set by dragging the button
  on an app page.
- **Duplicates** (same id and path) are rejected with an inline message.
- **Button colours:**
  - Two `<input type="color">` fields (foreground and background) with a live
    preview of the button next to them.
  - Each change is saved to `storage.sync` on `change`, not `input`, which
    keeps writes within sync's rate limits while the picker is being dragged.
    The preview updates on `input`.
  - Sliders for opacity (20–100%) and inner margin (2–16px); like the colours,
    they preview on `input` and save on `change`.
  - "Reset appearance" restores the default colours, opacity and margin.
  - If the two colours have a WCAG contrast ratio below 3:1, an inline warning
    appears. The colours are still saved, because the choice is the user's.
    The ratio comes from `contrastRatio(fg, bg)` in `sites.js`.

### Import / export (settings page, "Backup")

- **Export** downloads `freenet-app-switcher-<date>.json`:
  `{format: "freenet-app-switcher", version: 1, exportedAt, settings: {sites,
  position, colors, opacity, padding}, icons: {<id>: {data, pinned}}}`. Icons
  are included because they never sync; `gateway` is left out (device state).
- **Import** replaces all settings and icons, after a `confirm()` naming the
  file and the number of apps. The file is untrusted, so `parseExport` (pure,
  unit-tested) validates everything and rejects the file with a specific
  reason otherwise: format and version; every contract id; page paths must
  survive a URL round trip unchanged (no `../`, no leading `/`); names 1–200
  characters; no duplicates; position edge and range; `#rrggbb` colours;
  icons only as `data:image/…` within the icon size cap. Opacity and margin
  are clamped; icons of apps not in the list are dropped. Sync quota errors
  are shown as "Import failed: …".

## Modules

```
manifest.json
background.js     openOptionsPage on message; prune orphaned icons on start and on sites change
sites.js          buildExport/parseExport/applyImport, parseAppUrl/parseContractId, appUrl, samePage/siteKey, moveSite/orderSites,
                  pickIcon, snapToBorder, positionToCss, keyMove, contrastRatio, storage helpers
switcher.js       the app grid shared by panel and popup (createSwitcher, SWITCHER_CSS)
content.js        role switch; shell: button (drag, keys), panel around switcher.js, appTitle
                  messages; app frame: icon refresh
options.html/.js  settings page
popup.html/.js    toolbar popup
icons/            icon.svg + rendered PNGs (make-icons.mjs)
build.mjs         dist/chrome and dist/firefox
sites.test.mjs    node --test: the pure helpers in sites.js
tests/            Playwright e2e suite (see "Testing")
flake.nix         dev shell: node, web-ext, Playwright browsers, prebuilt freenet
```

`sites.js` is shared by the content script and the settings page. It is listed
before `content.js` in the manifest's `js` array and loaded with `<script>` in
`options.html`, so there's no module loader.

### `parseAppUrl(input)` / `parseContractId(input)`

- Accepts:
  - a bare id
  - a `/v1/` or `/v2/` `contract/web/<id>/…` URL on any origin, with any deeper
    path, query or hash
- Returns `{id, path}` (or just the id) or `null`.
- Validates the id by base58-decoding it (Bitcoin alphabet) and requiring
  exactly 32 bytes, the same rule the node applies. The decoder is a few lines
  in `sites.js`, with no dependency.

## Testing

- `npm test`: unit tests for `sites.js` (`node --test`).
- `npm run test:e2e`: Playwright, against a **real freenet node on mainnet**.
  Global setup builds `dist/`, then spawns `freenet network` on free ports in a
  temp dir with `--disable-auto-update` (the user's own node is never used),
  waits for the HTTP API and fetches the test apps (freenet.org's website,
  Atlas, Ghostkey) from the network once. The node is stopped and its dir
  removed afterwards (`KEEP_NODE_DIR=1` keeps it; on a setup failure it is kept
  and the log path printed). `FREENET_BIN` overrides the binary.
- **Chromium:** the extension loads via `--load-extension` (Playwright's own
  Chromium; branded Chrome removed that flag).
- **Firefox:** `playwright-webextext` installs the add-on as a temporary add-on
  over the Remote Debugging Protocol. Playwright's Firefox can't open or see
  extension pages, so the add-on's `moz-extension://` URL and the tab opened by
  "Settings" are read over RDP, and the settings page content tests run in
  Chromium only (skipped in Firefox with that reason). The same goes for the
  toolbar popup, which the tests open as a page (so its "open in the current
  tab" path isn't covered: the popup page is itself the active tab).
- **WebKit:** not run; Playwright can't load extensions into it.
- Verified: content scripts run inside the sandboxed (opaque-origin) app frame
  in both browsers, `chrome.storage` works there, and its icon `fetch` passes
  the node's CORS and CSP.

## Known limits

- Apps that set their icon only through the shell `favicon` message, with no
  `<link rel=icon>`, get `favicon.ico` or the fallback.
- While the panel is open, tiles have `touch-action: none` (for dragging), so a
  long panel can't be scrolled by swiping on a tile on touch screens.

## Out of scope for now

- **Apps on custom domains** (served at `/`). Add when needed; it requires a
  configurable gateway list and optional host permissions.
- **Import/export:** sync already moves the list between devices on the same
  browser.

## Build steps

1. manifest + background
2. `sites.js` + test
3. content script
4. settings page
5. flake, e2e tests, README

Each step is its own commit.
