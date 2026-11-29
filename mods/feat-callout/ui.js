/**
 * Bonkverse — feat callouts (RFC-0007 5.13)
 *
 * Your rare feats and milestones get a big animated medal over the top of
 * the game: the badge pops in, the number counts up ("47 m"), the parts
 * and victim slide in under it, then it floats away. One at a time, queued.
 * Common feats and other players' feats stay small toasts in the kill feed
 * (mods/kill-tracker/ui.js decides which).
 *
 * Main page only. Pointer events pass through, so it never blocks the game.
 * Look: RFC-0002 tokens (gold for feats, teal for milestones).
 */
(function () {
  if (window.top !== window) return;

  const HOLD_MS = 2600;
  const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // The game canvas on screen (the biggest visible canvas in bonk's frame).
  function gameRect() {
    const iframe = document.getElementById('maingameframe');
    let doc;
    try { doc = iframe?.contentDocument; } catch (_) { doc = null; }
    if (!iframe || !doc) return null;
    let best = null;
    for (const c of doc.querySelectorAll('canvas')) {
      const r = c.getBoundingClientRect();
      if (r.width < 100 || r.height < 60) continue;
      const st = doc.defaultView.getComputedStyle(c);
      if (st.visibility === 'hidden' || st.display === 'none') continue;
      if (!best || r.width * r.height > best.width * best.height) best = r;
    }
    if (!best) return null;
    const f = iframe.getBoundingClientRect();
    const zoom = iframe.clientWidth ? f.width / iframe.clientWidth : 1;
    return { left: f.left + best.left * zoom, top: f.top + best.top * zoom, width: best.width * zoom, height: best.height * zoom };
  }

  // Medal artwork: a ring, rays and a glyph per kind of feat.
  const GLYPHS = {
    star: '<path d="M32 15l4.9 10 11 1.6-8 7.8 1.9 11L32 40.2l-9.8 5.2 1.9-11-8-7.8 11-1.6z"/>',
    swords: '<path d="M18 18l14 14m0 0l14-14M32 32l-12 12m12-12l12 12" stroke-width="5" stroke-linecap="round" fill="none"/>',
    trophy: '<path d="M22 17h20v6a10 10 0 0 1-20 0zM18 19h4v4a4 4 0 0 1-4-4zM46 19h-4v4a4 4 0 0 0 4-4zM29 33h6v6h-6zM24 41h16v4H24z"/>',
    target: '<circle cx="32" cy="32" r="13" fill="none" stroke-width="4"/><circle cx="32" cy="32" r="5"/>',
  };
  function glyphFor(item) {
    if (item.milestone) return 'trophy';
    if (item.key === 'multi_kill') return 'swords';
    if (item.key === 'long_range' || item.key === 'fast_arrow' || item.key === 'fast_target') return 'target';
    return 'star';
  }

  function medalSVG(kind, milestone) {
    const a = milestone ? '#8BD2C5' : '#F3D58C';
    const b = milestone ? '#3E8A80' : '#B8862F';
    const id = 'bvm' + Math.random().toString(36).slice(2, 7);
    const rays = Array.from({ length: 12 }, (_, i) => `<rect x="30.5" y="0" width="3" height="9" rx="1.5" transform="rotate(${i * 30} 32 32)"/>`).join('');
    return `<svg class="bvc-medal" viewBox="0 0 64 64" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
      <g class="bvc-rays" fill="${a}" opacity=".55">${rays}</g>
      <circle cx="32" cy="32" r="21" fill="#192630" stroke="url(#${id})" stroke-width="4"/>
      <g fill="url(#${id})" stroke="url(#${id})">${GLYPHS[kind]}</g>
    </svg>`;
  }

  let root = null;
  const queue = [];
  let showing = false;

  function ensureRoot() {
    if (root && document.body.contains(root)) return root;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    root = document.createElement('div');
    root.id = 'bonkverseCallouts';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
    return root;
  }

  function place() {
    const r = gameRect();
    if (r) {
      root.style.left = r.left + r.width / 2 + 'px';
      root.style.top = r.top + r.height * 0.1 + 'px';
      root.style.setProperty('--bvc-scale', String(Math.max(0.7, Math.min(1.2, r.width / 900))));
    } else {
      root.style.left = '50%';
      root.style.top = '12%';
    }
  }

  function countUp(el, to, ms) {
    if (reduceMotion() || ms <= 0) { el.textContent = String(to); return; }
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = String(Math.round(to * e));
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function next() {
    if (showing || !queue.length) return;
    showing = true;
    ensureRoot();
    place();
    const { item } = queue.shift();
    const card = document.createElement('div');
    card.className = 'bvc-card' + (item.milestone ? ' bvc-card--milestone' : '');
    const stat = item.stat && item.stat.value != null ? item.stat : null;
    const sub = [];
    if (item.parts && item.parts.length) sub.push(item.parts.map(esc).join(' · '));
    if (item.otherName) sub.push('on ' + esc(item.otherName));
    card.innerHTML = `
      ${medalSVG(glyphFor(item), item.milestone)}
      <div class="bvc-text">
        <div class="bvc-kicker">${item.milestone ? 'Milestone' : 'Feat'}</div>
        <div class="bvc-title">${esc(item.name)}</div>
        ${stat ? `<div class="bvc-stat"><span class="bvc-num">0</span><span class="bvc-unit">${esc(stat.unit)}</span></div>` : ''}
        ${sub.length ? `<div class="bvc-sub">${sub.join(' · ')}</div>` : ''}
      </div>`;
    root.appendChild(card);
    if (stat) countUp(card.querySelector('.bvc-num'), stat.value, 700);
    setTimeout(() => {
      card.classList.add('bvc-out');
      setTimeout(() => { card.remove(); showing = false; next(); }, 450);
    }, HOLD_MS);
  }

  /**
   * Show a feat toast's rare items as callouts. `raw` is the Kill Tracker's
   * feat feed entry ({ playerName, items: [{ name, stat, parts, ... }] }).
   */
  function show(raw) {
    for (const item of raw.items || []) {
      if (item.tier !== 'rare') continue;
      queue.push({ item, playerName: raw.playerName });
    }
    if (queue.length > 4) queue.splice(0, queue.length - 4); // never fall far behind
    next();
  }

  const CSS = `
#bonkverseCallouts {
  position: fixed; z-index: 100001; pointer-events: none;
  transform: translateX(-50%) scale(var(--bvc-scale, 1)); transform-origin: top center;
  font-family: 'Jost', system-ui, sans-serif; color: #E7ECEE;
}
.bvc-card {
  display: flex; align-items: center; gap: 14px;
  padding: 12px 22px 12px 14px; border-radius: 16px;
  background: linear-gradient(180deg, rgba(38,56,69,.94), rgba(25,38,48,.94));
  border: 1px solid #E5BF68; box-shadow: 0 10px 30px rgba(0,0,0,.45), 0 0 0 4px rgba(229,191,104,.12);
  animation: bvc-in .55s cubic-bezier(.2,1.4,.4,1) both;
  white-space: nowrap; position: relative; overflow: hidden;
}
.bvc-card::after {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.16) 50%, transparent 65%);
  transform: translateX(-120%); animation: bvc-shine 1.1s .35s ease-out both;
}
.bvc-card--milestone { border-color: #8BD2C5; box-shadow: 0 10px 30px rgba(0,0,0,.45), 0 0 0 4px rgba(139,210,197,.12); }
.bvc-medal { width: 64px; height: 64px; flex: none; animation: bvc-pop .7s cubic-bezier(.2,1.6,.4,1) both; }
.bvc-rays { transform-origin: 32px 32px; animation: bvc-spin 6s linear infinite; }
.bvc-text { display: flex; flex-direction: column; animation: bvc-up .5s .15s ease-out both; }
.bvc-kicker { font-size: 11px; letter-spacing: .18em; text-transform: uppercase; color: #E5BF68; }
.bvc-card--milestone .bvc-kicker { color: #8BD2C5; }
.bvc-title { font-size: 26px; font-weight: 700; letter-spacing: .02em; text-transform: uppercase; line-height: 1.05; }
.bvc-stat { display: flex; align-items: baseline; gap: 6px; margin-top: 2px; }
.bvc-num { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; color: #F3D58C; line-height: 1; }
.bvc-card--milestone .bvc-num { color: #8BD2C5; }
.bvc-unit { font-size: 14px; color: #B3BEC4; }
.bvc-sub { font-size: 13px; color: #B3BEC4; margin-top: 3px; }
.bvc-out { animation: bvc-leave .45s ease-in both; }
@keyframes bvc-in { from { opacity: 0; transform: translateY(-14px) scale(.85); } to { opacity: 1; transform: none; } }
@keyframes bvc-pop { 0% { transform: scale(.3) rotate(-25deg); } 100% { transform: none; } }
@keyframes bvc-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes bvc-shine { to { transform: translateX(120%); } }
@keyframes bvc-spin { to { transform: rotate(360deg); } }
@keyframes bvc-leave { to { opacity: 0; transform: translateY(-18px) scale(.96); } }
@media (prefers-reduced-motion: reduce) {
  .bvc-card, .bvc-medal, .bvc-text, .bvc-out, .bvc-card::after, .bvc-rays { animation: none !important; }
}
`;

  window.BonkverseFeatCallout = { show };
})();
