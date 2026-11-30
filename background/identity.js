/**
 * Bonkverse — background/identity.js  (background only)
 *
 * Who the extension is signed in as on Bonkverse (RFC-0007 phase 3, site
 * ADR 0029 and its 2026-11-30 amendment). Ways in, in order:
 *
 *   1. Any bonk.io login: the tokens bonk.io gives (core/remember-tap.js in
 *      the game frame; core/identity-watcher.js for a remember-me token kept
 *      from an earlier visit). Without a key: POST /api/ext/v1/session/ with
 *      the remember-me token, else the session token; the site checks it
 *      with bonk.io and answers with a key. With a key: every newer token
 *      goes to POST token/, so Bonkverse holds the freshest for Wear.
 *   2. Alts follow a linked main: playing an account in the group of a main
 *      linked here, POST alt/ with the main's key gives a key for it.
 *   3. Signed in on bonkverse.io in this browser: link() asks
 *      POST /extension/connect/code/ with the site's cookie (a background
 *      request, no tab) and redeems the code; else the connect page opens
 *      and hands core/connect-bridge.js a code for POST connect/.
 *
 * Keys (`bvx_…`) and bonk.io tokens live only here, in extension storage
 * under STORE_KEY, never in a page: state() is what pages and the popup
 * see. Signing out tells the site, forgets every key, and stops the
 * automatic sign-in until the player connects again (the site refuses it
 * too: `signed_out`).
 *
 * Pure: createIdentity({ fetch, storage, now, random, digest, apiBase })
 * so tests can run it in Node. background.js wires it to the browser.
 */
