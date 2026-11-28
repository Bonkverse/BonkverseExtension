/**
 * Bonkverse — storage-bridge.js  (isolated world, bonk.io main page)
 *
 * Page scripts (MAIN world) can't use the extension's storage. They ask this
 * content script with window.postMessage, and it answers the same way. See
 * bonkverse.store in core/bonkverse-core.js for the page side.
 *
 *   request  { channel: 'bonkverse:storage', id, op: 'get' | 'set' | 'remove', key, value? }
 *   reply    { channel: 'bonkverse:storage-reply', id, ok, value?, error? }
 *
 * Anything on the bonk.io page can send these messages, including bonk itself
 * and other mods, so only the keys below are allowed. None hold anything
 * private (the Kill Tracker's game history). Tokens and sessions (RFC-0007
 * 5.6, 5.7) never go through here; they stay in the background.
 */
(function () {
  const REQUEST = 'bonkverse:storage';
  const REPLY = 'bonkverse:storage-reply';
  const ALLOWED_KEYS = new Set(['killTracker.history']);
  const api = globalThis.browser?.storage?.local ? globalThis.browser : globalThis.chrome;

  function reply(id, body) {
    window.postMessage({ channel: REPLY, id, ...body }, location.origin);
  }

  window.addEventListener('message', async (e) => {
    // Same origin only. (Not `e.source === window`: in Firefox a content
    // script sees the page's window through a wrapper, so that check fails.)
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.channel !== REQUEST || typeof d.id !== 'string') return;
    if (typeof d.key !== 'string' || !ALLOWED_KEYS.has(d.key)) {
      reply(d.id, { ok: false, error: 'key not allowed' });
      return;
    }
    try {
      const store = api.storage.local;
      if (d.op === 'get') {
        const got = await store.get(d.key);
        reply(d.id, { ok: true, value: got ? got[d.key] : undefined });
      } else if (d.op === 'set') {
        await store.set({ [d.key]: d.value });
        reply(d.id, { ok: true });
      } else if (d.op === 'remove') {
        await store.remove(d.key);
        reply(d.id, { ok: true });
      } else {
        reply(d.id, { ok: false, error: 'unknown op' });
      }
    } catch (err) {
      reply(d.id, { ok: false, error: String((err && err.message) || err) });
    }
  });
})();
