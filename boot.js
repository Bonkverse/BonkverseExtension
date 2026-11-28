/**
 * Bonkverse — boot.js
 *
 * Last page script in each content_scripts list (MAIN world, document_start).
 * The manifest loads the scripts in order, so everything this needs is
 * already defined; there is no polling or load race.
 *
 *   game frame (bonk.io/gameframe-release.html)
 *     Registers the game hooks on window.bonkCodeInjectors. This runs before
 *     the page parses bonk's <script src="js/alpha2s.js">, which rules.json
 *     redirects to core/run-injectors.js.
 *
 *   main page (bonk.io/)
 *     Starts the registered mods. Their UIs wait for <body> themselves.
 */
(function () {
  if (window.__BONKVERSE_BOOTED__) return;
  window.__BONKVERSE_BOOTED__ = true;

  const bonkverse = window.bonkverse;
  if (!bonkverse) {
    console.error('[Bonkverse] Core missing — check the content_scripts order in manifest.json.');
    return;
  }

  if (bonkverse.role === 'game') {
    bonkverse.registerGameHooks();
    console.log('[Bonkverse] Game frame hooked.');
  } else if (bonkverse.role === 'main') {
    bonkverse.loadMods();
    console.log('[Bonkverse] Main page mods loaded.');
  }
})();
