const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createGameDetector, classifyMode } = require("../core/game-detector.js");

// Builds confirmed steps shaped like bonk's states. Only the fields the
// detector reads: discs (team, lhid, lht), discDeaths, rc, fte, lscr, scores.
function game({ mo = "b", tea = false, gt = 2, wl = 3, teams = {} } = {}) {
  const settings = { map: {}, gt, wl, q: false, tl: false, tea, ga: "b", mo, bal: [] };
  const det = createGameDetector();
  let n = 0;
  let rc = 1;
  let fte = -1;
  let lscr = -1;
  let scores = [];
  const discs = {};
  for (const id of [0, 1, 2, 3]) discs[id] = { team: teams[id] ?? 1, lhid: -1, lht: 0 };
  const events = [];

  function step({ bumps = [], arrowHits = [], arrowClashes = [], deaths = [], lhid = {}, endRound } = {}) {
    for (const [id, v] of Object.entries(lhid)) Object.assign(discs[id], v);
    if (endRound !== undefined) {
      fte = 90;
      lscr = endRound ?? -1;
      if (endRound != null) scores[endRound] = (scores[endRound] || 0) + 1;
    } else if (fte > 0) fte--;
    const state = {
      rc, fte, lscr, scores: scores.slice(),
      discs: Object.fromEntries(Object.entries(discs).filter(([id]) => !deaths.some((d) => d.i == id)).map(([k, v]) => [k, { ...v }])),
      discDeaths: deaths.map((d) => ({ f: 0, m: 4, ...d })),
    };
    for (const d of deaths) delete discs[d.i];
    events.push(...det.step({ step: n++, state, settings, extra: { bumps, arrowHits, arrowClashes } }));
  }
  function wait(k) { for (let i = 0; i < k; i++) step(); }
  function nextRound() {
    rc++; fte = -1; lscr = -1;
    for (const id of [0, 1, 2, 3]) discs[id] = { team: teams[id] ?? 1, lhid: -1, lht: 0 };
  }
  const kills = () => events.filter((e) => e.type === "kill" || e.type === "death");
  return { step, wait, nextRound, events, kills };
}

test("a same-step bump and death credits the bumper", () => {
  const g = game();
  g.step();
  g.step({ bumps: [[0, 1]], deaths: [{ i: 1 }] });
  assert.deepEqual(g.kills().map((k) => [k.type, k.killer, k.victim]), [["kill", 0, 1]]);
});

test("bonk's own last hitter credits a later death while its timer runs", () => {
  const g = game();
  g.step({ bumps: [[0, 1]] });
  g.step({ lhid: { 1: { lhid: 0, lht: 40 } } });
  g.step({ deaths: [{ i: 1 }] });
  assert.equal(g.kills()[0].killer, 0);
});

test("no credit once bonk's timer has run out", () => {
  const g = game();
  g.step({ lhid: { 1: { lhid: 0, lht: 1 } } });
  g.step({ deaths: [{ i: 1 }] });
  assert.equal(g.kills()[0].type, "death");
  assert.equal(g.kills()[0].killer, null);
});

test("assists: earlier hitters inside the window, FFA included, once each", () => {
  const g = game();
  g.step({ bumps: [[2, 1]] });
  g.step({ bumps: [[2, 1]] });
  g.step({ bumps: [[3, 1]] });
  g.wait(10);
  g.step({ bumps: [[0, 1]], deaths: [{ i: 1 }] });
  const k = g.kills()[0];
  assert.equal(k.killer, 0);
  assert.deepEqual(k.assisters, [2, 3]);
});

test("a bump older than bonk's 120-step timer doesn't assist", () => {
  const g = game();
  g.step({ bumps: [[2, 1]] });
  g.wait(125);
  g.step({ bumps: [[0, 1]], deaths: [{ i: 1 }] });
  assert.deepEqual(g.kills()[0].assisters, []);
});

test("team games: the victim's teammates never assist", () => {
  const g = game({ tea: true, teams: { 0: 2, 1: 3, 2: 3, 3: 2 } });
  g.step({ arrowHits: [{ shooter: 2, victim: 1 }] }); // a teammate's arrow (bonk disables these anyway)
  g.step({ bumps: [[3, 1]] });
  g.step({ bumps: [[0, 1]], deaths: [{ i: 1 }] });
  assert.deepEqual(g.kills()[0].assisters, [3]);
});

test("death with no killer has no assisters", () => {
  const g = game();
  g.step({ bumps: [[2, 1]] });
  g.wait(130);
  g.step({ deaths: [{ i: 1 }] });
  assert.equal(g.kills()[0].type, "death");
  assert.deepEqual(g.kills()[0].assisters, []);
});

test("Death Arrows: the arrow's shooter gets the kill", () => {
  const g = game({ mo: "ard" });
  g.step({ bumps: [[2, 1]] });
  g.step({ arrowHits: [{ shooter: 0, victim: 1 }], deaths: [{ i: 1, m: 1 }] });
  const k = g.kills()[0];
  assert.equal(k.killer, 0);
  assert.equal(k.cause, "arrow");
  assert.deepEqual(k.assisters, [2]);
});

