const { test } = require("node:test");
const assert = require("node:assert/strict");
const { cleanLayers } = require("../mods/kill-tracker/avatar.js");

test("skin layers: bonk's own limits (bad ids, huge numbers) are skipped, not fatal", () => {
  const shapes = [null, "data:a", "data:b"];
  const ok = { id: 1, scale: -0.3, angle: 10, x: 1, y: 2, flipX: 1, flipY: false, color: 255 };
  const out = cleanLayers({ layers: [ok, { ...ok, id: 99 }, { ...ok, x: 1e6 }, { ...ok, scale: NaN }, null] }, shapes);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: 1, scale: 0.3, angle: 10, x: 1, y: 2, flipX: true, flipY: false, color: 255 });
});

test("at most 16 layers, like bonk", () => {
  const shapes = [null, "data:a"];
  const layers = Array.from({ length: 20 }, () => ({ id: 1, scale: 0.2, angle: 0, x: 0, y: 0, color: 0 }));
  assert.equal(cleanLayers({ layers }, shapes).length, 16);
});
