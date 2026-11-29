const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const H = require("../mods/kill-tracker/history.js");
const { makePage, load } = require("./helpers/page");

// A tracker game as core/game-hooks.js builds it.
function trackerGame(over = {}) {
  return {
    id: "g1", startedAt: 1000, endedAt: 5000,
    gameNumber: 1, winnerId: 0, winnerName: "Ana", abandoned: false,
    isTeamMode: false, finalScores: { 0: 3, 1: 1 },
    mode: { mode: "b", builtIn: true, reason: "" },
    rounds: [
      { roundNumber: 1, endStep: 300, winnerId: 0, winnerName: "Ana", kills: [
        { step: 100, killer: 0, killerName: "Ana", victim: 1, victimName: "Ben", assisters: [2], assisterNames: ["Cy"], cause: "out of bounds", _round: {} },
        { step: 200, killer: null, killerName: null, victim: 2, victimName: "Cy", assisters: [], assisterNames: [], cause: "death zone" },
      ] },
      { roundNumber: 2, winnerId: null, winnerName: null, kills: [] },
    ],
    ...over,
  };
}
const kt = { getScoreName: (id) => ["Ana", "Ben", "Cy"][id] };

test("a snapshot has names filled in and no links back to the tracker", () => {
  const snap = H.snapshotGame(trackerGame(), kt);
  assert.deepEqual(snap.finalScores, [{ name: "Ana", score: 3 }, { name: "Ben", score: 1 }]);
  assert.equal(snap.rounds[0].kills[0].killerName, "Ana");
  assert.deepEqual(snap.rounds[0].kills[0].assisterNames, ["Cy"]);
  assert.equal(snap.rounds[0].kills[1].killerName, null);
  assert.doesNotThrow(() => JSON.stringify(snap), "no circular _round reference");
  assert.equal(JSON.stringify(snap).includes("_round"), false);
});

test("round states: won, live, not finished, draw", () => {
  const g = trackerGame({ winnerId: null, winnerName: null });
  assert.equal(H.snapshotGame(g, kt, true).rounds[1].state, "live", "last round of the current game");
  assert.equal(H.snapshotGame(g, kt, false).rounds[1].state, "unfinished", "game no longer being played");
  assert.equal(H.snapshotGame(g, kt, true).rounds[0].state, "won");
  const draw = trackerGame();
  draw.rounds[0].winnerName = null;
  assert.equal(H.snapshotGame(draw, kt).rounds[0].state, "draw");
});

test("only finished games are saved; winner 0 counts as a winner", () => {
  assert.equal(H.isFinished(trackerGame({ winnerId: 0 })), true);
  assert.equal(H.isFinished(trackerGame({ winnerId: null, abandoned: true })), true);
  assert.equal(H.isFinished(trackerGame({ winnerId: null, abandoned: false })), false);
});

test("merging keeps one copy per game, oldest first, capped", () => {
  const a = H.snapshotGame(trackerGame({ id: "a", startedAt: 1 }), kt);
  const b = H.snapshotGame(trackerGame({ id: "b", startedAt: 2 }), kt);
  const c = H.snapshotGame(trackerGame({ id: "c", startedAt: 3 }), kt);
  const merged = H.mergeHistory([b, a], [b, c], 2);
  assert.deepEqual(merged.map((g) => g.id), ["b", "c"]);
  assert.deepEqual(H.mergeHistory(undefined, [a]).map((g) => g.id), ["a"]);
  assert.deepEqual(H.mergeHistory([{ junk: true }, null], []), [], "unknown entries are dropped");
});

// ── Storage bridge: page ↔ isolated world ───────────────────────────────────

// One window shared by the page (bonkverse.store) and the content script
// (storage-bridge.js), with postMessage delivered asynchronously like a browser.
function pageWithBridge() {
  const win = makePage("main");
  const data = {};
  win.postMessage = (msg, origin) => {
    assert.equal(origin, "https://bonk.io");
    setImmediate(() => win.dispatchEvent({ type: "message", data: structuredClone(msg), origin: "https://bonk.io", source: win }));
  };
  win.chrome = {
    storage: {
      local: {
        async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
        async set(obj) { Object.assign(data, structuredClone(obj)); },
        async remove(key) { delete data[key]; },
      },
    },
  };
  load(win, "core/bonkverse-core.js", "core/storage-bridge.js");
  return { win, data };
}

