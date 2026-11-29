/**
 * Bonkverse — debug-frame.js  (game frame; the Debug overlay's data)
 *
 * Turns the newest game state into a small, cloneable snapshot for the
 * Debug overlay (mods/debug-overlay/ui.js): players' position, velocity and
 * bow, arrows in flight with their speed, flight time and distance, and the
 * round time. Off unless the overlay is on.
 *
 * Units are bonk's physics units: meters and m/s (map pixels ÷ the map's
 * ppm), y pointing down. Read from alpha2s.js:
 *   - disc.da: bow angle in degrees, 0 = right, 90 = down (y down).
 *     Shown here as a compass-style angle with 90 = up.
 *   - disc.ds: draw strength while drawing, 0..100; an arrow is fired at
 *     15 + ds m/s when the key is released.
 *   - projectile.fte: steps left; an arrow lives 150 steps, so its flight
 *     time is (150 - fte) / 30 s. Arrows keep their index for their whole
 *     flight, so distance is tracked per index.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.debugFrame = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const STEPS_PER_SECOND = 30;
  const ARROW_LIFE = 150;

  const round1 = (v) => Math.round(v * 10) / 10;

  function createDebugFrames() {
    // index → { did, firedStep, x0, y0, lastX, lastY, path, topSpeed }
    let arrows = new Map();

    function reset() {
      arrows = new Map();
    }

    /**
     * @param c        { step, state } from the live pass
     * @param names    id → display name
     * @param roundStartStep  step the current round started at, or null
     */
    function build(c, names, roundStartStep) {
      const state = c.state || {};
      const step = c.step;

      const players = [];
      const discs = state.discs || {};
      for (const key of Object.keys(discs)) {
        const d = discs[key];
        if (!d) continue;
        const id = Number(key);
        const speed = Math.hypot(d.xv || 0, d.yv || 0);
        const drawing = d.ds > 0;
        players.push({
          id,
          name: names(id),
          team: d.team ?? null,
          x: round1(d.x), y: round1(d.y),
          xv: round1(d.xv || 0), yv: round1(d.yv || 0),
          speed: round1(speed),
          bow: d.da != null ? Math.round((360 - d.da) % 360) : null,
          draw: drawing ? Math.round(d.ds) : 0,
          arrowSpeed: drawing ? round1(15 + d.ds) : null,
        });
      }

      // Arrows: follow each index from the step it appears.
      const seen = new Set();
      const list = [];
      const projectiles = state.projectiles || [];
      for (let i = 0; i < projectiles.length; i++) {
        const p = projectiles[i];
        if (!p || p.type !== 'arrow') continue;
        seen.add(i);
        const age = ARROW_LIFE - (p.fte ?? ARROW_LIFE);
        let t = arrows.get(i);
        // A new arrow at this index: first sight, a different shooter, or
        // younger than the one we were following.
        if (!t || t.did !== p.did || step - age > t.firedStep + 1) {
          t = { did: p.did, firedStep: step - age, x0: p.x, y0: p.y, lastX: p.x, lastY: p.y, path: 0, topSpeed: 0 };
          arrows.set(i, t);
        }
        t.path += Math.hypot(p.x - t.lastX, p.y - t.lastY);
        t.lastX = p.x;
        t.lastY = p.y;
        const speed = Math.hypot(p.xv || 0, p.yv || 0);
        t.topSpeed = Math.max(t.topSpeed, speed);
        list.push({
          index: i,
          owner: names(p.did),
          x: round1(p.x), y: round1(p.y),
          speed: round1(speed),
          topSpeed: round1(t.topSpeed),
          xv: round1(p.xv || 0), yv: round1(p.yv || 0),
          heading: Math.round(((Math.atan2(-(p.yv || 0), p.xv || 0) * 180) / Math.PI + 360) % 360),
          flightTime: round1(age / STEPS_PER_SECOND),
          straight: round1(Math.hypot(p.x - t.x0, p.y - t.y0)),
          path: round1(t.path),
          left: round1((p.fte ?? 0) / STEPS_PER_SECOND),
        });
      }
      for (const i of [...arrows.keys()]) if (!seen.has(i)) arrows.delete(i);

      const roundSteps = roundStartStep != null ? Math.max(0, step - roundStartStep) : null;
      return {
        step,
        roundTime: roundSteps != null ? round1(roundSteps / STEPS_PER_SECOND) : null,
        countdown: state.ftu > 0 ? round1(state.ftu / STEPS_PER_SECOND) : 0,
        roundOver: state.fte != null && state.fte > -1,
        ppm: state.physics?.ppm ?? null,
        players: players.sort((a, b) => a.id - b.id),
        arrows: list,
      };
    }

    return { build, reset };
  }

  return { createDebugFrames, ARROW_LIFE, STEPS_PER_SECOND };
});
