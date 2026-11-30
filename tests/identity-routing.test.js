const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const EXT = "chrome-extension://abc/";

/** Runs background.js with a fake chrome and a fake identity; returns send(). */
function background(name = "Bonkverse (dev)", overrides = {}) {
  let listener;
  const ran = [];
  const opened = [];
  const fakeIdentity = new Proxy({}, {
    get: (_, prop) => (prop === "setApiBase" ? () => {} : prop in overrides ? overrides[prop] : async (...args) => { ran.push([prop, ...args]); return { ran: prop }; }),
  });
  const ctx = {
    console: { log() {} },
    URL, Promise, JSON, TextEncoder,
    crypto: { randomUUID: () => "u", subtle: {} },
    fetch: async () => { throw new Error("no network in tests"); },
    BonkverseIdentity: { createIdentity: () => fakeIdentity },
    BonkverseUpdates: { createUpdates: () => ({ setApiBase() {}, state: async () => ({ ran: "updates.state" }), updateNow: async () => ({ ran: "updates.updateNow" }) }) },
    chrome: {
      runtime: {
        id: "abc",
        getManifest: () => ({ name, version: "1.1.0" }),
        getURL: (p) => EXT + p,
        onMessage: { addListener: (fn) => { listener = fn; } },
        onInstalled: { addListener() {} },
      },
      tabs: { create: async (o) => { opened.push(o.url); } },
      storage: { local: { get: async () => ({}), set: async () => {} } },
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "background.js"), "utf8"), ctx);
  const send = (message, sender) =>
    new Promise((resolve) => {
      const async = listener(message, { id: "abc", frameId: 0, ...sender }, resolve);
      if (!async) resolve("refused");
    });
  return { send, ran, opened, fakeIdentity };
}

const BONK = { url: "https://bonk.io/" };
const POPUP = { url: EXT + "popup.html" };
const CONNECT = { url: "https://bonkverse.io/extension/connect/" };

test("a remember-me token is taken only from bonk.io (its top page or game frame)", async () => {
  const { send, ran } = background();
  const GAME = { url: "https://bonk.io/gameframe-release.html", frameId: 3 };
  assert.deepEqual(await send({ type: "identity:rememberToken", token: "t" }, BONK), { ran: "onRememberToken" });
  assert.deepEqual(await send({ type: "identity:rememberToken", token: "t" }, GAME), { ran: "onRememberToken" });
  assert.equal(await send({ type: "identity:rememberToken", token: "t" }, { url: "https://bonk.io/", frameId: 2 }), "refused");
  assert.equal(await send({ type: "identity:rememberToken", token: "t" }, CONNECT), "refused");
  assert.equal(await send({ type: "identity:rememberToken", token: "t" }, POPUP), "refused");
  assert.equal(ran.length, 2);
  assert.equal(await send({ type: "identity:get" }, GAME), "refused", "the game frame only hands tokens over");
});

test("only the game frame (which sees bonk's login requests) can say typed", async () => {
  const { send, ran } = background();
  await send({ type: "identity:rememberToken", token: "t", typed: true }, { url: "https://bonk.io/gameframe-release.html", frameId: 3 });
  await send({ type: "identity:rememberToken", token: "t", typed: true }, BONK);
  await send({ type: "identity:rememberToken", token: "t", typed: "yes" }, { url: "https://bonk.io/gameframe-release.html", frameId: 3 });
  assert.deepEqual(ran.map((r) => JSON.stringify(r[2])), ['{"typed":true}', '{"typed":false}', '{"typed":false}']);
});

test("who's logged in on bonk.io is taken only from the game frame, with its tab", async () => {
  const { send, ran } = background();
  const GAME = { url: "https://bonk.io/gameframe-release.html", frameId: 3, tab: { id: 42 } };
  assert.deepEqual(await send({ type: "identity:bonkAccount", name: "Alice" }, GAME), { ran: "setBonkAccount" });
  assert.equal(await send({ type: "identity:bonkAccount", name: "Alice" }, BONK), "refused");
  assert.equal(await send({ type: "identity:bonkAccount", name: "Alice" }, POPUP), "refused");
  assert.equal(JSON.stringify(ran.at(-1)), JSON.stringify(["setBonkAccount", "Alice", { tabId: 42, loading: false }]));
});

