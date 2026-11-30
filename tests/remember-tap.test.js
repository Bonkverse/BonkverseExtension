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

const tokens = (posted) => posted.map((p) => p.data);

test("a password login with Remember me hands over both tokens", () => {
  const { posted, request } = frame();
  request(LEGACY, "username=Alice&password=secret&remember=true", { r: "success", username: "Alice", token: "session-1", rememberToken: "R".repeat(77) });
  assert.deepEqual(posted, [
    {
      data: { channel: "bonkverse:remember", remember: "R".repeat(77), session: "session-1", name: "Alice", typed: true },
      targetOrigin: "https://bonk.io",
    },
  ]);
  assert.ok(!JSON.stringify(posted).includes("secret"), "never the password");
});

test("a password login without Remember me hands over its session token", () => {
  const { posted, request } = frame();
  request(LEGACY, "username=Alice&password=x&remember=false", { r: "success", username: "Alice", token: "session-1", rememberToken: "" });
  assert.deepEqual(tokens(posted), [{ channel: "bonkverse:remember", remember: null, session: "session-1", name: "Alice", typed: true }]);
});

test("bonk's automatic login hands over the token it sent and the new session token, once it works", () => {
  const { posted, request } = frame();
  request(AUTO, "rememberToken=abc123", { r: "success", username: "Alice", token: "session-2" });
  request(AUTO, "rememberToken=revoked", { r: "fail", e: "not_found" });
  assert.deepEqual(tokens(posted), [{ channel: "bonkverse:remember", remember: "abc123", session: "session-2", name: "Alice", typed: false }]);
});

test("bonk's automatic login is read from a JSON or FormData body too", () => {
  const { posted, request } = frame();
  request(AUTO, JSON.stringify({ rememberToken: "from-json" }), { r: "success" });
  request(AUTO, { get: (k) => (k === "rememberToken" ? "from-form" : null) }, { r: "success" });
  assert.deepEqual(posted.map((p) => p.data.remember), ["from-json", "from-form"]);
});

test("nothing on failures, without any token, or for other requests", () => {
  const { posted, request } = frame();
  request(LEGACY, "username=Alice&password=x", { r: "success", username: "Alice", rememberToken: "" });
  request(LEGACY, "username=Alice&password=x", { r: "fail", e: "password" });
  request(LEGACY, "username=Alice&password=x", "<html>error</html>");
  request("https://bonk2.io/scripts/map_get.php", "token=x", { r: "success", token: "nope", rememberToken: "nope" });
  assert.deepEqual(posted, []);
});

test("a token far too long isn't handed over", () => {
  const { posted, request } = frame();
  request(LEGACY, "username=Alice&password=x", { r: "success", username: "Alice", token: "s".repeat(2001), rememberToken: "r".repeat(513) });
  assert.deepEqual(posted, []);
});

function relay() {
  const win = makePage("game");
  const sent = [];
  win.chrome = { runtime: { id: "abc", sendMessage: async (m) => { sent.push(plain(m)); } } };
  load(win, "core/remember-relay.js");
  return { win, sent: () => sent.filter((m) => m.type === "identity:bonkTokens") };
}

test("the relay passes the tokens to the background once", async () => {
  const { win, sent } = relay();
  const data = { channel: "bonkverse:remember", remember: "abc123", session: "s1", name: "Alice" };
  deliverMessage(win, { data });
  deliverMessage(win, { data });
  deliverMessage(win, { data, origin: "https://evil.example" });
  deliverMessage(win, { data: { channel: "bonkverse:remember", remember: 5, session: 6 } });
  await flush();
  assert.deepEqual(sent(), [{ type: "identity:bonkTokens", remember: "abc123", session: "s1", name: "Alice", typed: false }]);
});

test("the relay passes a new session token for the same remember-me token", async () => {
  const { win, sent } = relay();
  deliverMessage(win, { data: { channel: "bonkverse:remember", remember: "abc", session: "s1", name: "Alice" } });
  deliverMessage(win, { data: { channel: "bonkverse:remember", remember: "abc", session: "s2", name: "Alice" } });
  await flush();
  assert.deepEqual(sent().map((m) => m.session), ["s1", "s2"]);
});

test("the relay always passes a typed login, even the same tokens again", async () => {
  const { win, sent } = relay();
  deliverMessage(win, { data: { channel: "bonkverse:remember", remember: "abc", typed: false } });
  deliverMessage(win, { data: { channel: "bonkverse:remember", remember: "abc", typed: true } });
  await flush();
  assert.deepEqual(sent().map((m) => m.typed), [false, true]);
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
