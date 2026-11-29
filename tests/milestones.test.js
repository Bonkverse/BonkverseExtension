const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createMilestones } = require("../core/milestones.js");

const keys = (list) => list.map((m) => m.key + ":" + m.value);

test("kill streaks: 5 Killing spree, 10 Rampage, reset by dying", () => {
  const m = createMilestones();
  const out = [];
  for (let i = 0; i < 10; i++) out.push(...m.kill("Ana", "Ben"));
  assert.deepEqual(out.filter((e) => e.key === "streak").map((e) => e.name), ["Killing spree", "Rampage"]);
  assert.equal(out.find((e) => e.name === "Killing spree").tier, "common");
  assert.equal(out.find((e) => e.name === "Rampage").tier, "rare");
  m.kill("Ben", "Ana"); // Ana dies
  const again = [];
  for (let i = 0; i < 5; i++) again.push(...m.kill("Ana", "Cy"));
  assert.deepEqual(again.filter((e) => e.key === "streak").map((e) => e.value), [5], "a new streak can reach 5 again");
  assert.equal(m.stats().find((s) => s.name === "Ana").bestStreak, 10);
});

test("a death nobody is credited with still ends the streak", () => {
  const m = createMilestones();
  for (let i = 0; i < 4; i++) m.kill("Ana", "Ben");
  m.kill(null, "Ana");
  assert.deepEqual(keys(m.kill("Ana", "Ben")).filter((k) => k.startsWith("streak")), []);
});

test("lobby totals fire once per level", () => {
  const m = createMilestones();
  const out = [];
  for (let i = 0; i < 25; i++) out.push(...m.kill("Ana", "Ben"));
  assert.deepEqual(out.filter((e) => e.key === "lobby_kills").map((e) => e.name), ["10 kills this lobby", "25 kills this lobby"]);
  for (let i = 0; i < 10; i++) out.push(...m.block("Cy"));
  assert.deepEqual(keys(out.filter((e) => e.key === "lobby_blocks")), ["lobby_blocks:10"]);
});

test("feat counts: one kind of feat, combo parts included", () => {
  const m = createMilestones();
  const out = [];
  for (let i = 0; i < 4; i++) out.push(...m.feats("Ana", ["long_range"], 1));
  out.push(...m.feats("Ana", ["kill_360", "long_range", "trick_combo"], 1));
  const fc = out.filter((e) => e.key === "feat_count");
  assert.deepEqual(fc.map((e) => e.name), ["5 long-range kills"]);
  assert.equal(fc[0].feat, "long_range");
});

test("lobby feats count what the player saw (a combo once)", () => {
  const m = createMilestones();
  const out = [];
  for (let i = 0; i < 10; i++) out.push(...m.feats("Ana", ["kill_360", "long_range", "trick_combo"], 1));
  assert.deepEqual(keys(out.filter((e) => e.key === "lobby_feats")), ["lobby_feats:10"]);
});

test("a taken-back kill lowers the count without firing again", () => {
  const m = createMilestones();
  const out = [];
  for (let i = 0; i < 10; i++) out.push(...m.kill("Ana", "Ben"));
  m.unkill("Ana");
  out.push(...m.kill("Ana", "Ben"));
  assert.equal(out.filter((e) => e.key === "lobby_kills").length, 1, "10 kills only once");
});

test("a new lobby starts over", () => {
  const m = createMilestones();
  for (let i = 0; i < 10; i++) m.kill("Ana", "Ben");
  m.reset();
  assert.deepEqual(m.stats(), []);
  const out = [];
  for (let i = 0; i < 10; i++) out.push(...m.kill("Ana", "Ben"));
  assert.equal(out.filter((e) => e.key === "lobby_kills").length, 1);
});
