/**
 * Bonkverse — background.js
 *
 * The only place that talks to Bonkverse with the extension's key
 * (background/identity.js). Content scripts and the popup ask it with
 * runtime messages; each kind is accepted only from where it belongs:
 *
 *   identity:bonkTokens     {remember, session, name, typed}
 *                                     bonk.io's game frame (core/remember-relay.js,
 *                                     from bonk's own logins)
 *   identity:rememberToken  {token}   bonk.io's top page (core/identity-watcher.js,
 *                                     a remember-me token kept from an earlier visit)
 *   identity:connect        {code}    bonkverse.io/extension/connect/ (core/connect-bridge.js)
 *   identity:get                      the popup, or bonk.io (the in-game panel, read only)
 *   identity:link                     the popup, or bonk.io (the sign-in card): link the
 *                                     account playing without a tab if it can, else open
 *                                     the connect page
 *   identity:refresh / identity:signOut   the popup
 *
 *   updates:get / updates:updateNow   the popup, or bonk.io (the update reminder)
 *
 * Chrome runs this as a service worker (importScripts below); Firefox loads
 * background/identity.js and background/updates.js first (build.js).
 */
if (typeof importScripts === 'function' && !globalThis.BonkverseIdentity) {
  importScripts('background/identity.js', 'background/updates.js');
}

(function () {
  const ext = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;
  const manifest = ext.runtime.getManifest();
  const DEV = /\(dev\)\s*$/.test(manifest.name);

  // Where Bonkverse's site is. Dev builds can point at a local server:
  // in the background console, chrome.storage.local.set({ 'identity.apiBase': 'http://localhost:8000' }).
  const SITES = DEV ? ['https://bonkverse.io', 'http://localhost:8000'] : ['https://bonkverse.io'];

  const identity = globalThis.BonkverseIdentity.createIdentity({
    fetch: (...args) => fetch(...args),
    storage: ext.storage.local,
    random: () => crypto.randomUUID(),
    digest: async (text) => {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
    },
  });

  // Firefox can't be asked to update now (no runtime.requestUpdateCheck
  // there); its reminder links to the store page instead.
  const firefox = typeof ext.runtime.getBrowserInfo === 'function';
  const updates = globalThis.BonkverseUpdates.createUpdates({
    fetch: (...args) => fetch(...args),
    storage: ext.storage.local,
    current: manifest.version,
    browserName: firefox ? 'firefox' : 'chrome',
    requestUpdateCheck: !firefox && typeof ext.runtime.requestUpdateCheck === 'function' ? () => ext.runtime.requestUpdateCheck() : undefined,
    reload: () => ext.runtime.reload(),
  });

  const ready = (async () => {
    if (!DEV) return;
    const got = await ext.storage.local.get('identity.apiBase');
    const base = got && got['identity.apiBase'];
    if (base && SITES.includes(base)) {
      identity.setApiBase(base);
      updates.setApiBase(base);
    }
  })();

  function from(sender) {
    if (sender.id !== ext.runtime.id) return null;
    if (!sender.url) return null;
    let url;
    try {
      url = new URL(sender.url);
    } catch (_) {
      return null;
    }
    if (sender.url.startsWith(ext.runtime.getURL(''))) return { kind: 'extension' };
    if (url.origin === 'https://bonk.io') {
      if (url.pathname === '/gameframe-release.html') return { kind: 'bonkGame' };
      return sender.frameId === 0 ? { kind: 'bonk' } : null;
    }
    if (SITES.includes(url.origin) && url.pathname.startsWith('/extension/connect/')) return { kind: 'connect' };
    return null;
  }

  const handlers = {
    // Only the game frame sees bonk's login requests, so only it can say `typed`.
    'identity:rememberToken': {
      from: ['bonk', 'bonkGame'],
      run: (m, who) => identity.onRememberToken(m.token, { typed: who.kind === 'bonkGame' && m.typed === true }),
    },
    // Only the game frame sees bonk's logins (and so their session tokens).
    'identity:bonkTokens': {
      from: ['bonkGame'],
      run: (m) =>
        identity.onBonkTokens({
          remember: typeof m.remember === 'string' ? m.remember : null,
          session: typeof m.session === 'string' ? m.session : null,
          name: typeof m.name === 'string' ? m.name : null,
          typed: m.typed === true,
        }),
    },
    // Who's logged in on bonk.io: only the game frame sees bonk's logins.
    'identity:bonkAccount': {
      from: ['bonkGame'],
      run: (m, who, sender) => identity.setBonkAccount(m.name, { tabId: sender.tab ? sender.tab.id : null, loading: m.loading === true }),
    },
    'identity:connect': { from: ['connect'], run: (m) => identity.connect(m.code) },
    'identity:get': { from: ['extension', 'bonk'], run: () => identity.state() },
    // Link the account playing: no tab when it can, else the connect page.
    // The background opens it (no popup blocker; the popup may have closed).
    'identity:link': {
      from: ['extension', 'bonk'],
      run: async () => {
        const result = await identity.link();
        if (!result.ok && result.connectUrl) await ext.tabs.create({ url: result.connectUrl });
        return { ok: result.ok, opened: !result.ok && Boolean(result.connectUrl), state: result.state };
      },
    },
    'identity:refresh': { from: ['extension'], run: () => identity.refresh() },
    'identity:signOut': { from: ['extension'], run: () => identity.signOut() },
    'updates:get': { from: ['extension', 'bonk'], run: () => updates.state() },
    'updates:updateNow': { from: ['extension', 'bonk'], run: () => updates.updateNow() },
  };

  ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const handler = message && handlers[message.type];
    const who = handler && from(sender);
    if (!handler || !who || !handler.from.includes(who.kind)) return false;
    ready
      .then(() => handler.run(message, who, sender))
      .then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true; // answers later
  });

  // A closed bonk.io tab can't still be logged in.
  ext.tabs?.onRemoved?.addListener((tabId) => identity.tabClosed(tabId));

  ext.runtime.onInstalled.addListener(() => console.log('Bonkverse installed'));
})();
