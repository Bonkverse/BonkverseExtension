/**
 * Bonkverse — top-bar button (RFC-0007: in-game access)
 *
 * Adds a Bonkverse button to bonk.io's own top bar (#pretty_top_bar, next
 * to its settings, sound and exit buttons), so players reach the mod the
 * way they already use bonk (owner, 2026-11-28). Clicking it opens or
 * closes the Bonkverse panel; Tab and the panel's ⚙ still work too.
 *
 * Runs on the main page and draws into bonk's game frame. It copies the
 * size of bonk's own settings button and sits just left of the buttons on
 * the right, re-placing itself when the window resizes. ⚙ → "Bonkverse
 * button in the top bar" turns it off.
 */
(function () {
  if (window.top !== window) return;
  const ID = 'bonkverseTopBarButton';

  const ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" width="62%" height="62%">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4"/>
    <path d="M9.2 7.5h3.4a2.3 2.3 0 0 1 0 4.6H9.2zM9.2 12.1h4a2.3 2.3 0 0 1 0 4.6h-4z" fill="none" stroke="currentColor" stroke-width="2"/>
  </svg>`;

  const enabled = () => (window.bonkverse?.settings ? window.bonkverse.settings.enabled('topBarButton') : true);

  function gameDoc() {
    try { return document.getElementById('maingameframe')?.contentDocument || null; } catch (_) { return null; }
  }

  function place() {
    const doc = gameDoc();
    if (!doc) return;
    const bar = doc.getElementById('pretty_top_bar');
    let btn = doc.getElementById(ID);
    if (!bar || !enabled()) { btn?.remove(); return; }
    const ref = doc.getElementById('pretty_top_settings');
    const barRect = bar.getBoundingClientRect();
    if (!ref || barRect.width < 50) { if (btn) btn.style.display = 'none'; return; }

    if (!btn) {
      btn = doc.createElement('div');
      btn.id = ID;
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('aria-label', 'Bonkverse');
      btn.title = 'Bonkverse';
      btn.innerHTML = ICON;
      const open = (e) => { e.preventDefault(); e.stopPropagation(); window.BonkverseKillTrackerUI?.toggle(); };
      btn.addEventListener('click', open);
      btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
      if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';
      bar.appendChild(btn);
    }

    // Size from bonk's settings button; sit left of every button on the
    // right-hand side of the bar.
    const r = ref.getBoundingClientRect();
    let left = r.left;
    for (const el of bar.children) {
      if (el === btn || !el.id || !el.id.startsWith('pretty_top_')) continue;
      const er = el.getBoundingClientRect();
      if (er.width === 0 || er.height === 0) continue;
      if (er.left > barRect.left + barRect.width / 2 && er.left < left) left = er.left;
    }
    const cs = doc.defaultView.getComputedStyle(ref);
    Object.assign(btn.style, {
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      position: 'absolute', boxSizing: 'border-box',
      top: (r.top - barRect.top) + 'px',
      left: (left - barRect.left - r.width - 2) + 'px',
      width: r.width + 'px', height: r.height + 'px',
      cursor: 'pointer', color: '#8BD2C5',
      background: cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : 'rgba(0,0,0,0.25)',
      borderRadius: cs.borderRadius || '3px',
    });
  }

  function start() {
    setInterval(place, 1000);
    window.addEventListener('resize', place);
    window.bonkverse?.settings?.onChange((key) => { if (key === 'topBarButton') place(); });
    place();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
