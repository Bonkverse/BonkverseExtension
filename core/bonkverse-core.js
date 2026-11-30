/**
 * Bonkverse — bonkverse-core.js
 *
 * The central namespace. Loaded first (MAIN world, document_start) in both
 * bonk.io contexts:
 *
 *   main page   bonk.io/                         mods and their UI live here
 *   game frame  bonk.io/gameframe-release.html   bonk's game (alpha2s.js) runs here
 *
 * Each context gets its own window.bonkverse. Game events are emitted in the
 * game frame; the bridge below forwards them to the main page with
 * postMessage, so a mod on the main page can simply call bonkverse.on('kill').
 *
 * Events emitted by game-hooks.js:
 *
 * Game events come from CONFIRMED steps only (core/confirmed-steps.js,
 * core/game-detector.js), so each one happens exactly once:
 *
 *   kill              { step, victim, victimName, killer, killerName,
 *                       assisters, assisterNames, via, deathType, cause }
 *   death             { step, victim, victimName, killer: null, ... }
 *   killFeedEvent     { icon, msg, color, raw }
 *   killTrackerReset  {}
 *
 *   roundStart        { round, step, scores, mode: { mode, builtIn, reason } }
 *   roundEnd          { round, step, winnerId, winnerName, scores }
 *   matchEnd          { winnerId, winnerName, scores, gameNumber }
 *
 *   gameStart         { step, joinedMidGame, mode }   (go()/goInProgress())
 *   joinedMidGame     { step }
 *   gameSessionEnd    { gameNumber }   (left the game)
 *   confirmedStep     { step, inputs, state, settings }   (game frame only)
 *   lateCorrection    { step, confirmed }   (a late input changed a confirmed step)
 *
 *   lobbySettingsUpdate  { settings }
 *   networkEngineCreated { engine }        (game frame only; not cloneable)
 *   hooksStatus          { status, found, missing, reason }   (sticky, see below)
 *   modLoaded            { name }
 */

