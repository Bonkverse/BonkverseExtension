const { test } = require("node:test");
const assert = require("node:assert/strict");

function fresh() {
  delete require.cache[require.resolve("../core/settings.js")];
  delete globalThis.__bvSettings;
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  return { S: require("../core/settings.js"), store };
}

test("new players start quiet: only kill messages, the two reminders and the ways to open the panel on", () => {
  const { S } = fresh();
  const on = S.DEFINITIONS.filter((d) => d.type !== "choice" && S.get(d.key)).map((d) => d.key);
  assert.equal(S.get("theme"), "bonkverse");
  assert.deepEqual(on, ["killFeed", "signinReminder", "updateReminder", "topBarButton", "tabKey"]);
});

test("a switch that needs another is off until that one is on", () => {
  const { S } = fresh();
  S.set("featCallouts", true);
  assert.equal(S.enabled("featCallouts"), false, "needs Feats");
  S.set("feats", true);
  assert.equal(S.enabled("featCallouts"), true);
});

test("changes are saved (only what differs from the defaults) and announced", () => {
  const { S, store } = fresh();
  const seen = [];
  S.onChange((k, v) => seen.push([k, v]));
  S.set("feats", true);
  S.set("feats", true); // no change, no event
  assert.deepEqual(seen, [["feats", true]]);
  assert.deepEqual(JSON.parse(store[S.STORE_KEY]), { feats: true });
  S.resetAll();
  assert.equal(S.get("feats"), false);
  assert.deepEqual(JSON.parse(store[S.STORE_KEY]), {});
});

test("saved settings load on the next visit", () => {
  const { S, store } = fresh();
  S.set("killFeed", false);
  const saved = store[S.STORE_KEY];
  delete require.cache[require.resolve("../core/settings.js")];
  delete globalThis.__bvSettings;
  globalThis.localStorage = { getItem: () => saved, setItem() {} };
  const S2 = require("../core/settings.js");
  assert.equal(S2.get("killFeed"), false);
  assert.equal(S2.get("tabKey"), true);
});
