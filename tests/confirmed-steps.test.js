const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createConfirmedSteps } = require("../core/confirmed-steps.js");

// A tiny stand-in for bonk's session: steps[i] states and a step() that
// builds the next one. `inputs` is whatever bonk would pass for that step.
function session({ lag = 3 } = {}) {
  const out = [];
  const late = [];
  const cs = createConfirmedSteps({ lag, onStep: (c) => out.push(c), onLate: (l) => late.push(l) });
  const steps = [];
  const start = (index = 0) => {
    steps[index] = { n: index, v: 0 };
    cs.seed(steps[index], index);
  };
  const compute = (i, inputs = "x") => {
    const next = { n: i + 1, v: inputs };
    cs.computed(steps[i], inputs, null, { mo: "b" }, next, { bumps: [] });
    steps[i + 1] = next;
  };
  return { cs, out, late, steps, start, compute };
}

test("a step is confirmed only once it is LAG steps behind the newest", () => {
  const s = session({ lag: 3 });
  s.start(0);
  for (let i = 0; i < 3; i++) s.compute(i);
  assert.deepEqual(s.out.map((c) => c.step), [0], "only the seed state so far");
  s.compute(3);
  assert.deepEqual(s.out.map((c) => c.step), [0, 1]);
});

test("a re-simulated step replaces the earlier one before it is confirmed", () => {
  const s = session({ lag: 3 });
  s.start(0);
  for (let i = 0; i < 3; i++) s.compute(i, "guess");
  // A late input for step 1 arrives: bonk re-simulates 1..3.
  for (let i = 1; i < 3; i++) s.compute(i, "real");
  for (let i = 3; i < 6; i++) s.compute(i, "real");
  const two = s.out.find((c) => c.step === 2);
  assert.equal(two.inputs, "real");
  assert.equal(new Set(s.out.map((c) => c.step)).size, s.out.length, "each step once");
  assert.equal(s.late.length, 0);
});

test("re-simulating an already confirmed step is reported, not re-emitted", () => {
  const s = session({ lag: 2 });
  s.start(0);
  for (let i = 0; i < 6; i++) s.compute(i);
  const before = s.out.length;
  s.compute(1, "very late");
  assert.equal(s.out.length, before);
  assert.deepEqual(s.late.map((l) => l.step), [2]);
});

test("step calls on states it never saw are ignored (bonk's replay player)", () => {
  const s = session({ lag: 1 });
  s.start(0);
  s.cs.computed({ stranger: true }, "x", null, {}, { n: 99 }, null);
  s.compute(0);
  s.compute(1);
  assert.deepEqual(s.out.map((c) => c.step), [0, 1]);
});

test("joining mid-game starts the stream at bonk's step number", () => {
  const s = session({ lag: 2 });
  s.start(500);
  for (let i = 500; i < 504; i++) s.compute(i);
  assert.deepEqual(s.out.map((c) => c.step), [500, 501, 502]);
});

test("end() hands out what's left; nothing after that", () => {
  const s = session({ lag: 5 });
  s.start(0);
  for (let i = 0; i < 4; i++) s.compute(i);
  s.cs.end();
  assert.deepEqual(s.out.map((c) => c.step), [0, 1, 2, 3, 4]);
  s.compute(4);
  assert.equal(s.out.length, 5);
});

test("a new seed starts a fresh stream", () => {
  const s = session({ lag: 1 });
  s.start(0);
  for (let i = 0; i < 3; i++) s.compute(i);
  s.start(0);
  s.compute(0);
  assert.equal(s.out.at(-1).session, 2);
});
