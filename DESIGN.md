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
- `background` declares both `service_worker` (Chrome) and `scripts` (Firefox).
- `browser_specific_settings.gecko.id` is set for Firefox.

## Permissions

- `storage`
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
| `storage.sync`   | `sites`     | `[{id, name}]`, in order  | The list syncs across devices              |
| `storage.sync`   | `position`  | `{edge, at}`, see "Button position" | Default `{edge: "b", at: 1}` (bottom-right corner) |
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
   `icon:<id>` with a flag (`{data, pinned: true}`) so that step 1 doesn't
   overwrite it. Clearing the upload unpins it.
4. **Fallback.** If there's no icon, the tile shows the name's first letter on a
   colour derived from a hash of the id.
5. **Cleanup.** The background script deletes every `icon:<id>` whose id is
   not in `sites`. It does this on every `sites` change (including removals on
   other devices, once they have synced) and once at startup.

Failed icon fetches are logged with `console.warn` and the tile keeps the
current icon or the fallback. They never block the panel.

## UI

### The button and panel (`content.js`)

- Mounted inside a **closed Shadow DOM** on a host element with an all-unset
  style, so page CSS can't leak in or out.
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
- The panel is a grid of tiles (icon + name, ellipsised). It opens from the
  button toward the centre of the screen, and is clamped inside the viewport.
- The last tiles are:
  - **"+ Add this app"** or **"− Remove this app"**, depending on whether the
    current contract is saved. Adding uses the shell's `document.title` as the
    name, since the node mirrors the app's title there (it reads `Freenet`
    for a moment before the app loads). An empty title falls back to the first
    8 characters of the contract id. It can be renamed in settings.
  - **⚙ Settings**: sends a message to the background script, which calls
    `runtime.openOptionsPage()` (content scripts can't call it themselves).
- **Closing:** Esc, a click outside, or choosing a tile.
  - Clicks inside the app iframe never reach the shell document. The shell
    window gets a `blur` event instead, which also closes the panel.
- The shell is a full-screen iframe with `overflow: hidden`, so a
  `position: fixed` host appended to the shell's `<body>` always sits above the
  app. In hosted mode the node adds a bar to the shell; the button's
  `z-index` is above it.
- **Keyboard:** the button is a real `<button>` with an `aria-label`. Tiles are
  links and can be reached with Tab. Focus returns to the button when the panel
  closes.
- **Live updates:** `storage.onChanged` re-renders the panel, and moves or
  recolours the button when its position or colours change, in every open tab.

### Button position (dragging)

The button is always attached to the viewport border. It can sit anywhere along
an edge, and locks into a corner when dropped near one.

- **Model:** `{edge, at}`.
  - `edge` is `"t" | "r" | "b" | "l"`.
  - `at` is a fraction from 0 to 1 along that edge: left→right for top and
    bottom, top→bottom for left and right. `at` is 0 or 1 exactly when the
    button is locked into a corner.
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
  - `touch-action: none` and `user-select: none` on the button stop the page
    from scrolling or selecting text during a drag.
- **Keyboard:** while the button has focus, Shift + arrow keys move it along
  the border in steps of 5% (stopping in each corner), so it can be repositioned
  without a pointer.
- **Reset:** the settings page has "Reset button position", which sets it back
  to the default.

### Settings page (`options.html`, `options.js`)

- **Add:** accepts an app URL or a bare contract id; `parseContractId`
  validates it. The name is required.
- **Per-app row:** icon, editable name, up and down buttons, icon upload or
  clear, and remove.
- **Reset button position:** the position itself is set by dragging the button
  on an app page.
- **Duplicate ids** are rejected with an inline message.
- **Button colours:**
  - Two `<input type="color">` fields (foreground and background) with a live
    preview of the button next to them.
  - Each change is saved to `storage.sync` on `change`, not `input`, which
    keeps writes within sync's rate limits while the picker is being dragged.
    The preview updates on `input`.
  - "Reset colours" restores the defaults.
  - If the two colours have a WCAG contrast ratio below 3:1, an inline warning
    appears. The colours are still saved, because the choice is the user's.
    The ratio comes from `contrastRatio(fg, bg)` in `sites.js`.

## Modules

```
manifest.json
background.js     openOptionsPage on message; prune orphaned icons on start and on sites change
sites.js          parseContractId, getSites/saveSites, getIcon/setIcon/pruneIcons, findIconUrl(doc, base),
                  snapToBorder, positionToCss, contrastRatio
content.js        role switch; shell: button (incl. drag), panel, add/remove; app frame: icon refresh
options.html/.js  settings page
sites.test.mjs    node --test: parseContractId, findIconUrl, snapToBorder (corner lock, edge projection, clamping), contrastRatio
```

`sites.js` is shared by the content script and the settings page. It is listed
before `content.js` in the manifest's `js` array and loaded with `<script>` in
`options.html`, so there's no module loader.

### `parseContractId(input)`

- Accepts:
  - a bare id
  - a `/v1/` or `/v2/` `contract/web/<id>/…` URL on any origin, with any deeper
    path, query or hash
- Returns the id or `null`.
- Validates the id by base58-decoding it (Bitcoin alphabet) and requiring
  exactly 32 bytes, the same rule the node applies. The decoder is a few lines
  in `sites.js`, with no dependency.

## To verify on a running node

- Content scripts are injected into the sandboxed (opaque-origin) app iframe in
  both Chrome and Firefox, and `chrome.storage` works there. The design depends
  on this; it's the first thing to test.
- Apps that set their icon only through the shell `favicon` message, with no
  `<link rel=icon>`, get `favicon.ico` or the fallback. This is fine unless a
  real app turns out to do it.

## Out of scope for now

- **Apps on custom domains** (served at `/`). Add when needed; it requires a
  configurable gateway list and optional host permissions.
- **Drag-and-drop reordering:** up and down buttons cover it.
- **Import/export:** sync already moves the list between devices on the same
  browser.

## Build steps

1. manifest + background
2. `sites.js` + test
3. content script
4. settings page
5. README: loading the extension (`web-ext run` for Firefox, "Load unpacked"
   for Chrome)

Each step is its own commit.
