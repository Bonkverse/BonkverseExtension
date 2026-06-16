/**
 * Bonkverse — bonkverse-core.js
 *
 * The central namespace. Loaded first on every bonk.io page.
 * Provides: event bus, mod registry, gameframe access helpers.
 *
 * Events emitted by game-hooks.js that mods can subscribe to:
 *
 *   kill              { victim, victimName, killer, killerName, deathType, cause }
 *   selfKill          { victim, victimName, ... }
 *   death             { victim, victimName, ... }
 *   killFeedEvent     { icon, msg, color, raw }
 *   killTrackerReset  {}
 *
 *   roundStart        { round, scores }
 *   roundEnd          { round, winnerId, winnerName, scores }
 *   matchEnd          { winnerId, winnerName, scores }
 *
 *   gameStart         {}   (go() was called — full reset)
 *   joinedMidGame     {}   (goInProgress() was called)
 *
 *   lobbySettingsUpdate  { settings }
 *   networkEngineCreated { engine }
 *   modLoaded            { name }
 */

(function () {
  if (window.bonkverse) return;

  const currentScript = document.currentScript;
  const version = currentScript
    ? new URL(currentScript.src).searchParams.get('v') || 'dev'
    : 'dev';

  const bonkverse = {
    version,
    mods: [],
    _events: {},

    // ── Event bus ────────────────────────────────────────────────────────
    on(eventName, callback) {
      if (!this._events[eventName]) this._events[eventName] = [];
      this._events[eventName].push(callback);
    },

    off(eventName, callback) {
      if (!this._events[eventName]) return;
      this._events[eventName] = this._events[eventName].filter((cb) => cb !== callback);
    },

    emit(eventName, payload) {
      const listeners = this._events[eventName];
      if (!listeners) return;
      for (const listener of listeners) {
        try {
          listener(payload);
        } catch (err) {
          console.error(`[Bonkverse] Listener error in "${eventName}"`, err);
        }
      }
    },

    // ── Mod registry ─────────────────────────────────────────────────────
    registerMod(mod) {
      this.mods.push(mod);
    },

    // ── Gameframe helpers ─────────────────────────────────────────────────
    // bonk.io runs the actual game inside an iframe (#maingameframe).
    // These helpers let main-page code safely reach into it.

    getGameframeWindow() {
      try {
        const iframe = document.getElementById('maingameframe');
        return iframe?.contentWindow || null;
      } catch (_) {
        return null;
      }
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

  window.bonkverse = bonkverse;
  console.log(`[Bonkverse] Core v${version} ready.`);
})();