(function () {
  if (window.bonkverse && window.bonkverse.__core) return;

  const BRIDGE_CHANNEL = 'bonkverse:v1';

  // Events whose latest payload is remembered, so a listener that subscribes
  // late (e.g. a mod that starts after the game frame reported its hooks)
  // still gets called once with the last value.
  const STICKY_EVENTS = new Set(['hooksStatus']);

  // The extension version is written onto <html data-bonkverse-version> by
  // core/version.js (an isolated-world content script, the only kind that can
  // read the manifest). Read it lazily: the two scripts start at about the
  // same time and their order isn't guaranteed.
  function readVersion() {
    return document.documentElement?.dataset?.bonkverseVersion || 'dev';
  }

  function detectRole() {
    if (window.top === window) return 'main';
    if (location.pathname.includes('gameframe')) return 'game';
    return 'other';
  }

  const bonkverse = {
    __core: true,
    get version() {
      return readVersion();
    },
    role: detectRole(),
    mods: [],
    _events: {},
    _sticky: {},
    _unclonable: new Set(),

    // ── Event bus ────────────────────────────────────────────────────────
    on(eventName, callback) {
      if (!this._events[eventName]) this._events[eventName] = [];
      this._events[eventName].push(callback);
      if (STICKY_EVENTS.has(eventName) && eventName in this._sticky) {
        try {
          callback(this._sticky[eventName]);
        } catch (err) {
          console.error(`[Bonkverse] Listener error in "${eventName}"`, err);
        }
      }
    },

    off(eventName, callback) {
      if (!this._events[eventName]) return;
      this._events[eventName] = this._events[eventName].filter((cb) => cb !== callback);
    },

    /** Last payload of a sticky event, or undefined. */
    last(eventName) {
      return this._sticky[eventName];
    },

    emit(eventName, payload, _fromBridge) {
      if (STICKY_EVENTS.has(eventName)) this._sticky[eventName] = payload;

      const listeners = this._events[eventName];
      if (listeners) {
        for (const listener of listeners.slice()) {
          try {
            listener(payload);
          } catch (err) {
            console.error(`[Bonkverse] Listener error in "${eventName}"`, err);
          }
        }
      }

      if (!_fromBridge && this.role === 'game') this._forward(eventName, payload);
    },

    // ── Bridge: game frame → main page ───────────────────────────────────
    _forward(eventName, payload) {
      if (this._unclonable.has(eventName)) return;
      try {
        window.top.postMessage({ channel: BRIDGE_CHANNEL, event: eventName, payload }, location.origin);
      } catch (err) {
        // DataCloneError: payload holds game objects (functions, class
        // instances). Those events stay inside the game frame.
        this._unclonable.add(eventName);
      }
    },

    _listenToGameFrame() {
      window.addEventListener('message', (e) => {
        if (e.origin !== location.origin) return;
        const data = e.data;
        if (!data || data.channel !== BRIDGE_CHANNEL || typeof data.event !== 'string') return;
        const frame = this.getGameframeWindow();
        if (!frame || e.source !== frame) return;
        this.emit(data.event, data.payload, true);
      });
    },

    // ── Mod registry ─────────────────────────────────────────────────────
    registerMod(mod) {
      this.mods.push(mod);
    },

    // ── Gameframe helpers ─────────────────────────────────────────────────
    // bonk.io runs the actual game inside an iframe (#maingameframe).

    getGameframeWindow() {
      try {
        const iframe = document.getElementById('maingameframe');
        return iframe?.contentWindow || null;
      } catch (_) {
        return null;
      }
    },

    // ── Storage (main page) ───────────────────────────────────────────────
    // Asks core/storage-bridge.js (isolated world), which holds the
    // extension storage. Only keys that bridge allows; resolves undefined /
    // false if the bridge isn't there (tests, or a page without it).
    store: {
      _pending: new Map(),
      _listening: false,
      _request(op, key, value) {
        const self = this;
        if (!self._listening) {
          self._listening = true;
          window.addEventListener('message', (e) => {
            if (e.origin !== location.origin) return;
            const d = e.data;
            if (!d || d.channel !== 'bonkverse:storage-reply') return;
            const done = self._pending.get(d.id);
            if (!done) return;
            self._pending.delete(d.id);
            done(d);
          });
        }
        return new Promise((resolve) => {
          const id = 'bv' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
          const timer = setTimeout(() => {
            self._pending.delete(id);
            resolve({ ok: false, error: 'timeout' });
          }, 3000);
          self._pending.set(id, (d) => {
            clearTimeout(timer);
            resolve(d);
          });
          window.postMessage({ channel: 'bonkverse:storage', id, op, key, value }, location.origin);
        });
      },
      async get(key) {
        const r = await this._request('get', key);
        return r.ok ? r.value : undefined;
      },
      async set(key, value) {
        return (await this._request('set', key, value)).ok;
      },
      async remove(key) {
        return (await this._request('remove', key)).ok;
      },
    },

    // ── Who the extension is signed in as (main page) ──────────────────────
    // Asks core/identity-watcher.js (isolated world), which asks the
    // background. Never a key: { signedIn, account, main, group, wear,
    // source, signedOut, error, connectUrl }, or null when the extension
    // can't say (tests, a reloaded extension). link() asks it to link the
    // account playing: without a tab if it can, else it opens the connect
    // page itself.
    identity: {
      _pending: new Map(),
      _watchers: new Set(),
      _listening: false,
      _listen() {
        const self = this;
        if (self._listening) return;
        self._listening = true;
        window.addEventListener('message', (e) => {
          if (e.origin !== location.origin) return;
          const d = e.data;
          if (d && d.channel === 'bonkverse:identity-changed') {
            for (const fn of self._watchers) {
              try {
                fn(d.value);
              } catch (err) {
                console.error('[Bonkverse] identity watcher:', err);
              }
            }
            return;
          }
          if (!d || d.channel !== 'bonkverse:identity-reply') return;
          const done = self._pending.get(d.id);
          if (!done) return;
          self._pending.delete(d.id);
          done(d.ok ? d.value : null);
        });
      },
      /** Called with the new state when the extension signs in or out. Returns an unsubscribe. */
      onChange(fn) {
        this._listen();
        this._watchers.add(fn);
        return () => this._watchers.delete(fn);
      },
      get() {
        return this._ask('get');
      },
      /** { ok, opened, state }: linked here, or the connect page opened. */
      link() {
        return this._ask('link', 20000);
      },
      /** Asks core/identity-watcher.js; `op` is one it allows ('get', 'link', 'updates', 'updateNow'). */
      _ask(op, wait = 3000) {
        const self = this;
        self._listen();
        return new Promise((resolve) => {
          const id = 'bvi' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
          const timer = setTimeout(() => {
            self._pending.delete(id);
            resolve(null);
          }, wait);
          self._pending.set(id, (value) => {
            clearTimeout(timer);
            resolve(value);
          });
          window.postMessage({ channel: 'bonkverse:identity', id, op }, location.origin);
        });
      },
    },

    // ── Is there a newer extension? (main page) ────────────────────────────
    // { current, latest, outdated, canUpdateNow, storeUrl } from the
    // background (background/updates.js), or null. updateNow() asks the
    // browser to update (Chrome); { ok: false, storeUrl } when it can't.
    updates: {
      get() {
        return bonkverse.identity._ask('updates');
      },
      updateNow() {
        return bonkverse.identity._ask('updateNow');
      },
    },

    getKillTracker() {
      // Tracker lives on window.top so it's accessible from both contexts.
      return window.top.bonkKillTracker || null;
    },

    // Convenience: get the current live scores array (indexed by slot).
    getScores() {
      return this.getKillTracker()?.scores || [];
    },

    // Convenience: current round number (increments on roundStart).
    getRound() {
      return this.getKillTracker()?.roundNumber || 0;
    },
  };

  if (bonkverse.role === 'main') bonkverse._listenToGameFrame();

  // Keep anything an earlier script stored on window.bonkverse (e.g. mod
  // state), without letting it replace the core's own methods.
  const earlier = window.bonkverse || {};
  for (const key of Object.keys(earlier)) {
    if (!(key in bonkverse)) bonkverse[key] = earlier[key];
  }
  window.bonkverse = bonkverse;
  console.log(`[Bonkverse] Core ready (${bonkverse.role}).`);
})();
