const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makePage, load, deliverMessage } = require("./helpers/page");

const plain = (v) => JSON.parse(JSON.stringify(v));
const flush = () => new Promise((r) => setImmediate(r));

/** A game frame with a fake XMLHttpRequest that answers `reply` on send. */
function frame() {
  const win = makePage("game");
  const posted = [];
  const sessions = [];
  win.postMessage = (data, targetOrigin) => (data.channel === "bonkverse:remember" ? posted : sessions).push({ data: plain(data), targetOrigin });
  win.XMLHttpRequest = function () {
    this.listeners = {};
  };
  win.XMLHttpRequest.prototype.open = function (method, url) { this.url = url; };
  win.XMLHttpRequest.prototype.send = function () {};
  win.XMLHttpRequest.prototype.addEventListener = function (type, fn) { (this.listeners[type] ||= []).push(fn); };
  load(win, "core/remember-tap.js");
  function request(url, body, answer) {
    const xhr = new win.XMLHttpRequest();
    xhr.open("POST", url);
    xhr.send(body);
    xhr.responseText = typeof answer === "string" ? answer : JSON.stringify(answer);
    for (const fn of xhr.listeners.load || []) fn();
  }
  return { win, posted, sessions, request };
}

const LEGACY = "https://bonk2.io/scripts/login_legacy.php";
const AUTO = "https://bonk2.io/scripts/login_auto.php";

test("a password login with Remember me hands over the answer's token", () => {
  const { posted, request } = frame();
  request(LEGACY, "username=Alice&password=secret&remember=true", { r: "success", token: "session", rememberToken: "R".repeat(77) });
  assert.deepEqual(posted, [{ data: { channel: "bonkverse:remember", token: "R".repeat(77), typed: true }, targetOrigin: "https://bonk.io" }]);
  assert.ok(!JSON.stringify(posted).includes("secret"), "never the password");
});

test("bonk's automatic login hands over the token it sent, once it works", () => {
  const { posted, request } = frame();
  request(AUTO, "rememberToken=abc123", { r: "success", token: "session" });
  request(AUTO, "rememberToken=revoked", { r: "fail", e: "not_found" });
  assert.deepEqual(posted.map((p) => p.data.token), ["abc123"]);
  assert.equal(posted[0].data.typed, false, "bonk's automatic login isn't typed");
});

test("bonk's automatic login is read from a JSON or FormData body too", () => {
  const { win, posted, request } = frame();
  request(AUTO, JSON.stringify({ rememberToken: "from-json" }), { r: "success" });
  request(AUTO, { get: (k) => (k === "rememberToken" ? "from-form" : null) }, { r: "success" });
  assert.deepEqual(posted.map((p) => p.data.token), ["from-json", "from-form"]);
});

test("nothing without Remember me, on failures, or for other requests", () => {
  const { posted, request } = frame();
  request(LEGACY, "username=Alice&password=x&remember=false", { r: "success", token: "session", rememberToken: "" });
  request(LEGACY, "username=Alice&password=x", { r: "fail", e: "password" });
  request(LEGACY, "username=Alice&password=x", "<html>error</html>");
  request("https://bonk2.io/scripts/map_get.php", "token=x", { r: "success", rememberToken: "nope" });
  assert.deepEqual(posted, []);
});

test("the relay passes a token to the background once", async () => {
  const win = makePage("game");
  const sent = [];
  win.chrome = { runtime: { id: "abc", sendMessage: async (m) => { sent.push(plain(m)); } } };
  load(win, "core/remember-relay.js");
  const data = { channel: "bonkverse:remember", token: "abc123" };
  deliverMessage(win, { data });
  deliverMessage(win, { data });
  deliverMessage(win, { data, origin: "https://evil.example" });
  deliverMessage(win, { data: { channel: "bonkverse:remember", token: 5 } });
  await flush();
  assert.deepEqual(sent.filter((m) => m.type === "identity:rememberToken"), [{ type: "identity:rememberToken", token: "abc123", typed: false }]);
});

test("the relay always passes a typed login, even the same token again", async () => {
  const win = makePage("game");
  const sent = [];
  win.chrome = { runtime: { id: "abc", sendMessage: async (m) => { sent.push(plain(m)); } } };
  load(win, "core/remember-relay.js");
  deliverMessage(win, { data: { channel: "bonkverse:remember", token: "abc", typed: false } });
  deliverMessage(win, { data: { channel: "bonkverse:remember", token: "abc", typed: true } });
  await flush();
  assert.deepEqual(sent.filter((m) => m.type === "identity:rememberToken").map((m) => m.typed), [false, true]);
});

test("a bonk.io login is announced with the name, never the token", () => {
  const { win, request } = frame();
  const seen = [];
  win.bonkverse = { emit: (name, payload) => seen.push([name, plain(payload)]) };
  request(LEGACY, "username=Alice&password=x", { r: "success", username: "Alice", rememberToken: "" });
  request(AUTO, "rememberToken=secret-token", { r: "success", username: "Alice" });
  assert.deepEqual(seen, [["bonkLogin", { name: "Alice", remembered: false }], ["bonkLogin", { name: "Alice", remembered: true }]]);
  assert.ok(!JSON.stringify(seen).includes("secret-token"));
});


test("who's logged in on bonk.io: nobody at start, the name after a login, nobody after logout", () => {
  const { sessions, request } = frame();
  request(LEGACY, "username=Alice&password=x", { r: "success", username: "Alice" });
  request("https://bonk2.io/scripts/login_clearauto.php", "rememberToken=x", { r: "success" });
  assert.deepEqual(sessions.map((p) => p.data), [
    { channel: "bonkverse:bonk-session", name: null, loading: true },
    { channel: "bonkverse:bonk-session", name: "Alice", loading: false },
    { channel: "bonkverse:bonk-session", name: null, loading: false },
  ]);
});

test("the relay passes who's logged in to the background, never a token", async () => {
  const win = makePage("game");
  const sent = [];
  win.chrome = { runtime: { id: "abc", sendMessage: async (m) => { sent.push(plain(m)); } } };
  load(win, "core/remember-relay.js");
  deliverMessage(win, { data: { channel: "bonkverse:bonk-session", name: "Alice", loading: false } });
  deliverMessage(win, { data: { channel: "bonkverse:bonk-session", name: null, loading: false } });
  await flush();
  assert.deepEqual(sent, [
    { type: "identity:bonkAccount", name: null, loading: true },
    { type: "identity:bonkAccount", name: "Alice", loading: false },
    { type: "identity:bonkAccount", name: null, loading: false },
  ]);
});
