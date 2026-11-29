// End to end: a fake alpha2s.js goes through our injector, a fake session
// plays a round with a rollback, and the Kill Tracker sees each kill once.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const { makePage, load, GAME_SCRIPTS } = require("./helpers/page");

// Q is the physics class (found by `;Q[1]={discs:`), LH the session handler
// (found by `new LH(null)`). step() reads window.__script[n] for what
// happens at step n: bumps (through the contact listener), deaths, round end.
const FAKE_BONK = `(function(f){f()})(function(){
var Q=function(){};
Q.prototype.step=function(s,inputs,admin,len,gs){
  if(!Q.contactListener)Q.contactListener={BeginContact:function(){}};
  var n=s.n+1, ev=(window.__script||{})[n]||{};
  var discs={};
  for(var id in s.discs){var d=s.discs[id];discs[id]={team:d.team,lhid:d.lhid,lht:d.lht>0?d.lht-1:0};if(discs[id].lht==0)discs[id].lhid=-1;}
  (ev.bumps||[]).forEach(function(p){
    var c={IsEnabled:function(){return true},GetFixtureA:function(){return{GetBody:function(){return{GetUserData:function(){return{type:'disc',arrayID:p[0]}}}}}},GetFixtureB:function(){return{GetBody:function(){return{GetUserData:function(){return{type:'disc',arrayID:p[1]}}}}}}};
    Q.contactListener.BeginContact(c);
    discs[p[0]].lhid=p[1];discs[p[0]].lht=120;discs[p[1]].lhid=p[0];discs[p[1]].lht=120;
  });
  var deaths=[];(ev.deaths||[]).forEach(function(i){deaths.push({i:i,f:0,m:4});delete discs[i];});
  var scores=s.scores.slice(),fte=s.fte>0?s.fte-1:s.fte,lscr=s.lscr;
  if(ev.endRound!=null){fte=90;lscr=ev.endRound;scores[ev.endRound]=(scores[ev.endRound]||0)+1;}
  return {n:n,rc:s.rc,fte:fte,lscr:lscr,scores:scores,discs:discs,discDeaths:deaths,players:s.players};
};
Q[1]={discs:[]};
function LH(room){this.go=function(){};this.goInProgress=function(){};this.destroy=function(){};}
if(false){new LH(null);}
window.__Q=function(){return Q};
window.__LH=function(){return LH};
});`;

function playedGame({ lag } = {}) {
  const win = makePage("game");
  load(win, ...GAME_SCRIPTS);
  const out = win.bonkCodeInjectors[0](FAKE_BONK);
  assert.ok(win.bonkverse.hooks.found.includes("GenericGameSessionHandler"));
  vm.runInContext(out, win);

  const kills = [];
  win.bonkverse.on("kill", (k) => kills.push(k));
  const ended = [];
  win.bonkverse.on("matchEnd", (m) => ended.push(m));

  const LH = win.__LH();
  const Q = win.__Q();
  const session = new LH({ room: true });
  const physics = new Q();
  const settings = { map: {}, gt: 2, wl: 1, q: false, tl: false, tea: false, ga: "b", mo: "b", bal: [] };
  const players = [{ userName: "Ana" }, { userName: "Ben" }, { userName: "Cy" }];
  const steps = [{ n: 0, rc: 1, fte: -1, lscr: -1, scores: [], players, discs: { 0: { team: 1, lhid: -1, lht: 0 }, 1: { team: 1, lhid: -1, lht: 0 }, 2: { team: 1, lhid: -1, lht: 0 } }, discDeaths: [] }];
  session.go(steps[0], 0, 0, 0, settings, players, []);
  const run = (from, to) => {
    for (let i = from; i < to; i++) steps[i + 1] = physics.step(steps[i], [], null, 30, settings, 1, false, null);
  };
  return { win, kills, ended, session, run, lag };
}

