const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createFeatDetector, angleDelta, featName, featLabel } = require("../core/feats.js");

// A small game: discs with bow angle (da), arrows by index. Events are what
// game-detector.js would report for the same step.
function game({ mo = "ard", tea = false } = {}) {
  const settings = { mo, tea, ga: "b" };
  const fd = createFeatDetector();
  let n = 0;
  const out = [];
  const discs = { 0: { x: 0, y: 0, xv: 0, yv: 0, da: 0, team: 1 }, 1: { x: 40, y: 0, xv: 0, yv: 0, da: 0, team: 1 }, 2: { x: 20, y: -10, xv: 0, yv: 0, da: 0, team: 1 } };
  let projectiles = [];
  function step({ events = [], walls = [], discWalls = [], hits = [], set = {}, arrows, turn, remove = [], players, rc = 1, ppm } = {}) {
    for (const [id, v] of Object.entries(set)) Object.assign(discs[id], v);
    for (const id of remove) delete discs[id];
    if (arrows) projectiles = arrows;
    // turn: { index: [xv, yv] } sets an arrow's velocity this step (a bounce)
    for (const [i, [xv, yv]] of Object.entries(turn || {})) projectiles[i] = { ...projectiles[i], xv, yv };
    const state = { rc, discs: JSON.parse(JSON.stringify(discs)), projectiles: projectiles.map((p) => p && { ...p }), players, physics: ppm ? { ppm } : undefined };
    out.push(...fd.step({ step: n, state, settings, extra: { arrowWalls: walls, discWalls, arrowHits: hits } }, events.map((e) => ({ step: n, round: rc, ...e }))));
    n++;
    // arrows age by a step
    projectiles = projectiles.map((p) => p && { ...p, fte: p.fte - 1 });
  }
  const kinds = () => out.map((f) => f.key);
  return { step, out, kinds, discs, get n() { return n; } };
}

const arrow = (did, x = 0, y = 0, extra = {}) => ({ type: "arrow", did, x, y, xv: 30, yv: 0, fte: 150, ...extra });
const arrowKill = (killer, victim, idx = 0, extra = {}) => ({ type: "kill", killer, victim, via: "arrow", arrow: idx, assisters: [], ...extra });

test("angleDelta takes the short way round", () => {
  assert.equal(angleDelta(350, 10), 20);
  assert.equal(angleDelta(10, 350), -20);
  assert.equal(angleDelta(0, 180), 180);
});

test("360 kill: a full turn of the bow between shots", () => {
  const g = game();
  for (let a = 0; a <= 360; a += 30) g.step({ set: { 0: { da: a % 360 } } });
  g.step({ arrows: [arrow(0)] });
  g.step({ events: [arrowKill(0, 1)] });
  const f = g.out.find((x) => x.key === "kill_360");
  assert.ok(f, "360 kill");
  assert.ok(Math.abs(f.spin) >= 360);
  assert.equal(f.other, 1);
});

test("no 360 kill for wiggling the bow back and forth", () => {
  const g = game();
  for (let i = 0; i < 20; i++) g.step({ set: { 0: { da: i % 2 ? 90 : 0 } } });
  g.step({ arrows: [arrow(0)] });
  g.step({ events: [arrowKill(0, 1)] });
  assert.equal(g.kinds().includes("kill_360"), false);
});

test("no 360 kill for turning slowly over a long time", () => {
  const g = game();
  for (let a = 0; a <= 360; a += 6) g.step({ set: { 0: { da: a % 360 } } }); // 60 steps, 2 s
  g.step({ arrows: [arrow(0)] });
  g.step({ events: [arrowKill(0, 1)] });
  assert.equal(g.kinds().includes("kill_360"), false);
});

test("the spin counts only since the previous shot", () => {
  const g = game();
  for (let a = 0; a <= 360; a += 30) g.step({ set: { 0: { da: a % 360 } } });
  g.step({ arrows: [arrow(0)] });          // first shot takes the spin
  g.step({ arrows: [arrow(0), arrow(0)] }); // second shot, no spin since
  g.step({ events: [arrowKill(0, 1, 1)] });
  assert.equal(g.kinds().includes("kill_360"), false);
});

