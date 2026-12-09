# AGENTS.md

Chrome/Firefox MV3 extension: an app switcher button on Freenet (freenet.org,
freenet-core) web app pages. Read [DESIGN.md](DESIGN.md) before changing
behaviour; keep it in sync with the code in the same commit.

## Commands

Run inside `nix develop` (Node, web-ext, Playwright browsers, prebuilt `freenet`).

```sh
npm install
npm test             # unit tests for sites.js (node --test)
npm run test:e2e     # Playwright, Chromium + Firefox, against a fresh mainnet node
npm run lint         # builds, then web-ext lint of dist/firefox (keep it at 0 warnings)
node build.mjs       # dist/chrome, dist/firefox
```

The e2e suite needs network access. It spawns its own node on free ports in a
temp dir and never uses one on 7509. `KEEP_NODE_DIR=1` keeps its data and log.

## Layout

- `sites.js`: shared helpers, loaded as a plain script by the content script,
  options page and background (no modules, no bundler). Pure helpers are
  exported at the bottom for `sites.test.mjs`; add tests there for any new
  pure logic.
- `switcher.js`: the app grid (tiles, add/remove, rearranging, styles) shared
  by the in-page panel and the toolbar popup. The panel is the reference:
  change behaviour here, not in one of them; per-side differences go through
  `env`.
- `content.js`: one script, two roles. The top frame is the node's *shell*
  page (button, panel); the sandboxed `?__sandbox=1` iframe is the app (icon
  refresh only).
- `options.html`/`options.js`: settings page. `popup.html`/`popup.js`:
  toolbar popup. `background.js`: opens settings, prunes icons.
- `icons/icon.svg` is the icon source; regenerate the PNGs with
  `node make-icons.mjs` after changing it.
- `manifest.json` is the Chrome manifest. `build.mjs` derives the Firefox one
  (`background.scripts`). Add new extension files to `FILES` in `build.mjs`.
- `tests/`: Playwright. `freenet-node.mjs` is the global setup,
  `fixtures.mjs` loads the extension per browser.

## Things that bite

- **Freenet serves every app inside a shell page** with a sandboxed,
  opaque-origin iframe. The app's favicon never reaches the shell, and clicks
  over the app never reach the shell document. Check freenet-core
  (`crates/core/src/server/path_handlers.rs`, `client_api.rs`) before
  assuming anything about gateway behaviour.
- **Pointer events over the app iframe** don't reach the shell, pointer
  capture or not. The transparent `.shield` in the shadow root is what makes
  button drags, tile drags and outside clicks work. Keep it in mind when adding
  interactions.
- **`storage.onChanged` echoes this tab's own writes**, late and (in Firefox)
  even for unchanged values. See `savePosition`/`isOwnWrite`; don't write on
  every pointer move.
- **Don't shadow browser globals** in the content script: a `const CSS` once
  broke `CSS.escape`.
- **`@playwright/test` must equal nixpkgs' `playwright-driver` version**;
  `playwright.config.mjs` fails fast otherwise. Bump both together
  (`nix flake update`, then pin `package.json`).
- **Bumping freenet:** change the version and both sha256 hashes in
  `flake.nix` (from the release's `SHA256SUMS.txt`).
- **Avoid `innerHTML`**: AMO lint flags it. Build DOM with the `el()` helpers.

## Tests

- `switcher.spec.mjs` runs serially and shares one browser profile per
  browser, so tests build on each other's state. A test that can be skipped
  (the settings-page tests are skipped in Firefox, since Playwright can't drive
  `moz-extension://` pages) must not be needed by later tests. Use relative
  counts, or set up the state the test needs.
- Firefox-only plumbing (add-on UUID, the tabs the extension opens) goes over
  the RDP client in the `rdp` fixture.
- Test against real mainnet apps (`tests/apps.mjs`), not mocks. Global setup
  prefetches them; add new ones there.
- WebKit can't load extensions; don't add a project for it.

## Conventions

- Plain JS, no build tooling beyond `build.mjs`, no runtime dependencies.
- Small commits, one change each; message says what and why. End commit
  messages with the attribution line your harness provides.
- Fail loudly: log real errors with the `[freenet-app-switcher]` prefix; no
  silent fallbacks.
- Accessibility: every pointer interaction needs a keyboard path (Shift+arrows
  for the button and tiles), and motion respects `prefers-reduced-motion`.
