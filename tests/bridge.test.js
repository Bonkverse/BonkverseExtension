const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makePage, load, deliverMessage } = require("./helpers/page");

// Objects made inside the fake page belong to another realm; compare by value.
const plain = (v) => JSON.parse(JSON.stringify(v));

function mainPage() {
  const frameWindow = {};
  const win = makePage("main", { elements: { maingameframe: { contentWindow: frameWindow } } });
  load(win, "core/bonkverse-core.js");
  return { win, frameWindow };
}

function gameFrame() {
  const win = makePage("game");
  load(win, "core/bonkverse-core.js");
  return win;
}

test("roles are detected from the frame", () => {
  assert.equal(mainPage().win.bonkverse.role, "main");
  assert.equal(gameFrame().bonkverse.role, "game");
});

test("game-frame events are forwarded to the top page", () => {
  const win = gameFrame();
  win.bonkverse.emit("kill", { killer: 1, victim: 2 });
  assert.equal(win.top.messages.length, 1);
  const { data, targetOrigin } = win.top.messages[0];
  assert.deepEqual(plain(data), { channel: "bonkverse:v1", event: "kill", payload: { killer: 1, victim: 2 } });
  assert.equal(targetOrigin, "https://bonk.io", "never posted to other origins");
});

test("events with unclonable payloads stay in the game frame", () => {
  const win = gameFrame();
  let local = 0;
  win.bonkverse.on("networkEngineCreated", () => local++);
  win.bonkverse.emit("networkEngineCreated", { engine: { send() {} } });
  win.bonkverse.emit("networkEngineCreated", { engine: { send() {} } });
  assert.equal(local, 2, "local listeners still run");
  assert.equal(win.top.messages.length, 0);
});

test("main page re-emits forwarded events to its own listeners", () => {
  const { win, frameWindow } = mainPage();
  const got = [];
  win.bonkverse.on("roundEnd", (p) => got.push(p));
  deliverMessage(win, { data: { channel: "bonkverse:v1", event: "roundEnd", payload: { round: 3 } }, source: frameWindow });
  assert.deepEqual(plain(got), [{ round: 3 }]);
});

test("main page ignores messages from other origins, other windows or other channels", () => {
  const { win, frameWindow } = mainPage();
  let count = 0;
  win.bonkverse.on("kill", () => count++);
  const data = { channel: "bonkverse:v1", event: "kill", payload: {} };
  deliverMessage(win, { data, origin: "https://evil.example", source: frameWindow });
  deliverMessage(win, { data, source: {} });
  deliverMessage(win, { data: { ...data, channel: "other" }, source: frameWindow });
  assert.equal(count, 0);
});

test("hooksStatus is sticky: late listeners get the last value", () => {
  const { win, frameWindow } = mainPage();
  deliverMessage(win, {
    data: { channel: "bonkverse:v1", event: "hooksStatus", payload: { status: "safe" } },
    source: frameWindow,
  });
  let seen = null;
  win.bonkverse.on("hooksStatus", (s) => (seen = s));
  assert.deepEqual(plain(seen), { status: "safe" });
  assert.deepEqual(plain(win.bonkverse.last("hooksStatus")), { status: "safe" });
});

test("a throwing listener doesn't stop the others", () => {
  const win = gameFrame();
  let ran = false;
  win.bonkverse.on("kill", () => {
    throw new Error("bad mod");
  });
  win.bonkverse.on("kill", () => (ran = true));
  win.bonkverse.emit("kill", {});
  assert.ok(ran);
});

test("version comes from the <html> data attribute written by core/version.js", () => {
  const win = gameFrame();
  assert.equal(win.bonkverse.version, "9.9.9");
});

test("state stored on window.bonkverse before the core loads is kept", () => {
  const win = makePage("main", { elements: {} });
  win.bonkverse = { tournament: { queue: [] }, on: "not a function" };
  load(win, "core/bonkverse-core.js");
  assert.deepEqual(plain(win.bonkverse.tournament), { queue: [] });
  assert.equal(typeof win.bonkverse.on, "function", "core methods win");
});
