const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const { makePage, load } = require("./helpers/page");

// A miniature alpha2s.js: one "physics class" whose name the PhysicsClass
// regex can find (`;Q[1]={discs:`), inside a callback that ends with "});"
// like the real file, so INJECT_REGEX finds its insertion point.
const FAKE_BONK = [
  "(function(f){f()})(function(){",
  "var Q=function(){};",
  "Q.prototype.step=function(a,b,c,d,e){return{discs:[],scores:[],rl:0}};",
  "Q[1]={discs:[]};",
  "window.__getQ=function(){return Q};",
  "window.__originalStep=Q.prototype.step;",
  "});",
].join("");

// Same, but nothing the required PhysicsClass regex can match.
const UNKNOWN_BONK = "(function(f){f()})(function(){var Z=function(){};window.__ran=true;});";

function gameFrame(extra = {}) {
  const win = makePage("game", extra);
  load(win, "core/bonkverse-core.js", "core/game-hooks.js", "boot.js");
  return win;
}

function statusOf(win) {
  return win.bonkverse.hooks;
}

test("boot registers exactly one injector in the game frame", () => {
  const win = gameFrame();
  assert.equal(win.bonkCodeInjectors.length, 1);
  assert.equal(typeof win.bonkCodeInjectors[0], "function");
});

test("hooks a source where PhysicsClass is found", () => {
  const win = gameFrame();
  const out = win.bonkCodeInjectors[0](FAKE_BONK);
  assert.notEqual(out, FAKE_BONK);
  assert.ok(out.includes("__BONKVERSE_HOOKED__"));
  assert.equal(statusOf(win).status, "partial", "other hooks are optional and missing in the fake source");
  assert.ok(statusOf(win).found.includes("PhysicsClass"));

  // Running the patched source exposes the class and patches step().
  vm.runInContext(out, win);
  assert.equal(typeof win.PhysicsClass, "function");
  assert.notEqual(win.PhysicsClass.prototype.step, win.__originalStep, "step() is wrapped by the post-hook");
  // The closure's own name now goes through the Proxy.
  const Q = win.__getQ();
  assert.ok(new Q() instanceof win.PhysicsClass);
});

test("safe mode: a missing required hook leaves bonk's source untouched", () => {
  const win = gameFrame();
  const out = win.bonkCodeInjectors[0](UNKNOWN_BONK);
  assert.equal(out, UNKNOWN_BONK);
  assert.equal(statusOf(win).status, "safe");
  assert.match(statusOf(win).reason, /PhysicsClass/);
});

test("safe mode is reported to the main page", () => {
  const win = gameFrame();
  win.bonkCodeInjectors[0](UNKNOWN_BONK);
  const sent = win.top.messages.map((m) => m.data).find((d) => d.event === "hooksStatus");
  assert.ok(sent, "hooksStatus crosses the bridge");
  assert.equal(sent.payload.status, "safe");
  assert.equal(sent.channel, "bonkverse:v1");
});

test("the injector doesn't patch twice", () => {
  const win = gameFrame();
  const once = win.bonkCodeInjectors[0](FAKE_BONK);
  const twice = win.bonkCodeInjectors[0](once);
  assert.equal(twice, once);
});

test("other mods resetting window.bonkCodeInjectors don't drop our injector", () => {
  const win = gameFrame();
  const ours = win.bonkCodeInjectors[0];
  const theirs = (src) => src + ";/*theirs*/";
  vm.runInContext("window.bonkCodeInjectors = [];", win);
  win.bonkCodeInjectors.push(theirs);
  assert.equal(win.bonkCodeInjectors.length, 2);
  assert.equal(win.bonkCodeInjectors[0], ours);
  assert.equal(win.bonkCodeInjectors[1], theirs);
});

test("an injector list created before ours is kept, in order", () => {
  const win = makePage("game");
  const earlier = (src) => src;
  vm.runInContext("window.bonkCodeInjectors = [];", win);
  win.bonkCodeInjectors.push(earlier);
  load(win, "core/bonkverse-core.js", "core/game-hooks.js", "boot.js");
  assert.equal(win.bonkCodeInjectors.length, 2);
  assert.equal(win.bonkCodeInjectors[0], earlier);
});

// ── run-injectors.js: the file rules.json redirects alpha2s.js to ─────────

async function runRunner(win) {
  load(win, "core/run-injectors.js");
  // The runner is async (fetch); let it finish.
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
}

test("runner fetches alpha2s.js, applies every injector in order and runs it", async () => {
  const win = gameFrame({ fetchText: FAKE_BONK });
  const order = [];
  win.bonkCodeInjectors.push((src) => {
    order.push("other mod");
    return src + "window.__otherMod=true;";
  });
  // Wrap ours to record order without changing it.
  const ours = win.bonkCodeInjectors[0];
  win.bonkCodeInjectors[0] = (src) => {
    order.push("bonkverse");
    return ours(src);
  };

  await runRunner(win);
  assert.deepEqual(order, ["bonkverse", "other mod"]);
  assert.equal(typeof win.PhysicsClass, "function", "patched bonk source ran");
  assert.equal(win.__otherMod, true, "the other mod's change ran too");
  assert.equal(win.document.head.children.length, 1);
});

test("runner survives a throwing injector", async () => {
  const win = gameFrame({ fetchText: FAKE_BONK });
  win.bonkCodeInjectors.push(() => {
    throw new Error("broken mod");
  });
  await runRunner(win);
  assert.equal(typeof win.PhysicsClass, "function", "game still loads with our hooks");
});

test("runner does nothing if another injector already loaded the game", async () => {
  const win = gameFrame({ fetchText: FAKE_BONK });
  win.__bonkCodeInjectorsRan = "someone-else";
  await runRunner(win);
  assert.equal(win.document.head.children.length, 0);
});

test("runner in safe mode still loads bonk unmodified", async () => {
  const win = gameFrame({ fetchText: UNKNOWN_BONK });
  await runRunner(win);
  assert.equal(win.__ran, true);
  assert.equal(win.bonkverse.hooks.status, "safe");
});
