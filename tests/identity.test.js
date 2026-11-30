const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createIdentity, STORE_KEY } = require("../background/identity.js");

const ME = { account: "Alice", main: "Alice", group: ["Alice", "AliceAlt"], connected_for_wear: true, source: "bonk_remember" };

/** A fake site: answers are queued per path; every call is recorded. */
function setup(answers = {}, opts = {}) {
  const calls = [];
  // Logged in on bonk.io as Alice unless a test says otherwise.
  const data = { [STORE_KEY]: { bonk: "bonk" in opts ? opts.bonk : "Alice" } };
  let clock = opts.now || 1_000_000;
  const storage = {
    async get(k) { return k in data ? { [k]: structuredClone(data[k]) } : {}; },
    async set(o) { Object.assign(data, structuredClone(o)); },
  };
  const fetch = async (url, init) => {
    const path = url.replace("https://bonkverse.io/api/ext/v1/", "");
    calls.push({ url, path, init, body: init.body ? JSON.parse(init.body) : null });
    const queue = answers[path] || [];
    const a = queue.length > 1 ? queue.shift() : queue[0];
    if (!a) throw new Error("network down");
    return { status: a.status, json: async () => a.json };
  };
  let n = 0;
  const id = createIdentity({
    fetch,
    storage,
    now: () => clock,
    random: () => `install-${++n}`,
    digest: async (t) => `h:${t}`,
  });
  return { id, calls, data, tick: (ms) => { clock += ms; } };
}

const ok = (d, status = 200) => ({ status, json: { ok: true, data: d } });
const fail = (error, status, extra = {}) => ({ status, json: { ok: false, error, ...extra } });

test("a remember-me token signs in once and the key never reaches state()", async () => {
  const { id, calls, data } = setup({ "session/": [ok({ key: "bvx_secret", ...ME }, 201)] });

  const s = await id.onRememberToken("tok-1");

  assert.equal(s.signedIn, true);
  assert.equal(s.account, "Alice");
  assert.deepEqual(s.group, ["Alice", "AliceAlt"]);
  assert.ok(!JSON.stringify(s).includes("bvx_secret"));
  assert.ok(!JSON.stringify(s).includes("tok-1"));
  assert.deepEqual(calls[0].body, { remember_token: "tok-1", install_id: "install-1" });
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(data[STORE_KEY].keys.Alice.key, "bvx_secret");

  await id.onRememberToken("tok-1");
  assert.equal(calls.length, 1, "the same token isn't sent again");
});

test("the install id stays the same across calls", async () => {
  const { id, calls } = setup({ "session/": [ok({ key: "k1", ...ME }, 201), ok({ key: "k2", ...ME, account: "Bob" }, 201)] });
  await id.onRememberToken("tok-1");
  await id.onRememberToken("tok-2");
  assert.equal(calls[0].body.install_id, calls[1].body.install_id);
});

test("it follows whoever is logged in on bonk.io", async () => {
  const bob = { ...ME, account: "Bob", main: "Bob", group: ["Bob"] };
  const { id, calls } = setup({ "session/": [ok({ key: "k1", ...ME }, 201), ok({ key: "k2", ...bob }, 201)] });
  await id.onRememberToken("tok-alice");
  await id.setBonkAccount("Bob");
  await id.onRememberToken("tok-bob");

  // Back to Alice: her link is still here, no call.
  let s = await id.setBonkAccount("alice");
  assert.deepEqual([s.signedIn, s.account, s.bonkAccount], [true, "Alice", "alice"]);
  assert.equal(calls.length, 2);

  // Logged out: nobody, but both links stay on this browser.
  s = await id.setBonkAccount(null);
  assert.deepEqual([s.signedIn, s.bonkAccount, s.account], [false, null, null]);
  assert.deepEqual(s.linkedHere.sort(), ["Alice", "Bob"]);

  // An account never linked here: playing as it, not signed in.
  s = await id.setBonkAccount("Carol");
  assert.deepEqual([s.signedIn, s.bonkAccount, s.account], [false, "Carol", "Carol"]);
});