test("a normal platform bounce isn't a feat (wall bounces were dropped)", () => {
  const g = game();
  g.step({ arrows: [arrow(0)] });
  g.step({ walls: [{ arrow: 0, re: 0.8 }], turn: { 0: [-25, -10] } });
  g.step({ events: [arrowKill(0, 1)] });
  assert.deepEqual(g.kinds(), []);
});

test("the pad's turn can settle a step after the contact", () => {
  const g = game();
  g.step({ arrows: [arrow(0)] });
  g.step({ walls: [{ arrow: 0, re: 1.5 }] });
  g.step({ turn: { 0: [-25, -10] } });
  g.step({ events: [arrowKill(0, 1)] });
  assert.ok(g.kinds().includes("pad_shot"));
});

test("no pad shot for an arrow skimming a pad", () => {
  const g = game();
  g.step({ arrows: [arrow(0)] });
  g.step({ walls: [{ arrow: 0, re: 1.5 }], turn: { 0: [29, -3] } }); // about 6°
  g.step();
  g.step({ events: [arrowKill(0, 1)] });
  assert.equal(g.kinds().includes("pad_shot"), false);
});

test("fast-arrow kill: the arrow hit at 100 m/s or more", () => {
  const g = game();
  g.step({ arrows: [arrow(0, 0, 0, { xv: 108 })] });
  g.step({ events: [arrowKill(0, 1)] });
  const f = g.out.find((x) => x.key === "fast_arrow");
  assert.equal(f.arrowSpeed, 108);
  assert.deepEqual(f.stat, { value: 108, unit: "m/s" });
  assert.equal(featLabel(f), "Fast-arrow kill · 108 m/s");
  const h = game();
  h.step({ arrows: [arrow(0, 0, 0, { xv: 90 })] });
  h.step({ events: [arrowKill(0, 1)] });
  assert.equal(h.kinds().includes("fast_arrow"), false);
});

