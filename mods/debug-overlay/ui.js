/**
 * Bonkverse — Debug overlay (main page)
 *
 * A panel with live game numbers, for checking detection and tuning feats:
 * players' position, velocity and bow; arrows in flight with speed, flight
 * time and distance; the round time.
 *
 * The ` key (backquote, not while typing), or "Debug" in the Kill Tracker's
 * header, cycles: off → in game → in game + panel → off. Remembered on
 * this browser. Off by default.
 *
 * In game: labels drawn on the game that follow players and arrows (speed,
 * bow, draw; arrow speed, flight time, distance), each player's velocity as
 * an arrow and bow direction as a tick, and a round-time pill. The panel
 * adds the full numbers (position, velocity, top speeds) on the side.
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

  // 0 off · 1 in game · 2 in game + panel
  function readMode() {
    try {
      const v = Number(localStorage.getItem(STORE_KEY));
      return v === 1 || v === 2 ? v : 0;
    } catch (_) { return 0; }
  }
  function writeMode(m) {
    try { localStorage.setItem(STORE_KEY, String(m)); } catch (_) {}
  }
  let mode = readMode();
  let on = mode > 0;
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
    panel.hidden = mode !== 2;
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
    if (!ensurePanel() || mode !== 2) return;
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

    html += `<div class="dbg-foot">Meters · y down · bow 0° right, 90° up · dashed ring: block range${f.blockRange ? ` (${f.blockRange} m)` : ''} · \` cycles</div>`;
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

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // A small label: lines of [text, color], centered on x, top at y.
  function label(ctx, x, y, lines) {
    ctx.font = '600 11px Jost, system-ui, sans-serif';
    const pad = 4, lh = 13;
    const w = Math.max(...lines.map(([t]) => ctx.measureText(t).width)) + pad * 2;
    const h = lines.length * lh + pad * 2 - 2;
    const left = Math.round(x - w / 2);
    ctx.fillStyle = 'rgba(25, 38, 48, 0.82)';
    roundRect(ctx, left, y, w, h, 5);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    lines.forEach(([t, color], i) => {
      ctx.fillStyle = color;
      ctx.fillText(t, Math.round(x), y + pad + i * lh);
    });
  }

  function arrowLine(ctx, x1, y1, x2, y2, color) {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 4) return;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    const a = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - 6 * Math.cos(a - 0.45), y2 - 6 * Math.sin(a - 0.45));
    ctx.lineTo(x2 - 6 * Math.cos(a + 0.45), y2 - 6 * Math.sin(a + 0.45));
    ctx.closePath();
    ctx.fill();
  }

  const TEXT = 'rgba(231, 236, 238, 0.95)';
  const MUTED = 'rgba(179, 190, 196, 0.95)';
  const TEAL = 'rgba(139, 210, 197, 0.9)';
  const GOLD = 'rgba(229, 191, 104, 0.95)';

  function drawRing(f) {
    if (!ensureRing()) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    if (ring.width !== w || ring.height !== h) { ring.width = w; ring.height = h; }
    const ctx = ring.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!on || !f || !f.ppm) return;
    const rect = gameCanvasRect();
    if (!rect) return;
    const px = f.ppm * (rect.width / GAME_W); // screen pixels per meter
    const sx = (x) => rect.left + x * px;
    const sy = (y) => rect.top + y * px;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Round time, top center of the game.
    const time = f.countdown > 0 ? `starts in ${fmt(f.countdown)} s` : `${clock(f.roundTime)}${f.roundOver ? ' · over' : ''}`;
    label(ctx, rect.left + (GAME_W * rect.width / GAME_W) / 2, rect.top + 6, [[`Round ${f.round || '—'} · ${time}`, TEXT]]);

    // Your block range.
    const me = f.localId != null ? f.players.find((p) => p.id === f.localId) : null;
    if (me && f.blockRange) {
      const r = f.blockRange * px;
      ctx.beginPath();
      ctx.arc(sx(me.x), sy(me.y), r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(139, 210, 197, 0.05)';
      ctx.fill();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(139, 210, 197, 0.7)';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Players: velocity arrow, bow tick, label above.
    for (const p of f.players) {
      const cx = sx(p.x), cy = sy(p.y), r = px; // a disc has a 1 m radius
      const vx = p.xv * px * 0.25, vy = p.yv * px * 0.25; // a quarter second of travel
      const vlen = Math.hypot(vx, vy), cap = 90;
      const k = vlen > cap ? cap / vlen : 1;
      arrowLine(ctx, cx, cy, cx + vx * k, cy + vy * k, TEAL);
      if (p.bow != null) {
        const a = (p.bow * Math.PI) / 180;
        ctx.strokeStyle = p.draw > 0 ? GOLD : MUTED;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (r + 2), cy - Math.sin(a) * (r + 2));
        ctx.lineTo(cx + Math.cos(a) * (r + 10), cy - Math.sin(a) * (r + 10));
        ctx.stroke();
      }
      const lines = [[`${fmt(p.speed)} m/s · ${p.bow ?? '—'}°`, TEXT]];
      if (p.draw > 0) lines.push([`draw ${p.draw}% → ${fmt(p.arrowSpeed, 0)} m/s`, GOLD]);
      // Above the disc: bonk writes the player's name just under it.
      label(ctx, cx, cy - r - 12 - lines.length * 13 - 6, lines);
    }

    // Arrows: label above.
    for (const a of f.arrows) {
      if (a.x == null) continue;
      label(ctx, sx(a.x), sy(a.y) - 26, [[`${fmt(a.speed, 0)} m/s · ${fmt(a.flightTime)} s · ${fmt(a.straight, 0)} m`, MUTED]]);
    }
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

  function setMode(m) {
    mode = m;
    on = mode > 0;
    writeMode(mode);
    ensurePanel();
    if (panel) panel.hidden = mode !== 2;
    if (!on) drawRing(null);
    syncTracker();
    // Keep the ⚙ switch in step with the ` key.
    const S = window.bonkverse?.settings;
    if (S && S.get('debugOverlay') !== on) S.set('debugOverlay', on);
  }

  // off → in game → in game + panel → off
  function toggle() {
    setMode((mode + 1) % 3);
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
    // The ⚙ "Debug overlay" switch: on → in game (keeps the panel if it was
    // showing), off → off.
    const S = window.bonkverse?.settings;
    if (S) {
      if (S.get('debugOverlay') !== on) setMode(S.get('debugOverlay') ? Math.max(1, mode) : 0);
      S.onChange((key, value) => { if (key === 'debugOverlay' && value !== on) setMode(value ? Math.max(1, mode) : 0); });
    }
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

  window.BonkverseDebugOverlay = { toggle, setMode, mode: () => mode };
  start();
})();
