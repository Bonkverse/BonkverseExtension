/**
 * Bonkverse — remember-relay.js  (isolated world, bonk.io game frame)
 *
 * Passes the remember-me token core/remember-tap.js noticed (bonk.io's
 * login answer, or its automatic login) to the background, which signs the
 * extension in with it (background/identity.js).
 *
 *   from the page  { channel: 'bonkverse:remember', token, typed }
 *                  { channel: 'bonkverse:bonk-session', name | null, loading }
 */
(function () {
  const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;
  let last = null;

  // A bonk.io page starting: nobody is logged in here until bonk says so.
  // (remember-tap.js says the same; whichever of us starts first.)
  try {
    Promise.resolve(api.runtime.sendMessage({ type: 'identity:bonkAccount', name: null, loading: true })).catch(() => {});
  } catch (_) {
    /* the extension was reloaded */
  }

  window.addEventListener('message', (e) => {
    // Same origin only (see storage-bridge.js for why not e.source).
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (d && d.channel === 'bonkverse:bonk-session') {
      // Who's logged in on bonk.io now (a name, or null), never a token.
      const name = typeof d.name === 'string' && d.name.length <= 40 ? d.name : null;
      try {
        Promise.resolve(api.runtime.sendMessage({ type: 'identity:bonkAccount', name, loading: d.loading === true })).catch(() => {});
      } catch (_) {
        /* the extension was reloaded */
      }
      return;
    }
    if (!d || d.channel !== 'bonkverse:remember' || typeof d.token !== 'string' || !d.token || d.token.length > 512) return;
    const typed = d.typed === true;
    // A typed login always goes through (it may follow a Sign out); repeats
    // of bonk's automatic login don't.
    if (d.token === last && !typed) return;
    last = d.token;
    try {
      Promise.resolve(api.runtime.sendMessage({ type: 'identity:rememberToken', token: d.token, typed })).catch(() => {});
    } catch (_) {
      /* the extension was reloaded */
    }
  });
})();
