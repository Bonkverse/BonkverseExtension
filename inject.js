/**
 * Bonkverse — inject.js
 *
 * Boot dispatcher. Runs on every bonk.io page/frame after all scripts
 * have loaded (content.js injects them in order and awaits each one).
 *
 * Two contexts exist on bonk.io:
 *
 *   Main page  (bonk.io/)
 *     The lobby, chat, and UI live here. We initialise mod UIs here.
 *     The game itself runs in an iframe, so we can't directly access
 *     game classes from this context — we communicate via window.top
 *     and postMessage.
 *
 *   Gameframe  (bonk.io/gameframe-release.html)
 *     The actual game runs here. This is where we register
 *     bonkCodeInjectors so they run before alpha2s.js executes.
 *     We MUST call registerGameHooks() here, not on the main page.
 */

(function () {
  if (window.__BONKVERSE_BOOTED__) return;
  window.__BONKVERSE_BOOTED__ = true;

  function waitFor(predicate, callback, interval) {
    if (predicate()) { callback(); return; }
    const id = setInterval(() => {
      if (predicate()) { clearInterval(id); callback(); }
    }, interval || 20);
  }

  // Wait for bonkverse core to be available, then boot.
  waitFor(
    () => !!window.bonkverse,
    function boot() {
      const isGameframe = window.location.pathname.includes('gameframe');

      if (isGameframe) {
        // ── Gameframe context ─────────────────────────────────────────
        // registerGameHooks pushes into bonkCodeInjectors.
        // This must happen before bonk.io loads alpha2s.js.
        if (typeof window.bonkverse.registerGameHooks === 'function') {
          window.bonkverse.registerGameHooks();
          console.log('[Bonkverse] Gameframe hooked.');
        } else {
          console.error('[Bonkverse] registerGameHooks missing — check game-hooks.js loaded.');
        }
      } else {
        // ── Main page context ─────────────────────────────────────────
        // loadMods inits all registered mod UIs.
        if (typeof window.bonkverse.loadMods === 'function') {
          window.bonkverse.loadMods();
          console.log('[Bonkverse] Main page mods loaded.');
        } else {
          console.error('[Bonkverse] loadMods missing — check mod-loader.js loaded.');
        }
      }
    },
  );
})();