test("the page saves and reads history through the bridge", async () => {
  const { win, data } = pageWithBridge();
  const store = win.bonkverse.store;
  assert.equal(await store.get("killTracker.history"), undefined);
  assert.equal(await store.set("killTracker.history", [{ id: "x" }]), true);
  assert.deepEqual(data["killTracker.history"], [{ id: "x" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(await store.get("killTracker.history"))), [{ id: "x" }]);
  assert.equal(await store.remove("killTracker.history"), true);
  assert.equal("killTracker.history" in data, false);
});

test("the bridge refuses keys it doesn't know", async () => {
  const { win, data } = pageWithBridge();
  assert.equal(await win.bonkverse.store.set("extensionToken", "steal-me"), false);
  assert.deepEqual(data, {});
});

test("without the bridge, the store gives up instead of hanging", async () => {
  const win = makePage("main");
  win.postMessage = () => {};
  load(win, "core/bonkverse-core.js");
  const realSetTimeout = win.setTimeout;
  win.setTimeout = (fn) => realSetTimeout(fn, 0); // don't wait the real 3 s
  vm.runInContext("void 0", win);
  assert.equal(await win.bonkverse.store.get("killTracker.history"), undefined);
});

test("game totals and per-player K/D/A include assists", () => {
  const snap = H.snapshotGame(trackerGame(), kt);
  assert.equal(H.totalKills(snap), 1);
  assert.equal(H.totalAssists(snap), 1);
  assert.deepEqual(H.countRound(snap.rounds[0]), { kills: 1, assists: 1, blocks: 0, feats: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(H.playerStats(snap))), [
    { name: "Ana", kills: 1, deaths: 0, assists: 0, blocks: 0, feats: 0 },
    { name: "Cy", kills: 0, deaths: 1, assists: 1, blocks: 0, feats: 0 },
    { name: "Ben", kills: 0, deaths: 1, assists: 0, blocks: 0, feats: 0 },
  ]);
});

test("blocks are saved with the round and counted per player", () => {
  const g = trackerGame();
  g.rounds[0].blocks = [{ blockerName: "Cy", shooterName: "Ben", targetName: "Ana", _round: {} }];
  const snap = JSON.parse(JSON.stringify(H.snapshotGame(g, kt)));
  assert.deepEqual(snap.rounds[0].blocks, [{ blockerName: "Cy", shooterName: "Ben", targetName: "Ana" }]);
  assert.equal(H.totalBlocks(snap), 1);
  assert.equal(H.playerStats(snap).find((p) => p.name === "Cy").blocks, 1);
});

// ── Match summary helpers ──────────────────────────────────────────────────
const S = require("../mods/kill-tracker/history.js");
const sumGame = {
  meName: "Ana",
  rounds: [
    { roundNumber: 1, startStep: 0, endStep: 300, kills: [
      { step: 30, killerName: "Ana", victimName: "Ben", assisterNames: [] },
      { step: 60, killerName: "Ana", victimName: "Cy", assisterNames: ["Ben"] },
      { step: 90, killerName: "Ben", victimName: "Ana", assisterNames: [] },
    ], blocks: [{ blockerName: "Cy" }], feats: [{ key: "long_range", playerName: "Ana" }, { key: "streak", playerName: "Ana", milestone: true }] },
    { roundNumber: 2, startStep: 400, endStep: 700, kills: [
      { step: 450, killerName: "Ana", victimName: "Ben", assisterNames: [] },
    ], blocks: [], feats: [] },
  ],
};

test("matchStats: totals, best streak and K/D, whole match or one round", () => {
  const all = S.matchStats(sumGame);
  const ana = all.find((p) => p.name === "Ana");
  assert.deepEqual([ana.kills, ana.deaths, ana.assists, ana.feats, ana.bestStreak, ana.kd, ana.me], [3, 1, 0, 1, 2, 3, true]);
  assert.equal(all[0].name, "Ana");
  assert.equal(all.find((p) => p.name === "Cy").blocks, 1);
  const r2 = S.matchStats(sumGame, 1);
  assert.deepEqual(r2.map((p) => [p.name, p.kills, p.deaths]), [["Ana", 1, 0], ["Ben", 0, 1]]);
});

test("perRound: one player's kills and deaths by round", () => {
  assert.deepEqual(S.perRound(sumGame, "Ana"), [{ round: 1, kills: 2, deaths: 1 }, { round: 2, kills: 1, deaths: 0 }]);
});

test("killTimeline: running counts in seconds, with round marks", () => {
  const t = S.killTimeline(sumGame);
  assert.equal(t.seconds, true);
  const ana = t.series.find((s) => s.name === "Ana");
  assert.deepEqual(ana.points.map((p) => p.y), [0, 1, 2, 3, 3]);
  assert.equal(ana.points[1].x, 1);
  assert.equal(t.maxX, 700 / 30);
  assert.deepEqual(t.rounds.map((r) => r.label), ["R1", "R2"]);
});

test("killTimeline: old games without steps fall back to kill order", () => {
  const old = { rounds: [{ roundNumber: 1, kills: [{ killerName: "A", victimName: "B" }, { killerName: "A", victimName: "B" }] }] };
  const t = S.killTimeline(old);
  assert.equal(t.seconds, false);
  assert.deepEqual(t.series[0].points.map((p) => [p.x, p.y]), [[0, 0], [1, 1], [2, 2], [2, 2]]);
});
