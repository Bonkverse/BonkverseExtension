/**
 * A tiny fake browser page for running the extension's page scripts in Node.
 * Only what core/*.js and boot.js touch is implemented.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");

function makeDocument(win, extra = {}) {
  const head = { children: [], appendChild(el) { this.children.push(el); win.__onAppend?.(el); return el; } };
  return {
    documentElement: { dataset: { bonkverseVersion: "9.9.9" }, appendChild: head.appendChild.bind(head) },
    head,
    body: null,
    currentScript: extra.currentScript || null,
    getElementById: (id) => (extra.elements || {})[id] || null,
    createElement: (tag) => ({ tagName: tag.toUpperCase(), text: "", style: {}, dataset: {} }),
  };
}

/**
 * @param {"game"|"main"} role
 * @param {{top?: object, elements?: object, fetchText?: string, quiet?: boolean}} opts
 */
function makePage(role, opts = {}) {
  const listeners = {};
  const win = {
    console: opts.quiet === false ? console : { log() {}, warn() {}, error() {}, groupCollapsed() {}, groupEnd() {} },
    location: {
      origin: "https://bonk.io",
      href: role === "game" ? "https://bonk.io/gameframe-release.html" : "https://bonk.io/",
      pathname: role === "game" ? "/gameframe-release.html" : "/",
    },
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL, URLSearchParams, Map, Set, Proxy, Promise, JSON, Object, Array, Error, SyntaxError, RegExp, Date, Math,
    structuredClone,
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatchEvent(ev) { for (const fn of listeners[ev.type] || []) fn(ev); return true; },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    MutationObserver: class { observe() {} disconnect() {} },
    __listeners: listeners,
  };
  win.window = win;
  win.self = win;
  win.top = role === "game" ? opts.top || makeTop() : win;
  win.document = makeDocument(win, opts);
  if (opts.fetchText !== undefined) {
    win.fetch = async () => ({ ok: true, status: 200, text: async () => opts.fetchText });
  }
  // Appending a <script> with inline text runs it, like a browser would.
  win.__onAppend = (el) => {
    if (el.tagName === "SCRIPT" && el.text) vm.runInContext(el.text, win);
  };
  vm.createContext(win);
  return win;
}

/** A stand-in for window.top as seen from the game frame. */
function makeTop() {
  const top = {
    messages: [],
    postMessage(data, targetOrigin) {
      structuredClone(data); // throws DataCloneError like a browser for unclonable payloads
      top.messages.push({ data, targetOrigin });
    },
  };
  return top;
}

function load(win, ...files) {
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), win, { filename: f });
  }
}

/** Deliver a postMessage event to a page's 'message' listeners. */
function deliverMessage(win, { data, origin = "https://bonk.io", source }) {
  for (const fn of win.__listeners.message || []) fn({ data, origin, source });
}

/** The game frame's page scripts, in manifest order. */
const GAME_SCRIPTS = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"))
  .content_scripts.find((c) => c.world === "MAIN" && c.matches.some((u) => u.includes("gameframe"))).js;

module.exports = { makePage, makeTop, load, deliverMessage, GAME_SCRIPTS, ROOT };
