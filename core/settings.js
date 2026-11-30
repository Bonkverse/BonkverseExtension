/**
 * Bonkverse — settings.js  (RFC-0007: player settings)
 *
 * On/off switches for everything the mod shows (owner, 2026-11-28: nothing
 * should get in the way of playing, and every feature from now on gets a
 * switch). New players start quiet: only kill messages are on.
 *
 * One store for both frames: the values live on the top window
 * (window.top.__bvSettings) and are saved in bonk.io's localStorage
 * ("bonkverse.settings"), so the game frame (feat detection) and the main
 * page (panel, toasts, callouts) always agree. Later the toolbar popup
 * (phase 3) can mirror the same keys.
 *
 * Adding a feature: add a definition here, read it with settings.get(key)
 * where the feature runs, and it shows up in the ⚙ list by itself.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.settings = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  const STORE_KEY = 'bonkverse.settings';

  // Shown in this order, under these groups. Labels and help are written for
  // every age: short and plain.
  const DEFINITIONS = [
    { key: 'theme', group: 'Look', type: 'choice', label: 'Colors', help: 'Bonkverse colors, or bonk.io’s own look (light windows, brown buttons, bonk’s font).', default: 'bonkverse', options: [['bonkverse', 'Bonkverse'], ['bonk', 'bonk.io']] },
    { key: 'killFeed', group: 'In the game', label: 'Kill messages', help: 'Small messages in the corner for kills, assists and blocks.', default: true },
    { key: 'feats', group: 'In the game', label: 'Feats', help: 'Notice great plays, like a 360 kill or a long shot, with a small ⭐ message.', default: false },
    { key: 'featCallouts', group: 'In the game', label: 'Big feat animation', help: 'Your best plays also pop up big in the middle of the screen.', default: false, needs: 'feats' },
    { key: 'matchSummary', group: 'After a match', label: 'Show the match summary', help: 'Opens by itself when a match ends. You can always open it from History.', default: false },
    { key: 'signinReminder', group: 'Controls', label: 'Sign-in reminder', help: 'A small card on bonk.io when Bonkverse doesn’t know it’s you yet.', default: true },
    { key: 'updateReminder', group: 'Controls', label: 'Update reminder', help: 'A small card on bonk.io when a new Bonkverse version is out.', default: true },
    { key: 'topBarButton', group: 'Controls', label: 'Bonkverse button in the top bar', help: 'A button next to bonk.io’s own buttons that opens this panel.', default: true },
    { key: 'tabKey', group: 'Controls', label: 'Tab key opens this panel', help: 'Press Tab to open or close it. Off if Tab gets in your way.', default: true },
    { key: 'debugOverlay', group: 'Advanced', label: 'Debug overlay', help: 'Speeds, bow angles and arrow paths drawn on the game. The ` key turns it on and off.', default: false },
  ];

  const DEFAULTS = Object.fromEntries(DEFINITIONS.map((d) => [d.key, d.default]));

  function host() {
    try { return root.top || root; } catch (_) { return root; }
  }

  function shared() {
    const h = host();
    if (!h.__bvSettings) {
      let saved = {};
      try { saved = JSON.parse(h.localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (_) { saved = {}; }
      h.__bvSettings = { values: { ...DEFAULTS, ...saved }, listeners: [] };
    }
    return h.__bvSettings;
  }

  function get(key) {
    const v = shared().values[key];
    return v === undefined ? DEFAULTS[key] : v;
  }

  /** A switch that needs another one (big animation needs Feats) is off when that one is. */
  function enabled(key) {
    if (DEFINITIONS.find((d) => d.key === key)?.type === 'choice') return true;
    const def = DEFINITIONS.find((d) => d.key === key);
    if (def?.needs && !enabled(def.needs)) return false;
    return !!get(key);
  }

  function set(key, value) {
    const s = shared();
    if (s.values[key] === value) return;
    s.values[key] = value;
    const changed = {};
    for (const [k, v] of Object.entries(s.values)) if (v !== DEFAULTS[k]) changed[k] = v;
    try { host().localStorage.setItem(STORE_KEY, JSON.stringify(changed)); } catch (_) {}
    for (const fn of s.listeners.slice()) {
      try { fn(key, value); } catch (_) {}
    }
  }

  /** fn(key, value) on every change, from either frame. Returns an unsubscribe. */
  function onChange(fn) {
    const s = shared();
    s.listeners.push(fn);
    return () => { s.listeners = s.listeners.filter((f) => f !== fn); };
  }

  function resetAll() {
    for (const d of DEFINITIONS) set(d.key, d.default);
  }

  return { get, set, enabled, onChange, resetAll, DEFINITIONS, DEFAULTS, STORE_KEY };
});
