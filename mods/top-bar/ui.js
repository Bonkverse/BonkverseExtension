/**
 * Bonkverse — top-bar button (RFC-0007: in-game access)
 *
 * Adds a Bonkverse button to bonk.io's own top bar (#pretty_top_bar, next
 * to its settings, sound and exit buttons), so players reach the mod the
 * way they already use bonk (owner, 2026-11-28). Clicking it opens or
 * closes the Bonkverse panel; Tab and the panel's ⚙ still work too.
 *
 * Runs on the main page and draws into bonk's game frame. It's a copy of
 * bonk's own settings button (same look and hover) with our icon, placed
 * just left of bonk's row of buttons on the right, and re-placed when the
 * window resizes. ⚙ → "Bonkverse button in the top bar" turns it off.
 */
(function () {
  if (window.top !== window) return;
  const ID = 'bonkverseTopBarButton';

  // White, solid, about the size of bonk's own icons.
  const ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" style="width:46%;height:46%;pointer-events:none">
    <circle cx="12" cy="12" r="10" fill="#fff"/>
    <path d="M8.6 6.6h4.2a2.7 2.7 0 0 1 1.9 4.6 2.9 2.9 0 0 1-1.5 5.4H8.6zM10.6 8.4v2.6h2a1.3 1.3 0 0 0 0-2.6zM10.6 12.7v2.8h2.4a1.4 1.4 0 0 0 0-2.8z" fill="#2d3b48" fill-rule="evenodd"/>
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
      // A copy of bonk's own settings button (same classes, so the same
      // background, separator and hover) with our icon instead of the gear.
      btn = ref.cloneNode(false);
      btn.id = ID;
      btn.removeAttribute('onclick');
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('aria-label', 'Bonkverse');
      btn.title = 'Bonkverse';
      btn.innerHTML = ICON;
      const open = (e) => { e.preventDefault(); e.stopPropagation(); window.BonkverseKillTrackerUI?.toggle(); };
      btn.addEventListener('click', open);
      btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
      bar.appendChild(btn);
    }

    // Match bonk's button look from what the browser actually draws (its
    // gear comes from a background image, which we leave out).
    const cs = doc.defaultView.getComputedStyle(ref);
    for (const k of ['backgroundColor', 'borderTop', 'borderRight', 'borderBottom', 'borderLeft', 'borderRadius', 'boxShadow', 'color', 'opacity']) {
      btn.style[k] = cs[k];
    }
    btn.style.backgroundImage = 'none';

    // Sit just left of bonk's row of buttons on the right: start at the
    // settings button and step left while the next button touches this one
    // (same height, about the same width). Other things in the bar, like
    // the replay controls in the middle, are never in that row.
    const r = ref.getBoundingClientRect();
    const near = (a, b, tol) => Math.abs(a - b) <= tol;
    const row = [...bar.querySelectorAll('*')].filter((el) => {
      if (el === btn || el === ref) return false;
      const er = el.getBoundingClientRect();
      const st = doc.defaultView.getComputedStyle(el);
      return er.width > 0 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.1
        && near(er.top, r.top, 3) && near(er.height, r.height, 3) && er.width > r.width * 0.6 && er.width < r.width * 1.6;
    }).map((el) => el.getBoundingClientRect());
    let left = r.left;
    for (let guard = 0; guard < 12; guard++) {
      const next = row.find((er) => near(er.right, left, 3) && er.left < left);
      if (!next) break;
      left = next.left;
    }
    const pos = doc.defaultView.getComputedStyle(bar).position;
    if (pos === 'static') bar.style.position = 'relative';
    Object.assign(btn.style, {
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      position: 'absolute', boxSizing: 'border-box', margin: '0',
      top: (r.top - barRect.top - bar.clientTop) + 'px',
      left: (left - barRect.left - bar.clientLeft - r.width) + 'px',
      right: 'auto', width: r.width + 'px', height: r.height + 'px',
      cursor: 'pointer',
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
