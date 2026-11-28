/**
 * Bonkverse — run-injectors.js
 *
 * The extension's declarativeNetRequest rule (rules.json) redirects bonk's
 * <script src="js/alpha2s.js"> to this file. It does what the shared bonk.io
 * "code injector" convention expects (the same as Game Mode Maker's
 * runInjectors.js, see NOTICE):
 *
 *   1. fetch the real alpha2s.js (a fetch is not a "script" request, so the
 *      redirect rule doesn't catch it);
 *   2. pass the source through every function in window.bonkCodeInjectors,
 *      ours and any other mod's, in the order they were registered;
 *   3. run the result.
 *
 * If another injector (Game Mode Maker's extension or the "Code Injector"
 * userscript) loads the game first, this one does nothing, so the game is
 * never loaded twice.
 */
(async function runBonkCodeInjectors() {
  if (window.__bonkCodeInjectorsRan) {
    console.log('[Bonkverse] Another code injector already loaded bonk.io; skipping.');
    return;
  }
  window.__bonkCodeInjectorsRan = 'bonkverse';

  // document.currentScript is the original <script> element, so its src is
  // bonk's real URL (with its cache-busting query), not this file's.
  const script = document.currentScript;
  let srcUrl = script && script.src && /alpha2s\.js/.test(script.src) ? script.src : '/js/alpha2s.js';

  let src;
  try {
    const res = await fetch(srcUrl, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    src = await res.text();
  } catch (err) {
    console.error('[Bonkverse] Could not fetch alpha2s.js; bonk.io cannot start.', err);
    window.__bonkCodeInjectorsRan = false;
    return;
  }

  const injectors = Array.isArray(window.bonkCodeInjectors) ? window.bonkCodeInjectors : [];
  for (const inj of injectors) {
    if (typeof inj !== 'function') continue;
    try {
      const out = inj(src);
      if (typeof out === 'string' && out.length > 0) src = out;
      else console.warn('[Bonkverse] A code injector returned no source; ignoring its changes.');
    } catch (err) {
      // One broken mod must not stop the game or the other mods.
      console.error('[Bonkverse] A code injector failed; continuing without its changes.', err);
    }
  }

  const el = document.createElement('script');
  el.text = src;
  (document.head || document.documentElement).appendChild(el);
  window.dispatchEvent(new CustomEvent('bonkverse:alpha2sLoaded'));
})();
