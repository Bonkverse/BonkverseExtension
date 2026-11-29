/**
 * Bonkverse — shots.js  (RFC-0007: accuracy)
 *
 * Follows every arrow from the step it appears to the step it's gone and
 * gives it one outcome (owner, 2026-11-28):
 *   - hit:     it touched an enemy player (once per arrow, kill or not).
 *              Hitting yourself or a teammate isn't a hit.
 *   - blocked: it hit another arrow and never reached an enemy.
 *   - miss:    neither.
 * Accuracy = hits ÷ (shots − blocked): an arrow stopped by another arrow
 * isn't held against the shooter.
 *
 * Run on the confirmed pass only (rollback-proof), since these numbers are
 * meant for competitive rankings later. Arrows still flying when a game
 * ends get no outcome.
 *
 * Arrows are followed by their stable index in state.projectiles (see
 * game-detector.js); contacts come from the side channel (arrowHits,
 * arrowClashes; their indices are from the state the step started from).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.shots = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const ARROW_LIFE = 150;

  function accuracy(s) {
    const aimed = (s?.fired || 0) - (s?.blocked || 0);
    return aimed > 0 ? (s.hits || 0) / aimed : null;
  }

  function createShotTracker() {
    let arrows = new Map(); // index → { did, firedStep, round, hit, clashed }
    let prev = null;

    function reset() {
      arrows = new Map();
      prev = null;
    }

    function isArrow(p) {
      return p && (!p.type || p.type === 'arrow');
    }

    function teamOf(state, id) {
      return state?.discs?.[id]?.team ?? prev?.discs?.[id]?.team ?? null;
    }

    function finish(out, t, step) {
      out.push({ type: 'shot', player: t.did, round: t.round, firedStep: t.firedStep, step, outcome: t.hit ? 'hit' : t.clashed ? 'blocked' : 'miss' });
    }

    /** @returns shot events for arrows that finished this step */
    function step(c) {
      const { state, settings, step: n } = c;
      const extra = c.extra || {};
      const out = [];
      if (!state) return out;
      const teams = !!settings?.tea;

      // Contacts this step, on arrows we already follow.
      for (const h of extra.arrowHits || []) {
        const t = arrows.get(h.arrow);
        if (!t || h.victim == null || h.victim === t.did) continue;
        if (teams) {
          const a = teamOf(state, t.did), b = teamOf(state, h.victim);
          if (a != null && a === b) continue;
        }
        t.hit = true;
      }
      for (const cl of extra.arrowClashes || []) {
        for (const i of [cl.ia, cl.ib]) {
          const t = arrows.get(i);
          if (t) t.clashed = true;
        }
      }

      // Arrows that are gone (or whose index now holds a new arrow) finish.
      const projectiles = state.projectiles || [];
      const seen = new Set();
      for (let i = 0; i < projectiles.length; i++) {
        const p = projectiles[i];
        if (!isArrow(p)) continue;
        const firedStep = n - (ARROW_LIFE - (p.fte ?? ARROW_LIFE));
        const t = arrows.get(i);
        if (t && t.did === p.did && Math.abs(t.firedStep - firedStep) <= 1) { seen.add(i); continue; }
        if (t) finish(out, t, n);
        arrows.set(i, { did: p.did, firedStep, round: state.rc ?? null, hit: false, clashed: false });
        seen.add(i);
      }
      for (const [i, t] of arrows) {
        if (seen.has(i)) continue;
        finish(out, t, n);
        arrows.delete(i);
      }

      prev = state;
      return out;
    }

    return { step, reset };
  }

  return { createShotTracker, accuracy };
});