test("fast-target kill: the victim was moving 25 m/s or more when the arrow hit", () => {
  const g = game();
  g.step({ arrows: [arrow(0)], set: { 1: { xv: 20, yv: 18 } } });
  g.step({ events: [arrowKill(0, 1)], hits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  const f = g.out.find((x) => x.key === "fast_target");
  assert.ok(f, "fast target");
  assert.equal(Math.round(f.targetSpeed), 27);
});

test("no fast-target kill for a slow victim, or a bump kill (a knocked-off player is always fast)", () => {
  const g = game();
  g.step({ arrows: [arrow(0)], set: { 1: { xv: 10, yv: 0 } } });
  g.step({ events: [arrowKill(0, 1)], hits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  g.step({ set: { 2: { xv: 40, yv: 0 } } });
  g.step({ events: [{ type: "kill", killer: 0, victim: 2, via: "bump", assisters: [] }] });
  assert.equal(g.kinds().includes("fast_target"), false);
});

test("tiers: rare feats get the big callout", () => {
  const g = game();
  for (let a = 0; a <= 360; a += 30) g.step({ set: { 0: { da: a % 360 } } });
  g.step({ arrows: [arrow(0)] });
  g.step({ events: [arrowKill(0, 1)] });
  assert.equal(g.out.find((x) => x.key === "kill_360").tier, "rare");
  const h = game();
  h.step({ arrows: [arrow(0, 0, 0)] });
  h.step({ arrows: [arrow(0, 30, 0, { fte: 149 })] });
  h.step({ events: [arrowKill(0, 1)] });
  assert.equal(h.out.find((x) => x.key === "long_range").tier, "common");
});

test("long-range kill: at least 30 m from where it was fired", () => {
  const g = game();
  g.step({ arrows: [arrow(0, 0, 0)] });
  g.step({ arrows: [arrow(0, 30, 0, { fte: 149 })] });
  g.step({ events: [arrowKill(0, 1)] });
  const f = g.out.find((x) => x.key === "long_range");
  assert.equal(f.distance, 30);
  assert.equal(featLabel(f), "Long-range kill · 30 m");
});

test("long range scales with the map: 60% of its width", () => {
  // ppm 10: the map is 73 m wide, so long range is 43.8 m.
  const g = game();
  g.step({ arrows: [arrow(0, 0, 0)], ppm: 10 });
  g.step({ arrows: [arrow(0, 40, 0, { fte: 149 })], ppm: 10 });
  g.step({ events: [arrowKill(0, 1)], ppm: 10 });
  assert.equal(g.kinds().includes("long_range"), false, "40 m isn't long on a 73 m map");
  const h = game();
  h.step({ arrows: [arrow(0, 0, 0)], ppm: 10 });
  h.step({ arrows: [arrow(0, 45, 0, { fte: 149 })], ppm: 10 });
  h.step({ events: [arrowKill(0, 1)], ppm: 10 });
  assert.ok(h.kinds().includes("long_range"));
});

test("no long range under 30 m", () => {
  const g = game();
  g.step({ arrows: [arrow(0, 0, 0)] });
  g.step({ arrows: [arrow(0, 26, 0, { fte: 149 })] });
  g.step({ events: [arrowKill(0, 1)] });
  assert.equal(g.kinds().includes("long_range"), false);
});

test("from the grave: the shooter died while the arrow flew", () => {
  const g = game();
  g.step({ arrows: [arrow(0)] });
  g.step({ events: [{ type: "kill", killer: 2, victim: 0, via: "bump", assisters: [] }], remove: [0] });
  g.step({ events: [arrowKill(0, 1)] });
  assert.ok(g.kinds().includes("from_grave"));
});

test("trick combo: two or more trick parts on one kill", () => {
  const g = game();
  for (let a = 0; a <= 360; a += 30) g.step({ set: { 0: { da: a % 360 } } });
  g.step({ arrows: [arrow(0, 0, 0)] });
  g.step({ arrows: [arrow(0, 30, 0, { fte: 149, xv: 104 })] });
  g.step({ events: [arrowKill(0, 1)] });
  const combo = g.out.find((x) => x.key === "trick_combo");
  assert.equal(combo.level, 3);
  assert.equal(combo.name, "Triple trick");
  assert.deepEqual(combo.parts, ["kill_360", "long_range", "fast_arrow"]);
  assert.equal(featLabel(combo), "Triple trick: 360 kill (360°) + long range 30 m + fast arrow 104 m/s");
  assert.equal(combo.tier, "rare");
});

test("multi-kill: kills by one player within 2 s chain into double, triple", () => {
  const g = game();
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  for (let i = 0; i < 30; i++) g.step();
  g.step({ events: [{ type: "kill", killer: 0, victim: 2, via: "bump", assisters: [] }] });
  for (let i = 0; i < 30; i++) g.step();
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  assert.deepEqual(g.out.filter((x) => x.key === "multi_kill").map((x) => x.name), ["Double kill", "Triple kill"]);
});

test("no multi-kill when the kills are more than 2 s apart", () => {
  const g = game();
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  for (let i = 0; i < 65; i++) g.step();
  g.step({ events: [{ type: "kill", killer: 0, victim: 2, via: "bump", assisters: [] }] });
  assert.equal(g.kinds().includes("multi_kill"), false);
});

test("playmaker: 3 assists in one round, credited once", () => {
  const g = game();
  for (let i = 0; i < 4; i++) g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [2] }] });
  assert.equal(g.out.filter((x) => x.key === "playmaker" && x.player === 2).length, 1);
});

test("clutch: last alive on your team, outnumbered, and your team wins", () => {
  const g = game({ tea: true });
  Object.assign(g.discs[0], { team: 2 });
  Object.assign(g.discs[1], { team: 3 });
  Object.assign(g.discs[2], { team: 3 });
  g.step();                                         // 0 alone vs 1 and 2: outnumbered
  g.step({ remove: [1] });
  g.step({ remove: [2], events: [{ type: "roundEnd", winner: 2, scores: [], teams: true }] });
  const c = g.out.find((x) => x.key === "clutch");
  assert.equal(c && c.player, 0);
});

test("no clutch when never outnumbered", () => {
  const g = game({ tea: true });
  Object.assign(g.discs[0], { team: 2 });
  Object.assign(g.discs[1], { team: 3 });
  g.step({ remove: [2] });
  g.step({ remove: [1], events: [{ type: "roundEnd", winner: 2, scores: [], teams: true }] });
  assert.equal(g.kinds().includes("clutch"), false);
});

test("flawless: won the match without dying", () => {
  const g = game();
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  g.step({ events: [{ type: "matchEnd", winner: 0, scores: [], teams: false }] });
  assert.equal(g.out.find((x) => x.key === "flawless").player, 0);
  const h = game();
  h.step({ events: [{ type: "kill", killer: 1, victim: 0, via: "bump", assisters: [] }] });
  h.step({ events: [{ type: "matchEnd", winner: 0, scores: [], teams: false }] });
  assert.equal(h.kinds().includes("flawless"), false);
});

