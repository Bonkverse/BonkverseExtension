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
      meName: g.meName || null,
      meTeam: g.meTeam ?? null,
      participants: Object.keys(g.participants || {}),
      // Two players, no teams: tagged for 1v1 stats (and rankings later).
      oneVsOne: !g.isTeamMode && Object.keys(g.participants || {}).length === 2,
      winnerTeamPlayers: (g.winnerTeamPlayers || []).map((p) => ({ name: p.name })),
      finalScores: Object.entries(g.finalScores || {}).map(([id, score]) => ({ name: scoreName(id), score })),
      rounds: (g.rounds || []).map((r) => ({
        roundNumber: r.roundNumber,
        startStep: r.startStep ?? null,
        shots: Object.entries(r.shots || {}).map(([id, v]) => ({ name: (r.shotNames || {})[id] ?? String(id), fired: v.fired, hits: v.hits, blocked: v.blocked })),
        endStep: r.endStep ?? null,
        state: roundState(r, g, isCurrentGame),
        winnerName: r.winnerName || null,
        isTeamMode: !!r.isTeamMode,
        winnerTeamPlayers: (r.winnerTeamPlayers || []).map((p) => ({ name: p.name })),
        kills: (r.kills || []).map((k) => ({
          step: k.step ?? null,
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
          pads: f.pads ?? null,
          arrowSpeed: f.arrowSpeed ?? null,
          targetSpeed: f.targetSpeed ?? null,
          tier: f.tier || null,
          stat: f.stat || null,
          milestone: !!f.milestone,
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
    const feats = (r.feats || []).filter((f) => !f.record && !f.milestone && !(f.parts == null && partOfCombo(r, f))).length;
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

  /** Feats to show for a round: combos replace their parts; records and milestones apart. */
  function roundFeats(r) {
    const all = r.feats || [];
    return {
      moments: all.filter((f) => !f.record && !f.milestone && !(f.key !== 'trick_combo' && partOfCombo(r, f))),
      records: all.filter((f) => f.record),
      milestones: all.filter((f) => f.milestone),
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
      if (!by.has(name)) by.set(name, { name, kills: 0, deaths: 0, assists: 0, blocks: 0, feats: 0, fired: 0, hits: 0, shotsBlocked: 0 });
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
      for (const sh of r.shots || []) {
        const p = row(sh.name);
        p.fired += sh.fired; p.hits += sh.hits; p.shotsBlocked += sh.blocked;
      }
    }
    for (const p of by.values()) p.accuracy = accuracy(p.fired, p.hits, p.shotsBlocked);
    return [...by.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists || a.name.localeCompare(b.name));
  }

  /**
   * Per-player stats for a match summary, over the chosen rounds (all when
   * `roundIdx` is null): kills, deaths, assists, blocks, feats, best streak
   * (kills in a row without dying, within these rounds), K/D. Best first.
   */
  function matchStats(g, roundIdx = null) {
    const rounds = roundIdx == null ? g.rounds : [g.rounds[roundIdx]].filter(Boolean);
    const by = new Map();
    const row = (name) => {
      if (!by.has(name)) by.set(name, { name, kills: 0, deaths: 0, assists: 0, blocks: 0, feats: 0, fired: 0, hits: 0, shotsBlocked: 0, streak: 0, bestStreak: 0, me: name === g.meName });
      return by.get(name);
    };
    for (const r of rounds) {
      for (const k of r.kills) {
        if (k.victimName) { const v = row(k.victimName); v.deaths++; v.streak = 0; }
        if (!k.killerName) continue;
        const kr = row(k.killerName);
        kr.kills++;
        kr.streak++;
        kr.bestStreak = Math.max(kr.bestStreak, kr.streak);
        for (const a of k.assisterNames || []) row(a).assists++;
      }
      for (const b of r.blocks || []) if (b.blockerName) row(b.blockerName).blocks++;
      for (const f of roundFeats(r).moments) if (f.playerName) row(f.playerName).feats++;
      for (const sh of r.shots || []) {
        const p = row(sh.name);
        p.fired += sh.fired; p.hits += sh.hits; p.shotsBlocked += sh.blocked;
      }
    }
    if (g.meName) row(g.meName);
    const list = [...by.values()].map(({ streak, ...p }) => ({ ...p, kd: p.deaths ? p.kills / p.deaths : p.kills, accuracy: accuracy(p.fired, p.hits, p.shotsBlocked) }));
    return list.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists || a.name.localeCompare(b.name));
  }

  /** Hits ÷ shots not stopped by another arrow; null with no such shots. */
  function accuracy(fired, hits, blocked) {
    const aimed = (fired || 0) - (blocked || 0);
    return aimed > 0 ? (hits || 0) / aimed : null;
  }

  /** "62%" or "—". */
  function pct(a) {
    return a == null ? '—' : `${Math.round(a * 100)}%`;
  }

  /**
   * Did `name` win game `g`? true / false, or null when it can't tell (no
   * winner, or they weren't in it). Teams: on the winning team's list.
   */
  function resultFor(g, name) {
    if (!g.winnerName || !name) return null;
    const played = (g.participants || []).includes(name) || g.meName === name;
    if (!played) return null;
    if (g.winnerName === name) return true;
    if ((g.winnerTeamPlayers || []).some((p) => p.name === name)) return true;
    return false;
  }

  /**
   * Career numbers for one player over many saved games. `filter`:
   * { oneVsOne: bool, mode: 'ard' | ... }. Games without that player are
   * skipped. Returns totals plus the games used, newest first.
   */
  function careerStats(games, name, filter = {}) {
    const used = [];
    const t = { games: 0, wins: 0, losses: 0, kills: 0, deaths: 0, assists: 0, blocks: 0, feats: 0, fired: 0, hits: 0, shotsBlocked: 0, bestStreak: 0 };
    for (const g of games) {
      if (!g || !g.rounds) continue;
      if (filter.oneVsOne && !g.oneVsOne) continue;
      if (filter.mode && g.mode?.mode !== filter.mode) continue;
      const me = matchStats(g).find((p) => p.name === name);
      const result = resultFor(g, name);
      if (!me && result == null) continue;
      t.games++;
      if (result === true) t.wins++;
      else if (result === false) t.losses++;
      if (me) {
        for (const k of ['kills', 'deaths', 'assists', 'blocks', 'feats', 'fired', 'hits', 'shotsBlocked']) t[k] += me[k];
        t.bestStreak = Math.max(t.bestStreak, me.bestStreak);
      }
      used.push({ g, me: me || null, result });
    }
    t.kd = t.deaths ? t.kills / t.deaths : t.kills;
    t.accuracy = accuracy(t.fired, t.hits, t.shotsBlocked);
    t.winRate = t.wins + t.losses ? t.wins / (t.wins + t.losses) : null;
    used.sort((a, b) => (b.g.startedAt || 0) - (a.g.startedAt || 0));
    return { totals: t, games: used };
  }

  /** Every name that played as "you" in these games, most games first. */
  function myNames(games) {
    const n = new Map();
    for (const g of games) if (g?.meName) n.set(g.meName, (n.get(g.meName) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }

  /** Kills and deaths per round for one player: [{ round, kills, deaths }]. */
  function perRound(g, name) {
    return g.rounds.map((r, i) => {
      let kills = 0, deaths = 0;
      for (const k of r.kills) {
        if (k.killerName === name) kills++;
        if (k.victimName === name) deaths++;
      }
      return { round: r.roundNumber || i + 1, kills, deaths };
    });
  }

  /**
   * Running kill counts over time for a line chart. x is seconds since the
   * first round started (30 steps a second); games saved before kills had
   * steps use the kill's order instead. Returns { series: [{ name, points:
   * [{x, y}] }], rounds: [{ x, label }], maxX, seconds }.
   */
  function killTimeline(g, roundIdx = null, names = null) {
    const rounds = roundIdx == null ? g.rounds : [g.rounds[roundIdx]].filter(Boolean);
    const kills = [];
    rounds.forEach((r) => r.kills.forEach((k) => { if (k.killerName) kills.push({ k, r }); }));
    const seconds = kills.length > 0 && kills.every(({ k }) => k.step != null) && rounds[0]?.startStep != null;
    const t0 = seconds ? rounds[0].startStep : 0;
    const xOf = (step, i) => (seconds ? Math.max(0, (step - t0) / 30) : i + 1);
    const want = names || [...new Set(kills.map(({ k }) => k.killerName))];
    const series = want.map((name) => ({ name, points: [{ x: 0, y: 0 }] }));
    const byName = new Map(series.map((s) => [s.name, s]));
    kills.forEach(({ k }, i) => {
      const s = byName.get(k.killerName);
      if (s) s.points.push({ x: xOf(k.step, i), y: s.points[s.points.length - 1].y + 1 });
    });
    const lastRound = rounds[rounds.length - 1];
    let maxX = kills.length ? xOf(kills[kills.length - 1].k.step, kills.length - 1) : 1;
    if (seconds && lastRound?.endStep != null) maxX = Math.max(maxX, (lastRound.endStep - t0) / 30);
    for (const s of series) s.points.push({ x: maxX, y: s.points[s.points.length - 1].y });
    const marks = seconds ? rounds.map((r, i) => ({ x: (r.startStep - t0) / 30, label: `R${r.roundNumber || i + 1}` })).filter((m) => m.x >= 0) : [];
    return { series, rounds: marks, maxX: maxX || 1, seconds };
  }

  return {
    STORAGE_KEY, MAX_GAMES, VERSION, matchStats, perRound, killTimeline,
    accuracy, pct, resultFor, careerStats, myNames,
    isFinished, roundState, snapshotGame, mergeHistory,
    countRound, totalKills, totalAssists, totalBlocks, totalFeats, roundFeats, playerStats,
  };
});