test("a connect code is taken only from the connect page", async () => {
  const { send } = background();
  assert.deepEqual(await send({ type: "identity:connect", code: "c" }, CONNECT), { ran: "connect" });
  assert.equal(await send({ type: "identity:connect", code: "c" }, { url: "https://bonkverse.io/skins/" }), "refused");
  assert.equal(await send({ type: "identity:connect", code: "c" }, { url: "https://evil.example/extension/connect/" }), "refused");
  assert.equal(await send({ type: "identity:connect", code: "c" }, BONK), "refused");
});

test("only the popup can sign out or refresh; bonk.io may only read", async () => {
  const { send } = background();
  assert.deepEqual(await send({ type: "identity:signOut" }, POPUP), { ran: "signOut" });
  assert.equal(await send({ type: "identity:signOut" }, BONK), "refused");
  assert.equal(await send({ type: "identity:refresh" }, BONK), "refused");
  assert.deepEqual(await send({ type: "identity:get" }, BONK), { ran: "state" });
  assert.deepEqual(await send({ type: "identity:get" }, POPUP), { ran: "state" });
  assert.equal(await send({ type: "identity:get" }, CONNECT), "refused");
});

test("the update check answers the popup and bonk.io only", async () => {
  const { send } = background();
  assert.deepEqual(await send({ type: "updates:get" }, BONK), { ran: "updates.state" });
  assert.deepEqual(await send({ type: "updates:updateNow" }, POPUP), { ran: "updates.updateNow" });
  assert.equal(await send({ type: "updates:get" }, CONNECT), "refused");
  assert.equal(await send({ type: "updates:get" }, { url: "https://bonk.io/gameframe-release.html", frameId: 3 }), "refused");
});

test("messages from other extensions or unknown kinds are refused", async () => {
  const { send } = background();
  assert.equal(await send({ type: "identity:get" }, { ...POPUP, id: "someone-else" }), "refused");
  assert.equal(await send({ type: "identity:wear" }, POPUP), "refused");
  assert.equal(await send(null, POPUP), "refused");
});

test("release builds don't accept a local server's connect page", async () => {
  const { send } = background("Bonkverse");
  assert.equal(await send({ type: "identity:connect", code: "c" }, { url: "http://localhost:8000/extension/connect/" }), "refused");
  const dev = background("Bonkverse (dev)");
  assert.deepEqual(await dev.send({ type: "identity:connect", code: "c" }, { url: "http://localhost:8000/extension/connect/" }), { ran: "connect" });
});

test("a login's tokens are taken only from the game frame, as plain strings", async () => {
  const { send, ran } = background();
  const GAME = { url: "https://bonk.io/gameframe-release.html", frameId: 3 };
  const m = { type: "identity:bonkTokens", remember: "r", session: "s", name: "Alice", typed: true };
  assert.deepEqual(await send(m, GAME), { ran: "onBonkTokens" });
  assert.equal(await send(m, BONK), "refused", "the top page never sees a login's answer");
  assert.equal(await send(m, CONNECT), "refused");
  assert.equal(await send(m, POPUP), "refused");
  await send({ type: "identity:bonkTokens", remember: 5, session: {}, name: 7, typed: "yes" }, GAME);
  assert.deepEqual(JSON.parse(JSON.stringify(ran.map((r) => r[1]))), [
    { remember: "r", session: "s", name: "Alice", typed: true },
    { remember: null, session: null, name: null, typed: false },
  ]);
});

test("Link runs from the popup or bonk.io, and the background opens the page when it must", async () => {
  const { send, opened } = background();
  // The fake identity answers { ran: "link" }: not linked, no connectUrl.
  const r = await send({ type: "identity:link" }, POPUP);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { opened: false });
  assert.equal(await send({ type: "identity:link" }, CONNECT), "refused");
  assert.deepEqual(opened, []);
});

test("Link that can't link opens the connect page from the background", async () => {
  const url = "https://bonkverse.io/extension/connect/?account=Arc%20Box";
  const { send, opened } = background("Bonkverse (dev)", { link: async () => ({ ok: false, connectUrl: url, state: {} }) });
  const r = await send({ type: "identity:link" }, BONK);
  assert.equal(r.opened, true);
  assert.deepEqual(opened, [url]);

  const linked = background("Bonkverse (dev)", { link: async () => ({ ok: true, state: {} }) });
  assert.equal((await linked.send({ type: "identity:link" }, POPUP)).ok, true);
  assert.deepEqual(linked.opened, []);
});