test("round records: fastest arrow and top speed, reported at round end", () => {
  const g = game();
  g.step({ set: { 2: { xv: 12, yv: 5 } }, arrows: [arrow(0, 0, 0, { xv: 40, yv: 30 })] });
  g.step({ events: [{ type: "roundEnd", winner: 0, scores: [], teams: false }] });
  const fast = g.out.find((x) => x.key === "fastest_arrow");
  const top = g.out.find((x) => x.key === "top_speed");
  assert.deepEqual([fast.player, fast.value, fast.record], [0, 50, true]);
  assert.deepEqual([top.player, top.value], [2, 13]);
});

test("feat names", () => {
  assert.equal(featName("multi_kill", 2), "Double kill");
  assert.equal(featName("multi_kill", 4), "Quad kill");
  assert.equal(featName("multi_kill", 5), "5× kill");
  assert.equal(featName("kill_360"), "360 kill");
});

test("the killing arrow is gone from the state on the kill step: still credited", () => {
  const g = game();
  g.step({ arrows: [arrow(0, 0, 0)] });
  g.step({ arrows: [arrow(0, 30, 0, { fte: 149 })] });
  g.step({ arrows: [], events: [arrowKill(0, 1)] });
  assert.ok(g.kinds().includes("long_range"));
});

// ── Bounce pads (bounciness above 1) ───────────────────────────────────────

test("pad shot: the killing arrow bounced off a bounce pad (not also a wall bounce)", () => {
  const g = game();
  g.step({ arrows: [arrow(0)] });
  g.step({ walls: [{ arrow: 0, re: 1.6 }], turn: { 0: [-40, -20] } });
  g.step({ events: [arrowKill(0, 1)] });
  assert.ok(g.kinds().includes("pad_shot"));
  assert.equal(g.kinds().includes("wall_bounce"), false);
});

test("exactly 1.0 isn't a pad (must be above 1)", () => {
  const g = game();
  g.step({ arrows: [arrow(0)] });
  g.step({ walls: [{ arrow: 0, re: 1.0 }], turn: { 0: [-25, -10] } });
  g.step({ events: [arrowKill(0, 1)] });
  assert.equal(g.kinds().includes("pad_shot"), false);
});

test("pad boost kill: a bump kill within 1 s of bouncing off a pad, in any mode", () => {
  const g = game({ mo: "b" });
  g.step({ discWalls: [{ disc: 0, re: 2 }] });
  for (let i = 0; i < 25; i++) g.step();
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  assert.ok(g.kinds().includes("pad_boost"));
});

test("no pad boost after landing on a normal platform first", () => {
  const g = game({ mo: "b" });
  g.step({ discWalls: [{ disc: 0, re: 2 }] });
  for (let i = 0; i < 5; i++) g.step();
  g.step({ discWalls: [{ disc: 0, re: 0.8 }] });
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  assert.equal(g.kinds().includes("pad_boost"), false);
});

test("no pad boost after 1 s, or off a normal platform", () => {
  const g = game({ mo: "b" });
  g.step({ discWalls: [{ disc: 0, re: 2 }, { disc: 2, re: 0.8 }] });
  for (let i = 0; i < 35; i++) g.step();
  g.step({ events: [{ type: "kill", killer: 0, victim: 1, via: "bump", assisters: [] }] });
  g.step({ events: [{ type: "kill", killer: 2, victim: 1, via: "bump", assisters: [] }] });
  assert.equal(g.kinds().includes("pad_boost"), false);
});

test("pad boost + pad shot + 360 combine into a trick combo", () => {
  const g = game();
  for (let a = 0; a <= 360; a += 30) g.step({ set: { 0: { da: a % 360 } } });
  g.step({ arrows: [arrow(0)], discWalls: [{ disc: 0, re: 1.5 }] });
  g.step({ walls: [{ arrow: 0, re: 1.5 }], turn: { 0: [-40, -20] } });
  g.step({ events: [arrowKill(0, 1)] });
  const combo = g.out.find((x) => x.key === "trick_combo");
  assert.equal(combo.name, "Triple trick");
  assert.deepEqual(combo.parts, ["pad_boost", "kill_360", "pad_shot"]);
});
