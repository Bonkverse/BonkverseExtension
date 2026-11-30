/**
 * Bonkverse — background/updates.js  (background only)
 *
 * Is there a newer Bonkverse extension? (owner, 2026-11-29). Asks the site
 * (GET /api/ext/v1/version/: the newest published version, set on the
 * site when a release is live in the stores) at most once a day, compares
 * it with this copy's version, and says whether to remind the player.
 *
 * Updating: Chrome can be asked to fetch the update now
 * (runtime.requestUpdateCheck, then a reload applies it). Firefox can't,
 * so the reminder links to the store page instead.
 *
 * Pure: createUpdates({ fetch, storage, now, current, browserName,
 * requestUpdateCheck?, reload?, apiBase }) so tests run it in Node.
 */
(function (root) {
  const STORE_KEY = 'updates';
  const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
  const RETRY_MS = 60 * 60 * 1000; // the site didn't answer: try again in an hour

  /** -1, 0 or 1 for dotted versions ("1.10.0" > "1.9.2"); non-numbers count as 0. */
  function compare(a, b) {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d < 0 ? -1 : 1;
    }
    return 0;
  }

  function createUpdates(deps) {
    const { fetch, storage, now = () => Date.now(), current, browserName, requestUpdateCheck, reload } = deps;
    let apiBase = deps.apiBase || 'https://bonkverse.io';

    async function load() {
      const got = await storage.get(STORE_KEY);
      return (got && got[STORE_KEY]) || { latest: null, chromeUrl: null, firefoxUrl: null, nextCheck: 0 };
    }

    function view(s) {
      const outdated = Boolean(s.latest) && compare(current, s.latest) < 0;
      return {
        current,
        latest: s.latest,
        outdated,
        canUpdateNow: outdated && typeof requestUpdateCheck === 'function',
        storeUrl: (browserName === 'firefox' ? s.firefoxUrl : s.chromeUrl) || null,
      };
    }

    async function check() {
      const s = await load();
      if (now() < s.nextCheck) return s;
      try {
        const res = await fetch(apiBase + '/api/ext/v1/version/', { credentials: 'omit', headers: { Accept: 'application/json' } });
        const json = await res.json();
        if (!json || !json.ok) throw new Error('no answer');
        const d = json.data || {};
        Object.assign(s, {
          latest: typeof d.latest === 'string' ? d.latest : null,
          chromeUrl: typeof d.chrome_url === 'string' ? d.chrome_url : null,
          firefoxUrl: typeof d.firefox_url === 'string' ? d.firefox_url : null,
          nextCheck: now() + CHECK_EVERY_MS,
        });
      } catch (_) {
        s.nextCheck = now() + RETRY_MS;
      }
      await storage.set({ [STORE_KEY]: s });
      return s;
    }

    return {
      setApiBase(base) {
        apiBase = base || apiBase;
      },

      /** Checks with the site when due, then answers. */
      async state() {
        return view(await check());
      },

      /** Chrome: fetch and apply the update now. Otherwise, the store page to open. */
      async updateNow() {
        const v = view(await load());
        if (!v.outdated) return { ok: false, reason: 'up_to_date' };
        if (typeof requestUpdateCheck === 'function') {
          let status;
          try {
            const r = await requestUpdateCheck();
            status = Array.isArray(r) ? r[0] : r && r.status ? r.status : r;
          } catch (_) {
            status = 'error';
          }
          if (status === 'update_available') {
            // The update is downloaded; reloading the extension installs it.
            setTimeout(() => reload && reload(), 500);
            return { ok: true };
          }
          return { ok: false, reason: status || 'no_update', storeUrl: v.storeUrl };
        }
        return { ok: false, reason: 'store', storeUrl: v.storeUrl };
      },
    };
  }

  const api = { createUpdates, compare, STORE_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BonkverseUpdates = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