test("a kill seen twice because of a rollback counts once, with its assist", () => {
  const g = playedGame();
  g.win.__script = { 45: { bumps: [[2, 1]] }, 50: { bumps: [[0, 1]], deaths: [1] }, 100: { endRound: 0 } };
  g.run(0, 70);
  g.run(40, 70); // a late input: bonk re-simulates 40..70
  g.run(70, 250);
  assert.equal(g.kills.length, 1);
  assert.equal(g.kills[0].killerName, "Ana");
  assert.equal(g.kills[0].victimName, "Ben");
  assert.deepEqual([...g.kills[0].assisterNames], ["Cy"]);
  const kt = g.win.top.bonkKillTracker;
  assert.deepEqual(JSON.parse(JSON.stringify(kt.getRows().map((r) => [r.player, r.kills, r.deaths, r.assists]))), [
    ["Ana", 1, 0, 0],
    ["Cy", 0, 0, 1],
    ["Ben", 0, 1, 0],
  ]);
  assert.equal(g.ended.length, 1);
  assert.equal(g.ended[0].winnerName, "Ana");
  assert.equal(kt.session.games[0].rounds[0].winnerName, "Ana");
});

test("leaving the game hands out the last unconfirmed steps", () => {
  const g = playedGame();
  g.win.__script = { 10: { bumps: [[0, 1]], deaths: [1] } };
  g.run(0, 20); // fewer steps than the confirmation lag
  assert.equal(g.kills.length, 0);
  g.session.destroy();
  assert.equal(g.kills.length, 1);
});

test("the main-menu tutorial handler isn't tracked", () => {
  const g = playedGame();
  const tutorial = new (g.win.__LH())(null);
  const before = g.win.top.bonkKillTracker.session.games.length;
  tutorial.go({ n: 0 }, 0, 0, 0, { mo: "b" }, [], []);
  assert.equal(g.win.top.bonkKillTracker.session.games.length, before);
});

test("confirmedStep stays inside the game frame", () => {
  const g = playedGame();
  g.win.__script = {};
  g.run(0, 200);
  assert.ok(!g.win.top.messages.some((m) => m.data.event === "confirmedStep"));
});

// ── Live pass: the Kill Tracker updates on the newest step ───────────────

const rows = (win) => JSON.parse(JSON.stringify(win.top.bonkKillTracker.getRows().map((r) => [r.player, r.kills, r.deaths, r.assists])));

test("a kill shows in the Kill Tracker right away and counts as confirmed later", () => {
  const g = playedGame();
  const live = [];
  g.win.bonkverse.on("killLive", (k) => live.push(k));
  g.win.__script = { 50: { bumps: [[0, 1]], deaths: [1] } };
  g.run(0, 51); // the kill step is the newest step: no wait
  assert.equal(live.length, 1);
  assert.deepEqual(rows(g.win), [["Ana", 1, 0, 0], ["Ben", 0, 1, 0]]);
  assert.equal(g.win.top.bonkKillTracker.pendingFeedEvents.length, 1, "feed line queued");
  assert.equal(g.kills.length, 0, "not confirmed yet");
  g.run(51, 200);
  assert.equal(g.kills.length, 1, "confirmed once");
  assert.deepEqual(rows(g.win), [["Ana", 1, 0, 0], ["Ben", 0, 1, 0]], "no double count");
  assert.equal(g.win.top.bonkKillTracker.session.games[0].rounds[0].kills[0].confirmed, true);
});

