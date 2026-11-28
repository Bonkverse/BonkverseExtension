/**
 * Bonkverse — game-detector.js  (RFC-0007 5.3, 5.13 assists)
 *
 * Reads confirmed steps (core/confirmed-steps.js) and produces game events:
 * round start and end, kills with assisters, deaths, match end. It runs only
 * on confirmed steps, so every event happens exactly once, the same way for
 * everyone in the room. No wall-clock dedupe.
 *
 * What bonk itself tracks (alpha2s.js, Physics.step):
 *   - A disc-disc bump sets each disc's last hitter (lhid) to the other disc
 *     and its timer (lht) to 120 steps (4 s). Each step starts by counting lht
 *     down and clearing lhid when it reaches 0. No bump is recorded between
 *     teammates in team games, or when the map turns player collisions off.
 *   - Arrow hits never set lhid. In Death Arrows an arrow hit kills on impact
 *     (death type 1); the arrow carries its shooter's disc id. In Arrows mode
 *     an arrow only pushes, and bonk credits nobody for it.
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
 * Arrow deflections (owner, 2026-11-28: "what Death Arrows players call an
 * assist"): arrows bounce off each other, with no team or no-collide
 * exception. When an arrow kill happens, every other player whose arrow hit
 * one of the killer's arrows in the last ARROW_LIFE steps (an arrow lives
 * 150 steps, so the deflected arrow can't be older) assists, under the same
 * exclusions. Arrays are rebuilt each step, so arrows aren't tracked one by
 * one: a clash with any of the killer's arrows counts.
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

  const DEATH_CAUSE = { 1: 'death zone', 3: 'cap zone', 4: 'out of bounds' };

  // bonk's built-in modes that run on Physics (Football has its own physics
  // class, which isn't hooked yet; see RFC-0007 phase 9).
  const BUILT_IN_MODES = new Set(['b', 'bs', 'ar', 'ard', 'sp', 'v']);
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

  function createGameDetector(opts = {}) {
    const bumpWindow = opts.bumpWindow ?? BUMP_WINDOW;
    const arrowWindow = opts.arrowWindow ?? ARROW_WINDOW;
    const arrowCredit = opts.arrowCredit ?? true;

    let prev = null;
    let round = null;            // { rc, startStep, ended }
    let hits = new Map();        // victim → Map(attacker → { step, kind })
    let clashes = [];            // { step, a, b }: a's and b's arrows hit each other

    function reset() {
      prev = null;
      round = null;
      hits = new Map();
      clashes = [];
    }

    function noteHit(victim, attacker, step, kind) {
      if (victim == null || attacker == null || victim === attacker) return;
      let m = hits.get(victim);
      if (!m) hits.set(victim, (m = new Map()));
      m.set(attacker, { step, kind });
    }

    function windowFor(kind) {
      return kind === 'arrow' ? arrowWindow : bumpWindow;
    }

    function teamOf(state, id) {
      return state?.discs?.[id]?.team ?? prev?.discs?.[id]?.team ?? state?.players?.[id]?.team ?? null;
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
      const arrowBy = new Map();
      for (const h of extra.arrowHits || []) {
        noteHit(h.victim, h.shooter, n, 'arrow');
        arrowBy.set(h.victim, h.shooter);
      }
      for (const [a, b] of extra.arrowClashes || []) {
        if (a != null && b != null && a !== b) clashes.push({ step: n, a, b });
      }
      if (clashes.length && n - clashes[0].step > ARROW_LIFE) clashes = clashes.filter((c) => n - c.step <= ARROW_LIFE);

      // ── Deaths ─────────────────────────────────────────────────────────
      for (const d of state.discDeaths || []) {
        if (!d || d.f !== 0) continue;
        const victim = d.i;
        let killer = null;
        let via = null;

        if (settings?.mo === 'ard' && d.m === 1 && arrowBy.has(victim)) {
          killer = arrowBy.get(victim);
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
              if (h.kind === 'arrow' && n - h.step <= arrowWindow && (!best || h.step > best.step)) best = { att, step: h.step };
            }
            if (best) {
              killer = best.att;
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
            for (const c of clashes) {
              if (n - c.step > ARROW_LIFE) continue;
              const other = c.a === killer ? c.b : c.b === killer ? c.a : null;
              if (other == null || !canAssist(other)) continue;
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
    BUILT_IN_MODES,
    BUMP_WINDOW,
    ARROW_WINDOW,
    ARROW_LIFE,
    STEPS_PER_SECOND,
    ROUND_END_FTE,
  };
});
