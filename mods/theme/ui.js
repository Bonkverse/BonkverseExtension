/**
 * Bonkverse — "bonk.io" look (RFC-0007: player settings)
 *
 * ⚙ → Look → Colors: "Bonkverse" (default) or "bonk.io". The bonk.io look
 * matches bonk's own windows (owner, 2026-11-29): light grey-blue window
 * bodies, the dark slate title bar, brown buttons, black text and bonk's
 * FuturaPT fonts. Values measured from bonk.io's live stylesheets
 * (2026-11-29):
 *   window body #cfd8dc, radius 7px, shadow rgba(0,0,0,.63) 1px 1px 5px -2px
 *   title bar #344150 with white text (.windowTopBar, .newbonklobby_boxtop)
 *   room list #e2e2e2, striped rows rgba(58,58,58,.13), hover #aac5d7,
 *   selected #9cc8d6; level text #505050
 *   buttons #795548 (.brownButton_classic), white text, radius 2px;
 *   disabled #777
 *   fonts futurept_b1 / futurept_medium from bonk.io/fonts/
 *
 * Everything Bonkverse draws reads the --bv-* tokens, so the theme only
 * swaps those (plus the title bar and font). It sets
 * html[data-bv-theme="bonk"] on the main page and follows the setting live.
 */
