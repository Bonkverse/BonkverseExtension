/**
 * Bonkverse — identity-watcher.js  (isolated world, bonk.io top page)
 *
 * Two jobs, both so page scripts never see a token or a key:
 *
 * 1. Watches for bonk.io's remember-me token (there only when the player
 *    ticked "Remember me"; gone when they log out in bonk.io) and hands it
 *    to the background, which signs the extension in with it
 *    (background/identity.js). Sent when it changes, and again every few
 *    minutes so a sign-in that had to wait (bonk.io busy) gets its turn.
 *
 * 2. Answers the page's `bonkverse:identity` requests with who the
 *    extension is signed in as (bonkverse.identity in core/bonkverse-core.js,
 *    for the in-game panel), and tells the page when that changes. It may
 *    also ask to link the account playing (`link`, the sign-in card);
 *    signing out is in the popup.
 *
 *   request  { channel: 'bonkverse:identity', id, op: 'get' }
 *   reply    { channel: 'bonkverse:identity-reply', id, ok, value? }
 *   change   { channel: 'bonkverse:identity-changed', value }
 *
 * The main source is bonk's own login traffic in the game frame
 * (core/remember-tap.js: login_legacy.php's answer, login_auto.php's
 * request). This is the fallback for a player already logged in when the
 * extension arrived: a cookie named `rememberToken`, then localStorage,
 * wherever bonk.io keeps it between visits.
 */
(function () {
  const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;
  const NAME = 'rememberToken';
  const CHECK_MS = 5 * 1000;
  const RESEND_MS = 5 * 60 * 1000;

  function readToken() {
    for (const part of (document.cookie || '').split(';')) {
      const at = part.indexOf('=');
      if (at > 0 && part.slice(0, at).trim() === NAME) {
        const value = decodeURIComponent(part.slice(at + 1).trim());
        if (value) return value;
      }
    }
    try {
      const stored = window.localStorage.getItem(NAME);
      if (stored) return stored;
    } catch (_) {
      /* storage blocked */
    }
    return null;
  }

  let last = null;
  let sentAt = 0;

  function check() {
    const token = readToken();
    const due = token && Date.now() - sentAt >= RESEND_MS;
    if (token === last && !due) return;
    last = token;
    if (!token) return;
    sentAt = Date.now();
    try {
      api.runtime.sendMessage({ type: 'identity:rememberToken', token }).catch?.(() => {});
    } catch (_) {
      /* the extension was reloaded: this page's script is orphaned */
    }
  }

  check();
  setInterval(check, CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });

  async function current() {
    try {
      return await api.runtime.sendMessage({ type: 'identity:get' });
    } catch (_) {
      return undefined;
    }
  }

  // The background keeps its state in extension storage: a change there
  // (signed in, signed out) is worth telling the page about.
  try {
    api.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local' || !changes.identity) return;
      const value = await current();
      if (value) window.postMessage({ channel: 'bonkverse:identity-changed', value }, location.origin);
    });
  } catch (_) {
    /* no storage events here (tests) */
  }

  // What the page may ask for: who's signed in, to link the account playing
  // (the sign-in card's button), and whether there's an update.
  const OPS = { get: 'identity:get', link: 'identity:link', updates: 'updates:get', updateNow: 'updates:updateNow' };

  window.addEventListener('message', async (e) => {
    // Same origin only (see storage-bridge.js for why not e.source).
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.channel !== 'bonkverse:identity' || typeof d.id !== 'string' || !Object.hasOwn(OPS, d.op)) return;
    let value;
    try {
      value = d.op === 'get' ? await current() : await api.runtime.sendMessage({ type: OPS[d.op] });
    } catch (_) {
      value = undefined;
    }
    window.postMessage({ channel: 'bonkverse:identity-reply', id: d.id, ok: Boolean(value), value }, location.origin);
  });
})();