test("nothing acts for an account that isn't logged in", async () => {
  const { id, calls } = setup({ "session/": [ok({ key: "k1", ...ME }, 201)], "wear/": [ok({})] });
  await id.onRememberToken("tok-alice");
  await id.setBonkAccount(null);
  assert.deepEqual(await id.wear(7), { ok: false, error: "unauthorized" });
  assert.equal(calls.filter((c) => c.path === "wear/").length, 0);
});

test("a bonk.io tab loading or closing only clears what it said itself", async () => {
  const { id } = setup({ "session/": [ok({ key: "k1", ...ME }, 201)] });
  await id.setBonkAccount("Alice", { tabId: 1 });
  await id.onRememberToken("tok-alice");
  assert.equal((await id.setBonkAccount(null, { tabId: 2, loading: true })).signedIn, true, "another tab loading");
  assert.equal((await id.tabClosed(2)).signedIn, true, "another tab closing");
  assert.equal((await id.tabClosed(1)).signedIn, false, "the logged-in tab closing");
});

test("bonk.io busy: waits retry_after before trying again", async () => {
  const { id, calls, tick } = setup({ "session/": [fail("paused", 503, { retry_after: 120 }), ok({ key: "k", ...ME }, 201)] });
  await id.onRememberToken("tok");
  await id.onRememberToken("tok");
  assert.equal(calls.length, 1);
  tick(121_000);
  assert.equal((await id.onRememberToken("tok")).signedIn, true);
  assert.equal(calls.length, 2);
});

test("a token bonk.io refused isn't sent again, a new one is", async () => {
  const { id, calls } = setup({ "session/": [fail("remember_token_rejected", 401), ok({ key: "k", ...ME }, 201)] });
  const s = await id.onRememberToken("old");
  assert.equal(s.error, "remember_token_rejected");
  await id.onRememberToken("old");
  assert.equal(calls.length, 1);
  assert.equal((await id.onRememberToken("new")).signedIn, true);
});

test("the site's sign-in being off waits hours, not seconds", async () => {
  const { id, calls, tick } = setup({ "session/": [{ status: 404, json: null }] });
  assert.equal((await id.onRememberToken("tok")).error, "not_found");
  tick(60 * 60 * 1000);
  await id.onRememberToken("tok");
  assert.equal(calls.length, 1);
});

test("the network failing waits a minute", async () => {
  const { id, calls, tick } = setup({});
  assert.equal((await id.onRememberToken("tok")).error, "unavailable");
  tick(30_000);
  await id.onRememberToken("tok");
  assert.equal(calls.length, 1);
  tick(31_000);
  await id.onRememberToken("tok");
  assert.equal(calls.length, 2);
});

test("signing out tells the site, forgets keys, and stops signing in by itself", async () => {
  const { id, calls, data } = setup({ "session/": [ok({ key: "bvx_a", ...ME }, 201)], "signout/": [ok({})] });
  await id.onRememberToken("tok");

  const s = await id.signOut();

  assert.equal(s.signedIn, false);
  assert.equal(s.signedOut, true);
  const out = calls.find((c) => c.path === "signout/");
  assert.equal(out.init.headers.Authorization, "Bearer bvx_a");
  assert.deepEqual(data[STORE_KEY].keys, {});
  await id.onRememberToken("another-token");
  assert.equal(calls.filter((c) => c.path === "session/").length, 1, "no automatic sign-in after a sign-out");
});