(function () {
  if (window.top !== window) return;

  const FONTS = `
@font-face { font-family: futurept_b1; src: url("/fonts/futurept_7a255.otf"); }
@font-face { font-family: futurept_medium; src: url("/fonts/fptmed.otf"); }
@font-face { font-family: futurept_book; src: url("/fonts/fptbook.otf"); }`;

  const BONK = `
html[data-bv-theme="bonk"] #bonkKillTrackerPanel,
html[data-bv-theme="bonk"] #bonkKillFeed,
html[data-bv-theme="bonk"] #bonkverseSummary {
  --bv-page: #e2e2e2;
  --bv-card: #cfd8dc;
  --bv-thumb: #dfe6e9;
  --bv-header: #344150;
  --bv-outline: #b0bec5;
  --bv-control-border: #90a4ae;
  --bv-text: #000000;
  --bv-muted: #505050;
  --bv-link: #24566e;
  --bv-selected: #9cc8d6;
  --bv-gold: #8a5a00;
  --bv-danger: #b3261e;
  --bv-action: #795548;
  --bv-action-hover: #8d6e63;
  --bv-action-ink: #ffffff;
  --bv-action-border: #5d4037;
  font-family: futurept_medium, "Jost", system-ui, sans-serif !important;
  font-feature-settings: normal !important;
}
/* Windows: bonk's radius and shadow, title bar in slate with white text */
html[data-bv-theme="bonk"] #bonkKillTrackerPanel,
html[data-bv-theme="bonk"] .bvs-card {
  border: 0 !important; border-radius: 7px !important;
  box-shadow: rgba(0, 0, 0, .63) 1px 1px 5px -2px !important;
}
html[data-bv-theme="bonk"] #ktHeader { color: #fff; border-bottom: 1px solid rgba(0, 0, 0, .28); }
html[data-bv-theme="bonk"] #ktHeader .kt-title { font-family: futurept_b1, sans-serif; font-weight: normal; font-size: 17px; }
html[data-bv-theme="bonk"] #ktHeader .kt-hint { color: rgba(255, 255, 255, .7); }
html[data-bv-theme="bonk"] #ktHeader .kt-btn { color: #fff; border-color: rgba(255, 255, 255, .45); }
html[data-bv-theme="bonk"] #ktHeader .kt-btn.active { background: rgba(255, 255, 255, .16); border-color: #fff; }
html[data-bv-theme="bonk"] .kt-tabs { background: #c3ced3; }
html[data-bv-theme="bonk"] .kt-tab { font-family: futurept_b1, sans-serif; font-weight: normal; }
html[data-bv-theme="bonk"] .kt-tab.active { color: #000; border-bottom-color: #344150; }
/* Buttons: bonk's brown */
html[data-bv-theme="bonk"] .kt-btn:not(.kt-btn--icon),
html[data-bv-theme="bonk"] .bvs-x {
  background: #795548; color: #fff; border: 0; border-radius: 2px;
  font-family: futurept_b1, sans-serif; font-weight: normal; letter-spacing: .4px;
  box-shadow: rgba(0, 0, 0, .63) 1px 1px 5px -2px;
}
html[data-bv-theme="bonk"] .kt-btn:not(.kt-btn--icon):hover,
html[data-bv-theme="bonk"] .bvs-x:hover { background: #8d6e63; }
html[data-bv-theme="bonk"] .kt-btn--danger { background: #b3261e !important; }
/* Tables like bonk's room list: striped, black text, blue hover */
html[data-bv-theme="bonk"] .kt-table tbody tr:nth-child(2n+1) td,
html[data-bv-theme="bonk"] .bvs-table tbody tr:nth-child(2n+1) td { background-color: rgba(58, 58, 58, .13); }
html[data-bv-theme="bonk"] .kt-table tbody tr:hover td,
html[data-bv-theme="bonk"] .bvs-table tbody tr:hover td { background-color: #aac5d7; }
html[data-bv-theme="bonk"] .kt-me td, html[data-bv-theme="bonk"] .bvs-me td { background-color: #9cc8d6 !important; }
html[data-bv-theme="bonk"] .kt-player-name, html[data-bv-theme="bonk"] .kt-room-mode,
html[data-bv-theme="bonk"] .bvs-result, html[data-bv-theme="bonk"] .kt-switch-label { font-family: futurept_b1, sans-serif; font-weight: normal; }
html[data-bv-theme="bonk"] .kt-td-k { color: #1b5e20; }
html[data-bv-theme="bonk"] .kt-td-d { color: #b3261e; }
html[data-bv-theme="bonk"] .kt-td-a { color: #8a5a00; }
html[data-bv-theme="bonk"] .kt-seg-btn.active { background: #344150; color: #fff; }
html[data-bv-theme="bonk"] .kt-toggle::after { background: #fff; }
html[data-bv-theme="bonk"] .kt-switch input:checked + .kt-toggle { background: #795548; }
html[data-bv-theme="bonk"] .kt-switch input:checked + .kt-toggle::after { background: #fff; }
/* Kill feed: small bonk windows */
html[data-bv-theme="bonk"] .kt-feed-row { background: #cfd8dc; color: #000; box-shadow: rgba(0, 0, 0, .63) 1px 1px 5px -2px; font-family: futurept_b1, sans-serif; }
/* Match summary: dim the game like bonk's own pop-ups */
html[data-bv-theme="bonk"] .bvs-head { margin: -18px -20px 0; padding: 12px 20px; background: #344150; color: #fff; border-radius: 7px 7px 0 0; border-bottom: 1px solid rgba(0, 0, 0, .28); }
html[data-bv-theme="bonk"] .bvs-kicker { color: rgba(255, 255, 255, .7); }
html[data-bv-theme="bonk"] .bvs-result--win { color: #ffd27a; }
html[data-bv-theme="bonk"] .bvs-tab { font-family: futurept_b1, sans-serif; }
html[data-bv-theme="bonk"] .bvs-tab.active { color: #000; border-bottom-color: #344150; }
html[data-bv-theme="bonk"] .bvs-grid { stroke: #b0bec5; }
html[data-bv-theme="bonk"] .bvs-chart circle { stroke: #cfd8dc; }
/* Sign-in card: a small bonk window */
html[data-bv-theme="bonk"] #bonkverseSigninCard {
  --bv-card: #cfd8dc; --bv-outline: #b0bec5; --bv-text: #000; --bv-muted: #505050; --bv-link: #24566e; --bv-gold: #8a5a00;
  border: 0; border-radius: 7px; box-shadow: rgba(0, 0, 0, .63) 1px 1px 5px -2px;
  font-family: futurept_medium, "Jost", system-ui, sans-serif;
}
html[data-bv-theme="bonk"] #bonkverseSigninCard .bvsc-title { font-family: futurept_b1, sans-serif; font-weight: normal; }
html[data-bv-theme="bonk"] #bonkverseSigninCard .bvsc-primary { background: #795548; border: 0; border-radius: 2px; color: #fff; font-family: futurept_b1, sans-serif; font-weight: normal; }
/* Update card: a small bonk window */
html[data-bv-theme="bonk"] #bonkverseUpdateCard {
  --bv-card: #cfd8dc; --bv-outline: #b0bec5; --bv-text: #000; --bv-muted: #505050; --bv-link: #24566e;
  border: 0; border-radius: 7px; box-shadow: rgba(0, 0, 0, .63) 1px 1px 5px -2px;
  font-family: futurept_medium, "Jost", system-ui, sans-serif;
}
html[data-bv-theme="bonk"] #bonkverseUpdateCard .bvuc-title { font-family: futurept_b1, sans-serif; font-weight: normal; }
html[data-bv-theme="bonk"] #bonkverseUpdateCard .bvuc-primary { background: #795548; border: 0; border-radius: 2px; color: #fff; font-family: futurept_b1, sans-serif; font-weight: normal; }
/* Big feat animation: bonk's slate title bar look */
html[data-bv-theme="bonk"] #bonkverseCallouts { font-family: futurept_b1, sans-serif; }
html[data-bv-theme="bonk"] .bvc-card { background: #344150; border: 0; border-radius: 7px; box-shadow: rgba(0, 0, 0, .63) 1px 1px 5px -2px; }
html[data-bv-theme="bonk"] .bvc-title { font-weight: normal; }
`;

  function apply() {
    const theme = window.bonkverse?.settings?.get('theme') || 'bonkverse';
    document.documentElement.dataset.bvTheme = theme;
  }

  function start() {
    const style = document.createElement('style');
    style.id = 'bonkverseThemeBonk';
    style.textContent = FONTS + BONK;
    (document.head || document.documentElement).appendChild(style);
    apply();
    window.bonkverse?.settings?.onChange((key) => { if (key === 'theme') apply(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
