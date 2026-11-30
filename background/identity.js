/**
 * Bonkverse — background/identity.js  (background only)
 *
 * Who the extension is signed in as on Bonkverse (RFC-0007 phase 3, site
 * ADR 0029). Two ways in:
 *
 *   - Automatic: bonk.io's remember-me token (read on bonk.io by
 *     core/identity-watcher.js) is sent to POST /api/ext/v1/session/; the
 *     site checks it with bonk.io and answers with a key for that account.
 *   - Connect: the player presses Connect on bonkverse.io/extension/connect/;
 *     that page hands core/connect-bridge.js a one-time code, which goes to
 *     POST /api/ext/v1/connect/ for a key.
 *
 * Keys (`bvx_…`) and remember-me tokens live only here, in extension
 * storage under STORE_KEY, never in a page: state() is what pages and the
 * popup see. Signing out tells the site, forgets every key, and stops the
 * automatic sign-in until the player connects again (the site refuses it
 * too: `signed_out`).
 *
 * Pure: createIdentity({ fetch, storage, now, random, digest, apiBase })
 * so tests can run it in Node. background.js wires it to the browser.
 */
(function (root) {
  const STORE_KEY = 'identity';
  const API_PATH = '/api/ext/v1/';
  const DEFAULT_API_BASE = 'https://bonkverse.io';
  const RETRY_MS = 60 * 1000; // bonk.io or the site unreachable
  const OFF_RETRY_MS = 6 * 60 * 60 * 1000; // the site's extension sign-in is off (404)

  // A token bonk.io or the site refused: don't send the same one again.
  const REFUSED = new Set(['remember_token_rejected', 'invalid_remember_token', 'protected_account', 'rejected']);
  // Try again later: retry_after when the site gives one.
  const LATER = new Set(['paused', 'busy', 'rate_limited', 'unavailable']);

  function blank() {
    return {
      installId: null,
      current: null, // account name the extension is using
      keys: {}, // account → { key, source, tokenHash, me, at }
      signedOut: false,
      refusedTokenHash: null,
      retryAt: 0,
      error: null,
    };
  }

  function createIdentity(deps) {
    const { fetch, storage, now = () => Date.now(), random, digest } = deps;
    let apiBase = deps.apiBase || DEFAULT_API_BASE;
    let queue = Promise.resolve();

    // One change at a time: a token arriving while a connect runs must not
    // overwrite what the connect saved.
    function serial(fn) {
      const run = queue.then(fn, fn);
      queue = run.catch(() => {});
      return run;
    }

    async function load() {
      const got = await storage.get(STORE_KEY);
      const s = Object.assign(blank(), (got && got[STORE_KEY]) || {});
      if (!s.installId) {
        s.installId = random();
        await save(s);
      }
      return s;
    }

    async function save(s) {
      await storage.set({ [STORE_KEY]: s });
    }

    async function call(method, path, { body, key } = {}) {
      const headers = { Accept: 'application/json' };
      if (body) headers['Content-Type'] = 'application/json';
      if (key) headers.Authorization = `Bearer ${key}`;
      let res;
      try {
        res = await fetch(apiBase + API_PATH + path, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          credentials: 'omit', // never the site's cookies: the key is the only proof
          cache: 'no-store',
        });
      } catch (_) {
        return { ok: false, status: 0, error: 'unavailable' };
      }
      let json = null;
      try {
        json = await res.json();
      } catch (_) {
        /* not JSON: an error page */
      }
      if (json && json.ok) return { ok: true, status: res.status, data: json.data };
      const error = (json && json.error) || (res.status === 404 ? 'not_found' : 'unavailable');
      const retryAfter = json && Number(json.retry_after);
      return { ok: false, status: res.status, error, retryAfter: retryAfter > 0 ? retryAfter : 0 };
    }

    function remember(s, data, source, tokenHash) {
      const { key, ...me } = data;
      s.keys[me.account] = { key, source, tokenHash: tokenHash || null, me, at: now() };
      s.current = me.account;
      s.error = null;
      s.retryAt = 0;
    }

    function waitFor(s, r) {
      s.error = r.error;
      s.retryAt = now() + (r.error === 'not_found' ? OFF_RETRY_MS : (r.retryAfter ? r.retryAfter * 1000 : RETRY_MS));
    }

    /** What the popup and pages may see: never a key or a token. */
    function publicState(s) {
      const entry = s.current ? s.keys[s.current] : null;
      const me = entry ? entry.me : null;
      return {
        signedIn: Boolean(entry),
        account: me ? me.account : null,
        main: me ? me.main : null,
        group: me ? me.group : [],
        connectedForWear: me ? Boolean(me.connected_for_wear) : false,
        source: entry ? entry.source : null,
        signedOut: s.signedOut,
        error: s.error,
        connectUrl: apiBase + '/extension/connect/',
      };
    }

    return {
      setApiBase(base) {
        apiBase = base || DEFAULT_API_BASE;
      },

      async state() {
        return publicState(await load());
      },

      /**
       * bonk.io's remember-me token changed (or was seen again). `typed`:
       * from a password the player just typed, which signs the extension
       * back in after a Sign out; bonk's automatic login doesn't.
       */
      onRememberToken(token, { typed = false } = {}) {
        return serial(async () => {
          const s = await load();
          if (typeof token !== 'string' || !token) return publicState(s);
          if (s.signedOut && !typed) return publicState(s);
          const hash = await digest(token);
          const known = Object.values(s.keys).find((k) => k.tokenHash === hash);
          if (known) {
            // A token we already have a key for: that account, no call.
            if (s.current !== known.me.account) {
              s.current = known.me.account;
              await save(s);
            }
            return publicState(s);
          }
          if (hash === s.refusedTokenHash) return publicState(s);
          if (now() < s.retryAt && !(typed && s.error === 'not_found')) return publicState(s);
          const body = { remember_token: token, install_id: s.installId };
          if (typed) body.typed = true;
          const r = await call('POST', 'session/', { body });
          if (r.ok) {
            remember(s, r.data, 'bonk_remember', hash);
            s.refusedTokenHash = null;
            s.signedOut = false;
          } else if (r.error === 'signed_out') {
            s.signedOut = true;
            s.error = null;
          } else if (REFUSED.has(r.error) || r.error === 'invalid_install_id') {
            s.refusedTokenHash = hash;
            s.error = r.error;
          } else {
            waitFor(s, r);
          }
          await save(s);
          return publicState(s);
        });
      },

      /** bonkverse.io's connect page handed over a code. */
      connect(code) {
        return serial(async () => {
          const s = await load();
          if (typeof code !== 'string' || !code) return { ok: false, error: 'invalid_code', state: publicState(s) };
          const r = await call('POST', 'connect/', { body: { code, install_id: s.installId } });
          if (r.ok) {
            remember(s, r.data, 'site_connect', null);
            // The player asked for this: the automatic sign-in may run again.
            s.signedOut = false;
            s.refusedTokenHash = null;
            await save(s);
            return { ok: true, state: publicState(s) };
          }
          return { ok: false, error: r.error, state: publicState(s) };
        });
      },

      /** The popup's Sign out: every key ends, and nothing signs back in by itself. */
      signOut() {
        return serial(async () => {
          const s = await load();
          await Promise.all(Object.values(s.keys).map((k) => call('POST', 'signout/', { key: k.key })));
          s.keys = {};
          s.current = null;
          s.signedOut = true;
          s.error = null;
          s.retryAt = 0;
          await save(s);
          return publicState(s);
        });
      },

      /** Ask the site again who the current key is (the popup opening). */
      refresh() {
        return serial(async () => {
          const s = await load();
          const entry = s.current ? s.keys[s.current] : null;
          if (!entry) return publicState(s);
          const r = await call('GET', 'me/', { key: entry.key });
          if (r.ok) {
            entry.me = r.data;
          } else if (r.status === 401) {
            // Signed out in Settings, or unused for 90 days.
            delete s.keys[s.current];
            s.current = Object.keys(s.keys)[0] || null;
          } else {
            return publicState(s);
          }
          await save(s);
          return publicState(s);
        });
      },

      /** Wear a Bonkverse skin on the current account (the site's Wear). */
      async wear(skinId, slot) {
        const s = await load();
        const entry = s.current ? s.keys[s.current] : null;
        if (!entry) return { ok: false, error: 'unauthorized' };
        const body = { skin_id: skinId };
        if (slot != null) body.slot = slot;
        const r = await call('POST', 'wear/', { body, key: entry.key });
        return r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error, retryAfter: r.retryAfter };
      },
    };
  }

  const api = { createIdentity, STORE_KEY, DEFAULT_API_BASE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BonkverseIdentity = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
