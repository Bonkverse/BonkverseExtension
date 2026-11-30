# Store listing

What to paste into the Chrome Web Store and Firefox Add-ons (AMO) for each release. Keep it in step with what the extension really does: both stores check the listing against the code, and Chrome's User Data policy requires features that handle sign-in data to be described prominently on the listing itself.

Current: **1.2.0** (RFC-0007 phases 0–3: Kill Tracker, stats, feats, signing in to Bonkverse).

- Chrome: existing item `pediofndjfcjgejjclfppcaaghojknda` (published 0.0.2, June 2026). 1.2.0 is an update.
- Firefox: new add-on, id `bonkverse@bonkverse.io`.
- Privacy policy: https://bonkverse.io/privacy/

## Name and summary (both stores)

**Name:** Bonkverse

**Summary** (Chrome allows 132 characters, AMO 250; same as `manifest.json`'s description):

> A kill tracker, stats and feats for bonk.io, linked to your Bonkverse account so you can wear skins from bonkverse.io.

## Description (both stores)

> Bonkverse adds a kill tracker, stats and feats to bonk.io, and links your bonk.io account to Bonkverse (bonkverse.io), the community site with thousands of bonk.io skins.
>
> **In the game**
> • Kill Tracker: kills, deaths, assists, blocks and accuracy as you play. Press Tab to open it.
> • History and Stats: your last 100 games, wins, losses, K/D and accuracy, including 1v1s. Saved in your browser.
> • Game tab: the room, map and players at a glance.
> • Feats and callouts for big plays (360 kills, trick shots, multi-kills), off until you turn them on.
> • Every feature has an on/off switch in ⚙ Settings. New players start with only kill messages on.
> • Works alongside other bonk.io mods. If a bonk.io update breaks something, Bonkverse switches itself off and bonk.io plays normally.
>
> **Linking your bonk.io account to Bonkverse**
> When you log in on bonk.io, the extension sends Bonkverse the sign-in token bonk.io gives your browser. It never sees or sends your password. Bonkverse checks the token with bonk.io to know which account is yours, links it to your Bonkverse account (making one if you don't have one yet), and keeps the token so you can wear skins from bonkverse.io without typing your password.
> • Unlink this browser at any time from the extension's popup.
> • Choose "Forget Wear token" in your Bonkverse settings to stop Bonkverse keeping the token.
>
> **What it doesn't do**
> • It runs only on bonk.io (and on bonkverse.io's page for linking the extension).
> • It doesn't read or send your browsing history.
> • Your game stats stay in your browser for now.
>
> Bonkverse is a fan-made project and isn't affiliated with bonk.io.
> Privacy: https://bonkverse.io/privacy/

When stats start being uploaded (RFC-0007 phase 5), the last "doesn't do" line and the data disclosures below must change in the same release.

## Chrome Web Store: Privacy practices tab

**Single purpose**

> Adds in-game tools to bonk.io (a kill tracker, stats and feats) and links the player's bonk.io account to Bonkverse, the bonk.io community site, so they can use it with that account.

**Permission justifications**

| Permission | Justification |
|---|---|
| `declarativeNetRequestWithHostAccess` | One rule, on bonk.io only: it points bonk.io's request for its game script (`js/alpha2s.js`) to the extension's loader, which applies the mods' hooks to the game. This is how the kill tracker reads the game. |
| `storage` | Saves the player's settings, their last 100 games for the Kill Tracker, and the extension's Bonkverse sign-in key, in the browser. |
| Host `https://bonk.io/*` | The extension's features run on bonk.io, and it reads the sign-in token bonk.io gives the player when they log in, to link their account. |
| Host `https://bonkverse.io/*` | Signing in to Bonkverse (its API), checking for a newer version, and the bonkverse.io page that links the extension to a Bonkverse account. |

**Remote code:** "No, I am not using remote code."

If a reviewer asks about `core/run-injectors.js`: all of the extension's own code ships in the package. The loader fetches bonk.io's own game script (the one bonk.io would load anyway, from bonk.io), applies the packaged hooks to it, and runs it in bonk.io's page in its place. This is the shared bonk.io mod "code injector" convention, as in Game Mode Maker (MIT, see NOTICE). No code is downloaded from Bonkverse or anywhere else.

**Data usage** (what to tick)

- [x] **Authentication information**: bonk.io sign-in tokens (session and remember-me) and the bonk.io username and id inside them, sent to bonkverse.io to identify the player and to wear skins.
- [ ] User activity: not collected in 1.2.0 (stats stay in the browser). The 0.0.2 listing ticked it; untick, or leave it ticked if phase 5 (uploads) is close, since over-declaring is allowed and under-declaring isn't.
- [ ] Everything else (personally identifiable info, health, financial, personal communications, location, web history, website content): not collected.

Tick all three certifications (not sold to third parties; not used for unrelated purposes; not used for creditworthiness).

**Privacy policy URL:** https://bonkverse.io/privacy/

## Firefox Add-ons (AMO)

- **Data collection** is declared in the manifest (`build.js`): `data_collection_permissions.required = ["authenticationInfo"]`. Firefox shows it at install and the player must accept it. Firefox 140+ is required for that consent screen, so `strict_min_version` is 140.0.
- **Category:** Games & Entertainment.
- **License:** the repo has no license for Bonkverse's own code (open since phase 0). AMO asks for one; "All Rights Reserved" is allowed. Don't call the extension open source on either store until a license is chosen.
- **Source code:** not needed. The package isn't minified, bundled or transpiled; `build.js` only copies files and rewrites the manifest.
- **Notes to reviewer:**

> Bonkverse runs only on bonk.io and on bonkverse.io/extension/connect/. To try it: open https://bonk.io, press Tab for the Kill Tracker, and play a round.
> core/run-injectors.js follows the shared bonk.io mod "code injector" convention (as in Game Mode Maker, MIT, see NOTICE): it fetches bonk.io's own game script, applies the packaged hooks, and runs it in bonk.io's page. No code is downloaded from anywhere but bonk.io's own game script.
> When the player logs in on bonk.io, the extension sends the sign-in token bonk.io returns to bonkverse.io (declared as authenticationInfo). The background request to bonkverse.io/extension/connect/code/ sends the bonkverse.io cookie, only when the player presses "Link this account".

## Release checklist

1. Bump `version` in `manifest.json` and `package.json` (the build test checks they match), then `npm test`.
2. `npm run build`, then zip each build's contents: `cd dist/chrome && zip -r ../bonkverse-chrome-<version>.zip .` (and the same for `dist/firefox`).
3. Chrome Web Store: upload the zip to the existing item, paste the text above, update the Privacy practices tab, submit.
4. AMO: upload the Firefox zip, fill in the fields above, submit.
5. When each store approves it, set on the site (Railway, web service):
   - `EXTENSION_LATEST_VERSION=<version>` (turns on the update reminder for older installs)
   - `EXTENSION_CHROME_URL=https://chromewebstore.google.com/detail/pediofndjfcjgejjclfppcaaghojknda`
   - `EXTENSION_FIREFOX_URL=<the AMO page>`
6. First public release only: set `EXTENSION_API_ENABLED=1` so signing in works for everyone, not only staff.
