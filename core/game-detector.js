/**
 * Bonkverse — game-detector.js  (RFC-0007 5.3, 5.13 assists)
 *
 * Reads confirmed steps (core/confirmed-steps.js) and produces game events:
 * round start and end, kills with assisters, deaths, arrow blocks, match
 * end. It runs only on confirmed steps (and on the live pass, which the
 * confirmed pass corrects), so every event happens exactly once, the same
 * way for everyone in the room. No wall-clock dedupe.
 *
 * What bonk itself tracks (alpha2s.js, Physics.step):
 *   - A disc-disc bump sets each disc's last hitter (lhid) to the other disc
 *     and its timer (lht) to 120 steps (4 s). Each step starts by counting lht
 *     down and clearing lhid when it reaches 0. No bump is recorded between
 *     teammates in team games, or when the map turns player collisions off.
 *   - Arrow hits never set lhid. In Death Arrows an arrow hit kills on impact
 *     (death type 1); the arrow carries its shooter's disc id. In Arrows mode
 *     an arrow only pushes, and bonk credits nobody for it.
 *   - Arrows bounce off each other in every lobby (default collision filter;
 *     the contact listener never disables arrow-on-arrow), including maps
 *     with player collisions off. An arrow lives 150 steps (fte 150).
 *   - Arrows keep their index in state.projectiles for their whole flight
 *     (survivors stay at index i, new arrows are appended), and a contact's
 *     arrayID is the arrow's index in the state the step started from. So an
 *     arrow is followed exactly: (index, fired at = step - (150 - fte)).
 *   - A disc that dies is not copied into the next state, so its own lhid is
 *     gone by the time we see the death. The contact side channel in
 *     game-hooks.js reports this step's hits so same-step kills still credit.
 *   - Round end: state.fte goes from -1 to 90 (Physics.fte) and the winner's
 *     score goes up; state.lscr is the score index (player id in FFA, team id
 *     in teams) or -1 for a draw. A new round bumps state.rc.
 *
 * Kill credit, in order:
 *   1. Death Arrows: the arrow that killed the victim this step → its shooter.
 *   2. A bump on the victim this step → the other disc.
 *   3. bonk's own last hitter from the previous state, if its timer is still
 *      running after this step's count-down (lht >= 2 before the step).
 *   4. ARROW_CREDIT on: the latest arrow hit on the victim still inside the
 *      arrow window. bonk has no timer for these; see ARROW_WINDOW.
 *
 * Assisters: every other player whose hit on the victim is still inside the
 * window for that kind of hit when the victim dies. FFA counts. Never the
 * killer, the victim, or (in team games) the victim's teammates. Once each.
 *
 * Deflections (owner, 2026-11-28: what Death Arrows players call an assist):
 * when an arrow kills, every other player whose arrow hit THAT arrow during
 * its flight assists, under the same exclusions. They're also listed in the
 * kill's `deflectors`.
 *
 * Blocks (owner, 2026-11-28): your arrow hits an enemy arrow that was close
 * to you or a teammate and coming at them: within BLOCK_RANGE meters of
 * that player's center, and closing in (its velocity relative to the player
 * points toward them), just before the clash. Proximity rather than a
 * predicted path: players judge a block by how close the arrow got, and a
 * long ballistic guess was too unreliable. BLOCK_RANGE is a first guess to
 * tune from real games; dev builds log the distance on every clash.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.gameDetector = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const STEPS_PER_SECOND = 30;
  const BUMP_WINDOW = 120;   // bonk's own lht for a bump
  const ARROW_WINDOW = 120;  // our choice: bonk keeps no timer for arrow hits
  const ARROW_LIFE = 150;    // an arrow's lifetime in steps (fte: 150)
  const ROUND_END_FTE = 90;  // Physics.fte
  const GRAVITY = 20;        // bonk's world gravity, m/s² down
  const LOOKAHEAD = 150;     // steps predictTarget projects an arrow forward: up to its whole remaining life
  const BLOCK_RANGE = 6;     // m from a player's center within which a stopped enemy arrow is a block (start)
  const ARROW_REACH = 0.35;  // m added to a disc's radius for "would hit"

  const DEATH_CAUSE = { 1: 'death zone', 3: 'cap zone', 4: 'out of bounds' };

  // bonk's built-in modes that run on Physics (Football has its own physics
  // class, which isn't hooked yet; see RFC-0007 phase 9).
  const BUILT_IN_MODES = new Set(['b', 'bs', 'ar', 'ard', 'sp', 'v']);
  const ARROW_MODES = new Set(['ar', 'ard']);
  // Keys of bonk's own game settings (class Game) plus `maps` (quick play).
  const KNOWN_SETTINGS = new Set(['map', 'gt', 'wl', 'q', 'tl', 'tea', 'ga', 'mo', 'bal', 'maps']);

  /** Does this round count for stats (RFC-0007: built-in modes only)? */
  function classifyMode(settings) {
    if (!settings || typeof settings !== 'object') return { mode: null, builtIn: false, reason: 'no settings' };
    const mode = settings.mo ?? null;
    if (settings.ga !== 'b') return { mode, builtIn: false, reason: 'engine ' + settings.ga };
    if (!BUILT_IN_MODES.has(mode)) return { mode, builtIn: false, reason: 'custom mode ' + mode };
    const extra = Object.keys(settings).filter((k) => !KNOWN_SETTINGS.has(k));
    if (extra.length) return { mode, builtIn: false, reason: 'modded settings: ' + extra.join(', ') };
    return { mode, builtIn: true, reason: '' };
  }

  /** A disc's radius in meters: 1, changed by the room's balance setting (as bonk does). */
  function discRadius(settings, id) {
    const bal = settings?.bal?.[id];
    if (!bal) return 1;
    return 1 + Math.max(Math.min(bal / 100, 1), -0.95);
  }

  function eachDisc(state, fn) {
    const discs = state?.discs;
    if (!discs) return;
    for (const key of Object.keys(discs)) {
      const d = discs[key];
      if (d) fn(Number(key), d);
    }
  }

  /**
   * Which disc an arrow would hit first if nothing else touched it: a
   * ballistic look-ahead in bonk's own step size (semi-implicit Euler, like
   * Box2D). Skips the shooter and, in team games, the shooter's teammates
   * (bonk lets the arrow pass through them). Returns a disc id or null.
   */
  function predictTarget(arrow, state, settings, horizon = LOOKAHEAD) {
    if (!arrow) return null;
    const teams = !!settings?.tea;
    const dt = 1 / STEPS_PER_SECOND;
    const targets = [];
    eachDisc(state, (id, d) => {
      if (id === arrow.did) return;
      if (teams && arrow.team != null && d.team === arrow.team) return;
      targets.push({ id, x: d.x, y: d.y, xv: d.xv || 0, yv: d.yv || 0, r: discRadius(settings, id) + ARROW_REACH });
    });
    if (!targets.length) return null;
    let x = arrow.x, y = arrow.y;
    const xv = arrow.xv || 0;
    let yv = arrow.yv || 0;
    const steps = Math.max(1, Math.min(horizon, arrow.fte ?? horizon));
    for (let k = 1; k <= steps; k++) {
      yv += GRAVITY * dt;
      x += xv * dt;
      y += yv * dt;
      let best = null;
      for (const t of targets) {
        // Discs keep their current velocity: most stand on platforms or
        // steer, so gravity would push them through the floor.
        t.x += t.xv * dt;
        t.y += t.yv * dt;
        const dx = t.x - x, dy = t.y - y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 <= t.r * t.r && (!best || dist2 < best.dist2)) best = { id: t.id, dist2 };
      }
      if (best) return best.id;
    }
    return null;
  }

  /**
   * The closest player an arrow is coming at: within `range` meters of their
   * center and closing in. Skips the shooter and, in team games, the
   * shooter's teammates (bonk lets the arrow pass through them).
   * Returns { id, dist } or null.
   */
  function closestThreatened(arrow, state, settings, range = BLOCK_RANGE) {
    if (!arrow) return null;
    const teams = !!settings?.tea;
    let best = null;
    eachDisc(state, (id, d) => {
      if (id === arrow.did) return;
      if (teams && arrow.team != null && d.team === arrow.team) return;
      const dx = d.x - arrow.x, dy = d.y - arrow.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > range) return;
      const rvx = (arrow.xv || 0) - (d.xv || 0), rvy = (arrow.yv || 0) - (d.yv || 0);
      if (dx * rvx + dy * rvy <= 0) return; // moving away (relative to the player)
      if (!best || dist < best.dist) best = { id, dist };
    });
    return best;
  }

  /** The closest player in any direction, for the dev log. */
  function closestPlayer(arrow, state) {
    if (!arrow) return null;
    let best = null;
    eachDisc(state, (id, d) => {
      if (id === arrow.did) return;
      const dist = Math.hypot(d.x - arrow.x, d.y - arrow.y);
      const closing = (d.x - arrow.x) * ((arrow.xv || 0) - (d.xv || 0)) + (d.y - arrow.y) * ((arrow.yv || 0) - (d.yv || 0)) > 0;
      if (!best || dist < best.dist) best = { id, dist, closing };
    });
    return best;
  }

  function createGameDetector(opts = {}) {
    const bumpWindow = opts.bumpWindow ?? BUMP_WINDOW;
    const arrowWindow = opts.arrowWindow ?? ARROW_WINDOW;
    const arrowCredit = opts.arrowCredit ?? true;

    let prev = null;
    let round = null;            // { rc, startStep, ended }
    let hits = new Map();        // victim → Map(attacker → { step, kind, arrow })
    let clashes = [];            // { step, a, b, ia, ib }: a's arrow ia hit b's arrow ib

    function reset() {
      prev = null;
      round = null;
      hits = new Map();
      clashes = [];
    }

    function noteHit(victim, attacker, step, kind, arrow) {
      if (victim == null || attacker == null || victim === attacker) return;
      let m = hits.get(victim);
      if (!m) hits.set(victim, (m = new Map()));
      m.set(attacker, { step, kind, arrow: arrow ?? null });
    }

    function windowFor(kind) {
      return kind === 'arrow' ? arrowWindow : bumpWindow;
    }

    function teamOf(state, id) {
      return state?.discs?.[id]?.team ?? prev?.discs?.[id]?.team ?? state?.players?.[id]?.team ?? null;
    }

    // Players whose arrows hit arrow `index` since it was fired (at `firedAt`).
    function clashedWith(index, firedAt) {
      const out = [];
      for (const c of clashes) {
        if (c.step < firedAt) continue;
        if (c.ia === index) out.push(c.b);
        else if (c.ib === index) out.push(c.a);
      }
      return out;
    }

    function step(c) {
      const { state, settings, step: n } = c;
      const extra = c.extra || {};
      const events = [];
      if (!state) return events;
      const teams = !!settings?.tea;

      // ── Round start ────────────────────────────────────────────────────
      if (!round || state.rc !== round.rc) {
        round = { rc: state.rc, startStep: n, ended: false };
        hits = new Map();
        clashes = [];
        events.push({ type: 'roundStart', round: state.rc, step: n, mode: classifyMode(settings) });
      }

      // ── This step's hits ───────────────────────────────────────────────
      const bumpedBy = new Map();
      for (const [a, b] of extra.bumps || []) {
        noteHit(a, b, n, 'bump');
        noteHit(b, a, n, 'bump');
        bumpedBy.set(a, b);
        bumpedBy.set(b, a);
      }
      const arrowBy = new Map();     // victim → { shooter, arrow }
      for (const h of extra.arrowHits || []) {
        noteHit(h.victim, h.shooter, n, 'arrow', h.arrow);
        arrowBy.set(h.victim, { shooter: h.shooter, arrow: h.arrow ?? null });
      }

      // ── Arrow clashes: remember them (deflections) and look for blocks ──
      const seenPairs = new Set();
      for (const raw of extra.arrowClashes || []) {
        const cl = Array.isArray(raw) ? { a: raw[0], b: raw[1], ia: null, ib: null } : raw;
        if (cl.a == null || cl.b == null || cl.a === cl.b) continue;
        const pairKey = cl.ia != null && cl.ib != null ? [cl.ia, cl.ib].sort((x, y) => x - y).join(':') : null;
        if (pairKey && seenPairs.has(pairKey)) continue; // one contact can be reported more than once
        if (pairKey) seenPairs.add(pairKey);
        clashes.push({ step: n, a: cl.a, b: cl.b, ia: cl.ia, ib: cl.ib });

        // Every clash is reported (the Kill Tracker shows them in dev builds),
        // with where each arrow was heading just before.
        const arrowA = cl.ia != null ? prev?.projectiles?.[cl.ia] : null;
        const arrowB = cl.ib != null ? prev?.projectiles?.[cl.ib] : null;
        events.push({
          type: 'clash', step: n, round: round.rc, a: cl.a, b: cl.b, ia: cl.ia, ib: cl.ib,
          aNearest: closestPlayer(arrowA, prev),
          bNearest: closestPlayer(arrowB, prev),
          found: { a: !!arrowA, b: !!arrowB },
        });

        // Blocks: each side's arrow may have stopped the other's.
        if (!prev || !prev.projectiles) continue;
        for (const [blocker, blockedIdx, shooter] of [[cl.a, cl.ib, cl.b], [cl.b, cl.ia, cl.a]]) {
          if (blockedIdx == null) continue;
          const blockerTeam = teamOf(state, blocker);
          if (teams && blockerTeam != null && blockerTeam === teamOf(state, shooter)) continue;
          const blocked = prev.projectiles[blockedIdx];
          if (!blocked || blocked.did !== shooter) continue;
          const threat = closestThreatened(blocked, prev, settings);
          if (!threat) continue;
          const target = threat.id;
          const protects = target === blocker || (teams && blockerTeam != null && teamOf(state, target) === blockerTeam);
          if (!protects) continue;
          events.push({ type: 'block', step: n, round: round.rc, blocker, shooter, target, distance: Math.round(threat.dist * 10) / 10 });
        }
      }
      if (clashes.length && n - clashes[0].step > ARROW_LIFE) clashes = clashes.filter((x) => n - x.step <= ARROW_LIFE);

      // ── Deaths ─────────────────────────────────────────────────────────
      for (const d of state.discDeaths || []) {
        if (!d || d.f !== 0) continue;
        const victim = d.i;
        let killer = null;
        let via = null;
        let killArrow = null;        // the killing arrow's index, when known

        if (settings?.mo === 'ard' && d.m === 1 && arrowBy.has(victim)) {
          killer = arrowBy.get(victim).shooter;
          killArrow = arrowBy.get(victim).arrow;
          via = 'arrow';
        } else if (bumpedBy.has(victim)) {
          killer = bumpedBy.get(victim);
          via = 'bump';
        } else {
          const pd = prev?.discs?.[victim];
          if (pd && pd.lhid >= 0 && pd.lht >= 2) {
            killer = pd.lhid;
            via = 'bump';
          } else if (arrowCredit) {
            let best = null;
            for (const [att, h] of hits.get(victim) || []) {
              if (h.kind === 'arrow' && n - h.step <= arrowWindow && (!best || h.step > best.step)) best = { att, step: h.step, arrow: h.arrow };
            }
            if (best) {
              killer = best.att;
              killArrow = best.arrow;
              via = 'arrow';
            }
          }
        }
        if (killer === victim) killer = null;

        const victimTeam = teamOf(state, victim);
        const assisters = [];
        const deflectors = [];
        if (killer != null) {
          const canAssist = (att) =>
            att !== killer && att !== victim &&
            !(teams && victimTeam != null && teamOf(state, att) === victimTeam);
          for (const [att, h] of hits.get(victim) || []) {
            if (n - h.step > windowFor(h.kind)) continue;
            if (canAssist(att)) assisters.push(att);
          }
          if (via === 'arrow') {
            let others;
            if (killArrow != null) {
              // The exact arrow: only clashes since it was fired.
              const live = prev?.projectiles?.[killArrow];
              const firedAt = live && live.fte != null ? n - (ARROW_LIFE - live.fte) - 1 : n - ARROW_LIFE;
              others = clashedWith(killArrow, firedAt);
            } else {
              // Index unknown: any of the killer's arrows.
              others = clashes.filter((x) => x.a === killer || x.b === killer).map((x) => (x.a === killer ? x.b : x.a));
            }
            for (const other of others) {
              if (!canAssist(other)) continue;
              if (!deflectors.includes(other)) deflectors.push(other);
              if (!assisters.includes(other)) assisters.push(other);
            }
          }
          assisters.sort((x, y) => x - y);
          deflectors.sort((x, y) => x - y);
        }

        events.push({
          type: killer != null ? 'kill' : 'death',
          step: n,
          round: round.rc,
          victim,
          killer,
          assisters,
          deflectors,
          via,
          arrow: killArrow,
          deathType: d.m,
          cause: via === 'arrow' && d.m === 1 && settings?.mo === 'ard' ? 'arrow' : (DEATH_CAUSE[d.m] || 'unknown'),
        });
        hits.delete(victim);
      }

      // ── Round end and match end ────────────────────────────────────────
      if (prev && prev.fte === -1 && state.fte > -1 && !round.ended) {
        round.ended = true;
        const winner = state.lscr != null && state.lscr >= 0 ? state.lscr : null;
        const scores = (state.scores || []).slice();
        events.push({ type: 'roundEnd', round: round.rc, step: n, winner, scores, teams, length: n - round.startStep });
        const matchWinner = matchWinnerOf(settings, state, winner);
        if (matchWinner != null) events.push({ type: 'matchEnd', step: n, winner: matchWinner, scores, teams });
      }

      prev = state;
      return events;
    }

    return { step, reset };
  }

  // bonk ends the match when the round-end pause runs out: first to `wl` in
  // gt 2, or after the last map of the rotation in gt 1 (quick play).
  function matchWinnerOf(settings, state, winner) {
    if (!settings || winner == null) return null;
    const scores = state.scores || [];
    if (settings.gt === 2 && scores[winner] >= settings.wl) return winner;
    if (settings.gt === 1 && Array.isArray(settings.maps) && settings.maps.length - 1 <= state.rc) {
      let top = -Infinity;
      let ids = [];
      scores.forEach((s, i) => {
        if (s == null) return;
        if (s > top) { top = s; ids = [i]; } else if (s === top) ids.push(i);
      });
      return ids.length === 1 ? ids[0] : null;
    }
    return null;
  }

  return {
    createGameDetector,
    classifyMode,
    predictTarget,
    closestThreatened,
    BLOCK_RANGE,
    BUILT_IN_MODES,
    ARROW_MODES,
    BUMP_WINDOW,
    ARROW_WINDOW,
    ARROW_LIFE,
    STEPS_PER_SECOND,
    ROUND_END_FTE,
  };
});
