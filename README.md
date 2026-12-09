# Freenet App Switcher

A Chrome/Firefox extension for [Freenet](https://freenet.org) web apps: a 3×3
dot button on the screen edge opens a grid of your saved apps.

- Add the app (or just the page) you're on from the panel, or add apps by URL
  or contract id in the settings.
- Icons come from the apps themselves and refresh whenever you visit them.
- Drag the button anywhere along the screen edge; it locks into corners.
- Drag tiles to rearrange them.
- Pick the button's colours, opacity and size.
- The toolbar icon opens the same switcher as a scrollable 3×3 grid.
- Export your settings (apps, icons, button) to a file and import them elsewhere.
- Your app list syncs through the browser's sync; icons stay on each device.

Works with any gateway: your local node (`http://127.0.0.1:7509`) or hosted
ones. See [DESIGN.md](DESIGN.md) for how it works.

## Install from source

```sh
node build.mjs            # writes dist/chrome and dist/firefox
```

- **Chrome / Chromium:** `chrome://extensions` → Developer mode → *Load
  unpacked* → `dist/chrome` (the repo root works too).
- **Firefox:** `about:debugging#/runtime/this-firefox` → *Load Temporary
  Add-on…* → `dist/firefox/manifest.json`, or `web-ext run -s dist/firefox`.
  Firefox asks for permission to run on Freenet app pages: allow it in the
  add-on's *Permissions* tab.

`npm run package` builds `dist/*.zip` for both browsers.

## Development

With Nix, `nix develop` provides Node, web-ext, Playwright's browsers and the
prebuilt `freenet` release binary. Without Nix, install Node, run
`npx playwright install chromium firefox`, and put a `freenet` binary on `PATH`
(or set `FREENET_BIN`).

```sh
npm install
npm test             # unit tests
npm run test:e2e     # Playwright, Chromium + Firefox, against a fresh node on mainnet
npm run lint         # web-ext lint of the Firefox build
```

The e2e suite starts its own throwaway node on free ports (it never touches a
node you're running) and needs network access to fetch real apps from
mainnet. Set `KEEP_NODE_DIR=1` to keep that node's data and log.

## License

[MIT](LICENSE)
