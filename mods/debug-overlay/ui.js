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
 * It also draws a dashed ring around your player: the block range (a stopped
 * enemy arrow inside it counts as a block). bonk shows the whole 730×500
 * map with no camera, so meters → screen is x · ppm · (canvas width / 730).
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
  width: 290px;
  max-height: calc(100vh - 90px);
  overflow: hidden;
  padding: 12px;
  border-radius: 9px;
  border: 1px solid var(--bv-outline);
  background: color-mix(in srgb, var(--bv-card) 94%, transparent);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  color: var(--bv-text);
  font-family: "Jost", system-ui, sans-serif;
  font-feature-settings: "ss01" 1, "tnum" 1;
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  line-height: 1.3;
  text-align: left;
  pointer-events: none;
}
#bonkDebugOverlay[hidden] { display: none; }
#bonkDebugOverlay * { box-sizing: border-box; }

.dbg-top { display: flex; justify-content: space-between; align-items: baseline; }
.dbg-label { color: var(--bv-muted); font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
.dbg-clock { margin: 2px 0 10px; display: flex; align-items: baseline; gap: 8px; }
.dbg-clock-time { font-size: 26px; font-weight: 700; line-height: 1; }
.dbg-clock-sub { color: var(--bv-muted); }

.dbg-section { margin-top: 10px; }
.dbg-section > .dbg-label { display: block; margin-bottom: 6px; }

.dbg-player, .dbg-arrow { padding: 7px 9px; border-radius: 9px; background: var(--bv-thumb); }
.dbg-player + .dbg-player, .dbg-arrow + .dbg-arrow { margin-top: 5px; }

.dbg-row { display: flex; align-items: center; gap: 8px; }
.dbg-name { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dbg-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; }
.dbg-big { font-size: 17px; font-weight: 700; }
.dbg-unit { color: var(--bv-muted); font-size: 11px; font-weight: 400; margin-left: 2px; }
.dbg-sub { margin-top: 3px; color: var(--bv-muted); font-size: 12px; display: flex; gap: 12px; }
.dbg-sub b { color: var(--bv-text); font-weight: 500; }

.dbg-bow { flex: none; display: flex; align-items: center; gap: 4px; color: var(--bv-muted); font-size: 12px; min-width: 52px; justify-content: flex-end; }
#bonkDebugOverlay .dbg-bow svg { display: block; position: static; inset: auto; margin: 0; width: 18px; height: 18px; max-width: none; transform: none; flex: none; }

.dbg-bar { margin-top: 5px; height: 4px; border-radius: 2px; background: var(--bv-outline); overflow: hidden; }
.dbg-bar > i { display: block; height: 100%; border-radius: 2px; background: var(--bv-link); }
.dbg-draw { margin-top: 5px; display: flex; align-items: center; gap: 8px; color: var(--bv-gold); font-size: 12px; }
.dbg-draw .dbg-bar { flex: 1; margin: 0; }
.dbg-draw .dbg-bar > i { background: var(--bv-gold); }

.dbg-empty { color: var(--bv-muted); font-size: 12px; }
.dbg-foot { margin-top: 10px; color: var(--bv-muted); font-size: 11px; }
`;

  // bonk's team colors (IDs 2-5); FFA players get no dot.
  const TEAM_COLORS = { 2: '#ff5555', 3: '#5599ff', 4: '#55cc77', 5: '#ffcc33' };
  const MAX_ARROWS = 6;

  function ensurePanel() {
    if (panel || !document.body) return panel;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    panel = document.createElement('div');
    panel.id = 'bonkDebugOverlay';
    panel.hidden = !on;
    panel.innerHTML = '<div class="dbg-body"><div class="dbg-label">Debug</div><div class="dbg-empty" style="margin-top:6px">Waiting for a game…</div></div>';
    document.body.appendChild(panel);
    return panel;
  }

  function fmt(v, digits = 1) {
    return v == null || Number.isNaN(v) ? '—' : Number(v).toFixed(digits);
  }

  function clock(seconds) {
    if (seconds == null) return '—';
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  }

  // A small dial: the bow's direction (0° = right, 90° = up).
  function bowDial(deg, drawing) {
    const r = 7, c = 9;
    const rad = (deg * Math.PI) / 180;
    const x = c + Math.cos(rad) * r, y = c - Math.sin(rad) * r;
    const color = drawing ? 'var(--bv-gold)' : 'var(--bv-link)';
    return `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--bv-outline)" stroke-width="1.5"/>
      <line x1="${c}" y1="${c}" x2="${x.toFixed(2)}" y2="${y.toFixed(2)}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    </svg>`;
  }

  function playerHTML(p) {
    const dot = TEAM_COLORS[p.team] ? `<span class="dbg-dot" style="background:${TEAM_COLORS[p.team]}"></span>` : '';
    const bow = p.bow == null ? '' : `<span class="dbg-bow">${bowDial(p.bow, p.draw > 0)}${p.bow}°</span>`;
    const draw = p.draw > 0
      ? `<div class="dbg-draw"><span>Draw ${p.draw}%</span><span class="dbg-bar"><i style="width:${Math.min(100, p.draw)}%"></i></span><span>${fmt(p.arrowSpeed, 0)} m/s</span></div>`
      : '';
    return `<div class="dbg-player">
      <div class="dbg-row">${dot}<span class="dbg-name">${esc(p.name)}</span>
        <span class="dbg-big">${fmt(p.speed)}<span class="dbg-unit">m/s</span></span>${bow}</div>
      <div class="dbg-sub"><span>pos <b>${fmt(p.x)}, ${fmt(p.y)}</b></span><span>vel <b>${fmt(p.xv)}, ${fmt(p.yv)}</b></span></div>
      ${draw}
    </div>`;
  }

  function arrowHTML(a) {
    const life = Math.max(0, Math.min(100, (a.left / 5) * 100));
    return `<div class="dbg-arrow">
      <div class="dbg-row"><span class="dbg-name">${esc(a.owner)}</span>
        <span class="dbg-big">${fmt(a.speed)}<span class="dbg-unit">m/s</span></span></div>
      <div class="dbg-sub"><span><b>${fmt(a.flightTime)} s</b> in flight</span><span><b>${fmt(a.straight)} m</b> away</span><span>top <b>${fmt(a.topSpeed)}</b></span></div>
      <div class="dbg-bar" title="Life left: ${fmt(a.left)} s"><i style="width:${life.toFixed(0)}%"></i></div>
    </div>`;
  }

  function render(f) {
    if (!ensurePanel() || !on) return;
    const body = panel.querySelector('.dbg-body');
    const mode = MODE_NAMES[f.mode] || f.mode || '';

    let clockHTML;
    if (f.countdown > 0) clockHTML = `<span class="dbg-clock-time">${fmt(f.countdown)}</span><span class="dbg-clock-sub">to start · round ${f.round || '—'}</span>`;
    else clockHTML = `<span class="dbg-clock-time">${clock(f.roundTime)}</span><span class="dbg-clock-sub">round ${f.round || '—'}${f.roundOver ? ' · over' : ''}</span>`;

    let html = `<div class="dbg-top"><span class="dbg-label">Debug</span><span class="dbg-label">${esc(mode)}</span></div>
      <div class="dbg-clock">${clockHTML}</div>`;

    html += '<div class="dbg-section"><span class="dbg-label">Players</span>';
    html += f.players.length ? f.players.map(playerHTML).join('') : '<div class="dbg-empty">No players alive</div>';
    html += '</div>';

    html += `<div class="dbg-section"><span class="dbg-label">Arrows${f.arrows.length ? ` · ${f.arrows.length}` : ''}</span>`;
    if (f.arrows.length) {
      const shown = f.arrows.slice().sort((a, b) => a.flightTime - b.flightTime).slice(0, MAX_ARROWS);
      html += shown.map(arrowHTML).join('');
      if (f.arrows.length > shown.length) html += `<div class="dbg-empty" style="margin-top:5px">+${f.arrows.length - shown.length} more</div>`;
    } else {
      html += '<div class="dbg-empty">None in flight</div>';
    }
    html += '</div>';

    html += `<div class="dbg-foot">Meters · y down · bow 0° right, 90° up · dashed ring: block range${f.blockRange ? ` (${f.blockRange} m)` : ''} · \` hides</div>`;
    body.innerHTML = html;
  }

  // ── Block-range ring ──────────────────────────────────────────────────
  const GAME_W = 730;
  let ring = null;
  let lastRingFrame = null;

  function ensureRing() {
    if (ring || !document.body) return ring;
    ring = document.createElement('canvas');
    ring.id = 'bonkDebugRing';
    Object.assign(ring.style, {
      position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh',
      zIndex: '2147483644', pointerEvents: 'none',
    });
    document.body.appendChild(ring);
    return ring;
  }

  // bonk's game canvas: the largest visible canvas in the game frame.
  function gameCanvasRect() {
    const iframe = document.getElementById('maingameframe');
    if (!iframe) return null;
    let doc;
    try { doc = iframe.contentDocument; } catch (_) { return null; }
    if (!doc) return null;
    let best = null;
    for (const c of doc.querySelectorAll('canvas')) {
      const r = c.getBoundingClientRect();
      if (r.width < 100 || r.height < 60) continue;
      const style = doc.defaultView.getComputedStyle(c);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (!best || r.width * r.height > best.width * best.height) best = r;
    }
    if (!best) return null;
    const frame = iframe.getBoundingClientRect();
    const zoom = iframe.clientWidth ? frame.width / iframe.clientWidth : 1; // the frame itself may be scaled
    return {
      left: frame.left + iframe.clientLeft * zoom + best.left * zoom,
      top: frame.top + iframe.clientTop * zoom + best.top * zoom,
      width: best.width * zoom,
    };
  }

  function drawRing(f) {
    if (!ensureRing()) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    if (ring.width !== w || ring.height !== h) { ring.width = w; ring.height = h; }
    const ctx = ring.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!on || !f || !f.ppm || f.localId == null || !f.blockRange) return;
    const me = f.players.find((p) => p.id === f.localId);
    if (!me) return;
    const rect = gameCanvasRect();
    if (!rect) return;
    const pxPerMeter = f.ppm * (rect.width / GAME_W);
    const cx = rect.left + me.x * pxPerMeter;
    const cy = rect.top + me.y * pxPerMeter;
    const r = f.blockRange * pxPerMeter;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(139, 210, 197, 0.06)';
    ctx.fill();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(139, 210, 197, 0.85)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '600 11px Jost, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(139, 210, 197, 0.95)';
    ctx.textAlign = 'center';
    ctx.fillText(`block range ${f.blockRange} m`, cx, cy - r - 5);
  }

  // The game frame registers its tracker on this (top) page as
  // window.bonkKillTracker; older builds kept it on the game frame.
  function getTracker() {
    try {
      if (window.bonkKillTracker) return window.bonkKillTracker;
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
    if (!on) drawRing(null);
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
    let lastPanelAt = 0;
    window.bonkverse?.on('debugFrame', (f) => {
      lastFrameAt = Date.now();
      lastRingFrame = f;
      drawRing(f);
      if (lastFrameAt - lastPanelAt >= 100) { lastPanelAt = lastFrameAt; render(f); }
    });
    window.addEventListener('resize', () => drawRing(lastRingFrame));
    setInterval(() => {
      syncTracker();
      if (!on || Date.now() - lastFrameAt > 2000) drawRing(null);
      if (on && panel && Date.now() - lastFrameAt > 2000) {
        panel.querySelector('.dbg-body').innerHTML = '<div class="dbg-label">Debug</div><div class="dbg-empty" style="margin-top:6px">Waiting for a game…</div>';
      }
    }, 500);
  }

  window.BonkverseDebugOverlay = { toggle, setOn, isOn: () => on };
  start();
})();