test("a rollback that changes the killer corrects the Kill Tracker", () => {
  const g = playedGame();
  const corrected = [];
  g.win.bonkverse.on("killCorrected", (c) => corrected.push(c));
  g.win.__script = { 50: { bumps: [[0, 1]], deaths: [1] } };
  g.run(0, 60);
  assert.deepEqual(rows(g.win), [["Ana", 1, 0, 0], ["Ben", 0, 1, 0]]);
  // A late input: it was really Cy who bumped Ben. bonk re-simulates 40..60.
  g.win.__script = { 50: { bumps: [[2, 1]], deaths: [1] } };
  g.run(40, 200);
  assert.deepEqual(rows(g.win), [["Cy", 1, 0, 0], ["Ben", 0, 1, 0]]);
  assert.equal(corrected.length, 1);
  assert.equal(corrected[0].removed.killerName, "Ana");
  assert.equal(corrected[0].added.killerName, "Cy");
  assert.equal(g.kills.length, 1);
  assert.equal(g.kills[0].killerName, "Cy");
});

test("a rollback that undoes a kill takes it back", () => {
  const g = playedGame();
  g.win.__script = { 50: { bumps: [[0, 1]], deaths: [1] } };
  g.run(0, 60);
  g.win.__script = {}; // Ben actually survived
  g.run(40, 200);
  assert.deepEqual(rows(g.win), []);
  assert.equal(g.win.top.bonkKillTracker.session.games[0].rounds[0].kills.length, 0);
  assert.equal(g.kills.length, 0);
});

test("leaving mid-match marks the game abandoned right away", () => {
  const g = playedGame();
  g.win.__script = {};
  g.run(0, 100);
  const game = g.win.top.bonkKillTracker.session.games[0];
  assert.equal(game.abandoned, false);
  assert.equal(game.rounds[0].endStep, undefined, "round still in progress, not a draw");
  g.session.destroy();
  assert.equal(game.abandoned, true);
});

test("a finished match isn't marked abandoned when you leave", () => {
  const g = playedGame();
  g.win.__script = { 60: { endRound: 0 } };
  g.run(0, 200);
  g.session.destroy();
  const game = g.win.top.bonkKillTracker.session.games[0];
  assert.equal(game.winnerName, "Ana");
  assert.equal(game.abandoned, false);
});

test("a finished game snapshots cleanly for saved history", () => {
  const H = require("../mods/kill-tracker/history.js");
  const g = playedGame();
  g.win.__script = { 45: { bumps: [[2, 1]] }, 50: { bumps: [[0, 1]], deaths: [1] }, 100: { endRound: 0 } };
  g.run(0, 250);
  const kt = g.win.top.bonkKillTracker;
  const game = kt.session.games[0];
  assert.ok(game.id && game.startedAt && game.endedAt);
  assert.equal(H.isFinished(game), true);
  const snap = JSON.parse(JSON.stringify(H.snapshotGame(game, kt)));
  assert.equal(snap.winnerName, "Ana");
  assert.deepEqual(snap.rounds[0].kills[0], { step: 50, killerName: "Ana", victimName: "Ben", assisterNames: ["Cy"], deflectorNames: [], cause: "out of bounds" });
  assert.deepEqual(snap.rounds[0].blocks, []);
  assert.deepEqual(snap.finalScores, [{ name: "Ana", score: 1 }]);
});

test("a block shows right away, is confirmed once, and lands in the round", () => {
  const g = playedGame();
  const kt = g.win.top.bonkKillTracker;
  const settings = { map: {}, gt: 2, wl: 3, q: false, tl: false, tea: false, ga: "b", mo: "ard", bal: [] };
  const discs = { 0: { x: 0, y: 0, xv: 0, yv: 0, team: 1 }, 1: { x: 20, y: 0, xv: 0, yv: 0, team: 1 }, 2: { x: 10, y: -8, xv: 0, yv: 0, team: 1 } };
  const before = { rc: 1, fte: -1, lscr: -1, scores: [], discs, discDeaths: [], projectiles: [null, { x: 4, y: -1, xv: -30, yv: 0, fte: 140, did: 1, team: 1 }] };
  const after = { ...before, projectiles: [] };
  const extra = { bumps: [], arrowHits: [], arrowClashes: [{ a: 0, b: 1, ia: 0, ib: 1 }] };
  const live = [];
  const confirmed = [];
  g.win.bonkverse.on("blockLive", (b) => live.push(b));
  g.win.bonkverse.on("block", (b) => confirmed.push(b));
  const s1 = { step: 500, state: before, settings, extra: { bumps: [], arrowHits: [], arrowClashes: [] } };
  const s2 = { step: 501, state: after, settings, extra };
  kt.onHeadStep(s1);
  kt.onHeadStep(s2);
  assert.equal(live.length, 1);
  assert.equal(kt.getRows().find((r) => r.player === "Ana").blocks, 1);
  assert.equal(kt.pendingFeedEvents.at(-1).kind, "block");
  kt.onConfirmedStep(s1);
  kt.onConfirmedStep(s2);
  assert.equal(confirmed.length, 1);
  assert.equal(kt.getRows().find((r) => r.player === "Ana").blocks, 1, "not counted twice");
  assert.equal(kt._currentRound.blocks[0].confirmed, true);
});

