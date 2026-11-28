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
          cause: k.cause || null,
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

  function totalKills(g) {
    return g.rounds.reduce((s, r) => s + r.kills.filter((k) => k.killerName).length, 0);
  }

  return { STORAGE_KEY, MAX_GAMES, VERSION, isFinished, roundState, snapshotGame, mergeHistory, totalKills };
});
