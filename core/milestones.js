/**
 * Bonkverse — milestones.js  (RFC-0007 5.13: lobby milestones)
 *
 * Counts that build up over a lobby (owner, 2026-11-28: kill streaks,
 * lobby totals, feat counts) and fire once when a player reaches a level:
 *
 *   - Kill streak: kills without dying, across rounds and games.
 *     5 Killing spree, 10 Rampage, 15 Unstoppable, 20 Godlike, then every 5.
 *   - Lobby totals: kills, feats and blocks in this lobby (10, 25, 50, 100…).
 *   - Feat counts: one kind of feat (5, 10, 25, 50…), like "5 long-range kills".
 *
 * A lobby is one room: it starts when bonk makes a new NetworkEngine (joining
 * or creating a room) and lasts across games in that room. Players are keyed
 * by name, since bonk reuses slot ids when people leave and join.
 *
 * Driven by the Kill Tracker (core/game-hooks.js) from the live pass, so a
 * milestone shows the moment it happens. If a rollback takes a kill back the
 * count goes down again, but a milestone that already showed isn't retracted.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.milestones = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const DEFAULT_MILESTONE_RULES = {
    version: 1,
    streak: 5,                               // every 5 kills without dying
    lobbyKills: [10, 25, 50, 100, 250, 500, 1000],
    lobbyFeats: [10, 25, 50, 100, 250],
    lobbyBlocks: [10, 25, 50, 100, 250],
    featCount: [5, 10, 25, 50, 100],
  };

  const STREAK_NAMES = { 5: 'Killing spree', 10: 'Rampage', 15: 'Unstoppable', 20: 'Godlike' };

  // "5 long-range kills"
  const FEAT_PLURALS = {
    multi_kill: 'multi-kills',
    kill_360: '360 kills',
    pad_shot: 'pad shots',
    pad_boost: 'pad boost kills',
    long_range: 'long-range kills',
    fast_arrow: 'fast-arrow kills',
    fast_target: 'fast-target kills',
    from_grave: 'kills from the grave',
    trick_combo: 'trick combos',
    playmaker: 'playmaker rounds',
    clutch: 'clutches',
    flawless: 'flawless wins',
  };

  function createMilestones(opts = {}) {
    const rules = { ...DEFAULT_MILESTONE_RULES, ...(opts.rules || {}) };
    let players = new Map(); // name → { streak, kills, feats, blocks, byFeat: {key: n}, reached: Set }

    function reset() {
      players = new Map();
    }

    function p(name) {
      if (!players.has(name)) players.set(name, { streak: 0, best: 0, kills: 0, feats: 0, blocks: 0, byFeat: {}, reached: new Set() });
      return players.get(name);
    }

    function event(out, player, key, name, value, unit, tier, extra = {}) {
      const s = p(player);
      const id = key + ':' + (extra.feat || '') + ':' + value;
      if (s.reached.has(id)) return;
      s.reached.add(id);
      out.push({ type: 'milestone', milestone: true, key, name, player, value, tier, stat: { value, unit }, ...extra });
    }

    function levels(out, player, key, count, list, nameOf, unit, rareFrom, extra) {
      if (list.includes(count)) event(out, player, key, nameOf(count), count, unit, count >= rareFrom ? 'rare' : 'common', extra);
    }

    /** A kill (killer may be null: a death nobody is credited with). */
    function kill(killer, victim) {
      const out = [];
      if (victim != null) p(victim).streak = 0;
      if (killer == null) return out;
      const s = p(killer);
      s.kills++;
      s.streak++;
      s.best = Math.max(s.best, s.streak);
      if (s.streak % rules.streak === 0) {
        // A streak can be reached again after dying, so it isn't de-duplicated
        // by value alone.
        const name = STREAK_NAMES[s.streak] || `${s.streak}-kill streak`;
        out.push({ type: 'milestone', milestone: true, key: 'streak', name, player: killer, value: s.streak, tier: s.streak >= 10 ? 'rare' : 'common', stat: { value: s.streak, unit: 'in a row' } });
      }
      levels(out, killer, 'lobby_kills', s.kills, rules.lobbyKills, (n) => `${n} kills this lobby`, 'kills', 25);
      return out;
    }

    function unkill(killer) {
      if (killer == null) return;
      const s = p(killer);
      s.kills = Math.max(0, s.kills - 1);
      s.streak = Math.max(0, s.streak - 1);
    }

    /**
     * New feats for one player at one moment: `keys` are every feat key
     * (combo parts included, records not), `moments` how many feats the
     * player sees (a combo counts once, not with its parts).
     */
    function feats(player, keys, moments) {
      const out = [];
      const s = p(player);
      for (const key of keys) {
        s.byFeat[key] = (s.byFeat[key] || 0) + 1;
        const plural = FEAT_PLURALS[key];
        if (plural) levels(out, player, 'feat_count', s.byFeat[key], rules.featCount, (n) => `${n} ${plural}`, plural, 10, { feat: key });
      }
      for (let i = 0; i < moments; i++) {
        s.feats++;
        levels(out, player, 'lobby_feats', s.feats, rules.lobbyFeats, (n) => `${n} feats this lobby`, 'feats', 25);
      }
      return out;
    }

    function block(player) {
      const out = [];
      const s = p(player);
      s.blocks++;
      levels(out, player, 'lobby_blocks', s.blocks, rules.lobbyBlocks, (n) => `${n} blocks this lobby`, 'blocks', 25);
      return out;
    }

    function unblock(player) {
      const s = p(player);
      s.blocks = Math.max(0, s.blocks - 1);
    }

    /** Lobby totals per player, for the summary. */
    function stats() {
      return [...players].map(([name, s]) => ({ name, kills: s.kills, feats: s.feats, blocks: s.blocks, streak: s.streak, bestStreak: s.best }));
    }

    return { reset, kill, unkill, feats, block, unblock, stats, rules };
  }

  return { createMilestones, DEFAULT_MILESTONE_RULES, STREAK_NAMES, FEAT_PLURALS };
});