test("debug frames are sent only while the overlay is on", () => {
  const g = playedGame();
  const frames = [];
  g.win.bonkverse.on("debugFrame", (f) => frames.push(f));
  g.win.__script = {};
  g.run(0, 30);
  assert.equal(frames.length, 0);
  g.win.top.bonkKillTracker.debug.enabled = true;
  g.run(30, 60);
  assert.equal(frames.length, 30, "one frame per step");
  const f = frames.at(-1);
  assert.equal(f.players.length, 3);
  assert.equal(f.players[0].name, "Ana");
  assert.equal(f.localId, 0);
  assert.equal(f.blockRange, 6);
  assert.ok(g.win.top.messages.some((m) => m.data.event === "debugFrame"), "frames reach the main page");
});

test("feats: one toast for a trick combo, confirmed once, saved in the round", () => {
  const g = playedGame();
  const kt = g.win.top.bonkKillTracker;
  g.win.bonkverse.settings.set("feats", true); // off by default
  const settings = { map: {}, gt: 2, wl: 3, q: false, tl: false, tea: false, ga: "b", mo: "ard", bal: [] };
  const disc = (x, da = 0) => ({ x, y: 0, xv: 0, yv: 0, da, team: 1 });
  const steps = [];
  let n = 600;
  const push = (state, extra = {}) => steps.push({ step: n++, state: { rc: 1, fte: -1, lscr: -1, scores: [], discDeaths: [], ...state }, settings, extra: { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [], ...extra } });
  // Ana spins her bow a full turn, fires a 105 m/s arrow and kills Ben 30 m away.
  for (let a = 0; a <= 360; a += 30) push({ discs: { 0: disc(0, a % 360), 1: disc(40), 2: disc(20) } });
  push({ discs: { 0: disc(0), 1: disc(40), 2: disc(20) }, projectiles: [{ type: "arrow", did: 0, x: 1, y: 0, xv: 105, yv: 0, fte: 150 }] });
  push({ discs: { 0: disc(0), 1: disc(40), 2: disc(20) }, projectiles: [{ type: "arrow", did: 0, x: 31, y: 0, xv: 105, yv: 0, fte: 149 }] });
  push({ discs: { 0: disc(0), 2: disc(20) }, projectiles: [], discDeaths: [{ i: 1, f: 0, m: 1 }] }, { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  const before = kt.pendingFeedEvents.length;
  for (const s of steps) kt.onHeadStep(s);
  const toasts = kt.pendingFeedEvents.slice(before).filter((e) => e.kind === "feat");
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /^Ana · Triple trick: 360 kill \(360°\) \+ long range 30 m \+ fast arrow 105 m\/s$/);
  assert.equal(toasts[0].raw.tier, "rare");
  assert.equal(toasts[0].raw.items[0].stat.value, 30, "the combo's headline number is the distance");
  for (const s of steps) kt.onConfirmedStep(s);
  const round = kt._currentRound;
  assert.ok(round.feats.length >= 4);
  assert.ok(round.feats.every((f) => f.confirmed), "all confirmed, none duplicated");
  assert.equal(kt.feats[0], 4, "3 parts + the combo");
  assert.equal(kt.pendingFeedEvents.slice(before).filter((e) => e.kind === "feat").length, 1, "no second toast on confirmation");
});

test("milestones: a 5-kill streak shows as yours, is saved apart from feats", () => {
  const g = playedGame();
  const kt = g.win.top.bonkKillTracker;
  g.win.bonkverse.settings.set("feats", true); // off by default
  assert.equal(kt._currentGame.meName, "Ana");
  const settings = { map: {}, gt: 2, wl: 9, q: false, tl: false, tea: false, ga: "b", mo: "ard", bal: [] };
  const disc = (x) => ({ x, y: 0, xv: 0, yv: 0, da: 0, team: 1 });
  let n = 700;
  const base = { rc: 1, fte: -1, lscr: -1, scores: [], discDeaths: [] };
  const step = (state, extra = {}) => kt.onHeadStep({ step: n++, state: { ...base, ...state }, settings, extra: { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [], ...extra } });
  const before = kt.pendingFeedEvents.length;
  for (let i = 0; i < 5; i++) {
    step({ discs: { 0: disc(0), 1: disc(10) } });
    step({ discs: { 0: disc(0) }, discDeaths: [{ i: 1, f: 0, m: 1 }] }, { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
    for (let j = 0; j < 70; j++) step({ discs: { 0: disc(0), 1: disc(10) } });
  }
  const ms = kt.pendingFeedEvents.slice(before).filter((e) => e.raw?.milestone);
  assert.equal(ms.length, 1);
  assert.equal(ms[0].msg, "Ana · Killing spree");
  assert.equal(ms[0].raw.isMe, true);
  const H = require("../mods/kill-tracker/history.js");
  const snap = JSON.parse(JSON.stringify(H.snapshotGame(kt._currentGame, kt, true)));
  assert.equal(snap.meName, "Ana");
  const r = snap.rounds.at(-1);
  assert.equal(H.roundFeats(r).milestones[0].name, "Killing spree");
  assert.equal(H.countRound(r).feats, 0, "milestones aren't counted as feats");
});

test("shots: counted once confirmed, per game and round; 1v1 tag", () => {
  const g = playedGame();
  const kt = g.win.top.bonkKillTracker;
  const settings = { map: {}, gt: 2, wl: 9, q: false, tl: false, tea: false, ga: "b", mo: "ar", bal: [] };
  const discs = { 0: { x: 0, y: 0, xv: 0, yv: 0, team: 1 }, 1: { x: 20, y: 0, xv: 0, yv: 0, team: 1 } };
  let n = 800;
  const step = (projectiles, extra = {}) => {
    const c = { step: n++, state: { rc: 1, fte: -1, lscr: -1, scores: [], discs, discDeaths: [], projectiles }, settings, extra: { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [], ...extra } };
    kt.onHeadStep(c);
    return c;
  };
  const steps = [];
  steps.push(step([{ type: "arrow", did: 0, x: 1, y: 0, xv: 30, yv: 0, fte: 150 }, { type: "arrow", did: 1, x: 19, y: 0, xv: -30, yv: 0, fte: 150 }]));
  steps.push(step([{ type: "arrow", did: 0, x: 2, y: 0, xv: 30, yv: 0, fte: 149 }, { type: "arrow", did: 1, x: 18, y: 0, xv: -30, yv: 0, fte: 149 }], { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] }));
  steps.push(step([]));
  assert.deepEqual(JSON.parse(JSON.stringify(kt.shots)), {}, "nothing saved before confirmation");
  const live = (name) => JSON.parse(JSON.stringify(kt.getRows().find((r) => r.player === name).shots));
  assert.deepEqual(live("Ana"), { fired: 1, hits: 1, blocked: 0, inFlight: 0 }, "the Live table shows the hit at once");
  assert.deepEqual(live("Ben"), { fired: 1, hits: 0, blocked: 0, inFlight: 0 }, "and the miss once the arrow is gone");
  for (const c of steps) kt.onConfirmedStep(c);
  assert.deepEqual(JSON.parse(JSON.stringify(kt.shots)), { 0: { fired: 1, hits: 1, blocked: 0 }, 1: { fired: 1, hits: 0, blocked: 0 } });
  assert.equal(kt._liveShots.size, 0, "confirmed shots replace the live ones");
  assert.deepEqual(live("Ana"), { fired: 1, hits: 1, blocked: 0, inFlight: 0 }, "no double count");
  const H = require("../mods/kill-tracker/history.js");
  const snap = JSON.parse(JSON.stringify(H.snapshotGame(kt._currentGame, kt, true)));
  assert.equal(snap.oneVsOne, true);
  const ana = H.matchStats(snap).find((p) => p.name === "Ana");
  assert.deepEqual([ana.fired, ana.hits, ana.accuracy], [1, 1, 1]);
});

test("live shots: in the air until they land; a rollback-undone arrow is dropped", () => {
  const g = playedGame();
  const kt = g.win.top.bonkKillTracker;
  const settings = { map: {}, gt: 2, wl: 9, q: false, tl: false, tea: false, ga: "b", mo: "ar", bal: [] };
  const discs = { 0: { x: 0, y: 0, xv: 0, yv: 0, team: 1 }, 1: { x: 20, y: 0, xv: 0, yv: 0, team: 1 } };
  const c = (n, projectiles) => ({ step: n, state: { rc: 1, fte: -1, lscr: -1, scores: [], discs, discDeaths: [], projectiles }, settings, extra: { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [] } });
  kt.onHeadStep(c(900, [{ type: "arrow", did: 0, x: 1, y: 0, xv: 30, yv: 0, fte: 150 }]));
  const ana = () => JSON.parse(JSON.stringify(kt.getRows().find((r) => r.player === "Ana")?.shots ?? null));
  assert.deepEqual(ana(), { fired: 1, hits: 0, blocked: 0, inFlight: 1 });
  // The confirmed pass never sees that arrow (a rollback undid it) and moves past its life.
  kt.onConfirmedStep(c(900, []));
  kt.onConfirmedStep(c(1060, []));
  assert.equal(ana(), null, "dropped");
});

test("settings: feats are off by default, so no feat detection runs", () => {
  const g = playedGame();
  const kt = g.win.top.bonkKillTracker;
  assert.equal(g.win.bonkverse.settings.get("feats"), false);
  assert.equal(g.win.bonkverse.settings.get("killFeed"), true);
  const settings = { map: {}, gt: 2, wl: 9, q: false, tl: false, tea: false, ga: "b", mo: "ard", bal: [] };
  const disc = (x) => ({ x, y: 0, xv: 0, yv: 0, da: 0, team: 1 });
  let n = 700;
  const base = { rc: 1, fte: -1, lscr: -1, scores: [], discDeaths: [] };
  const step = (state, extra = {}) => kt.onHeadStep({ step: n++, state: { ...base, ...state }, settings, extra: { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [], ...extra } });
  for (let i = 0; i < 5; i++) {
    step({ discs: { 0: disc(0), 1: disc(10) } });
    step({ discs: { 0: disc(0) }, discDeaths: [{ i: 1, f: 0, m: 1 }] }, { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
    for (let j = 0; j < 70; j++) step({ discs: { 0: disc(0), 1: disc(10) } });
  }
  assert.equal(kt.pendingFeedEvents.filter((e) => e.kind === "feat").length, 0, "no feats or milestones");
  assert.ok(kt.pendingFeedEvents.some((e) => !e.kind && e.raw?.victimName), "kills still tracked");
});
