/**
 * Bonkverse — Kill Tracker history (RFC-0007 5.8)
 *
 * Finished games are saved in the extension's storage (last 100), so the
 * History tab survives reloads. A saved game is a plain snapshot with names
 * already filled in: the tracker that made it (and its player list) is gone
 * after a reload, so nothing in a snapshot may need it.
 *
 * Storage goes through core/storage-bridge.js (page scripts can't use
 * chrome.storage themselves); see bonkverse.store in core/bonkverse-core.js.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BonkverseKillTrackerHistory = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const STORAGE_KEY = 'killTracker.history';
  const MAX_GAMES = 100;
  const VERSION = 1;

  /** A game is done when it has a winner or was abandoned. */
  function isFinished(g) {
    return !!g && (g.winnerId != null || !!g.abandoned);
  }

  /**
   * A round's state: 'won', 'draw' (ended, nobody scored), 'live' (still being
   * played) or 'unfinished' (the game ended or moved on before it did).
   */
  function roundState(r, g, isCurrentGame) {
    if (r.endStep != null) return r.winnerName ? 'won' : 'draw';
    const isLastRound = g.rounds[g.rounds.length - 1] === r;
    return isLastRound && isCurrentGame && !g.abandoned && g.winnerId == null ? 'live' : 'unfinished';
  }

  /**
   * Plain, name-resolved copy of a tracker game. `kt` is the live tracker
   * (for score names); `isCurrentGame` says whether it's still being played.
   */
  function snapshotGame(g, kt, isCurrentGame = false) {
    const scoreName = (id) => (kt && kt.getScoreName ? kt.getScoreName(Number(id)) : String(id));
    return {
      v: VERSION,
      id: g.id || null,
      startedAt: g.startedAt || null,
      endedAt: g.endedAt || null,
      mode: g.mode ? { mode: g.mode.mode, builtIn: !!g.mode.builtIn } : null,
      joinedMidGame: !!g.joinedMidGame,
      winnerName: g.winnerName || null,
      abandoned: !!g.abandoned && g.winnerId == null,
      live: isCurrentGame && !isFinished(g),
      isTeamMode: !!g.isTeamMode,
      winnerTeamPlayers: (g.winnerTeamPlayers || []).map((p) => ({ name: p.name })),
      finalScores: Object.entries(g.finalScores || {}).map(([id, score]) => ({ name: scoreName(id), score })),
      rounds: (g.rounds || []).map((r) => ({
        roundNumber: r.roundNumber,
        state: roundState(r, g, isCurrentGame),
        winnerName: r.winnerName || null,
        isTeamMode: !!r.isTeamMode,
        winnerTeamPlayers: (r.winnerTeamPlayers || []).map((p) => ({ name: p.name })),
        kills: (r.kills || []).map((k) => ({
          killerName: k.killer != null ? k.killerName : null,
          victimName: k.victimName,
          assisterNames: (k.assisterNames || []).slice(),
          deflectorNames: (k.deflectorNames || []).slice(),
          cause: k.cause || null,
        })),
        blocks: (r.blocks || []).map((b) => ({
          blockerName: b.blockerName,
          shooterName: b.shooterName,
          targetName: b.targetName,
        })),
        feats: (r.feats || []).map((f) => ({
          key: f.key,
          name: f.name,
          step: f.step,
          playerName: f.playerName,
          otherName: f.otherName ?? null,
          parts: f.parts ? f.parts.slice() : null,
          value: f.value ?? null,
          distance: f.distance ?? null,
          spin: f.spin ?? null,
          bounces: f.bounces ?? null,
          pads: f.pads ?? null,
          record: !!f.record,
        })),
      })),
    };
  }

  /** Add finished games to the saved list: no duplicates, newest last, capped. */
  function mergeHistory(saved, games, max = MAX_GAMES) {
    const list = Array.isArray(saved) ? saved.filter((g) => g && g.v === VERSION && g.id) : [];
    const ids = new Set(list.map((g) => g.id));
    for (const g of games) {
      if (!g || !g.id || ids.has(g.id)) continue;
      list.push(g);
      ids.add(g.id);
    }
    list.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
    return list.length > max ? list.slice(list.length - max) : list;
  }

  function countRound(r) {
    let kills = 0, assists = 0;
    for (const k of r.kills) {
      if (!k.killerName) continue;
      kills++;
      assists += (k.assisterNames || []).length;
    }
    const feats = (r.feats || []).filter((f) => !f.record && !(f.parts == null && partOfCombo(r, f))).length;
    return { kills, assists, blocks: (r.blocks || []).length, feats };
  }

  function totalKills(g) {
    return g.rounds.reduce((s, r) => s + countRound(r).kills, 0);
  }

  function totalAssists(g) {
    return g.rounds.reduce((s, r) => s + countRound(r).assists, 0);
  }

  // A trick-kill part that a combo on the same kill already counts.
  function partOfCombo(r, f) {
    return (r.feats || []).some((c) => c.key === 'trick_combo' && c.step === f.step && c.playerName === f.playerName && (c.parts || []).includes(f.key));
  }

  /** Feats to show for a round: combos replace their parts; records apart. */
  function roundFeats(r) {
    const all = r.feats || [];
    return {
      moments: all.filter((f) => !f.record && !(f.key !== 'trick_combo' && partOfCombo(r, f))),
      records: all.filter((f) => f.record),
    };
  }

  function totalFeats(g) {
    return g.rounds.reduce((s, r) => s + countRound(r).feats, 0);
  }

  function totalBlocks(g) {
    return g.rounds.reduce((s, r) => s + countRound(r).blocks, 0);
  }

  /** Kills, deaths and assists per player in a saved game, best first. */
  function playerStats(g) {
    const by = new Map();
    const row = (name) => {
      if (!by.has(name)) by.set(name, { name, kills: 0, deaths: 0, assists: 0, blocks: 0, feats: 0 });
      return by.get(name);
    };
    for (const r of g.rounds) {
      for (const k of r.kills) {
        if (k.victimName) row(k.victimName).deaths++;
        if (!k.killerName) continue;
        row(k.killerName).kills++;
        for (const a of k.assisterNames || []) row(a).assists++;
      }
      for (const b of r.blocks || []) if (b.blockerName) row(b.blockerName).blocks++;
      for (const f of roundFeats(r).moments) if (f.playerName) row(f.playerName).feats++;
    }
    return [...by.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists || a.name.localeCompare(b.name));
  }

  return {
    STORAGE_KEY, MAX_GAMES, VERSION,
    isFinished, roundState, snapshotGame, mergeHistory,
    countRound, totalKills, totalAssists, totalBlocks, totalFeats, roundFeats, playerStats,
  };
});
