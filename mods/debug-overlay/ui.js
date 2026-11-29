/**
 * Bonkverse — Debug overlay (main page)
 *
 * A panel with live game numbers, for checking detection and tuning feats:
 * players' position, velocity and bow; arrows in flight with speed, flight
 * time and distance; the round time.
 *
 * Toggle: the ` key (backquote, not while typing), or "Debug" in the Kill
 * Tracker's header. Remembered on this browser. Off by default.
 *
 * The numbers are built in the game frame (core/debug-frame.js) only while
 * the overlay is on, and arrive here as 'debugFrame' events (~10 a second).
 * Units: meters and m/s, bonk's physics units (map pixels ÷ ppm).
 */
(function () {
  if (window.top !== window) return;
  const STORE_KEY = 'bonkverse.debugOverlay';
  const MODE_NAMES = { b: 'Classic', bs: 'Simple', ar: 'Arrows', ard: 'Death Arrows', sp: 'Grapple', v: 'VTOL', f: 'Football' };

  function esc(s) {
    return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  function readOn() {
    try { return localStorage.getItem(STORE_KEY) === '1'; } catch (_) { return false; }
  }
  function writeOn(on) {
    try { localStorage.setItem(STORE_KEY, on ? '1' : '0'); } catch (_) {}
  }

  let on = readOn();
  let panel = null;
  let lastFrameAt = 0;

  const CSS = `
#bonkDebugOverlay {
  --bv-card: #263845;
  --bv-thumb: #1C2B36;
  --bv-outline: #405464;
  --bv-text: #E7ECEE;
  --bv-muted: #B3BEC4;
  --bv-link: #8BD2C5;
  --bv-gold: #E5BF68;
  position: fixed;
  top: 70px;
  left: 12px;
  z-index: 2147483645;
  width: 420px;
  max-height: calc(100vh - 90px);
  overflow: hidden;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--bv-outline);
  background: color-mix(in srgb, var(--bv-card) 92%, transparent);
  color: var(--bv-text);
  font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  text-align: left;
  pointer-events: none;
}
#bonkDebugOverlay[hidden] { display: none; }
#bonkDebugOverlay .dbg-title { font-family: "Jost", system-ui, sans-serif; font-weight: 700; font-size: 13px; margin-bottom: 4px; }
#bonkDebugOverlay .dbg-title span { color: var(--bv-muted); font-weight: 400; }
#bonkDebugOverlay .dbg-head { color: var(--bv-link); margin: 6px 0 2px; font-family: "Jost", system-ui, sans-serif; font-weight: 600; font-size: 12px; }
#bonkDebugOverlay table { width: 100%; border-collapse: collapse; }
#bonkDebugOverlay th { color: var(--bv-muted); font-weight: 400; text-align: right; padding: 0 3px; }
#bonkDebugOverlay td { text-align: right; padding: 0 3px; white-space: nowrap; }
#bonkDebugOverlay th:first-child, #bonkDebugOverlay td:first-child { text-align: left; max-width: 100px; overflow: hidden; text-overflow: ellipsis; }
#bonkDebugOverlay .dbg-idx { color: var(--bv-muted); text-align: left; }
#bonkDebugOverlay .dbg-muted { color: var(--bv-muted); }
#bonkDebugOverlay .dbg-draw { color: var(--bv-gold); }
`;

  function ensurePanel() {
    if (panel || !document.body) return panel;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    panel = document.createElement('div');
    panel.id = 'bonkDebugOverlay';
    panel.hidden = !on;
    panel.innerHTML = '<div class="dbg-title">Debug <span>` to hide</span></div><div class="dbg-body dbg-muted">Waiting for a game…</div>';
    document.body.appendChild(panel);
    return panel;
  }

  function fmt(v, digits = 1) {
    return v == null || Number.isNaN(v) ? '—' : Number(v).toFixed(digits);
  }

  function render(f) {
    if (!ensurePanel() || !on) return;
    const body = panel.querySelector('.dbg-body');
    const mode = MODE_NAMES[f.mode] || f.mode || '';
    const time = f.countdown > 0
      ? `starts in ${fmt(f.countdown)} s`
      : f.roundTime != null ? `${fmt(f.roundTime)} s${f.roundOver ? ' (over)' : ''}` : '—';

    let html = `<div>Round ${f.round || '—'} · ${time}<span class="dbg-muted"> · step ${f.step}${mode ? ' · ' + esc(mode) : ''}</span></div>`;

    html += '<div class="dbg-head">Players <span class="dbg-muted">(m, m/s; y down)</span></div>';
    if (f.players.length) {
      html += '<table><tr><th>Name</th><th>x</th><th>y</th><th>vx</th><th>vy</th><th>speed</th><th>bow</th></tr>';
      for (const p of f.players) {
        const bow = p.bow == null ? '—'
          : p.draw > 0 ? `<span class="dbg-draw">${p.bow}° ${p.draw}% → ${fmt(p.arrowSpeed)}</span>` : `${p.bow}°`;
        html += `<tr><td>${esc(p.name)}</td><td>${fmt(p.x)}</td><td>${fmt(p.y)}</td><td>${fmt(p.xv)}</td><td>${fmt(p.yv)}</td><td>${fmt(p.speed)}</td><td>${bow}</td></tr>`;
      }
      html += '</table>';
    } else {
      html += '<div class="dbg-muted">No players alive</div>';
    }

    html += '<div class="dbg-head">Arrows <span class="dbg-muted">(speed now/top m/s, flight s, distance straight/path m)</span></div>';
    if (f.arrows.length) {
      html += '<table><tr><th>Owner</th><th class="dbg-idx">#</th><th>speed</th><th>dir</th><th>flight</th><th>dist</th><th>left</th></tr>';
      for (const a of f.arrows) {
        html += `<tr><td>${esc(a.owner)}</td><td class="dbg-idx">${a.index}</td><td>${fmt(a.speed)}/${fmt(a.topSpeed)}</td><td>${a.heading}°</td><td>${fmt(a.flightTime)}</td><td>${fmt(a.straight)}/${fmt(a.path)}</td><td>${fmt(a.left)}</td></tr>`;
      }
      html += '</table>';
    } else {
      html += '<div class="dbg-muted">None in flight</div>';
    }
    html += `<div class="dbg-muted" style="margin-top:4px">bow: 0° right, 90° up · draw → launch speed 15 + draw m/s${f.ppm ? ` · ppm ${fmt(f.ppm, 0)}` : ''}</div>`;
    body.innerHTML = html;
  }

  function getTracker() {
    try {
      const iframe = document.getElementById('maingameframe');
      return iframe?.contentWindow?.bonkKillTracker || null;
    } catch (_) { return null; }
  }

  // Tell the game frame whether to build frames (also after a reload of
  // the game frame, which makes a new tracker).
  function syncTracker() {
    const kt = getTracker();
    if (kt?.debug) kt.debug.enabled = on;
  }

  function setOn(value) {
    on = !!value;
    writeOn(on);
    ensurePanel();
    if (panel) panel.hidden = !on;
    syncTracker();
  }

  function toggle() {
    setOn(!on);
  }

  function handleKey(e) {
    if (e.key !== '`') return;
    const active = e.target?.ownerDocument?.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    e.preventDefault();
    e.stopPropagation();
    toggle();
  }

  function start() {
    if (!document.body) { setTimeout(start, 50); return; }
    ensurePanel();
    document.addEventListener('keydown', handleKey, true);
    (function attachIframeKey() {
      const iframe = document.getElementById('maingameframe');
      if (!iframe) { setTimeout(attachIframeKey, 500); return; }
      const attach = () => { try { iframe.contentDocument.addEventListener('keydown', handleKey, true); } catch (_) {} };
      iframe.addEventListener('load', attach);
      attach();
    })();
    window.bonkverse?.on('debugFrame', (f) => { lastFrameAt = Date.now(); render(f); });
    setInterval(() => {
      syncTracker();
      if (on && panel && Date.now() - lastFrameAt > 2000) {
        panel.querySelector('.dbg-body').innerHTML = '<span class="dbg-muted">Waiting for a game…</span>';
      }
    }, 500);
  }

  window.BonkverseDebugOverlay = { toggle, setOn, isOn: () => on };
  start();
})();
