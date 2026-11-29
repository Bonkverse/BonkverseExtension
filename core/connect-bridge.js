/**
 * Bonkverse — connect-bridge.js  (isolated world, bonkverse.io/extension/connect/)
 *
 * The connect page (site: accounts/static/accounts/js/extension_connect.js)
 * posts { type: 'bonkverse-ext:connect', code } to its own window, repeating
 * it until it hears back. This hands the code to the background once, which
 * trades it for the extension's key, and answers the page with
 * 'bonkverse-ext:connected' or 'bonkverse-ext:connect-failed' { error }.
 * The code is never shown and goes nowhere but the background.
 */
(function () {
  const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;
  const answers = new Map(); // code → the answer, so repeats get the same one

  function answer(result) {
    const body = result && result.ok
      ? { type: 'bonkverse-ext:connected', account: result.state && result.state.account }
      : { type: 'bonkverse-ext:connect-failed', error: (result && result.error) || 'unavailable' };
    window.postMessage(body, location.origin);
  }

  window.addEventListener('message', (e) => {
    // Same origin only (see storage-bridge.js for why not e.source).
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.type !== 'bonkverse-ext:connect' || typeof d.code !== 'string' || d.code.length > 20) return;
    if (answers.has(d.code)) {
      answers.get(d.code).then(answer);
      return;
    }
    const pending = Promise.resolve()
      .then(() => api.runtime.sendMessage({ type: 'identity:connect', code: d.code }))
      .catch(() => ({ ok: false, error: 'unavailable' }));
    answers.set(d.code, pending);
    pending.then(answer);
  });
})();
