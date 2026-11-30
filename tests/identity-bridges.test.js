const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makePage, load, deliverMessage } = require("./helpers/page");

const plain = (v) => JSON.parse(JSON.stringify(v));
const flush = () => new Promise((r) => setImmediate(r));

function page({ origin = "https://bonk.io", cookie = "", local = {}, answer = async () => ({}) } = {}) {
  const win = makePage("main");
  win.location.origin = origin;
  const sent = [];
  const posted = [];
  win.document.cookie = cookie;
  win.document.addEventListener = () => {};
  win.document.hidden = false;
  win.localStorage = { getItem: (k) => (k in local ? local[k] : null) };
  win.postMessage = (data, targetOrigin) => posted.push({ data: plain(data), targetOrigin });
  win.setInterval = () => 0;
  win.chrome = { runtime: { id: "abc", sendMessage: async (m) => { sent.push(plain(m)); return answer(m); } } };
  return { win, sent, posted };
}

test("the watcher hands bonk.io's remember-me cookie to the background", async () => {
  const { win, sent } = page({ cookie: "other=1; rememberToken=abc%3D123; x=2" });
  load(win, "core/identity-watcher.js");
  await flush();
  assert.deepEqual(sent, [{ type: "identity:rememberToken", token: "abc=123" }]);
});

test("the watcher falls back to localStorage, and sends nothing without a token", async () => {
  const a = page({ local: { rememberToken: "from-storage" } });
  load(a.win, "core/identity-watcher.js");
  await flush();
  assert.deepEqual(a.sent, [{ type: "identity:rememberToken", token: "from-storage" }]);

  const b = page();
  load(b.win, "core/identity-watcher.js");
  await flush();
  assert.deepEqual(b.sent, []);
});

test("the page can ask who is signed in, and gets no key", async () => {
  const state = { signedIn: true, account: "Alice" };
  const { win, sent, posted } = page({ answer: async (m) => (m.type === "identity:get" ? state : undefined) });
  load(win, "core/identity-watcher.js");
  deliverMessage(win, { data: { channel: "bonkverse:identity", id: "q1", op: "get" } });
  await flush();
  assert.deepEqual(sent.at(-1), { type: "identity:get" });
  assert.deepEqual(posted, [{ data: { channel: "bonkverse:identity-reply", id: "q1", ok: true, value: state }, targetOrigin: "https://bonk.io" }]);
});

test("the page can ask whether there's an update", async () => {
  const { win, sent, posted } = page({ answer: async (m) => (m.type === "updates:get" ? { outdated: true } : undefined) });
  load(win, "core/identity-watcher.js");
  deliverMessage(win, { data: { channel: "bonkverse:identity", id: "u1", op: "updates" } });
  await flush();
  assert.deepEqual(sent.at(-1), { type: "updates:get" });
  assert.deepEqual(posted.at(-1).data, { channel: "bonkverse:identity-reply", id: "u1", ok: true, value: { outdated: true } });
});

test("the page can't ask for anything else, or from another origin", async () => {
  const { win, sent } = page();
  load(win, "core/identity-watcher.js");
  deliverMessage(win, { data: { channel: "bonkverse:identity", id: "q", op: "signOut" } });
  deliverMessage(win, { data: { channel: "bonkverse:identity", id: "q", op: "get" }, origin: "https://evil.example" });
  await flush();
  assert.deepEqual(sent, []);
});

test("the connect bridge trades the page's code once and answers every repeat", async () => {
  const { win, sent, posted } = page({
    origin: "https://bonkverse.io",
    answer: async () => ({ ok: true, state: { account: "Alice" } }),
  });
  load(win, "core/connect-bridge.js");
  for (let i = 0; i < 3; i++) deliverMessage(win, { data: { type: "bonkverse-ext:connect", code: "ABCD-EFGH" }, origin: "https://bonkverse.io" });
  await flush();
  assert.deepEqual(sent, [{ type: "identity:connect", code: "ABCD-EFGH" }]);
  assert.equal(posted.length, 3);
  assert.deepEqual(posted[0], { data: { type: "bonkverse-ext:connected", account: "Alice" }, targetOrigin: "https://bonkverse.io" });
});

test("the connect bridge reports a failed code", async () => {
  const { win, posted } = page({ origin: "https://bonkverse.io", answer: async () => ({ ok: false, error: "code_expired" }) });
  load(win, "core/connect-bridge.js");
  deliverMessage(win, { data: { type: "bonkverse-ext:connect", code: "ABCD-EFGH" }, origin: "https://bonkverse.io" });
  await flush();
  assert.deepEqual(posted[0].data, { type: "bonkverse-ext:connect-failed", error: "code_expired" });
});

test("the connect bridge ignores other origins and odd codes", async () => {
  const { win, sent } = page({ origin: "https://bonkverse.io" });
  load(win, "core/connect-bridge.js");
  deliverMessage(win, { data: { type: "bonkverse-ext:connect", code: "ABCD-EFGH" }, origin: "https://evil.example" });
  deliverMessage(win, { data: { type: "bonkverse-ext:connect", code: 12345678 }, origin: "https://bonkverse.io" });
  deliverMessage(win, { data: { type: "bonkverse-ext:connect", code: "x".repeat(200) }, origin: "https://bonkverse.io" });
  await flush();
  assert.deepEqual(sent, []);
});

test("bonkverse.identity.get() asks the watcher and resolves its answer", async () => {
  const win = makePage("main");
  const posted = [];
  win.postMessage = (data, targetOrigin) => posted.push({ data, targetOrigin });
  load(win, "core/bonkverse-core.js");
  const pending = win.bonkverse.identity.get();
  const { data, targetOrigin } = posted[0];
  assert.equal(targetOrigin, "https://bonk.io");
  assert.deepEqual(plain(data).op, "get");
  deliverMessage(win, { data: { channel: "bonkverse:identity-reply", id: data.id, ok: true, value: { account: "Alice" } } });
  assert.deepEqual(plain(await pending), { account: "Alice" });
});

test("the page hears when the sign-in changes", async () => {
  const win = makePage("main");
  win.postMessage = () => {};
  load(win, "core/bonkverse-core.js");
  const seen = [];
  const stop = win.bonkverse.identity.onChange((v) => seen.push(plain(v)));
  deliverMessage(win, { data: { channel: "bonkverse:identity-changed", value: { signedIn: true, account: "Alice" } } });
  deliverMessage(win, { data: { channel: "bonkverse:identity-changed", value: { signedIn: false } }, origin: "https://evil.example" });
  stop();
  deliverMessage(win, { data: { channel: "bonkverse:identity-changed", value: { signedIn: false } } });
  assert.deepEqual(seen, [{ signedIn: true, account: "Alice" }]);
});

test("the watcher tells the page when the background's state changes", async () => {
  const { win, posted } = page({ answer: async (m) => (m.type === "identity:get" ? { signedIn: true, account: "Alice" } : undefined) });
  let onChanged;
  win.chrome.storage = { onChanged: { addListener: (fn) => { onChanged = fn; } } };
  load(win, "core/identity-watcher.js");
  await onChanged({ other: {} }, "local");
  await onChanged({ identity: {} }, "local");
  await flush();
  assert.deepEqual(posted.map((p) => p.data), [{ channel: "bonkverse:identity-changed", value: { signedIn: true, account: "Alice" } }]);
});