test("after Sign out, a typed bonk.io login signs back in; bonk's automatic one doesn't", async () => {
  const { id, calls } = setup({
    "session/": [ok({ key: "bvx_a", ...ME }, 201), ok({ key: "bvx_b", ...ME }, 201)],
    "signout/": [ok({})],
  });
  await id.onRememberToken("tok");
  await id.signOut();

  assert.equal((await id.onRememberToken("auto-tok")).signedIn, false);
  const s = await id.onRememberToken("typed-tok", { typed: true });

  assert.equal(s.signedIn, true);
  assert.equal(s.signedOut, false);
  const sessions = calls.filter((c) => c.path === "session/");
  assert.equal(sessions.length, 2);
  assert.equal(sessions[1].body.typed, true);
  assert.equal(sessions[0].body.typed, undefined);
});

test("the site saying signed_out stops the automatic sign-in too", async () => {
  const { id, calls } = setup({ "session/": [fail("signed_out", 403)] });
  assert.equal((await id.onRememberToken("tok")).signedOut, true);
  await id.onRememberToken("tok2");
  assert.equal(calls.length, 1);
});

test("connecting signs in and lets the automatic sign-in run again", async () => {
  const { id, calls } = setup({
    "connect/": [ok({ key: "bvx_c", ...ME, source: "site_connect" }, 201)],
    "session/": [ok({ key: "bvx_r", ...ME }, 201)],
    "signout/": [ok({})],
  });
  await id.signOut();

  const r = await id.connect("ABCD-EFGH");

  assert.equal(r.ok, true);
  assert.equal(r.state.signedIn, true);
  assert.equal(r.state.signedOut, false);
  assert.deepEqual(calls.find((c) => c.path === "connect/").body, { code: "ABCD-EFGH", install_id: "install-1" });
  await id.onRememberToken("tok");
  assert.equal(calls.filter((c) => c.path === "session/").length, 1);
});

test("a connect code that doesn't work says why", async () => {
  const { id } = setup({ "connect/": [fail("code_expired", 410)] });
  const r = await id.connect("ABCD-EFGH");
  assert.deepEqual([r.ok, r.error, r.state.signedIn], [false, "code_expired", false]);
});

test("refresh drops a key the site no longer accepts", async () => {
  const { id } = setup({ "session/": [ok({ key: "k", ...ME }, 201)], "me/": [fail("unauthorized", 401)] });
  await id.onRememberToken("tok");
  assert.equal((await id.refresh()).signedIn, false);
});

test("refresh keeps the key when the site can't be reached", async () => {
  const { id } = setup({ "session/": [ok({ key: "k", ...ME }, 201)] });
  await id.onRememberToken("tok");
  assert.equal((await id.refresh()).signedIn, true);
});

test("a connect and a token arriving together don't overwrite each other", async () => {
  const bob = { ...ME, account: "Bob", main: "Bob", group: ["Bob"] };
  const { id, data } = setup({
    "connect/": [ok({ key: "kc", ...ME, source: "site_connect" }, 201)],
    "session/": [ok({ key: "kb", ...bob }, 201)],
  });
  await Promise.all([id.connect("ABCD-EFGH"), id.onRememberToken("tok-bob")]);
  assert.deepEqual(Object.keys(data[STORE_KEY].keys).sort(), ["Alice", "Bob"]);
});

test("wear sends the skin with the key", async () => {
  const { id, calls } = setup({ "session/": [ok({ key: "k", ...ME }, 201)], "wear/": [ok({ account: "Alice", slot: 2, skin_id: 7 })] });
  await id.onRememberToken("tok");
  const r = await id.wear(7, 2);
  assert.equal(r.ok, true);
  const w = calls.find((c) => c.path === "wear/");
  assert.deepEqual(w.body, { skin_id: 7, slot: 2 });
  assert.equal(w.init.headers.Authorization, "Bearer k");
});

test("Link asks bonkverse.io for the account playing on bonk.io", async () => {
  const { id } = setup({}, { bonk: "Arc Box" });
  assert.equal((await id.state()).connectUrl, "https://bonkverse.io/extension/connect/?account=Arc%20Box");
  await id.setBonkAccount(null);
  assert.equal((await id.state()).connectUrl, "https://bonkverse.io/extension/connect/");
});
