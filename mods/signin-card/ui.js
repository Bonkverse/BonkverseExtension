/**
 * Bonkverse — sign-in card (RFC-0007 phase 3; owner, 2026-11-29)
 *
 * The toolbar popup can't open by itself, so a player who logs in on
 * bonk.io without the extension knowing them would never find out. This
 * shows a small card under bonk's top bar, by the Bonkverse button, when:
 *
 *   - the player just logged in on bonk.io (not a guest): `bonkLogin`,
 *     from core/remember-tap.js in the game frame;
 *   - a few seconds later the extension still isn't signed in (a bonk.io
 *     login usually signs it in by itself in that time);
 *   - they didn't sign the extension out on purpose, and the
 *     "Sign-in reminder" setting is on.
 *
 * It says what linking does today and what's coming (stats), with
 * Connect, "Not now" (this visit) and "Don't show again" (turns the
 * setting off; ⚙ can turn it back on). Goes away by itself once signed in.
 */
(function () {
  if (window.top !== window) return;
  const ID = 'bonkverseSigninCard';
  const WAIT_MS = 8000; // time for an automatic sign-in to finish first

  let loggedInAs = null;
  let notNow = false;
  let timer = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const enabled = () => (window.bonkverse?.settings ? window.bonkverse.settings.enabled('signinReminder') : true);

  // Other cards (the update card) place themselves under this one on resize.
  function nudgeOthers() {
    try {
      window.dispatchEvent(new Event('resize'));
    } catch (_) {
      /* no Event here (tests) */
    }
  }

  function hide() {
    if (!document.getElementById(ID)) return;
    document.getElementById(ID).remove();
    nudgeOthers();
  }

  /** Below bonk's top bar, right edge at the Bonkverse button (or the frame's right). */
  function position(card) {
    const frame = document.getElementById('maingameframe');
    const rect = frame ? frame.getBoundingClientRect() : { top: 0, right: window.innerWidth };
    let top = rect.top + 60;
    let right = window.innerWidth - rect.right + 12;
    try {
      const doc = frame.contentDocument;
      const anchor = doc.getElementById('bonkverseTopBarButton') || doc.getElementById('pretty_top_bar');
      const a = anchor && anchor.getBoundingClientRect();
      if (a && a.width) {
        top = rect.top + a.bottom + 8;
        right = Math.max(8, window.innerWidth - (rect.left + a.right));
      }
    } catch (_) {
      /* frame not ready */
    }
    card.style.top = `${Math.max(8, top)}px`;
    card.style.right = `${right}px`;
  }

  function show(state) {
    if (document.getElementById(ID)) return;
    ensureStyle();
    const name = loggedInAs ? esc(loggedInAs) : 'this account';
    const card = document.createElement('div');
    card.id = ID;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Link to Bonkverse');
    card.innerHTML = `
      <div class="bvsc-title">Bonkverse doesn’t know it’s you yet</div>
      <p class="bvsc-text">Link <strong>${name}</strong> to your Bonkverse account:</p>
      <ul class="bvsc-list">
        <li><span class="bvsc-tag">Now</span> Bonkverse knows it’s you, here and on bonkverse.io.</li>
        <li><span class="bvsc-tag bvsc-tag--soon">Soon</span> Your kills, hit rate and wins saved to your Bonkverse profile and leaderboards.</li>
      </ul>
      <p class="bvsc-hint">Easiest: log out and back in on bonk.io. It links by itself.</p>
      <div class="bvsc-actions">
        <button type="button" class="kt-btn bvsc-primary" data-act="connect">Link this account</button>
        <button type="button" class="bvsc-quiet" data-act="later">Not now</button>
        <button type="button" class="bvsc-quiet" data-act="never">Don’t show again</button>
      </div>`;
    card.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'connect') {
        // Links without a tab when it can (its main, or bonkverse.io's own
        // sign-in in this browser); else the extension opens the connect page.
        Promise.resolve(window.bonkverse?.identity?.link?.()).then((r) => {
          if (r == null) window.open(state.connectUrl, '_blank', 'noopener');
        });
      }
      if (act === 'never') window.bonkverse?.settings?.set('signinReminder', false);
      notNow = true;
      hide();
    });
    document.body.appendChild(card);
    position(card);
    nudgeOthers();
  }

  async function check() {
    timer = null;
    if (!loggedInAs || notNow || !enabled()) return hide();
    const state = await window.bonkverse?.identity?.get?.();
    // Only for an account that's logged in on bonk.io and not linked here.
    if (!state || !state.bonkAccount || state.signedIn || state.signedOut || !state.connectUrl) return hide();
    loggedInAs = state.bonkAccount;
    show(state);
  }

  window.bonkverse?.on?.('bonkLogin', (login) => {
    loggedInAs = (login && login.name) || loggedInAs || '';
    clearTimeout(timer);
    timer = setTimeout(check, WAIT_MS);
  });
  // Logged out, linked, or switched to another account: look again.
  window.bonkverse?.identity?.onChange?.((state) => {
    if (!state || !state.bonkAccount || state.signedIn || state.signedOut) return hide();
    if (loggedInAs && state.bonkAccount !== loggedInAs) {
      hide();
      loggedInAs = state.bonkAccount;
      clearTimeout(timer);
      timer = setTimeout(check, WAIT_MS);
    }
  });
  window.bonkverse?.settings?.onChange?.((key) => {
    if (key === 'signinReminder' && !enabled()) hide();
  });
  window.addEventListener('resize', () => {
    const card = document.getElementById(ID);
    if (card) position(card);
  });

  // ── Styles (RFC-0002 tokens; mods/theme/ui.js has the bonk.io look) ──────
  function ensureStyle() {
    if (document.getElementById(`${ID}Style`)) return;
    const style = document.createElement('style');
    style.id = `${ID}Style`;
    style.textContent = `
#${ID} {
  --bv-card: #263845; --bv-outline: #405464; --bv-text: #E7ECEE; --bv-muted: #B3BEC4;
  --bv-link: #8BD2C5; --bv-gold: #E5BF68; --bv-page: #192630;
  position: fixed; z-index: 2147483646; width: min(330px, calc(100vw - 24px));
  background: var(--bv-card); color: var(--bv-text); border: 1px solid var(--bv-outline);
  border-radius: 12px; box-shadow: 0 12px 36px rgba(0,0,0,.45); padding: 14px 16px 12px;
  font-family: 'Jost', system-ui, sans-serif; font-size: 14px; line-height: 1.35;
  animation: bvsc-in .25s ease-out both;
}
@keyframes bvsc-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
#${ID} .bvsc-title { font-weight: 700; font-size: 16px; margin-bottom: 6px; }
#${ID} .bvsc-text { margin: 0 0 6px; }
#${ID} .bvsc-list { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 4px; }
#${ID} .bvsc-list li { display: flex; gap: 8px; align-items: baseline; color: var(--bv-muted); }
#${ID} .bvsc-tag { flex: none; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
  color: var(--bv-link); border: 1px solid currentColor; border-radius: 999px; padding: 0 7px; }
#${ID} .bvsc-tag--soon { color: var(--bv-gold); }
#${ID} .bvsc-hint { margin: 0 0 10px; color: var(--bv-muted); font-size: 13px; }
#${ID} .bvsc-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
#${ID} .bvsc-primary { width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--bv-link);
  background: var(--bv-link); color: #0f1a22; font: inherit; font-weight: 600; cursor: pointer; }
#${ID} .bvsc-primary:hover { filter: brightness(1.08); }
#${ID} .bvsc-quiet { background: none; border: 0; padding: 2px 0; color: var(--bv-muted); font: inherit; font-size: 13px; cursor: pointer; }
#${ID} .bvsc-quiet:hover { color: var(--bv-text); text-decoration: underline; }
#${ID} button:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; }
`;
    document.head.appendChild(style);
  }
})();
