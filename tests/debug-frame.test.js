const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDebugFrames } = require("../core/debug-frame.js");

const names = (id) => ["Ana", "Ben", "Cy"][id] ?? `Disc#${id}`;

function stateAt({ arrows = [], discs } = {}) {
  return {
    ftu: -1, fte: -1, physics: { ppm: 15 },
    discs: discs || {
      0: { x: 10, y: 20, xv: 3, yv: -4, da: 270, ds: 0, team: 1 },
      1: { x: 30, y: 20, xv: 0, yv: 0, da: 0, ds: 40, team: 1 },
    },
    projectiles: arrows,
  };
}

test("players: position, velocity, speed and bow (90° = up), with draw and launch speed", () => {
  const f = createDebugFrames().build({ step: 100, state: stateAt() }, names, 40);
  assert.equal(f.roundTime, 2);
  const [ana, ben] = f.players;
  assert.deepEqual([ana.name, ana.x, ana.y, ana.xv, ana.yv, ana.speed], ["Ana", 10, 20, 3, -4, 5]);
  assert.equal(ana.bow, 90, "bonk's 270° (y down) is straight up");
  assert.equal(ana.draw, 0);
  assert.equal(ana.arrowSpeed, null);
  assert.equal(ben.bow, 0);
  assert.equal(ben.draw, 40);
  assert.equal(ben.arrowSpeed, 55, "launch speed is 15 + draw");
});

test("arrows: flight time from fte, straight and path distance followed per index", () => {
  const frames = createDebugFrames();
  const arrow = (x, y, fte) => ({ type: "arrow", x, y, xv: 30, yv: 0, fte, did: 0 });
  frames.build({ step: 10, state: stateAt({ arrows: [arrow(0, 0, 150)] }) }, names, 0);
  frames.build({ step: 11, state: stateAt({ arrows: [arrow(3, 4, 149)] }) }, names, 0);
  const f = frames.build({ step: 12, state: stateAt({ arrows: [arrow(6, 0, 148)] }) }, names, 0);
  const a = f.arrows[0];
  assert.equal(a.owner, "Ana");
  assert.equal(a.flightTime, 0.1); // 2 steps
  assert.equal(a.straight, 6);
  assert.equal(a.path, 10);  // 5 + 5
  assert.equal(a.speed, 30);
  assert.equal(a.heading, 0);
  assert.equal(a.left, 4.9);
});

test("a new arrow at a reused index starts its distance over", () => {
  const frames = createDebugFrames();
  frames.build({ step: 10, state: stateAt({ arrows: [{ type: "arrow", x: 0, y: 0, xv: 1, yv: 0, fte: 5, did: 0 }] }) }, names, 0);
  const f = frames.build({ step: 20, state: stateAt({ arrows: [{ type: "arrow", x: 50, y: 0, xv: 1, yv: 0, fte: 150, did: 1 }] }) }, names, 0);
  assert.equal(f.arrows[0].owner, "Ben");
  assert.equal(f.arrows[0].path, 0);
  assert.equal(f.arrows[0].straight, 0);
});

test("countdown before the round starts", () => {
  const f = createDebugFrames().build({ step: 5, state: { ...stateAt(), ftu: 45 } }, names, 5);
  assert.equal(f.countdown, 1.5);
});
