/**
 * Bonkverse — update card (owner, 2026-11-29)
 *
 * When a newer Bonkverse extension is out (background/updates.js: the
 * site's newest version vs this copy's), a small card under bonk's top bar
 * says so once per visit. Chrome: "Update now" fetches and installs it
 * (the extension restarts; reload bonk.io after). Firefox: a link to the
 * add-on's store page. "Not now" hides it for this visit; the "Update
 * reminder" setting turns it off.
 */
(function () {
  if (window.top !== window) return;
  const ID = 'bonkverseUpdateCard';
  const FIRST_LOOK_MS = 6000; // after bonk.io has loaded

  let notNow = false;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const enabled = () => (window.bonkverse?.settings ? window.bonkverse.settings.enabled('updateReminder') : true);

  function hide() {
    document.getElementById(ID)?.remove();
  }

  function position(card) {
    const frame = document.getElementById('maingameframe');
    const rect = frame ? frame.getBoundingClientRect() : { top: 0, left: 0, right: window.innerWidth };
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
    // Under the sign-in card when both show (it nudges us when it comes and goes).
    const other = document.getElementById('bonkverseSigninCard');
    if (other) top = Math.max(top, other.getBoundingClientRect().bottom + 8);
    card.style.top = `${Math.max(8, top)}px`;
    card.style.right = `${right}px`;
  }

  function show(u) {
    if (document.getElementById(ID)) return;
    ensureStyle();
    const card = document.createElement('div');
    card.id = ID;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Bonkverse update');
    const action = u.canUpdateNow
      ? '<button type="button" class="kt-btn bvuc-primary" data-act="update">Update now</button>'
      : u.storeUrl
        ? '<button type="button" class="kt-btn bvuc-primary" data-act="store">Get the update</button>'
        : '';
    card.innerHTML = `
      <div class="bvuc-title">A new Bonkverse is out</div>
      <p class="bvuc-text">Version ${esc(u.latest)} is ready (you have ${esc(u.current)}). Update for the newest features and fixes.</p>
      <p class="bvuc-note" hidden></p>
      <div class="bvuc-actions">${action}<button type="button" class="bvuc-quiet" data-act="later">Not now</button></div>`;
    card.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'later') {
        notNow = true;
        return hide();
      }
      if (act === 'store') {
        window.open(u.storeUrl, '_blank', 'noopener');
        notNow = true;
        return hide();
      }
      // Update now (Chrome): the extension restarts with the new version.
      const note = card.querySelector('.bvuc-note');
      const r = await window.bonkverse?.updates?.updateNow?.();
      if (r && r.ok) {
        note.textContent = 'Updating… Reload bonk.io in a few seconds.';
      } else if (r && r.storeUrl) {
        note.textContent = 'Your browser hasn’t got it yet. Opening the store page…';
        window.open(r.storeUrl, '_blank', 'noopener');
      } else {
        note.textContent = 'Your browser will update it soon by itself.';
      }
      note.hidden = false;
    });
    document.body.appendChild(card);
    position(card);
  }

  async function check() {
    if (notNow || !enabled()) return hide();
    const u = await window.bonkverse?.updates?.get?.();
    if (!u || !u.outdated) return hide();
    show(u);
  }

  setTimeout(check, FIRST_LOOK_MS);
  window.bonkverse?.settings?.onChange?.((key) => {
    if (key === 'updateReminder' && !enabled()) hide();
  });
  window.addEventListener('resize', () => {
    const card = document.getElementById(ID);
    if (card) position(card);
  });

  function ensureStyle() {
    if (document.getElementById(`${ID}Style`)) return;
    const style = document.createElement('style');
    style.id = `${ID}Style`;
    style.textContent = `
#${ID} {
  --bv-card: #263845; --bv-outline: #405464; --bv-text: #E7ECEE; --bv-muted: #B3BEC4; --bv-link: #8BD2C5;
  position: fixed; z-index: 2147483646; width: min(330px, calc(100vw - 24px));
  background: var(--bv-card); color: var(--bv-text); border: 1px solid var(--bv-outline);
  border-radius: 12px; box-shadow: 0 12px 36px rgba(0,0,0,.45); padding: 14px 16px 12px;
  font-family: 'Jost', system-ui, sans-serif; font-size: 14px; line-height: 1.35;
  animation: bvuc-in .25s ease-out both;
}
@keyframes bvuc-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
#${ID} .bvuc-title { font-weight: 700; font-size: 16px; margin-bottom: 6px; }
#${ID} .bvuc-text { margin: 0 0 10px; color: var(--bv-muted); }
#${ID} .bvuc-note { margin: 0 0 10px; font-size: 13px; }
#${ID} .bvuc-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
#${ID} .bvuc-primary { flex: 1; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--bv-link);
  background: var(--bv-link); color: #0f1a22; font: inherit; font-weight: 600; cursor: pointer; }
#${ID} .bvuc-primary:hover { filter: brightness(1.08); }
#${ID} .bvuc-quiet { background: none; border: 0; padding: 2px 0; color: var(--bv-muted); font: inherit; font-size: 13px; cursor: pointer; }
#${ID} .bvuc-quiet:hover { color: var(--bv-text); text-decoration: underline; }
#${ID} button:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; }
`;
    document.head.appendChild(style);
  }
})();
