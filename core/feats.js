/**
 * Bonkverse — feats.js  (RFC-0007 5.13, 5.14: game feats, first pass)
 *
 * Turns confirmed steps plus the detector's events (game-detector.js) into
 * feats: moments like a 360 kill or a clutch, and per-round records like
 * the fastest arrow. Runs locally for toasts and the Kill Tracker; the same
 * code is meant to run in the server's replay check later (RFC-0007 6.3).
 *
 * Thresholds are data (DEFAULT_FEAT_RULES), not code, so they can be tuned
 * and, later, fetched from Bonkverse (RFC-0007 5.13 layer 2).
 *
 * What it tracks, from bonk's state (see game-detector.js for the sources):
 *   - Each player's bow rotation (disc.da, degrees, unwrapped step to step).
 *     An arrow remembers the most the bow turned one way in the 1.5 s
 *     before it was fired.
 *   - Each arrow from the step it appears, by its stable index: shooter, fire
 *     point, launch speed, aim rotation, platform bounces (arrow-on-platform
 *     contacts from the side channel that really turned the arrow).
 *   - Deaths per player (from the step), kills per player (multi-kill),
 *     assists per round (playmaker), who is alive per team (clutch).
 *
 * Bounce pads (owner, 2026-11-28): a platform bouncier than
 * rules.padBounciness (restitution above 1; normal platforms are about 0.8).
 * An arrow off a pad makes a pad shot (not also a wall bounce); a player
 * who bounced off a pad and kills within padBoostWindow gets a pad boost.
 * Both are trick parts and combine with each other and the rest.
 *
 * First pass covers Arrows / Death Arrows trick kills and the all-mode
 * moments. Classic, Grapple and Football feats come later (5.14).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.feats = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const ARROW_LIFE = 150;
  const ARROW_MODES = new Set(['ar', 'ard']);

  // Thresholds marked "start" in RFC-0007 5.14 are first guesses to tune.
  // Version 2 (owner, 2026-11-28): feats fired on most kills, so each one is
  // harder: the spin must happen just before the shot, a bounce must really
  // turn the arrow, long range scales with the map, and the windows are
  // shorter.
  const DEFAULT_FEAT_RULES = {
    version: 2,
    multiKillWindow: 60,     // steps (2 s): a kill this soon after your last one chains
    longRange: 0.6,          // share of the map's width the arrow covered, fire point to kill
    longRangeMin: 30,        // m: and never less than this, whatever the map
    spin: 360,               // degrees the bow turned in one direction...
    spinWindow: 45,          // ...within this many steps (1.5 s) before the shot
    bounceTurn: 30,          // degrees: a platform contact must turn the arrow this much
    bounceMinSpeed: 10,      // m/s: and the arrow must still be flying after it
    playmakerAssists: 3,     // assists in one round
    padBounciness: 1.0,      // a platform bouncier than this (restitution) is a bounce pad
    padBoostWindow: 30,      // steps (1 s): a kill this soon after you bounced off a pad,
                             //   without landing on anything else in between
  };

  const MAP_WIDTH_PX = 730;  // bonk shows the whole map: 730 × 500 px

  const NAMES = {
    multi_kill: ['', '', 'Double kill', 'Triple kill', 'Quad kill'],
    kill_360: '360 kill',
    wall_bounce: 'Wall-bounce kill',
    pad_shot: 'Pad shot',
    pad_boost: 'Pad boost kill',
    long_range: 'Long-range kill',
    from_grave: 'From the grave',
    trick_combo: ['', '', 'Double trick', 'Triple trick', 'Quad trick', 'Penta trick', 'Hexa trick'],
    playmaker: 'Playmaker',
    clutch: 'Clutch',
    flawless: 'Flawless',
    fastest_arrow: 'Fastest arrow',
    top_speed: 'Top speed',
  };

  // Short names for trick parts inside a combo ("360 kill + wall bounce").
  const PART_NAMES = { kill_360: '360 kill', wall_bounce: 'wall bounce', pad_shot: 'pad shot', pad_boost: 'pad boost', long_range: 'long range', from_grave: 'from the grave' };
  // With the measurement when the feat has one: "long range 41 m",
  // "360 kill (420°)", "wall bounce ×2".
  function partName(key, f) {
    const base = PART_NAMES[key] || key;
    return f ? base + detailOf(key, f) : base;
  }

  function detailOf(key, f) {
    if (!f) return '';
    if (key === 'long_range' && f.distance) return ` ${Math.round(f.distance)} m`;
    if (key === 'kill_360' && f.spin) return ` (${Math.abs(f.spin)}°)`;
    if (key === 'wall_bounce' && f.bounces > 1) return ` ×${f.bounces}`;
    if (key === 'pad_shot' && f.pads > 1) return ` ×${f.pads}`;
    return '';
  }

  /** A feat's name with its measurement: "Long-range kill · 41 m". */
  function featLabel(f) {
    if (!f) return '';
    const name = f.name || featName(f.key, f.level);
    if (f.key === 'trick_combo' && f.parts) return `${name}: ${f.parts.map((k) => partName(k, f)).join(' + ')}`;
    const d = detailOf(f.key, f).trim();
    return d ? `${name} · ${d}` : name;
  }

  function featName(key, level) {
    const n = NAMES[key];
    if (Array.isArray(n)) {
      const lv = level || 2;
      if (lv < n.length && n[lv]) return n[lv];
      return key === 'multi_kill' ? `${lv}× kill` : `${lv}× trick`;
    }
    return n || key;
  }

  // Shortest signed difference between two angles in degrees, in (-180, 180].
  function angleDelta(from, to) {
    let d = (to - from) % 360;
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    return d;
  }

  function eachDisc(state, fn) {
    const discs = state?.discs;
    if (!discs) return;
    for (const key of Object.keys(discs)) if (discs[key]) fn(Number(key), discs[key]);
  }

  function createFeatDetector(opts = {}) {
    const rules = { ...DEFAULT_FEAT_RULES, ...(opts.rules || {}) };

    let aim = new Map();        // player → { last: da, cum: unwrapped degrees, hist: [cum, last spinWindow steps] }
    let arrows = new Map();     // index → { did, firedStep, x0, y0, speed, rot, bounces, pads, hits }
    let lastPad = new Map();    // player → step they last bounced off a pad
    let lastLand = new Map();   // player → step they last touched a platform that isn't a pad
    let deaths = new Map();     // player → [steps] (this game)
    let recentKills = new Map();// player → [steps]
    let roundAssists = new Map();
    let playmakers = new Set(); // players already credited this round
    let lastAlive = new Map();  // team → { player, outnumbered }
    let record = null;          // { fastestArrow: {player, value}, topSpeed: {player, value} }
    let rc = null;
    let prev = null;

    function reset() {
      aim = new Map();
      arrows = new Map();
      lastPad = new Map();
      lastLand = new Map();
      deaths = new Map();
      recentKills = new Map();
      newRound(null);
      prev = null;
    }

    function newRound(roundRc) {
      rc = roundRc;
      roundAssists = new Map();
      playmakers = new Set();
      lastAlive = new Map();
      record = { fastestArrow: null, topSpeed: null };
      recentKills = new Map();
    }

    function teamOf(state, id) {
      return state?.discs?.[id]?.team ?? prev?.discs?.[id]?.team ?? state?.players?.[id]?.team ?? null;
    }

    // Long range scales with the map: a share of its width, in meters.
    function longRangeOf(state) {
      const ppm = state?.physics?.ppm;
      const width = ppm > 0 ? MAP_WIDTH_PX / ppm : 0;
      return Math.max(rules.longRangeMin, rules.longRange * width);
    }

    function turned(h, now) {
      const s0 = Math.hypot(h.xv, h.yv);
      const s1 = Math.hypot(now.xv || 0, now.yv || 0);
      if (s0 < 1e-6 || s1 < rules.bounceMinSpeed) return false;
      const cos = (h.xv * (now.xv || 0) + h.yv * (now.yv || 0)) / (s0 * s1);
      return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI >= rules.bounceTurn;
    }

    function feat(list, key, player, step, extra = {}) {
      list.push({ type: 'feat', key, name: featName(key, extra.level), player, step, round: rc, ...extra });
    }

    /**
     * @param c       a confirmed (or live) step { step, state, settings, extra }
     * @param events  the detector's events for the same step
     * @returns feat events
     */
    function step(c, events = []) {
      const { state, settings, step: n } = c;
      const extra = c.extra || {};
      const out = [];
      if (!state) return out;
      const mode = settings?.mo;
      const arrowMode = ARROW_MODES.has(mode);
      const teams = !!settings?.tea;

      if (state.rc !== rc) newRound(state.rc);

      // ── Aim rotation, every step ─────────────────────────────────────
      eachDisc(state, (id, d) => {
        if (d.da == null) return;
        let a = aim.get(id);
        if (!a) aim.set(id, (a = { last: d.da, cum: 0, hist: [] }));
        else {
          a.cum += angleDelta(a.last, d.da);
          a.last = d.da;
        }
        a.hist.push(a.cum);
        if (a.hist.length > rules.spinWindow + 1) a.hist.shift();
      });
      // The most the bow turned one way in the last spinWindow steps, signed.
      const recentSpin = (a) => {
        let best = 0;
        for (const h of a.hist) {
          const d = a.cum - h;
          if (Math.abs(d) > Math.abs(best)) best = d;
        }
        return best;
      };

      // ── Arrows: new ones (fire point, launch speed, spin behind them) ─
      const projectiles = state.projectiles || [];
      const live = new Set();
      for (let i = 0; i < projectiles.length; i++) {
        const p = projectiles[i];
        if (!p || (p.type && p.type !== 'arrow')) continue;
        live.add(i);
        const firedStep = n - (ARROW_LIFE - (p.fte ?? ARROW_LIFE));
        const t = arrows.get(i);
        if (t && t.did === p.did && Math.abs(t.firedStep - firedStep) <= 1) continue;
        const a = aim.get(p.did);
        const speed = Math.hypot(p.xv || 0, p.yv || 0);
        arrows.set(i, { did: p.did, firedStep, x0: p.x, y0: p.y, speed, rot: a ? recentSpin(a) : 0, bounces: 0, pads: 0, hits: [] });
        if (a) a.hist = [a.cum]; // the next shot needs its own spin
        if (arrowMode && (!record.fastestArrow || speed > record.fastestArrow.value)) {
          record.fastestArrow = { player: p.did, value: Math.round(speed * 10) / 10 };
        }
      }
      // (Arrows that vanished are forgotten after this step's kills: the
      // arrow that kills is usually gone from the state on that step.)

      // Platform bounces (arrayID = index in the state this step started from).
      // A touch only counts once it has really turned the arrow (bounceTurn)
      // and the arrow is still flying: an arrow skimming or sliding along the
      // floor isn't a bounce shot. The turn is checked on the contact step
      // and the next (the solver can settle a step late).
      const isPad = (re) => re != null && re > rules.padBounciness;
      const touched = new Set();
      for (const w of extra.arrowWalls || []) {
        if (w.arrow == null || touched.has(w.arrow)) continue;
        touched.add(w.arrow);
        const t = arrows.get(w.arrow);
        const before = prev?.projectiles?.[w.arrow];
        if (!t || !before) continue;
        t.hits.push({ step: n, pad: isPad(w.re), xv: before.xv || 0, yv: before.yv || 0 });
      }
      for (const [i, t] of arrows) {
        if (!t.hits.length) continue;
        const now = projectiles[i];
        t.hits = t.hits.filter((h) => {
          if (now && now.did === t.did && turned(h, now)) {
            if (h.pad) t.pads++;
            else t.bounces++;
            return false;
          }
          return n - h.step < 1; // one more step to settle, then drop it
        });
      }
      for (const w of extra.discWalls || []) {
        if (w.disc == null) continue;
        if (isPad(w.re)) lastPad.set(w.disc, n);
        else lastLand.set(w.disc, n);
      }

      // Top speed this round.
      eachDisc(state, (id, d) => {
        const v = Math.hypot(d.xv || 0, d.yv || 0);
        if (!record.topSpeed || v > record.topSpeed.value) record.topSpeed = { player: id, value: Math.round(v * 10) / 10 };
      });

      // ── Kills and deaths ──────────────────────────────────────────────
      for (const ev of events) {
        if (ev.type !== 'kill' && ev.type !== 'death') continue;
        (deaths.get(ev.victim) || deaths.set(ev.victim, []).get(ev.victim)).push(n);
      }
      for (const ev of events) {
        if (ev.type !== 'kill') continue;
        const killer = ev.killer;

        // Multi-kill: each kill within the window of the one before chains.
        const prevKills = recentKills.get(killer) || [];
        const ks = prevKills.length && n - prevKills[prevKills.length - 1] <= rules.multiKillWindow ? prevKills : [];
        ks.push(n);
        recentKills.set(killer, ks);
        if (ks.length >= 2) feat(out, 'multi_kill', killer, n, { level: ks.length, other: ev.victim });

        // Playmaker: assists this round.
        for (const a of ev.assisters || []) {
          const count = (roundAssists.get(a) || 0) + 1;
          roundAssists.set(a, count);
          if (count >= rules.playmakerAssists && !playmakers.has(a)) {
            playmakers.add(a);
            feat(out, 'playmaker', a, n, { value: count });
          }
        }

        // Trick kills: a pad boost (any kill), and the killing arrow's tricks.
        const parts = [];
        const padAt = lastPad.get(killer);
        const landAt = lastLand.get(killer);
        if (padAt != null && n - padAt <= rules.padBoostWindow && !(landAt > padAt)) parts.push('pad_boost');
        const t = ev.via === 'arrow' && ev.arrow != null ? arrows.get(ev.arrow) : null;
        let dist = 0;
        if (t && t.did === killer) {
          if (Math.abs(t.rot) >= rules.spin) parts.push('kill_360');
          if (t.bounces > 0) parts.push('wall_bounce');
          if (t.pads > 0) parts.push('pad_shot');
          const at = prev?.projectiles?.[ev.arrow] || state.projectiles?.[ev.arrow];
          dist = at ? Math.hypot(at.x - t.x0, at.y - t.y0) : 0;
          if (dist >= longRangeOf(state)) parts.push('long_range');
          const died = (deaths.get(killer) || []).some((s) => s >= t.firedStep && s <= n) && !(state.discs && state.discs[killer]);
          if (died) parts.push('from_grave');
        }
        if (!parts.length) continue;
        const details = { spin: t ? Math.round(t.rot) : null, bounces: t ? t.bounces : 0, pads: t ? t.pads : 0, distance: Math.round(dist * 10) / 10 };
        for (const p of parts) feat(out, p, killer, n, { other: ev.victim, ...details });
        if (parts.length >= 2) feat(out, 'trick_combo', killer, n, { level: parts.length, parts, other: ev.victim, ...details });
      }

      for (const i of [...arrows.keys()]) if (!live.has(i)) arrows.delete(i);

      // ── Clutch (team games): last alive on a team, outnumbered ───────
      if (teams) {
        const alive = new Map(); // team → [players]
        eachDisc(state, (id, d) => {
          if (d.team == null || d.team < 2) return;
          (alive.get(d.team) || alive.set(d.team, []).get(d.team)).push(id);
        });
        const biggest = (except) => Math.max(0, ...[...alive].filter(([tm]) => tm !== except).map(([, ps]) => ps.length));
        for (const [team, ps] of alive) {
          if (ps.length !== 1) continue;
          const la = lastAlive.get(team);
          const entry = la && la.player === ps[0] ? la : { player: ps[0], outnumbered: false };
          if (biggest(team) > 1) entry.outnumbered = true;
          lastAlive.set(team, entry);
        }
      }

      // ── Round end: clutch and records; match end: flawless ───────────
      for (const ev of events) {
        if (ev.type === 'roundEnd') {
          if (teams && ev.winner != null) {
            const la = lastAlive.get(ev.winner);
            if (la && la.outnumbered && state.discs?.[la.player]) feat(out, 'clutch', la.player, n);
          }
          if (record.fastestArrow) feat(out, 'fastest_arrow', record.fastestArrow.player, n, { value: record.fastestArrow.value, record: true });
          if (record.topSpeed) feat(out, 'top_speed', record.topSpeed.player, n, { value: record.topSpeed.value, record: true });
        }
        if (ev.type === 'matchEnd' && ev.winner != null) {
          const winners = [];
          if (ev.teams) {
            const players = state.players || [];
            players.forEach((p, id) => { if (p && p.team === ev.winner) winners.push(id); });
          } else {
            winners.push(ev.winner);
          }
          for (const id of winners) if (!(deaths.get(id) || []).length) feat(out, 'flawless', id, n);
        }
      }

      prev = state;
      return out;
    }

    return { step, reset, rules };
  }

  return { createFeatDetector, DEFAULT_FEAT_RULES, featName, featLabel, partName, PART_NAMES, angleDelta };
});
