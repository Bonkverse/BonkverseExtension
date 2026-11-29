/**
 * Bonkverse — remember-relay.js  (isolated world, bonk.io game frame)
 *
 * Passes the remember-me token core/remember-tap.js noticed (bonk.io's
 * login answer, or its automatic login) to the background, which signs the
 * extension in with it (background/identity.js).
 *
 *   from the page  { channel: 'bonkverse:remember', token }
 */
(function () {
  const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;
  let last = null;

  window.addEventListener('message', (e) => {
    // Same origin only (see storage-bridge.js for why not e.source).
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.channel !== 'bonkverse:remember' || typeof d.token !== 'string' || !d.token || d.token.length > 512) return;
    if (d.token === last) return;
    last = d.token;
    try {
      Promise.resolve(api.runtime.sendMessage({ type: 'identity:rememberToken', token: d.token })).catch(() => {});
    } catch (_) {
      /* the extension was reloaded */
    }
  });
})();