(function (root) {
  const STORE_KEY = 'identity';
  const API_PATH = '/api/ext/v1/';
  const CODE_PATH = '/extension/connect/code/';
  const DEFAULT_API_BASE = 'https://bonkverse.io';
  const RETRY_MS = 60 * 1000; // bonk.io or the site unreachable
  const OFF_RETRY_MS = 6 * 60 * 60 * 1000; // the site's extension sign-in is off (404)

  // A token bonk.io or the site refused: don't send the same one again.
  const REFUSED = new Set([
    'remember_token_rejected',
    'invalid_remember_token',
    'session_token_rejected',
    'invalid_session_token',
    'wrong_account',
    'protected_account',
    'rejected',
  ]);
  // Try again later: retry_after when the site gives one.
  const LATER = new Set(['paused', 'busy', 'rate_limited', 'unavailable']);

  function blank() {
    return {
      installId: null,
      current: null, // the last account a key was made for (not who's playing: see bonk)
      keys: {}, // account → { key, source, tokenHash, sessionHash, me, at }; kept while logged out
      bonk: null, // who's logged in on bonk.io now (null: logged out, a guest, or no bonk.io open)
      bonkTab: null, // the tab that said so
      signedOut: false,
      refusedTokenHash: null,
      noAlt: {}, // folded name → true: the main's key can't link it (alt/ refused)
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

    function remember_(s, data, source, tokenHash, sessionHash) {
      const { key, ...me } = data;
      s.keys[me.account] = { key, source, tokenHash: tokenHash || null, sessionHash: sessionHash || null, me, at: now() };
      s.current = me.account;
      s.error = null;
      s.retryAt = 0;
    }

    function waitFor(s, r) {
      s.error = r.error;
      s.retryAt = now() + (r.error === 'not_found' ? OFF_RETRY_MS : (r.retryAfter ? r.retryAfter * 1000 : RETRY_MS));
    }

    // bonk.io names are unique ignoring capitals.
    const fold = (name) => String(name || '').toLowerCase();

    /** This browser's key for a bonk.io account, if it was linked here. */
    function linkedFor(s, name) {
      if (!name) return null;
      return Object.values(s.keys).find((k) => fold(k.me.account) === fold(name)) || null;
    }

    /**
     * The key in use: the one for whoever is logged in on bonk.io now. None
     * while logged out or a guest, so nothing acts for an account that
     * isn't the one playing (owner, 2026-11-29); its link stays, inactive.
     */
    function active(s) {
      return linkedFor(s, s.bonk);
    }

    /**
     * What the popup and pages may see: never a key or a token.
     * bonkAccount: who's logged in on bonk.io (null: nobody). signedIn:
     * that account is linked to Bonkverse on this browser.
     */
    function publicState(s) {
      const entry = active(s);
      const me = entry ? entry.me : null;
      return {
        bonkAccount: s.bonk,
        signedIn: Boolean(entry),
        account: me ? me.account : s.bonk,
        linkedHere: Object.values(s.keys).map((k) => k.me.account),
        main: me ? me.main : null,
        group: me ? me.group : [],
        // "works" or "needs_password" (the site's one set of words); older
        // sites only say connected_for_wear.
        wear: me ? me.wear || (me.connected_for_wear ? 'works' : 'needs_password') : null,
        source: entry ? entry.source : null,
        signedOut: s.signedOut,
        error: s.error,
        // Link the account playing on bonk.io, which may not be the one
        // active on bonkverse.io (bonkverse: ?account=, its account menu).
        connectUrl: apiBase + '/extension/connect/' + (s.bonk ? `?account=${encodeURIComponent(s.bonk)}` : ''),
      };
    }

    /** No key for the account yet: session/ with the best token bonk.io gave. */
    async function signIn(s, { remember, rememberHash, session, sessionHash, typed }) {
      const hash = remember ? rememberHash : sessionHash;
      if (hash === s.refusedTokenHash) return;
      if (now() < s.retryAt && !(typed && s.error === 'not_found')) return;
      const body = remember ? { remember_token: remember } : { session_token: session };
      body.install_id = s.installId;
      if (typed) body.typed = true;
      const r = await call('POST', 'session/', { body });
      if (r.ok) {
        remember_(s, r.data, 'bonk_remember', rememberHash, sessionHash);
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
    }

    /** A key already: hand Bonkverse what's newer (the freshest wins). */
    async function sendNewer(s, entry, { remember, rememberHash, session, sessionHash }) {
      const body = {};
      if (session && sessionHash !== entry.sessionHash) body.session_token = session;
      if (remember && rememberHash !== entry.tokenHash) body.remember_token = remember;
      if (!Object.keys(body).length) return;
      if (now() < s.retryAt) return;
      const r = await call('POST', 'token/', { body, key: entry.key });
      if (r.ok) {
        const { kept, ...me } = r.data;
        entry.me = me;
      } else if (r.status === 401) {
        // Signed out in Settings, or unused for 90 days: sign in afresh.
        delete s.keys[entry.me.account];
        await signIn(s, { remember, rememberHash, session, sessionHash, typed: false });
        return;
      } else if (!REFUSED.has(r.error)) {
        waitFor(s, r);
        return; // try these again later
      }
      // Kept, or refused for good: don't send the same ones again.
      if (body.session_token) entry.sessionHash = sessionHash;
      if (body.remember_token) entry.tokenHash = rememberHash;
    }

    /** The linked main whose group has `name`, if any. */
    function mainFor(s, name) {
      return Object.values(s.keys).find(
        (k) => k.me.main && fold(k.me.main) === fold(k.me.account) && (k.me.group || []).some((n) => fold(n) === fold(name)),
      ) || null;
    }

    /** Alts follow a linked main: a key for `name` from its main's key. */
    async function followMain(s, name) {
      if (!name || s.signedOut || linkedFor(s, name) || s.noAlt[fold(name)]) return false;
      const main = mainFor(s, name);
      if (!main) return false;
      const r = await call('POST', 'alt/', { body: { account: name }, key: main.key });
      if (r.ok) {
        remember_(s, r.data, 'from_main', null, null);
        return true;
      }
      if (r.status === 401) delete s.keys[main.me.account];
      else if (['not_main', 'not_in_group', 'signed_out', 'invalid_install_id'].includes(r.error)) s.noAlt[fold(name)] = true;
      return false;
    }

    /**
     * Signed in on bonkverse.io in this browser? Ask with the site's cookie
     * (the only request that sends it) and redeem the code. The header tells
     * the site it's the extension (a web page can't send it cross-site).
     */
    async function codeFromSite(name) {
      let res;
      try {
        res = await fetch(apiBase + CODE_PATH, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Bonkverse-Extension': '1' },
          body: JSON.stringify({ account: name || '' }),
          credentials: 'include',
          cache: 'no-store',
        });
      } catch (_) {
        return null;
      }
      try {
        const json = await res.json();
        return json && json.ok && typeof json.code === 'string' ? json.code : null;
      } catch (_) {
        return null;
      }
    }

    async function redeem(s, code) {
      const r = await call('POST', 'connect/', { body: { code, install_id: s.installId } });
      if (!r.ok) return r;
      remember_(s, r.data, 'site_connect', null, null);
      // The player asked for this: the automatic sign-in may run again.
      s.signedOut = false;
      s.refusedTokenHash = null;
      s.noAlt = {};
      return r;
    }

    return {
      setApiBase(base) {
        apiBase = base || DEFAULT_API_BASE;
      },

      async state() {
        return publicState(await load());
      },

      /**
       * bonk.io gave this browser sign-in tokens: `remember` (remember-me,
       * when "Remember me" was ticked) and/or `session` (every login), for
       * the account `name` (the login's answer says whose).
       * `typed`: from a password the player just typed, which signs the
       * extension back in after a Sign out; bonk's automatic login doesn't.
       *
       * No key for that account: sign in (session/) with the remember-me
       * token if there is one, else the session token. A key: send what's
       * new to token/, so Bonkverse keeps the freshest for Wear.
       */
      onBonkTokens({ remember = null, session = null, name = null, typed = false } = {}) {
        return serial(async () => {
          const s = await load();
          remember = typeof remember === 'string' && remember ? remember : null;
          session = typeof session === 'string' && session ? session : null;
          if (!remember && !session) return publicState(s);
          if (s.signedOut && !typed) return publicState(s);
          const rememberHash = remember ? await digest(remember) : null;
          const sessionHash = session ? await digest(session) : null;
          // Without a name (a remember-me token found in bonk.io's storage)
          // the account isn't known until the site asks bonk.io: only a key
          // that token already made counts.
          const entry = name
            ? linkedFor(s, name)
            : (remember && Object.values(s.keys).find((k) => k.tokenHash === rememberHash)) || null;
          if (entry) {
            await sendNewer(s, entry, { remember, rememberHash, session, sessionHash });
          } else {
            await signIn(s, { remember, rememberHash, session, sessionHash, typed });
          }
          await save(s);
          return publicState(s);
        });
      },

      /** The older message: a remember-me token alone (identity-watcher.js). */
      onRememberToken(token, { typed = false } = {}) {
        return this.onBonkTokens({ remember: token, typed });
      },

      /**
       * The player asked to link the account playing on bonk.io (the popup's
       * or the sign-in card's button). Without opening anything: its main's
       * key, else bonkverse.io's own sign-in in this browser (a background
       * request). { ok: false, connectUrl } when neither works: the caller
       * opens the connect page.
       */
      link() {
        return serial(async () => {
          const s = await load();
          const name = s.bonk;
          let linked = Boolean(linkedFor(s, name)) || (await followMain(s, name));
          if (!linked) {
            const code = await codeFromSite(name);
            linked = Boolean(code) && (await redeem(s, code)).ok;
          }
          await save(s);
          const state = publicState(s);
          return linked ? { ok: true, state } : { ok: false, state, connectUrl: state.connectUrl };
        });
      },

      /** bonkverse.io's connect page handed over a code. */
      connect(code) {
        return serial(async () => {
          const s = await load();
          if (typeof code !== 'string' || !code) return { ok: false, error: 'invalid_code', state: publicState(s) };
          const r2 = await redeem(s, code);
          if (r2.ok) {
            await save(s);
            return { ok: true, state: publicState(s) };
          }
          return { ok: false, error: r2.error, state: publicState(s) };
        });
      },

      /**
       * The popup's "Unlink this browser": every key here ends, and nothing
       * links again by itself (a typed bonk.io login or Connect does).
       */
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

      /**
       * Who's logged in on bonk.io, from the game frame (core/remember-tap.js):
       * a name after a login, null after a logout, `loading` when a bonk.io
       * page starts (nobody until it logs in). The last tab to say wins;
       * a tab that loads or closes only clears what it said itself.
       */
      setBonkAccount(name, { tabId = null, loading = false } = {}) {
        return serial(async () => {
          const s = await load();
          const mine = s.bonkTab == null || s.bonkTab === tabId;
          if (typeof name === 'string' && name) {
            s.bonk = name.slice(0, 40);
            s.bonkTab = tabId;
            // An alt of a main linked here links by itself (owner, 2026-11-30).
            await followMain(s, s.bonk);
          } else if (mine || !loading) {
            s.bonk = null;
            s.bonkTab = null;
          } else {
            return publicState(s);
          }
          await save(s);
          return publicState(s);
        });
      },

      /** A bonk.io tab closed: if it was the one logged in, nobody is now. */
      tabClosed(tabId) {
        return serial(async () => {
          const s = await load();
          if (s.bonkTab == null || s.bonkTab !== tabId) return publicState(s);
          s.bonk = null;
          s.bonkTab = null;
          await save(s);
          return publicState(s);
        });
      },

      /** Ask the site again who the key in use is (the popup opening). */
      refresh() {
        return serial(async () => {
          const s = await load();
          const entry = active(s);
          if (!entry) return publicState(s);
          const r = await call('GET', 'me/', { key: entry.key });
          if (r.ok) {
            entry.me = r.data;
          } else if (r.status === 401) {
            // Signed out in Settings, or unused for 90 days.
            delete s.keys[entry.me.account];
          } else {
            return publicState(s);
          }
          await save(s);
          return publicState(s);
        });
      },

      /** Wear a Bonkverse skin on the account playing now (the site's Wear). */
      async wear(skinId, slot) {
        const s = await load();
        const entry = active(s);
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
