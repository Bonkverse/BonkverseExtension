const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createUpdates, compare } = require("../background/updates.js");

function setup({ answer = { latest: "1.2.0", chrome_url: "https://c", firefox_url: "https://f" }, current = "1.1.0", browserName = "chrome", requestUpdateCheck, fail = false } = {}) {
  const data = {};
  const calls = [];
  let clock = 1_000_000;
  let reloaded = false;
  const u = createUpdates({
    fetch: async (url) => {
      calls.push(url);
      if (fail) throw new Error("down");
      return { json: async () => ({ ok: true, data: answer }) };
    },
    storage: { get: async (k) => (k in data ? { [k]: structuredClone(data[k]) } : {}), set: async (o) => Object.assign(data, structuredClone(o)) },
    now: () => clock,
    current,
    browserName,
    requestUpdateCheck,
    reload: () => { reloaded = true; },
  });
  return { u, calls, tick: (ms) => { clock += ms; }, reloaded: () => reloaded };
}

test("versions compare by number, not text", () => {
  assert.equal(compare("1.10.0", "1.9.2"), 1);
  assert.equal(compare("1.2", "1.2.0"), 0);
  assert.equal(compare("1.1.0", "1.2.0"), -1);
});

test("an older copy is told to update, with its browser's store page", async () => {
  const chrome = await setup().u.state();
  assert.deepEqual(chrome, { current: "1.1.0", latest: "1.2.0", outdated: true, canUpdateNow: false, storeUrl: "https://c" });
  const firefox = await setup({ browserName: "firefox" }).u.state();
  assert.equal(firefox.storeUrl, "https://f");
});

test("up to date, or no version set on the site: no reminder", async () => {
  assert.equal((await setup({ current: "1.2.0" }).u.state()).outdated, false);
  assert.equal((await setup({ current: "1.3.0" }).u.state()).outdated, false);
  assert.equal((await setup({ answer: { latest: null } }).u.state()).outdated, false);
});

test("asks the site at most once a day; an hour after a failure", async () => {
  const { u, calls, tick } = setup();
  await u.state();
  await u.state();
  assert.equal(calls.length, 1);
  tick(24 * 60 * 60 * 1000 + 1);
  await u.state();
  assert.equal(calls.length, 2);

  const down = setup({ fail: true });
  await down.u.state();
  down.tick(30 * 60 * 1000);
  await down.u.state();
  assert.equal(down.calls.length, 1);
  down.tick(31 * 60 * 1000);
  await down.u.state();
  assert.equal(down.calls.length, 2);
});

test("Update now: Chrome fetches the update and restarts the extension", async () => {
  const { u, reloaded } = setup({ requestUpdateCheck: async () => ({ status: "update_available", version: "1.2.0" }) });
  assert.equal((await u.state()).canUpdateNow, true);
  assert.deepEqual(await u.updateNow(), { ok: true });
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(reloaded(), true);
});

test("Update now when the browser has nothing yet: the store page instead", async () => {
  const { u } = setup({ requestUpdateCheck: async () => ({ status: "no_update" }) });
  await u.state();
  assert.deepEqual(await u.updateNow(), { ok: false, reason: "no_update", storeUrl: "https://c" });
  const ff = setup({ browserName: "firefox" });
  await ff.u.state();
  assert.deepEqual(await ff.u.updateNow(), { ok: false, reason: "store", storeUrl: "https://f" });
});
