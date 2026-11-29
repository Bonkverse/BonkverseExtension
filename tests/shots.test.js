const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShotTracker, accuracy } = require("../core/shots.js");

function game({ tea = false } = {}) {
  const st = createShotTracker();
  let n = 0;
  const out = [];
  const discs = { 0: { team: 2 }, 1: { team: 3 }, 2: { team: 2 } };
  const step = (projectiles, extra = {}) => {
    out.push(...st.step({ step: n++, state: { rc: 1, discs, projectiles }, settings: { tea }, extra }));
  };
  return { step, out, outcomes: () => out.filter((s) => s.type === "shot").map((s) => `${s.player}:${s.outcome}`) };
}
const arrow = (did, fte = 150) => ({ type: "arrow", did, fte });

test("an arrow that touches an enemy is a hit, once", () => {
  const g = game();
  g.step([arrow(0)]);
  g.step([arrow(0, 149)], { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  g.step([arrow(0, 148)], { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  g.step([]);
  assert.deepEqual(g.outcomes(), ["0:hit"]);
});

test("an arrow that hits another arrow and never reaches anyone is blocked", () => {
  const g = game();
  g.step([arrow(0), arrow(1)]);
  g.step([arrow(0, 149), arrow(1, 149)], { arrowClashes: [{ a: 0, b: 1, ia: 0, ib: 1 }] });
  g.step([null, arrow(1, 148)]);
  g.step([]);
  assert.deepEqual(g.outcomes(), ["0:blocked", "1:blocked"]);
});

test("a deflected arrow that still hits is a hit", () => {
  const g = game();
  g.step([arrow(0)]);
  g.step([arrow(0, 149)], { arrowClashes: [{ a: 0, b: 1, ia: 0, ib: 5 }] });
  g.step([arrow(0, 148)], { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  g.step([]);
  assert.deepEqual(g.outcomes(), ["0:hit"]);
});

test("an arrow that runs out or leaves is a miss", () => {
  const g = game();
  g.step([arrow(0)]);
  g.step([arrow(0, 149)]);
  g.step([]);
  assert.deepEqual(g.outcomes(), ["0:miss"]);
});

test("hitting yourself or a teammate isn't a hit", () => {
  const g = game({ tea: true });
  g.step([arrow(0), arrow(2)]);
  g.step([arrow(0, 149), arrow(2, 149)], { arrowHits: [{ shooter: 0, victim: 2, arrow: 0 }, { shooter: 2, victim: 2, arrow: 1 }] });
  g.step([]);
  assert.deepEqual(g.outcomes(), ["0:miss", "2:miss"]);
});

test("a new arrow in the same slot finishes the old one", () => {
  const g = game();
  g.step([arrow(0)]);
  g.step([arrow(1)]); // slot 0 now holds a new arrow from player 1
  assert.deepEqual(g.outcomes(), ["0:miss"]);
});

test("accuracy leaves blocked shots out", () => {
  assert.equal(accuracy({ fired: 10, hits: 3, blocked: 4 }), 0.5);
  assert.equal(accuracy({ fired: 0 }), null);
});

test("fire and first hit are reported the moment they happen", () => {
  const g = game();
  g.step([arrow(0)]);
  assert.deepEqual(g.out.map((e) => e.type), ["fire"]);
  g.step([arrow(0, 149)], { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  g.step([arrow(0, 148)], { arrowHits: [{ shooter: 0, victim: 1, arrow: 0 }] });
  assert.deepEqual(g.out.map((e) => e.type), ["fire", "hit"], "one hit event per arrow");
  assert.equal(g.out[0].firedStep, g.out[1].firedStep);
});
