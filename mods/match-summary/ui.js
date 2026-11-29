/**
 * Bonkverse — match summary (RFC-0007 5.8 / 5.13)
 *
 * A pop-up when a match ends (owner, 2026-11-28: match end only), and from
 * History for any saved game:
 *   - You: your numbers (counting up), kills and deaths by round, your feats
 *     and milestones, your best moments.
 *   - Everyone: kills per player, kills over the match, the full table.
 * Round chips switch between the whole match and one round.
 *
 * Input is a History snapshot (mods/kill-tracker/history.js), so live and
 * saved games look the same. Main page only. Esc, ✕ or a click outside
 * closes it; the next game starting closes it too (kill-tracker/ui.js).
 *
 * Charts follow the dataviz rules: one axis, thin marks with 4px rounded
 * ends, hairline grid, a legend for two or more series plus end labels, a
 * hover tooltip on every chart. Series colors are the validated dark
 * categorical order, checked against the card surface #263845; text keeps
 * the RFC-0002 text tokens.
 */
(function () {
  if (window.top !== window) return;
  const H = () => window.BonkverseKillTrackerHistory;

  const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'];
  const KILLS = '#338ced';
  const DEATHS = '#eb6263';
  // Shot outcomes in one stacked bar, checked on #263845: hit and blocked are
  // categorical hues; missed is a deliberate neutral gray (the "nothing
  // happened" part), 3:1 against the card, and always named in the legend.
  const HIT = '#338ced';
  const BLOCKED = '#d28e05';
  const MISS = '#8496A2';
  const MODE_NAMES = { b: 'Classic', bs: 'Simple', ar: 'Arrows', ard: 'Death Arrows', sp: 'Grapple', v: 'VTOL', f: 'Football' };
  const ARROW_MODES = new Set(['ar', 'ard']);
  const PART_NAMES = { kill_360: '360 kill', pad_shot: 'pad shot', pad_boost: 'pad boost', long_range: 'long range', fast_arrow: 'fast arrow', fast_target: 'fast target', from_grave: 'from the grave', wall_bounce: 'wall bounce' };

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const fmt1 = (v) => (Math.round(v * 10) / 10).toString();
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

  function detail(key, f) {
    if (key === 'long_range' && f.distance) return ` ${Math.round(f.distance)} m`;
    if (key === 'kill_360' && f.spin) return ` (${Math.abs(f.spin)}°)`;
    if (key === 'fast_arrow' && f.arrowSpeed) return ` ${Math.round(f.arrowSpeed)} m/s`;
    if (key === 'fast_target' && f.targetSpeed) return ` ${Math.round(f.targetSpeed)} m/s`;
    if (key === 'pad_shot' && f.pads > 1) return ` ×${f.pads}`;
    return '';
  }
  function featLabel(f) {
    if (f.key === 'trick_combo' && f.parts) return `${f.name}: ${f.parts.map((k) => (PART_NAMES[k] || k) + detail(k, f)).join(' + ')}`;
    const d = detail(f.key, f).trim();
    return d ? `${f.name} · ${d}` : f.name;
  }

  let root = null;
  let view = null; // { g, lobby, tab, roundIdx }

  function close() {
    if (root) root.remove();
    root = null;
    view = null;
    document.removeEventListener('keydown', onKey, true);
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }

  function open(g, opts = {}) {
    if (!g || !H()) return;
    ensureStyle();
    close();
    view = { g, lobby: opts.lobby || [], tab: g.meName ? 'you' : 'all', roundIdx: null, animate: true, details: false, open: new Set() };
    root = document.createElement('div');
    root.id = 'bonkverseSummary';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Match summary');
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    document.body.appendChild(root);
    document.addEventListener('keydown', onKey, true);
    render();
  }

  // ── Rendering ─────────────────────────────────────────────────────────────
  function render() {
    const { g, tab, roundIdx } = view;
    const mode = MODE_NAMES[g.mode?.mode] || (g.mode ? 'Custom' : '');
    const result = g.winnerName
      ? (g.meName && (g.winnerName === g.meName || (g.winnerTeamPlayers || []).some((p) => p.name === g.meName)) ? 'Victory' : `${g.winnerName} won`)
      : (g.abandoned ? 'Left early' : 'In progress');
    const win = result === 'Victory';
    const meta = [g.oneVsOne ? '1v1' : '', mode, plural(g.rounds.length, 'round')].filter(Boolean).join(' · ');

    root.innerHTML = `
      <div class="bvs-card">
        <div class="bvs-head">
          <div>
            <div class="bvs-kicker">Match summary · ${esc(meta)}</div>
            <div class="bvs-result${win ? ' bvs-result--win' : ''}">${win ? '🏆 ' : ''}${esc(result)}</div>
          </div>
          <button type="button" class="bvs-x" aria-label="Close">✕</button>
        </div>
        <div class="bvs-tabs" role="tablist">
          <button type="button" role="tab" class="bvs-tab${tab === 'you' ? ' active' : ''}" data-tab="you" ${g.meName ? '' : 'disabled title="Your name wasn\'t recorded for this game"'}>You</button>
          <button type="button" role="tab" class="bvs-tab${tab === 'all' ? ' active' : ''}" data-tab="all">Everyone</button>
        </div>
        ${view.details && g.rounds.length > 1 ? `<div class="bvs-chips">
          <button type="button" class="bvs-chip${roundIdx == null ? ' active' : ''}" data-round="">All rounds</button>
          ${g.rounds.map((r, i) => `<button type="button" class="bvs-chip${roundIdx === i ? ' active' : ''}" data-round="${i}">R${r.roundNumber || i + 1}</button>`).join('')}
        </div>` : ''}
        <div class="bvs-body">${tab === 'you' ? youHTML() : everyoneHTML()}</div>
        <button type="button" class="bvs-more" aria-expanded="${view.details}">${view.details ? 'Hide details ▴' : 'Show details ▾'}</button>
        <div class="bvs-tip" hidden></div>
      </div>`;

    root.querySelector('.bvs-x').addEventListener('click', close);
    root.querySelector('.bvs-more').addEventListener('click', () => {
      view.details = !view.details;
      if (!view.details) view.roundIdx = null;
      render();
    });
    root.querySelectorAll('details[data-acc]').forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) view.open.add(d.dataset.acc); else view.open.delete(d.dataset.acc);
    }));
    root.querySelectorAll('.bvs-tab').forEach((b) => b.addEventListener('click', () => { if (b.disabled) return; view.tab = b.dataset.tab; view.animate = true; render(); }));
    root.querySelectorAll('.bvs-chip').forEach((b) => b.addEventListener('click', () => {
      view.roundIdx = b.dataset.round === '' ? null : Number(b.dataset.round);
      view.animate = true;
      render();
    }));
    wireTooltips();
    if (view.animate) countUps();
    view.animate = false;
  }

  function scopeLabel() {
    const { g, roundIdx } = view;
    return roundIdx == null ? 'this match' : `round ${g.rounds[roundIdx]?.roundNumber || roundIdx + 1}`;
  }

  function roundsInScope() {
    const { g, roundIdx } = view;
    return roundIdx == null ? g.rounds : [g.rounds[roundIdx]].filter(Boolean);
  }

  // ── You ───────────────────────────────────────────────────────────────────
  function youHTML() {
    const { g, roundIdx } = view;
    const stats = H().matchStats(g, roundIdx);
    const me = stats.find((p) => p.me) || { kills: 0, deaths: 0, assists: 0, blocks: 0, feats: 0, bestStreak: 0, kd: 0, fired: 0, hits: 0, shotsBlocked: 0, accuracy: null };
    const rank = stats.findIndex((p) => p.me) + 1;
    const arrows = ARROW_MODES.has(g.mode?.mode) || me.blocks > 0;
    const acc = me.fired ? ['Accuracy', me.accuracy == null ? null : Math.round(me.accuracy * 100), 0, '%'] : null;
    // Short first (owner, 2026-11-28): four numbers that matter, the rest on tap.
    const key = [['Kills', me.kills], ['Deaths', me.deaths], ['K/D', me.kd, 1], acc || ['Assists', me.assists]];
    let html = tilesHTML(key);
    if (rank > 0 && stats.length > 1) html += `<div class="bvs-rank">${ordinal(rank)} of ${stats.length} in kills, ${esc(scopeLabel())}</div>`;
    if (!view.details) return html;

    const rest = [
      ...(acc ? [['Assists', me.assists]] : []),
      ...(arrows ? [['Blocks', me.blocks]] : []),
      ...(me.feats ? [['Feats', me.feats]] : []),
      ['Best streak', me.bestStreak],
      ...(me.fired ? [['Shots', me.fired], ['Hits', me.hits]] : []),
    ];
    html += accordion('numbers', 'All your numbers', tilesHTML(rest));
    if (roundIdx == null && g.rounds.length > 1) {
      html += accordion('rounds', 'Kills and deaths by round', columnsChart(H().perRound(g, g.meName)));
    } else {
      html += accordion('moments', `Your kills and deaths, ${scopeLabel()}`, momentsList(g.meName));
    }

    if (me.fired) html += accordion('shots', `Your shots (${me.fired})`, shotsBar(me));

    const mine = [];
    const milestones = [];
    const records = [];
    for (const r of roundsInScope()) {
      const rf = H().roundFeats(r);
      mine.push(...rf.moments.filter((f) => f.playerName === g.meName));
      milestones.push(...rf.milestones.filter((f) => f.playerName === g.meName));
      records.push(...rf.records.filter((f) => f.playerName === g.meName));
    }
    if (mine.length || milestones.length) {
      html += accordion('feats', `Feats and milestones (${mine.length + milestones.length})`, `<div class="bvs-medals">${
        [...milestones.map((m) => medalHTML(m.name, m.stat, true)), ...mine.map((f) => medalHTML(featLabel(f), f.stat, false, f.otherName))].join('')
      }</div>`);
    }

    const best = bestMoments(mine, records);
    if (best.length) html += accordion('best', 'Best moments', `<div class="bvs-best">${best.map(([label, v]) => `<div><span>${esc(label)}</span><strong>${esc(v)}</strong></div>`).join('')}</div>`);
    return html;
  }

  function tilesHTML(tiles) {
    const cols = Math.min(4, tiles.length);
    return `<div class="bvs-tiles" style="grid-template-columns: repeat(${cols}, 1fr)">${tiles.map(([label, v, dec, suffix]) => v == null
      ? `<div class="bvs-tile"><div class="bvs-tile-num">—</div><div class="bvs-tile-label">${label}</div></div>`
      : `<div class="bvs-tile"><div class="bvs-tile-num" data-count="${v}" data-dec="${dec || 0}" data-suffix="${suffix || ''}">${dec ? fmt1(v) : v}${suffix || ''}</div><div class="bvs-tile-label">${label}</div></div>`).join('')}</div>`;
  }

  // A section that opens on tap (one at a time is fine to read).
  function accordion(id, title, body) {
    return `<details class="bvs-acc" data-acc="${id}"${view.open.has(id) ? ' open' : ''}><summary>${esc(title)}</summary><div class="bvs-acc-body">${body}</div></details>`;
  }

  function medalHTML(label, stat, milestone, otherName) {
    return `<div class="bvs-medal${milestone ? ' bvs-medal--milestone' : ''}">
      <span class="bvs-medal-icon" aria-hidden="true">${milestone ? '🏆' : '⭐'}</span>
      <span class="bvs-medal-text"><span>${esc(label)}</span>${otherName ? `<span class="bvs-muted">on ${esc(otherName)}</span>` : ''}</span>
      ${stat && stat.value != null && milestone ? `<span class="bvs-medal-stat">${esc(stat.value)}</span>` : ''}
    </div>`;
  }

  function bestMoments(feats, records) {
    const out = [];
    const max = (key) => feats.reduce((m, f) => Math.max(m, f[key] || 0), 0);
    const d = max('distance'); if (d) out.push(['Longest feat kill', `${Math.round(d)} m`]);
    const a = max('arrowSpeed'); if (a) out.push(['Fastest arrow kill', `${Math.round(a)} m/s`]);
    const t = max('targetSpeed'); if (t) out.push(['Fastest target hit', `${Math.round(t)} m/s`]);
    for (const r of records) out.push([`${r.name} (round record)`, `${fmt1(r.value)} m/s`]);
    return out;
  }

  function momentsList(name) {
    const items = [];
    for (const r of roundsInScope()) {
      for (const k of r.kills) {
        const t = k.step != null && r.startStep != null ? clock((k.step - r.startStep) / 30) : '';
        if (k.killerName === name) items.push(`<li><span class="bvs-time">${t}</span>⚔️ killed <strong>${esc(k.victimName)}</strong></li>`);
        else if (k.victimName === name) items.push(`<li><span class="bvs-time">${t}</span>💀 ${k.killerName ? `killed by <strong>${esc(k.killerName)}</strong>` : 'died'}</li>`);
      }
    }
    return items.length ? `<ol class="bvs-moments">${items.join('')}</ol>` : '<div class="bvs-empty">No kills or deaths.</div>';
  }

  function clock(s) {
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  }

  // ── Everyone ──────────────────────────────────────────────────────────────
  function everyoneHTML() {
    const { g, roundIdx, lobby } = view;
    const stats = H().matchStats(g, roundIdx);
    if (!stats.length) return '<div class="bvs-empty">No kills recorded.</div>';
    // Colors follow the player, ranked over the whole match, so switching
    // rounds never repaints anyone.
    const order = H().matchStats(g, null).map((p) => p.name);
    const colorOf = new Map(order.slice(0, SERIES.length).map((n, i) => [n, SERIES[i]]));

    // Short first: the plain scoreboard. Charts and the full table on tap.
    let html = `
      <table class="bvs-table">
        <thead><tr><th>Player</th><th title="Kills">K</th><th title="Deaths">D</th><th title="Kills per death">K/D</th><th title="Assists">A</th></tr></thead>
        <tbody>${stats.map((p) => `<tr class="${p.me ? 'bvs-me' : ''}"><td>${esc(p.name)}${p.me ? ' <span class="bvs-muted">(you)</span>' : ''}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${fmt1(p.kd)}</td><td>${p.assists}</td></tr>`).join('')}</tbody>
      </table>`;
    if (!view.details) return html;

    html += accordion('bars', `Kills, ${scopeLabel()}`, barsChart(stats));
    const lineNames = order.filter((n) => colorOf.has(n));
    const tl = H().killTimeline(g, roundIdx, lineNames);
    if (tl.series.some((s) => s.points.length > 2)) {
      html += accordion('line', `Kills over ${roundIdx == null ? 'the match' : 'the round'}`, lineChart(tl, colorOf));
    }
    const arrows = ARROW_MODES.has(g.mode?.mode) || stats.some((p) => p.blocks);
    const shotsCol = stats.some((p) => p.fired);
    html += accordion('full', 'Full scoreboard', `
      <table class="bvs-table">
        <thead><tr><th>Player</th><th title="Kills">K</th><th title="Deaths">D</th><th title="Assists">A</th>${arrows ? '<th title="Blocks">B</th>' : ''}<th title="Feats">⭐</th><th title="Kills per death">K/D</th>${shotsCol ? '<th title="Accuracy: hits ÷ shots not stopped by another arrow">Acc</th>' : ''}<th title="Best kill streak">Streak</th></tr></thead>
        <tbody>${stats.map((p) => `<tr class="${p.me ? 'bvs-me' : ''}">
          <td>${esc(p.name)}${p.me ? ' <span class="bvs-muted">(you)</span>' : ''}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.assists}</td>${arrows ? `<td>${p.blocks}</td>` : ''}<td>${p.feats}</td><td>${fmt1(p.kd)}</td>${shotsCol ? `<td title="${p.hits} hit · ${p.shotsBlocked} blocked · ${p.fired - p.hits - p.shotsBlocked} missed">${H().pct(p.accuracy)}</td>` : ''}<td>${p.bestStreak}</td>
        </tr>`).join('')}</tbody>
      </table>`);
    if (lobby.length) {
      const rows = lobby.slice().sort((a, b) => b.kills - a.kills);
      html += accordion('lobby', 'This lobby so far', `
        <table class="bvs-table">
          <thead><tr><th>Player</th><th>Kills</th><th>Feats</th><th>Blocks</th><th>Best streak</th></tr></thead>
          <tbody>${rows.map((p) => `<tr class="${p.name === g.meName ? 'bvs-me' : ''}"><td>${esc(p.name)}</td><td>${p.kills}</td><td>${p.feats}</td><td>${p.blocks}</td><td>${p.bestStreak}</td></tr>`).join('')}</tbody>
        </table>`);
    }
    return html;
  }

  // One stacked bar: hit · blocked · missed, with a legend and values.
  function shotsBar(p) {
    const missed = Math.max(0, p.fired - p.hits - p.shotsBlocked);
    const parts = [['Hit', p.hits, HIT], ['Blocked by an arrow', p.shotsBlocked, BLOCKED], ['Missed', missed, MISS]];
    const total = Math.max(1, p.fired);
    const h = 22;
    let x = 0;
    let svg = '';
    const live = parts.filter(([, v]) => v > 0);
    live.forEach(([label, v, c], i) => {
      const w = (v / total) * W;
      const gap = i < live.length - 1 ? 2 : 0; // 2px surface gap between segments
      const r = 4;
      const first = i === 0, last = i === live.length - 1;
      const x0 = x, x1 = x + w - gap;
      const d = `M${x0 + (first ? r : 0)},0H${x1 - (last ? r : 0)}${last ? `Q${x1},0 ${x1},${r}V${h - r}Q${x1},${h} ${x1 - r},${h}` : `V${h}`}H${x0 + (first ? r : 0)}${first ? `Q${x0},${h} ${x0},${h - r}V${r}Q${x0},0 ${x0 + r},0` : `V0`}Z`;
      svg += `<path d="${d}" fill="${c}"/><rect x="${x0}" y="0" width="${w}" height="${h}" fill="transparent" data-tip="${esc(`${label}: ${v} of ${p.fired} (${Math.round((v / total) * 100)}%)`)}"/>`;
      x += w;
    });
    const acc = p.accuracy == null ? '' : ` · accuracy ${Math.round(p.accuracy * 100)}% (hits ÷ shots not blocked)`;
    return `${legend(parts.map(([l, v, c]) => [`${l} ${v}`, c]))}<svg class="bvs-chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="Shots: hit, blocked, missed">${svg}</svg><div class="bvs-rank">${p.hits} of ${p.fired} arrows hit${acc}</div>`;
  }


  // ── Charts ────────────────────────────────────────────────────────────────
  const W = 560;

  function niceMax(v) {
    if (v <= 4) return Math.max(1, v);
    const step = v <= 10 ? 2 : v <= 25 ? 5 : 10;
    return Math.ceil(v / step) * step;
  }
  function ticks(max) {
    const step = max <= 4 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : 10;
    const out = [];
    for (let v = 0; v <= max; v += step) out.push(v);
    return out;
  }
  // A bar with 4px rounded data-end, square at the baseline.
  function vbar(x, y, w, h, fill) {
    if (h <= 0) return '';
    const r = Math.min(4, h, w / 2);
    return `<path d="M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z" fill="${fill}"/>`;
  }
  function hbar(x, y, w, h, fill) {
    if (w <= 0) return '';
    const r = Math.min(4, w, h / 2);
    return `<path d="M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z" fill="${fill}"/>`;
  }

  // Kills and deaths per round: grouped columns, one axis.
  function columnsChart(rows) {
    const h = 170, padL = 28, padB = 22, padT = 8;
    const max = niceMax(Math.max(1, ...rows.map((r) => Math.max(r.kills, r.deaths))));
    const plotW = W - padL - 4, plotH = h - padB - padT;
    const band = plotW / rows.length;
    const bw = Math.min(24, (band - 10) / 2);
    const y = (v) => padT + plotH - (v / max) * plotH;
    let svg = '';
    for (const t of ticks(max)) svg += `<line x1="${padL}" x2="${W - 4}" y1="${y(t)}" y2="${y(t)}" class="bvs-grid"/><text x="${padL - 6}" y="${y(t) + 4}" class="bvs-axis" text-anchor="end">${t}</text>`;
    rows.forEach((r, i) => {
      const cx = padL + band * i + band / 2;
      svg += vbar(cx - bw - 1, y(r.kills), bw, padT + plotH - y(r.kills), KILLS);
      svg += vbar(cx + 1, y(r.deaths), bw, padT + plotH - y(r.deaths), DEATHS);
      svg += `<text x="${cx}" y="${h - 6}" class="bvs-axis" text-anchor="middle">R${r.round}</text>`;
      svg += `<rect x="${padL + band * i}" y="${padT}" width="${band}" height="${plotH}" fill="transparent" data-tip="${esc(`Round ${r.round}: ${plural(r.kills, 'kill')}, ${plural(r.deaths, 'death')}`)}"/>`;
    });
    return `${legend([['Kills', KILLS], ['Deaths', DEATHS]])}<svg class="bvs-chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="Kills and deaths by round">${svg}</svg>`;
  }

  // Kills per player: one series, sorted, your bar named "(you)".
  function barsChart(stats) {
    const rowH = 26, padL = 130, padR = 36;
    const h = stats.length * rowH + 4;
    const max = Math.max(1, ...stats.map((p) => p.kills));
    const plotW = W - padL - padR;
    let svg = '';
    stats.forEach((p, i) => {
      const y0 = i * rowH + 4;
      const w = (p.kills / max) * plotW;
      const name = p.name.length > 16 ? p.name.slice(0, 15) + '…' : p.name;
      svg += `<text x="${padL - 8}" y="${y0 + 14}" class="bvs-label${p.me ? ' bvs-label--me' : ''}" text-anchor="end">${esc(name)}${p.me ? ' (you)' : ''}</text>`;
      svg += hbar(padL, y0 + 2, Math.max(w, p.kills ? 2 : 0), 16, p.me ? '#E5BF68' : KILLS);
      svg += `<text x="${padL + w + 6}" y="${y0 + 14}" class="bvs-value">${p.kills}</text>`;
      svg += `<rect x="0" y="${y0}" width="${W}" height="${rowH}" fill="transparent" data-tip="${esc(`${p.name}: ${plural(p.kills, 'kill')}, ${plural(p.deaths, 'death')}, ${plural(p.assists, 'assist')}`)}"/>`;
    });
    return `<svg class="bvs-chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="Kills per player">${svg}</svg>`;
  }

  // Running kills over time per player (step lines), with round marks.
  function lineChart(tl, colorOf) {
    const h = 200, padL = 28, padR = 90, padB = 22, padT = 10;
    const maxY = niceMax(Math.max(1, ...tl.series.map((s) => s.points[s.points.length - 1].y)));
    const plotW = W - padL - padR, plotH = h - padB - padT;
    const x = (v) => padL + (v / tl.maxX) * plotW;
    const y = (v) => padT + plotH - (v / maxY) * plotH;
    let svg = '';
    for (const t of ticks(maxY)) svg += `<line x1="${padL}" x2="${padL + plotW}" y1="${y(t)}" y2="${y(t)}" class="bvs-grid"/><text x="${padL - 6}" y="${y(t) + 4}" class="bvs-axis" text-anchor="end">${t}</text>`;
    for (const r of tl.rounds) svg += `<line x1="${x(r.x)}" x2="${x(r.x)}" y1="${padT}" y2="${padT + plotH}" class="bvs-grid"/><text x="${x(r.x) + 3}" y="${h - 6}" class="bvs-axis">${r.label}</text>`;
    if (!tl.seconds) svg += `<text x="${padL + plotW}" y="${h - 6}" class="bvs-axis" text-anchor="end">kills in order</text>`;
    const ends = [];
    for (const s of tl.series) {
      const c = colorOf.get(s.name);
      let d = '';
      s.points.forEach((p, i) => {
        if (i === 0) d += `M${x(p.x)},${y(p.y)}`;
        else d += `H${x(p.x)}V${y(p.y)}`;
      });
      svg += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      const last = s.points[s.points.length - 1];
      ends.push({ name: s.name, y: y(last.y), c, v: last.y });
    }
    // End labels, nudged apart so they never overlap.
    ends.sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
    for (const e of ends) {
      svg += `<circle cx="${padL + plotW}" cy="${e.y}" r="4" fill="${e.c}" stroke="#263845" stroke-width="2"/>`;
      const name = e.name.length > 10 ? e.name.slice(0, 9) + '…' : e.name;
      svg += `<text x="${padL + plotW + 8}" y="${e.y + 4}" class="bvs-label">${esc(name)} ${e.v}</text>`;
    }
    svg += `<line class="bvs-cross" x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" hidden/>`;
    svg += `<rect class="bvs-hover" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>`;
    const data = encodeURIComponent(JSON.stringify({ series: tl.series, maxX: tl.maxX, seconds: tl.seconds, padL, plotW }));
    return `${legend(tl.series.map((s) => [s.name, colorOf.get(s.name)]))}<svg class="bvs-chart bvs-line" viewBox="0 0 ${W} ${h}" role="img" aria-label="Kills over time" data-line="${data}">${svg}</svg>`;
  }

  function legend(items) {
    if (items.length < 2) return '';
    return `<div class="bvs-legend">${items.map(([n, c]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join('')}</div>`;
  }

  // ── Tooltips and count-ups ────────────────────────────────────────────────
  function wireTooltips() {
    const tip = root.querySelector('.bvs-tip');
    const card = root.querySelector('.bvs-card');
    const showAt = (e, html) => {
      tip.innerHTML = html;
      tip.hidden = false;
      const cr = card.getBoundingClientRect();
      let left = e.clientX - cr.left + 14;
      if (left + tip.offsetWidth > cr.width - 8) left = e.clientX - cr.left - tip.offsetWidth - 14;
      tip.style.left = left + 'px';
      tip.style.top = (e.clientY - cr.top + card.scrollTop + 14) + 'px';
    };
    root.querySelectorAll('[data-tip]').forEach((el) => {
      el.addEventListener('mousemove', (e) => showAt(e, esc(el.dataset.tip)));
      el.addEventListener('mouseleave', () => { tip.hidden = true; });
    });
    root.querySelectorAll('.bvs-line').forEach((svg) => {
      const d = JSON.parse(decodeURIComponent(svg.dataset.line));
      const hover = svg.querySelector('.bvs-hover');
      const cross = svg.querySelector('.bvs-cross');
      hover.addEventListener('mousemove', (e) => {
        const r = svg.getBoundingClientRect();
        const sx = (e.clientX - r.left) * (W / r.width);
        const t = Math.max(0, Math.min(d.maxX, ((sx - d.padL) / d.plotW) * d.maxX));
        cross.setAttribute('x1', sx); cross.setAttribute('x2', sx); cross.removeAttribute('hidden');
        const rows = d.series.map((s) => {
          let v = 0;
          for (const p of s.points) if (p.x <= t) v = p.y;
          return [s.name, v];
        }).sort((a, b) => b[1] - a[1]);
        const when = d.seconds ? clock(t) : `kill ${Math.round(t)}`;
        showAt(e, `<strong>${when}</strong>${rows.map(([n, v]) => `<div>${esc(n)} <b>${v}</b></div>`).join('')}`);
      });
      hover.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('hidden', ''); });
    });
  }

  function countUps() {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    root.querySelectorAll('[data-count]').forEach((el, i) => {
      const to = Number(el.dataset.count);
      const dec = Number(el.dataset.dec);
      const suffix = el.dataset.suffix || '';
      if (reduce || !to) return;
      const start = performance.now() + i * 60;
      const ms = 650;
      el.textContent = (dec ? (0).toFixed(1) : '0') + suffix;
      const tick = (now) => {
        const t = Math.max(0, Math.min(1, (now - start) / ms));
        const v = to * (1 - Math.pow(1 - t, 3));
        el.textContent = (dec ? fmt1(v) : String(Math.round(v))) + suffix;
        if (t < 1 && el.isConnected) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  // ── Styles (RFC-0002 tokens) ──────────────────────────────────────────────
  function ensureStyle() {
    if (document.getElementById('bonkverseSummaryStyle')) return;
    const style = document.createElement('style');
    style.id = 'bonkverseSummaryStyle';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const CSS = `
#bonkverseSummary {
  --bv-page: #192630; --bv-card: #263845; --bv-header: #2A4054; --bv-outline: #405464;
  --bv-control-border: #83949E; --bv-text: #E7ECEE; --bv-muted: #B3BEC4; --bv-link: #8BD2C5;
  --bv-selected: #314B4C; --bv-gold: #E5BF68;
  position: fixed; inset: 0; z-index: 2147483647; /* above the Kill Tracker panel (same z, added later) */ display: flex; align-items: center; justify-content: center;
  background: rgba(10, 16, 22, .55); font-family: 'Jost', system-ui, sans-serif; color: var(--bv-text);
  animation: bvs-fade .2s ease-out both;
}
.bvs-card {
  position: relative; width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow: auto;
  background: var(--bv-card); border: 1px solid var(--bv-outline); border-radius: 14px;
  box-shadow: 0 20px 60px rgba(0,0,0,.5); padding: 18px 20px 20px;
  animation: bvs-rise .35s cubic-bezier(.2,1.2,.4,1) both;
}
.bvs-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.bvs-kicker { font-size: 12px; letter-spacing: .12em; text-transform: uppercase; color: var(--bv-muted); }
.bvs-result { font-size: 28px; font-weight: 700; margin-top: 2px; }
.bvs-result--win { color: var(--bv-gold); }
.bvs-x { background: none; border: 1px solid var(--bv-control-border); color: var(--bv-text); border-radius: 8px; width: 32px; height: 32px; cursor: pointer; font-size: 14px; }
.bvs-x:hover { background: var(--bv-selected); }
.bvs-tabs { display: flex; gap: 4px; margin: 14px 0 10px; border-bottom: 1px solid var(--bv-outline); }
.bvs-tab { background: none; border: none; color: var(--bv-muted); font: inherit; font-size: 15px; padding: 8px 14px; cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; }
.bvs-tab.active { color: var(--bv-text); border-bottom-color: var(--bv-link); }
.bvs-tab:disabled { opacity: .4; cursor: default; }
.bvs-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.bvs-chip { background: var(--bv-page); border: 1px solid var(--bv-outline); color: var(--bv-muted); border-radius: 999px; padding: 3px 11px; font: inherit; font-size: 13px; cursor: pointer; }
.bvs-chip.active { background: var(--bv-selected); color: var(--bv-text); border-color: var(--bv-link); }
.bvs-tab:focus-visible, .bvs-chip:focus-visible, .bvs-x:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; }
.bvs-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 8px; }
.bvs-tile { background: var(--bv-page); border: 1px solid var(--bv-outline); border-radius: 10px; padding: 10px 6px; text-align: center; animation: bvs-rise .4s ease-out both; }
.bvs-tile-num { font-size: 26px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
.bvs-tile-label { font-size: 12px; color: var(--bv-muted); margin-top: 2px; }
.bvs-rank { font-size: 13px; color: var(--bv-muted); margin-top: 8px; }
.bvs-section { margin-top: 16px; }
.bvs-acc { margin-top: 10px; border: 1px solid var(--bv-outline); border-radius: 10px; background: var(--bv-page); }
.bvs-acc > summary { cursor: pointer; padding: 10px 12px; font-size: 14px; font-weight: 600; list-style: none; display: flex; justify-content: space-between; align-items: center; }
.bvs-acc > summary::-webkit-details-marker { display: none; }
.bvs-acc > summary::after { content: '▾'; color: var(--bv-muted); }
.bvs-acc[open] > summary::after { content: '▴'; }
.bvs-acc > summary:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; border-radius: 10px; }
.bvs-acc-body { padding: 0 12px 12px; }
.bvs-more { display: block; margin: 14px auto 0; background: none; border: none; color: var(--bv-link); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; padding: 6px 10px; }
.bvs-more:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; border-radius: 6px; }
.bvs-section h3 { font-size: 14px; font-weight: 600; margin: 0 0 8px; color: var(--bv-text); }
.bvs-chart { width: 100%; height: auto; display: block; overflow: visible; }
.bvs-grid { stroke: #34495A; stroke-width: 1; }
.bvs-cross { stroke: var(--bv-muted); stroke-width: 1; }
.bvs-axis { fill: var(--bv-muted); font-size: 11px; font-family: inherit; }
.bvs-label { fill: var(--bv-text); font-size: 12px; font-family: inherit; }
.bvs-label--me { font-weight: 600; }
.bvs-value { fill: var(--bv-text); font-size: 12px; font-family: inherit; font-variant-numeric: tabular-nums; }
.bvs-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--bv-muted); margin-bottom: 4px; }
.bvs-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.bvs-tip { position: absolute; z-index: 2; pointer-events: none; background: var(--bv-page); border: 1px solid var(--bv-outline); border-radius: 8px; padding: 6px 9px; font-size: 12px; color: var(--bv-text); box-shadow: 0 6px 18px rgba(0,0,0,.4); white-space: nowrap; }
.bvs-tip b { font-variant-numeric: tabular-nums; margin-left: 6px; }
.bvs-medals { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; }
.bvs-medal { display: flex; align-items: center; gap: 8px; background: var(--bv-selected); border: 1px solid var(--bv-gold); border-radius: 10px; padding: 7px 10px; font-size: 13px; animation: bvs-rise .4s ease-out both; }
.bvs-medal--milestone { border-color: var(--bv-link); }
.bvs-medal-icon { font-size: 18px; }
.bvs-medal-text { display: flex; flex-direction: column; min-width: 0; }
.bvs-medal-stat { margin-left: auto; font-weight: 700; color: var(--bv-link); }
.bvs-muted { color: var(--bv-muted); font-size: 12px; }
.bvs-best { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
.bvs-best div { background: var(--bv-page); border: 1px solid var(--bv-outline); border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; font-size: 12px; color: var(--bv-muted); }
.bvs-best strong { font-size: 18px; color: var(--bv-text); margin-top: 2px; }
.bvs-moments { list-style: none; margin: 0; padding: 0; font-size: 13px; }
.bvs-moments li { padding: 4px 0; border-bottom: 1px solid #34495A; }
.bvs-time { display: inline-block; width: 44px; color: var(--bv-muted); font-variant-numeric: tabular-nums; }
.bvs-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.bvs-table th { text-align: right; color: var(--bv-muted); font-weight: 500; padding: 4px 6px; border-bottom: 1px solid var(--bv-outline); }
.bvs-table th:first-child, .bvs-table td:first-child { text-align: left; }
.bvs-table td { text-align: right; padding: 5px 6px; border-bottom: 1px solid #34495A; font-variant-numeric: tabular-nums; }
.bvs-me td { background: var(--bv-selected); }
.bvs-empty { color: var(--bv-muted); font-size: 13px; padding: 6px 0; }
@keyframes bvs-fade { from { opacity: 0; } }
@keyframes bvs-rise { from { opacity: 0; transform: translateY(10px); } }
@media (prefers-reduced-motion: reduce) { #bonkverseSummary, .bvs-card, .bvs-tile, .bvs-medal { animation: none !important; } }
`;

  window.BonkverseMatchSummary = { open, close, isOpen: () => !!root };
})();