test("Arrows: a push by an arrow credits its shooter when nobody bumped", () => {
  const g = game({ mo: "ar" });
  g.step({ arrowHits: [{ shooter: 3, victim: 1 }] });
  g.wait(20);
  g.step({ deaths: [{ i: 1 }] });
  assert.equal(g.kills()[0].killer, 3);
  assert.equal(g.kills()[0].via, "arrow");
});

test("Arrows: a later bump beats an arrow; the arrow shooter assists", () => {
  const g = game({ mo: "ar" });
  g.step({ arrowHits: [{ shooter: 3, victim: 1 }] });
  g.step({ bumps: [[0, 1]], lhid: { 1: { lhid: 0, lht: 120 } } });
  g.step({ deaths: [{ i: 1 }] });
  assert.equal(g.kills()[0].killer, 0);
  assert.deepEqual(g.kills()[0].assisters, [3]);
});

test("round end, winner and match end come from bonk's own fields", () => {
  const g = game({ wl: 2 });
  g.step();
  g.step({ endRound: 0 });
  g.wait(3);
  g.nextRound();
  g.step();
  g.step({ endRound: 0 });
  const types = g.events.map((e) => e.type);
  assert.deepEqual(types, ["roundStart", "roundEnd", "roundStart", "roundEnd", "matchEnd"]);
  assert.equal(g.events.at(-1).winner, 0);
});

test("a draw has no winner and doesn't end the match", () => {
  const g = game({ wl: 1 });
  g.step();
  g.step({ endRound: null });
  const end = g.events.find((e) => e.type === "roundEnd");
  assert.equal(end.winner, null);
  assert.ok(!g.events.some((e) => e.type === "matchEnd"));
});

test("only bonk's built-in modes count", () => {
  const base = { map: {}, gt: 2, wl: 3, q: false, tl: false, tea: false, ga: "b", bal: [] };
  for (const mo of ["b", "bs", "ar", "ard", "sp", "v"]) assert.equal(classifyMode({ ...base, mo }).builtIn, true, mo);
  assert.equal(classifyMode({ ...base, mo: "f", ga: "f" }).builtIn, false, "Football isn't hooked yet");
  assert.equal(classifyMode({ ...base, mo: "gmm" }).builtIn, false);
  assert.equal(classifyMode({ ...base, mo: "b", GMMode: {} }).builtIn, false, "unknown settings mean a mod");
});

test("Death Arrows: an arrow that deflects the killing arrow assists", () => {
  const g = game({ mo: "ard" });
  g.step({ arrowClashes: [[3, 0]] }); // player 3's arrow knocks player 0's arrow
  g.wait(30);
  g.step({ arrowHits: [{ shooter: 0, victim: 1 }], deaths: [{ i: 1, m: 1 }] });
  const k = g.kills()[0];
  assert.equal(k.killer, 0);
  assert.deepEqual(k.assisters, [3]);
  assert.deepEqual(k.deflectors, [3]);
});

test("Death Arrows: deflections count with player collisions off (no bumps at all)", () => {
  const g = game({ mo: "ard" });
  g.step({ arrowClashes: [[0, 2]] }); // 0's arrow hits 2's arrow, then 2's arrow kills 1
  g.step({ arrowHits: [{ shooter: 2, victim: 1 }], deaths: [{ i: 1, m: 1 }] });
  assert.equal(g.kills()[0].killer, 2);
  assert.deepEqual(g.kills()[0].assisters, [0]);
});

test("deflections: not older than an arrow lives, never the victim, own arrows don't count", () => {
  const g = game({ mo: "ard" });
  g.step({ arrowClashes: [[3, 0]] });
  g.wait(160); // longer than an arrow's 150-step life
  g.step({ arrowClashes: [[1, 0], [0, 0]] }); // the victim's own arrow, and 0's two arrows
  g.step({ arrowHits: [{ shooter: 0, victim: 1 }], deaths: [{ i: 1, m: 1 }] });
  assert.deepEqual(g.kills()[0].assisters, []);
});

test("deflections: a victim's teammate's arrow doesn't assist in team games", () => {
  const g = game({ mo: "ard", tea: true, teams: { 0: 2, 1: 3, 2: 3, 3: 2 } });
  g.step({ arrowClashes: [[2, 0], [3, 0]] });
  g.step({ arrowHits: [{ shooter: 0, victim: 1 }], deaths: [{ i: 1, m: 1 }] });
  assert.deepEqual(g.kills()[0].assisters, [3]);
});

test("bump kills don't pick up arrow deflections", () => {
  const g = game({ mo: "ard" });
  g.step({ arrowClashes: [[3, 0]] });
  g.step({ bumps: [[0, 1]], deaths: [{ i: 1 }] });
  assert.deepEqual(g.kills()[0].assisters, []);
});
