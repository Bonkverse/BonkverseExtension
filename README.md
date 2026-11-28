# Bonkverse extension

The Bonkverse browser extension for [bonk.io](https://bonk.io): a kill tracker and other in-game mods, with recording, verified stats and Wear from your own browser on the way ([RFC-0007](#roadmap)). Chrome and Firefox, Manifest V3.

## Develop

1. `npm test` runs the unit tests (Node 18+, no dependencies).
2. Load the repo root as an unpacked extension:
   - **Chrome:** `chrome://extensions` → Developer mode → Load unpacked → pick this folder.
   - **Firefox:** run `npm run build:dev`, then `about:debugging` → This Firefox → Load Temporary Add-on → `dist/firefox/manifest.json`.
3. Open bonk.io. Press **K** for the Kill Tracker.

Loading the root gives you the dev build ("Bonkverse (dev)"), which also includes the Tournament prototype (press **T**).

## Build for the stores

```
npm run build          # dist/chrome and dist/firefox (release)
npm run build:dev      # same, with dev-only mods
```

`manifest.json` is the only place the version lives; `build.js` copies it into each build and applies the browser differences (Firefox background scripts and add-on id, `moz-extension://` font URLs). Release builds drop the "(dev)" suffix and the Tournament prototype.

## Layout

| Path | What it is |
|---|---|
| `content.js` | Content script: loads the page scripts below into every bonk.io frame, in order |
| `core/bonkverse-core.js` | `window.bonkverse`: event bus, mod registry, game-frame helpers |
| `core/game-hooks.js` | Finds bonk's classes in `alpha2s.js` and hooks them (adapted from Game Mode Maker, see `NOTICE`) |
| `core/mod-loader.js` | Starts the registered mods on the main page |
| `mods/kill-tracker/` | Live kill feed and game/round history |
| `mods/tournament/` | Tournament prototype (dev builds only) |
| `fonts/` | Jost, the Bonkverse UI font (SIL OFL, see `fonts/OFL.txt`) |
| `popup.*` | Toolbar popup |
| `tests/` | `node --test` unit tests |

## Roadmap

The rework is planned in RFC-0007 (Bonkverse Project docs, `claude/rfc-0007-extension.md`): a standalone, compatible code injector with a safe mode, confirmed-input recording, verified stats and feats, Wear from the extension, room switching and invites.

## Licenses

Third-party code and fonts are listed in `NOTICE`.
