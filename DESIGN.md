# Freenet App Switcher — Design

A Chrome/Firefox extension that puts a 3×3 dot button in a corner of every
Freenet web app page. It opens a grid of saved apps (icon + name). Apps are added
from the app itself or from the settings page.

Targets the Rust Freenet (freenet.org, freenet-core) only.

## Background: how Freenet serves apps

- Apps are web-container contracts served by a gateway at
  `<origin>/v1/contract/web/<contract id>/` (also `/v2/`).
- The contract id is base58, decoding to 32 bytes.
- The origin varies: the local node is usually `http://127.0.0.1:7509` (older
  builds used `50509`), and there are public hosted gateways such as
  `https://web.freenet.org`.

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
- Content script matches: `*://*/v1/contract/web/*` and `*://*/v2/contract/web/*`.
  Leaving out the port matches every port, so every local and hosted gateway
  works with no setup.
  - Cost: the install prompt says the extension can read data on all sites.
- No other host permissions. Only the content script fetches over the network,
  and only from the origin it is running on.

## Storage

| Area             | Key         | Value                     | Why                                        |
|------------------|-------------|---------------------------|--------------------------------------------|
| `storage.sync`   | `sites`     | `[{id, name}]`, in order  | The list syncs across devices              |
| `storage.sync`   | `corner`    | `"tl" \| "tr" \| "bl" \| "br"` | Default `"br"`                        |
| `storage.local`  | `icon:<id>` | data URL                  | Icons are large and per-device; never synced |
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

1. **Refresh on visit.** Every time an app page loads, the content script reads
   the page's icon: `link[rel~=icon]` (the largest `sizes` wins), otherwise
   `favicon.ico` relative to the app root. It fetches the icon from the same
   origin and writes `icon:<id>` only if the data URL differs from the stored
   one. This keeps icons current without writing on every visit.
   - Only saved apps get this; unsaved ones are ignored.
   - The refresh happens on load and on `<link rel=icon>` changes
     (`MutationObserver` on `<head>`), because single-page apps often set their
     icon after load.
2. **Fill missing icons.** When the panel opens on any gateway, every saved app
   that has no `icon:<id>` gets its icon fetched from that origin. This covers
   apps that arrived by sync or were added in settings. To find the icon it
   fetches the app root, parses the HTML with `DOMParser`, and applies the same
   rule as step 1.
3. **Uploaded icon.** The settings page accepts an image file. It's stored in
   `icon:<id>` with a flag (`{data, pinned: true}`) so that step 1 doesn't
   overwrite it. Clearing the upload unpins it.
4. **Fallback.** If there's no icon, the tile shows the name's first letter on a
   colour derived from a hash of the id.
5. **Cleanup.** When `storage.onChanged` shows ids gone from `sites` (removed on
   any device), their `icon:<id>` keys are deleted locally.

Failed icon fetches are logged with `console.warn` and the tile keeps the
current icon or the fallback. They never block the panel.

## UI

### The button and panel (`content.js`)

- Mounted inside a **closed Shadow DOM** on a host element with an all-unset
  style, so page CSS can't leak in or out.
- The button is a 3×3 grid of dots, `position: fixed`, in the configured corner,
  with a high `z-index`.
- The panel is a grid of tiles (icon + name, ellipsised). It opens toward the
  centre of the screen from the corner.
- The last tiles are:
  - **"+ Add this app"** or **"− Remove this app"**, depending on whether the
    current contract is saved. Adding uses `document.title` as the name; it can
    be renamed in settings.
  - **⚙ Settings**: sends a message to the background script, which calls
    `runtime.openOptionsPage()` (content scripts can't call it themselves).
- **Closing:** Esc, a click outside, or choosing a tile.
- **Keyboard:** the button is a real `<button>` with an `aria-label`. Tiles are
  links and can be reached with Tab. Focus returns to the button when the panel
  closes.
- **Live updates:** `storage.onChanged` re-renders the panel and moves the
  button when the corner changes, in every open tab.

### Settings page (`options.html`, `options.js`)

- **Add:** accepts an app URL or a bare contract id; `parseContractId`
  validates it. The name is required.
- **Per-app row:** icon, editable name, up and down buttons, icon upload or
  clear, and remove.
- **Corner picker:** four radio buttons.
- **Duplicate ids** are rejected with an inline message.

## Modules

```
manifest.json
background.js     openOptionsPage on message
sites.js          parseContractId, getSites/saveSites, getIcon/setIcon/pruneIcons, findIconUrl(doc, base)
content.js        button, panel, add/remove, icon refresh + fill
options.html/.js  settings page
sites.test.mjs    node --test: parseContractId, findIconUrl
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
- Validates the id as base58 (`[1-9A-HJ-NP-Za-km-z]`), 43–44 characters long
  (the length of 32 bytes in base58).

## Open questions (to check against a running node first)

- Does the gateway serve the app page directly, or inside a wrapper/iframe? If
  it uses a wrapper, the content script needs `all_frames: true`, and the title
  and icon must come from the app's frame, not the wrapper.
- Does the gateway's own page set a favicon that would hide the app's?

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
