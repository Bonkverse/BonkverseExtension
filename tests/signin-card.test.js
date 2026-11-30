const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makePage, load } = require("./helpers/page");

/** The main page with a fake bonkverse (events, identity, settings) and fake timers. */
function setup({ state = { bonkAccount: "The Saucy Tulip", signedIn: false, signedOut: false, connectUrl: "https://bonkverse.io/extension/connect/" }, reminder = true, linkAnswer = { ok: false, opened: true } } = {}) {
  const links = [];
  const win = makePage("main");
  // Just enough DOM for the card: elements by id, attributes, click.
  const byId = new Map();
  const el = (tag) => {
    const e = { tagName: tag, style: {}, dataset: {}, attrs: {}, handlers: {}, innerHTML: "", textContent: "" };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.addEventListener = (t, fn) => { e.handlers[t] = fn; };
    e.remove = () => byId.delete(e.id);
    e.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0 });
    e.querySelector = (sel) => {
      const act = /data-act="(\w+)"/.exec(sel)[1];
      return { click: () => e.handlers.click({ target: { closest: () => ({ dataset: { act } }) } }) };
    };
    return e;
  };
  win.document.createElement = el;
  win.document.getElementById = (id) => byId.get(id) || null;
  win.document.head = { appendChild: (e) => byId.set(e.id, e) };
  win.document.body = { appendChild: (e) => byId.set(e.id, e) };
  win.innerWidth = 1200;
  win.addEventListener = () => {};
  const listeners = {};
  const timers = [];
  const opened = [];
  let identityWatcher;
  const settings = { reminder };
  win.setTimeout = (fn) => { timers.push(fn); return timers.length; };
  win.clearTimeout = () => {};
  win.open = (url) => opened.push(url);
  win.bonkverse = {
    on: (name, fn) => { listeners[name] = fn; },
    identity: { get: async () => state, link: async () => { links.push(1); return linkAnswer; }, onChange: (fn) => { identityWatcher = fn; } },
    settings: {
      enabled: (k) => (k === "signinReminder" ? settings.reminder : true),
      set: (k, v) => { if (k === "signinReminder") settings.reminder = v; },
      onChange: () => {},
    },
  };
  load(win, "mods/signin-card/ui.js");
  const runTimers = async () => { while (timers.length) await timers.shift()(); };
  return { win, listeners, runTimers, opened, settings, links, identityWatcher: (s) => identityWatcher(s) };
}

const card = (win) => win.document.getElementById("bonkverseSigninCard");

test("logging in on bonk.io without the extension signed in shows the card, with the name", async () => {
  const { win, listeners, runTimers } = setup();
  listeners.bonkLogin({ name: "The Saucy Tulip", remembered: false });
  assert.equal(card(win), null, "waits first: an automatic sign-in may still finish");
  await runTimers();
  assert.ok(card(win));
  assert.match(card(win).innerHTML, /The Saucy Tulip/);
  assert.match(card(win).innerHTML, /Soon/);
});

test("no card when the extension is signed in, signed out on purpose, or the reminder is off", async () => {
  for (const opts of [{ state: { signedIn: true, connectUrl: "x" } }, { state: { signedIn: false, signedOut: true, connectUrl: "x" } }, { reminder: false }]) {
    const { win, listeners, runTimers } = setup(opts);
    listeners.bonkLogin({ name: "A" });
    await runTimers();
    assert.equal(card(win), null, JSON.stringify(opts));
  }
});

test("no card when bonk.io says nobody is logged in", async () => {
  const { win, listeners, runTimers } = setup({ state: { bonkAccount: null, signedIn: false, connectUrl: "x" } });
  listeners.bonkLogin({ name: "A" });
  await runTimers();
  assert.equal(card(win), null);
});

test("no card without a bonk.io login (guests)", async () => {
  const { win, runTimers } = setup();
  await runTimers();
  assert.equal(card(win), null);
});

test("Link asks the extension to link (it opens the page itself if it must); Don't show again turns the setting off", async () => {
  const { win, listeners, runTimers, opened, links, settings } = setup();
  listeners.bonkLogin({ name: "A" });
  await runTimers();
  card(win).querySelector('[data-act="connect"]').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(links.length, 1);
  assert.deepEqual(opened, [], "the extension answered: no window from the page");
  assert.equal(card(win), null);

  // An extension that doesn't answer (older, or reloaded): the page opens it.
  const old = setup({ linkAnswer: null });
  old.listeners.bonkLogin({ name: "A" });
  await old.runTimers();
  card(old.win).querySelector('[data-act="connect"]').click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(old.opened, ["https://bonkverse.io/extension/connect/"]);

  const b = setup();
  b.listeners.bonkLogin({ name: "A" });
  await b.runTimers();
  card(b.win).querySelector('[data-act="never"]').click();
  assert.equal(b.settings.reminder, false);
});

test("the card goes away once the extension signs in", async () => {
  const { win, listeners, runTimers, identityWatcher } = setup();
  listeners.bonkLogin({ name: "A" });
  await runTimers();
  identityWatcher({ bonkAccount: "The Saucy Tulip", signedIn: true });
  assert.equal(card(win), null);
});
