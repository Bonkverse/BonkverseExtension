# Bonkverse extension

The Bonkverse browser extension for [bonk.io](https://bonk.io): a kill tracker and other in-game mods, with recording, verified stats and Wear from your own browser on the way ([RFC-0007](#roadmap)). Chrome and Firefox, Manifest V3.

## Develop

1. `npm test` runs the unit tests (Node 18+, no dependencies).
2. Load the repo root as an unpacked extension (Chrome 111+ / Firefox 128+):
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

## How it loads

The extension is standalone: it doesn't need Bonk Commands, Game Mode Maker or a code-injector userscript, and it still works alongside them.

1. `rules.json` redirects bonk's `<script src="js/alpha2s.js">` to `core/run-injectors.js` (the same approach as Game Mode Maker's extension).
2. Before that, at `document_start`, the game frame's page scripts register Bonkverse's source patcher on `window.bonkCodeInjectors`, the list every bonk.io mod shares.
3. `run-injectors.js` fetches the real `alpha2s.js`, runs every patcher in that list (ours and other mods'), then runs the result. If another injector already loaded the game, it does nothing.
4. If a required hook can't be found in a new bonk.io version, or the patched code doesn't parse, Bonkverse goes into **safe mode**: bonk runs unmodified and a toast says tracking is off until an update.

Game events are emitted in the game frame and forwarded to the main page over `postMessage`, so a mod can call `bonkverse.on('kill', …)` from either frame.

## Layout

| Path | What it is |
|---|---|
| `manifest.json` | Source manifest (dev). Page scripts load as MAIN-world content scripts, in order |
| `rules.json` | Redirects `alpha2s.js` to the injector runner |
| `core/version.js` | Isolated-world script: writes the extension version onto `<html>` for page scripts |
| `core/bonkverse-core.js` | `window.bonkverse`: event bus, bridge between frames, mod registry |
| `core/game-hooks.js` | Game frame: finds bonk's classes in `alpha2s.js` and hooks them; safe mode (adapted from Game Mode Maker, see `NOTICE`) |
| `core/run-injectors.js` | Runs every `bonkCodeInjectors` patcher over `alpha2s.js` and starts the game |
| `core/mod-loader.js` | Main page: starts the mods and shows the status toast |
| `boot.js` | Last script in each frame: hooks the game frame or starts the mods |
| `mods/kill-tracker/` | Live kill feed and game/round history |
| `mods/tournament/` | Tournament prototype (dev builds only) |
| `fonts/` | Jost, the Bonkverse UI font (SIL OFL, see `fonts/OFL.txt`) |
| `popup.*` | Toolbar popup |
| `tests/` | `node --test` unit tests; `tests/helpers/page.js` is a tiny fake page for running the page scripts in Node |

## Roadmap

The rework is planned in RFC-0007 (Bonkverse Project docs, `claude/rfc-0007-extension.md`): a standalone, compatible code injector with a safe mode, confirmed-input recording, verified stats and feats, Wear from the extension, room switching and invites.

## Licenses

Third-party code and fonts are listed in `NOTICE`.
