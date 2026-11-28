(function () {
  // ── Helpers ───────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  // bonk.io team names (IDs 2-5); colours match the in-game team colours
  const TEAM_COLORS = { Red: '#ff5555', Blue: '#5599ff', Green: '#55cc77', Yellow: '#ffcc33' };
  const TEAM_BG     = { Red: 'rgba(255,85,85,0.13)', Blue: 'rgba(85,153,255,0.13)', Green: 'rgba(85,204,119,0.13)', Yellow: 'rgba(255,204,51,0.13)' };

  function teamColor(name) { return TEAM_COLORS[name] || '#00e6d4'; }
  function teamBg(name)    { return TEAM_BG[name]    || 'rgba(0,184,169,0.12)'; }

  function winnerLabel(obj, trophy = '🏆') {
    if (!obj?.winnerName) return '';
    const name = obj.winnerName;
    const color = teamColor(name);
    if (obj.isTeamMode && obj.winnerTeamPlayers?.length) {
      const players = obj.winnerTeamPlayers.map(p => esc(p.name)).join(', ');
      return `<span style="color:${color};font-weight:700;">${trophy} ${esc(name)}</span> <span class="kt-team-players">${players}</span>`;
    }
    return `<span style="color:#ffd700;font-weight:700;">${trophy} ${esc(name)}</span>`;
  }

  // A round's state: 'won', 'draw' (ended with no scorer), 'live' (still being
  // played) or 'unfinished' (the game moved on or ended before it finished).
  function roundState(r, g, kt) {
    if (r.endStep != null) return r.winnerName ? 'won' : 'draw';
    const isLastRound = g.rounds[g.rounds.length - 1] === r;
    const isCurrentGame = kt?._currentGame === g;
    return isLastRound && isCurrentGame && !g.abandoned ? 'live' : 'unfinished';
  }

  function roundWinnerLabel(r, g, kt) {
    const state = roundState(r, g, kt);
    if (state === 'live') return '<span class="kt-list-status kt-list-status--inprog">In progress</span>';
    if (state === 'unfinished') return '<span class="kt-list-status kt-list-status--abandoned">Not finished</span>';
    if (state === 'draw') return '<span class="kt-list-status kt-list-status--draw">Draw</span>';
    const name = r.winnerName;
    const color = teamColor(name);
    if (r.isTeamMode && r.winnerTeamPlayers?.length) {
      const players = r.winnerTeamPlayers.map(p => esc(p.name)).join(', ');
      return `<span class="kt-list-status" style="color:${color}">🥇 ${esc(name)}</span> <span class="kt-team-players">${players}</span>`;
    }
    return `<span class="kt-list-status kt-list-status--win">🥇 ${esc(name)}</span>`;
  }

  window.getTracker = function getTracker() {
    try {
      const iframe = document.getElementById('maingameframe');
      return iframe?.contentWindow?.bonkKillTracker || window.top.bonkKillTracker || null;
    } catch (_) { return null; }
  };

  // ── Kill feed overlay ─────────────────────────────────────────────────────
  function showFeedEntry(entry) {
    const feed = document.getElementById('bonkKillFeed');
    if (!feed) return;
    const row = document.createElement('div');
    row.classList.add('kt-feed-row');
    row.style.borderLeftColor = entry.color;
    row.innerHTML = `<span class="kt-feed-icon">${entry.icon}</span><span class="kt-feed-text" style="color:${entry.color};">${esc(entry.msg)}</span>`;
    feed.appendChild(row);
    const rows = feed.querySelectorAll('.kt-feed-row');
    if (rows.length > 6) rows[0].remove();
    setTimeout(() => { row.classList.add('kt-feed-out'); setTimeout(() => row.remove(), 400); }, 3500);
  }

  // ── Live tab ──────────────────────────────────────────────────────────────
  function renderLiveTab() {
    const kt = getTracker();
    const content = document.getElementById('ktLiveContent');
    if (!content) return;

    if (!kt || !kt._currentGame) {
      content.innerHTML = `<div class="kt-empty">Waiting for game…</div>`;
      return;
    }

    const game = kt._currentGame;
    const wl = kt._lastKnownWl ?? '?';
    const round = kt.roundNumber;
    const scores = kt.scores;
    const rows = kt.getRows();

    // ── Game status bar ───────────────────────────────────────────────────
    // Show every player's current round score as large pill badges
    const isTeams = kt.isTeamMode?.() ?? false;
    // In team mode, build pills per team instead of per player
    const scorePills = (() => {
      if (!isTeams) {
        return rows.map(r => {
          const roundScore = scores[r.id] ?? 0;
          const isLeading = rows.every(o => (scores[o.id] ?? 0) <= roundScore) && roundScore > 0;
          return `<div class="kt-score-pill ${isLeading ? 'kt-score-pill--lead' : ''}">
            <span class="kt-score-pill-name">${esc(r.player)}</span>
            <span class="kt-score-pill-score">${roundScore}</span>
            <span class="kt-score-pill-wl">/ ${wl}</span>
          </div>`;
        }).join('');
      }
      // Team mode: group by team
      const teams = {};
      for (let i = 0; i < scores.length; i++) {
        if (scores[i] == null) continue;
        const tName = kt.getTeamName(i);
        teams[tName] = { score: scores[i], color: teamColor(tName), bg: teamBg(tName) };
      }
      const maxScore = Math.max(0, ...Object.values(teams).map(t => t.score));
      return Object.entries(teams).map(([tName, t]) => {
        const isLeading = t.score === maxScore && t.score > 0;
        return `<div class="kt-score-pill" style="${isLeading ? `border-color:${t.color};background:${t.bg};` : ''}">
          <span class="kt-score-pill-name" style="color:${t.color}">${esc(tName)}</span>
          <span class="kt-score-pill-score" style="${isLeading ? `color:${t.color}` : ''}">${t.score}</span>
          <span class="kt-score-pill-wl">/ ${wl}</span>
        </div>`;
      }).join('');
    })();

    const roundLabel = kt.matchOver
      ? `<span class="kt-status-badge kt-status-badge--done">Match over</span>`
      : round > 0
        ? `<span class="kt-status-badge kt-status-badge--live">Round ${round}</span>`
        : `<span class="kt-status-badge kt-status-badge--wait">Starting…</span>`;

    // ── Kill table ────────────────────────────────────────────────────────
    let tableHTML = '';
    if (rows.length) {
      const tableRows = rows.map(r => {
        const kd = r.deaths === 0 ? (r.kills > 0 ? '∞' : '—') : (r.kills / r.deaths).toFixed(2);
        return `<tr>
          <td class="kt-td-player">${esc(r.player)}</td>
          <td class="kt-td-k">${r.kills}</td>
          <td class="kt-td-d">${r.deaths}</td>
          <td class="kt-td-a">${r.assists || 0}</td>
          <td class="kt-td-kd">${kd}</td>
        </tr>`;
      }).join('');
      tableHTML = `
        <table class="kt-table">
          <thead><tr>
            <th class="kt-th-player">Player</th>
            <th>K</th><th>D</th><th title="Assists">A</th><th>K/D</th>
          </tr></thead>
          <tbody>${tableRows}</tbody>
        </table>`;
    } else {
      tableHTML = `<div class="kt-empty">No kills yet this round.</div>`;
    }

    content.innerHTML = `
      <div class="kt-live-header">
        <div class="kt-score-pills">${scorePills || '<span class="kt-empty-inline">No players yet</span>'}</div>
        ${roundLabel}
      </div>
      <div class="kt-divider"></div>
      <div class="kt-section-label">This game · kills</div>
      ${tableHTML}
    `;
  }

  // ── Session tab ───────────────────────────────────────────────────────────
  let _historyView = null;

  function renderHistoryTab() {
    const kt = getTracker();
    const container = document.getElementById('ktHistoryContent');
    if (!container) return;

    if (!kt || !kt.session?.games.length) {
      container.innerHTML = '<div class="kt-empty">No session history yet.<br>Play a game to start recording!</div>';
      return;
    }

    if (_historyView === null) {
      renderGameList(kt, container);
    } else if (_historyView.roundIdx === undefined) {
      renderRoundList(kt, container, _historyView.gameIdx);
    } else {
      renderRoundDetail(kt, container, _historyView.gameIdx, _historyView.roundIdx);
    }
  }

  function renderGameList(kt, container) {
    const games = kt.session.games;

    // Session summary: wins per player across all completed games
    const winCounts = {};
    for (const g of games) {
      if (g.winnerName) winCounts[g.winnerName] = (winCounts[g.winnerName] || 0) + 1;
    }
    const topWinners = Object.entries(winCounts).sort((a, b) => b[1] - a[1]);

    let summaryHTML = '';
    if (topWinners.length) {
      summaryHTML = `<div class="kt-session-summary">
        <div class="kt-session-summary-label">Session wins</div>
        <div class="kt-session-summary-pills">
          ${topWinners.map(([name, w]) =>
            `<div class="kt-win-pill"><span class="kt-win-pill-name">${esc(name)}</span><span class="kt-win-pill-count">${w}W</span></div>`
          ).join('')}
        </div>
      </div>`;
    }

    let listHTML = '<div class="kt-list">';
    for (let i = games.length - 1; i >= 0; i--) {
      const g = games[i];
      const totalKills = g.rounds.reduce((s, r) => s + (r.kills?.length || 0), 0);
      const isAbandoned = g.abandoned && g.winnerId == null;
      const isInProgress = g.winnerId == null && !g.abandoned;

      const scoreEntries = Object.entries(g.finalScores || {});
      const scoreStr = scoreEntries.length
        ? scoreEntries.map(([id, w]) => `${esc(kt.getScoreName(Number(id)))}: ${w}`).join(' · ')
        : '';

      let statusHTML;
      if (g.winnerName) {
        statusHTML = winnerLabel(g, '🏆');
      } else if (isAbandoned) {
        statusHTML = '<span class="kt-list-status kt-list-status--abandoned">Abandoned</span>';
      } else {
        statusHTML = '<span class="kt-list-status kt-list-status--inprog">In progress</span>';
      }

      listHTML += `
        <div class="kt-list-row kt-list-clickable" data-game="${i}">
          <div class="kt-list-row-top">
            <span class="kt-list-label">Game ${g.gameNumber}</span>
            ${statusHTML}
          </div>
          <div class="kt-list-row-bottom">
            <span class="kt-list-meta">${g.rounds.length} round${g.rounds.length !== 1 ? 's' : ''} · ${totalKills} kill${totalKills !== 1 ? 's' : ''}</span>
            ${scoreStr ? `<span class="kt-list-scores">${scoreStr}</span>` : ''}
          </div>
          <span class="kt-chevron">›</span>
        </div>`;
    }
    listHTML += '</div>';

    container.innerHTML = summaryHTML + listHTML;

    container.querySelectorAll('[data-game]').forEach(el => {
      el.addEventListener('click', () => {
        _historyView = { gameIdx: Number(el.dataset.game) };
        renderHistoryTab();
      });
    });
  }

  function renderRoundList(kt, container, gameIdx) {
    const g = kt.session.games[gameIdx];
    if (!g) return;

    // Game-level kill summary
    const killMap = {};
    for (const r of g.rounds) {
      for (const k of r.kills || []) {
        if (k.killerName) killMap[k.killerName] = (killMap[k.killerName] || 0) + 1;
      }
    }
    const killSummary = Object.entries(killMap).sort((a, b) => b[1] - a[1]);

    const scoreEntries = Object.entries(g.finalScores || {});
    const scorePillsHTML = scoreEntries.length
      ? `<div class="kt-score-pills kt-score-pills--sm">
          ${scoreEntries.map(([id, w]) =>
            `<div class="kt-score-pill"><span class="kt-score-pill-name" style="color:${teamColor(kt.getScoreName(Number(id)))}">${esc(kt.getScoreName(Number(id)))}</span><span class="kt-score-pill-score">${w}</span></div>`
          ).join('')}
        </div>` : '';

    let html = `
      <div class="kt-breadcrumb">
        <span class="kt-back" id="ktHistBack">‹ All Games</span>
        <span class="kt-breadcrumb-sep">/</span>
        <span>Game ${g.gameNumber}</span>
      </div>`;

    if (g.winnerName) {
      html += `<div class="kt-game-winner-banner">${winnerLabel(g, '🏆')} won</div>`;
    }
    if (scorePillsHTML) html += scorePillsHTML;

    if (killSummary.length) {
      html += `<div class="kt-kill-summary">${killSummary.map(([name, k]) =>
        `<span class="kt-kill-chip">⚔️ ${esc(name)} <strong>${k}</strong></span>`
      ).join('')}</div>`;
    }

    html += '<div class="kt-divider"></div><div class="kt-list">';
    for (let i = 0; i < g.rounds.length; i++) {
      const r = g.rounds[i];
      const winnerHTML = roundWinnerLabel(r, g, kt);
      html += `
        <div class="kt-list-row kt-list-clickable" data-round="${i}">
          <div class="kt-list-row-top">
            <span class="kt-list-label">Round ${r.roundNumber}</span>
            ${winnerHTML}
          </div>
          <div class="kt-list-row-bottom">
            <span class="kt-list-meta">${r.kills.length} kill${r.kills.length !== 1 ? 's' : ''}</span>
          </div>
          <span class="kt-chevron">›</span>
        </div>`;
    }
    if (!g.rounds.length) html += '<div class="kt-empty">No rounds recorded.</div>';
    html += '</div>';

    container.innerHTML = html;
    document.getElementById('ktHistBack')?.addEventListener('click', () => { _historyView = null; renderHistoryTab(); });
    container.querySelectorAll('[data-round]').forEach(el => {
      el.addEventListener('click', () => {
        _historyView = { gameIdx, roundIdx: Number(el.dataset.round) };
        renderHistoryTab();
      });
    });
  }

  function renderRoundDetail(kt, container, gameIdx, roundIdx) {
    const g = kt.session.games[gameIdx];
    const r = g?.rounds[roundIdx];
    if (!r) return;

    let html = `
      <div class="kt-breadcrumb">
        <span class="kt-back" id="ktHistBack">‹ Game ${g.gameNumber}</span>
        <span class="kt-breadcrumb-sep">/</span>
        <span>Round ${r.roundNumber}</span>
      </div>
      <div class="kt-round-winner-banner">
        ${r.winnerName
          ? (() => {
              const color = teamColor(r.winnerName);
              const teamStr = (r.isTeamMode && r.winnerTeamPlayers?.length)
                ? ' <span class="kt-team-players">' + r.winnerTeamPlayers.map(p => esc(p.name)).join(', ') + '</span>'
                : '';
              return `<span style="color:${color};font-weight:700;">🥇 ${esc(r.winnerName)}</span> scored${teamStr}`;
            })()
          : ({
              live: '<span style="color:#888">In progress</span>',
              unfinished: '<span style="color:#c07040">Not finished</span>',
            }[roundState(r, g, kt)] || '<span style="color:#888">No scorer — draw</span>')}
      </div>`;

    if (!r.kills.length) {
      html += '<div class="kt-empty">No kills this round.</div>';
    } else {
      html += '<div class="kt-kill-list">';
      for (let i = 0; i < r.kills.length; i++) {
        const k = r.kills[i];
        let icon, msg, color;
        if (k.killer != null) {
          icon = '⚔️'; color = '#ff6b6b';
          msg = `<span class="kt-kill-actor">${esc(k.killerName)}</span> <span class="kt-kill-verb">killed</span> <span class="kt-kill-victim">${esc(k.victimName)}</span>${k.assisterNames?.length ? ` <span class="kt-kill-assist">assist ${k.assisterNames.map(esc).join(', ')}</span>` : ''} <span class="kt-kill-cause">${esc(k.cause)}</span>`;
        } else if (k.selfKill) {
          icon = '💥'; color = '#ffa94d';
          msg = `<span class="kt-kill-actor" style="color:#ffa94d">${esc(k.victimName)}</span> <span class="kt-kill-verb">self-destructed</span>`;
        } else {
          icon = '💀'; color = '#868e96';
          msg = `<span class="kt-kill-victim">${esc(k.victimName)}</span> <span class="kt-kill-verb">died</span> <span class="kt-kill-cause">${esc(k.cause)}</span>`;
        }
        html += `<div class="kt-kill-row" style="border-left-color:${color}">
          <span class="kt-kill-num">${i + 1}</span>
          <span class="kt-kill-icon">${icon}</span>
          <span class="kt-kill-text">${msg}</span>
        </div>`;
      }
      html += '</div>';
    }

    container.innerHTML = html;
    document.getElementById('ktHistBack')?.addEventListener('click', () => {
      _historyView = { gameIdx };
      renderHistoryTab();
    });
  }

  // ── Main UI attachment ────────────────────────────────────────────────────
  function attachKillTrackerUI() {
    if (window.top !== window) return;
    if (document.getElementById('bonkKillTrackerPanel')) return;

    const style = document.createElement('style');
    style.textContent = `
/* ── Panel shell ─────────────────────────────────────── */
#bonkKillTrackerPanel {
  display: none;
  position: fixed;
  top: 80px;
  left: 50%;
  transform: translateX(-50%);
  width: 480px;
  font-family: "Jost", system-ui, sans-serif;
  background: hsla(214, 35%, 13%, 0.97);
  border: 2px solid #00b8a9;
  border-radius: 12px;
  box-shadow: 0 0 0 1px rgba(0,184,169,0.15), 0 8px 40px rgba(0,0,0,0.6), 0 0 24px rgba(0,184,169,0.12);
  color: #d4e0e8;
  z-index: 2147483647;
  overflow: hidden;
}

/* ── Header ──────────────────────────────────────────── */
#ktHeader {
  padding: 10px 14px;
  cursor: move;
  background: hsla(214, 35%, 10%, 0.8);
  border-bottom: 1px solid rgba(0,184,169,0.25);
  display: flex;
  justify-content: space-between;
  align-items: center;
  user-select: none;
}
#ktHeader .kt-title {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #00e6d4;
}
#ktHeader .kt-hint {
  font-size: 10px;
  color: rgba(255,255,255,0.28);
  margin-left: 8px;
  font-weight: 400;
  letter-spacing: 0;
  text-transform: none;
}
.kt-header-btns { display: flex; gap: 6px; }
.kt-btn {
  background: rgba(0,184,169,0.12);
  border: 1px solid rgba(0,184,169,0.35);
  border-radius: 5px;
  color: #7ecfc8;
  padding: 3px 9px;
  font-family: "Jost", system-ui, sans-serif;
  font-size: 11px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.kt-btn:hover {
  background: rgba(0,184,169,0.25);
  color: #00e6d4;
}

/* ── Tabs ────────────────────────────────────────────── */
.kt-tabs {
  display: flex;
  background: hsla(214, 35%, 11%, 0.6);
  border-bottom: 1px solid rgba(0,184,169,0.2);
}
.kt-tab {
  flex: 1;
  padding: 8px 0;
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  color: rgba(255,255,255,0.35);
  transition: color 0.15s, background 0.15s;
}
.kt-tab:hover { color: rgba(255,255,255,0.6); background: rgba(0,184,169,0.07); }
.kt-tab.active {
  color: #00e6d4;
  border-bottom: 2px solid #00b8a9;
  margin-bottom: -1px;
}

/* ── Body ────────────────────────────────────────────── */
#ktBody {
  padding: 12px 14px 14px;
  max-height: 360px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(0,184,169,0.3) transparent;
}
#ktBody::-webkit-scrollbar { width: 4px; }
#ktBody::-webkit-scrollbar-thumb { background: rgba(0,184,169,0.3); border-radius: 2px; }

/* ── Live tab: score pills ───────────────────────────── */
.kt-live-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.kt-score-pills {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  flex: 1;
}
.kt-score-pills--sm .kt-score-pill { padding: 4px 8px; }
.kt-score-pill {
  display: flex;
  align-items: baseline;
  gap: 5px;
  background: rgba(255,255,255,0.06);
  border: 1px solid rgba(0,184,169,0.2);
  border-radius: 7px;
  padding: 5px 10px;
  transition: border-color 0.2s;
}
.kt-score-pill--lead {
  background: rgba(0,184,169,0.12);
  border-color: #00b8a9;
  box-shadow: 0 0 8px rgba(0,184,169,0.2);
}
.kt-score-pill-name {
  font-size: 12px;
  color: #a8c4cc;
  white-space: nowrap;
  max-width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kt-score-pill-score {
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  line-height: 1;
}
.kt-score-pill--lead .kt-score-pill-score { color: #00e6d4; }
.kt-score-pill-wl {
  font-size: 11px;
  color: rgba(255,255,255,0.3);
}

/* ── Status badges ───────────────────────────────────── */
.kt-status-badge {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  border-radius: 4px;
  padding: 3px 7px;
  white-space: nowrap;
  flex-shrink: 0;
}
.kt-status-badge--live { background: rgba(255,80,80,0.15); color: #ff7070; border: 1px solid rgba(255,80,80,0.3); }
.kt-status-badge--wait { background: rgba(255,180,50,0.1); color: #ffb832; border: 1px solid rgba(255,180,50,0.25); }
.kt-status-badge--done { background: rgba(0,184,169,0.12); color: #00e6d4; border: 1px solid rgba(0,184,169,0.3); }

/* ── Section label ───────────────────────────────────── */
.kt-section-label {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: rgba(255,255,255,0.25);
  margin-bottom: 6px;
  padding-left: 2px;
}

/* ── Kill table ──────────────────────────────────────── */
.kt-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.kt-table thead tr {
  border-bottom: 1px solid rgba(0,184,169,0.2);
}
.kt-table th {
  padding: 5px 8px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: rgba(255,255,255,0.3);
  text-align: center;
}
.kt-th-player { text-align: left !important; }
.kt-table tbody tr {
  border-bottom: 1px solid rgba(255,255,255,0.04);
  transition: background 0.1s;
}
.kt-table tbody tr:hover { background: rgba(0,184,169,0.07); }
.kt-td-player { padding: 7px 8px; color: #d4e0e8; text-align: left; }
.kt-td-k, .kt-td-d, .kt-td-a, .kt-td-kd { padding: 7px 8px; text-align: center; }
.kt-td-a { font-weight: 700; color: #ffd43b; font-size: 14px; }
.kt-kill-assist { color: #ffd43b; font-size: 12px; }
.kt-td-k { font-weight: 700; color: #00e6d4; font-size: 14px; }
.kt-td-d { font-weight: 700; color: #ff6b6b; font-size: 14px; }
.kt-td-kd { color: rgba(255,255,255,0.45); font-size: 12px; }

/* ── Divider ─────────────────────────────────────────── */
.kt-divider {
  height: 1px;
  background: rgba(0,184,169,0.15);
  margin: 10px 0;
}

/* ── Empty states ────────────────────────────────────── */
.kt-empty {
  padding: 18px 8px;
  text-align: center;
  color: rgba(255,255,255,0.25);
  font-size: 12px;
  line-height: 1.7;
}
.kt-empty-inline { color: rgba(255,255,255,0.25); font-size: 12px; }

/* ── Session: summary strip ──────────────────────────── */
.kt-session-summary {
  background: rgba(0,184,169,0.07);
  border: 1px solid rgba(0,184,169,0.18);
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: 10px;
}
.kt-session-summary-label {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: rgba(255,255,255,0.3);
  margin-bottom: 6px;
}
.kt-session-summary-pills { display: flex; gap: 6px; flex-wrap: wrap; }
.kt-win-pill {
  display: flex;
  align-items: center;
  gap: 5px;
  background: rgba(255,215,0,0.08);
  border: 1px solid rgba(255,215,0,0.2);
  border-radius: 5px;
  padding: 3px 8px;
}
.kt-win-pill-name { font-size: 12px; color: #d4e0e8; }
.kt-win-pill-count { font-size: 12px; font-weight: 700; color: #ffd700; }

/* ── Session: list rows ──────────────────────────────── */
.kt-list { display: flex; flex-direction: column; gap: 5px; }
.kt-list-row {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-rows: auto auto;
  align-items: center;
  gap: 2px 8px;
  background: rgba(255,255,255,0.04);
  border-radius: 7px;
  padding: 8px 10px;
  border-left: 3px solid rgba(0,184,169,0.3);
}
.kt-list-clickable { cursor: pointer; }
.kt-list-clickable:hover { background: rgba(0,184,169,0.1); border-left-color: #00b8a9; }
.kt-list-row-top {
  display: flex;
  align-items: center;
  gap: 8px;
  grid-column: 1;
}
.kt-list-row-bottom {
  display: flex;
  align-items: center;
  gap: 8px;
  grid-column: 1;
}
.kt-chevron {
  grid-column: 2;
  grid-row: 1 / 3;
  color: rgba(0,184,169,0.4);
  font-size: 18px;
  align-self: center;
}
.kt-list-label { font-size: 13px; font-weight: 600; color: #d4e0e8; }
.kt-list-status { font-size: 11px; font-weight: 600; }
.kt-list-status--win { color: #ffd700; }
.kt-list-status--inprog { color: rgba(255,255,255,0.35); font-style: italic; font-weight: 400; }
.kt-list-status--abandoned { color: #c07040; font-style: italic; font-weight: 400; }
.kt-list-status--draw { color: rgba(255,255,255,0.3); font-style: italic; font-weight: 400; }
.kt-list-meta { font-size: 11px; color: rgba(255,255,255,0.3); }
.kt-list-scores { font-size: 11px; color: rgba(255,255,255,0.45); }

/* ── Breadcrumb ──────────────────────────────────────── */
.kt-breadcrumb {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: rgba(255,255,255,0.35);
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(0,184,169,0.15);
}
.kt-back {
  color: #00b8a9;
  cursor: pointer;
  font-weight: 600;
}
.kt-back:hover { color: #00e6d4; text-decoration: underline; }
.kt-breadcrumb-sep { color: rgba(255,255,255,0.15); }

/* ── Game/round winner banners ───────────────────────── */
.kt-game-winner-banner {
  font-size: 13px;
  font-weight: 600;
  color: #ffd700;
  margin-bottom: 8px;
}
.kt-round-winner-banner {
  font-size: 13px;
  color: #d4e0e8;
  margin-bottom: 10px;
  padding: 7px 10px;
  background: rgba(255,255,255,0.04);
  border-radius: 6px;
  border-left: 3px solid rgba(255,215,0,0.4);
}

/* ── Kill summary chips ──────────────────────────────── */
.kt-kill-summary { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.kt-kill-chip {
  font-size: 11px;
  color: rgba(255,255,255,0.5);
  background: rgba(255,107,107,0.08);
  border: 1px solid rgba(255,107,107,0.15);
  border-radius: 4px;
  padding: 2px 7px;
}
.kt-kill-chip strong { color: #ff9090; }

/* ── Kill list (round detail) ────────────────────────── */
.kt-kill-list { display: flex; flex-direction: column; gap: 4px; }
.kt-kill-row {
  display: flex;
  align-items: center;
  gap: 7px;
  background: rgba(255,255,255,0.03);
  border-radius: 5px;
  padding: 5px 8px;
  border-left: 3px solid #009688;
  font-size: 12px;
}
.kt-kill-num { color: rgba(255,255,255,0.2); min-width: 16px; font-size: 10px; }
.kt-kill-icon { font-size: 12px; flex-shrink: 0; }
.kt-kill-text { flex: 1; line-height: 1.4; }
.kt-kill-actor { color: #00e6d4; font-weight: 600; }
.kt-kill-victim { color: #ff9090; }
.kt-kill-verb { color: rgba(255,255,255,0.35); }
.kt-kill-cause { color: rgba(255,255,255,0.22); font-size: 10px; }
.kt-team-players { font-size: 10px; color: rgba(255,255,255,0.35); margin-left: 4px; }

/* ── Kill feed overlay ───────────────────────────────── */
#bonkKillFeed {
  position: fixed;
  top: 60px;
  right: 16px;
  width: 280px;
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  pointer-events: none;
  font-family: "Jost", system-ui, sans-serif;
}
.kt-feed-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 6px;
  background: hsla(214, 35%, 12%, 0.88);
  border-left: 3px solid #009688;
  box-shadow: 0 2px 12px rgba(0,0,0,0.4);
  max-width: 280px;
  animation: ktFeedIn 0.18s ease forwards;
  transition: opacity 0.35s ease, transform 0.35s ease;
}
.kt-feed-row.kt-feed-out { opacity: 0; transform: translateX(12px); }
@keyframes ktFeedIn {
  from { opacity: 0; transform: translateX(12px); }
  to   { opacity: 1; transform: translateX(0); }
}
.kt-feed-icon { font-size: 13px; }
.kt-feed-text { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;
    document.head.appendChild(style);

    const panel = document.createElement('div');
    panel.id = 'bonkKillTrackerPanel';
    panel.innerHTML = `
      <div id="ktHeader">
        <span class="kt-title">⚔ Bonkverse <span class="kt-hint">K to toggle</span></span>
        <div class="kt-header-btns">
          <button class="kt-btn" id="ktReset">Reset</button>
          <button class="kt-btn" id="ktMin">–</button>
        </div>
      </div>
      <div class="kt-tabs">
        <div class="kt-tab active" data-tab="live">Live</div>
        <div class="kt-tab" data-tab="history">Session</div>
      </div>
      <div id="ktBody">
        <div id="ktLiveContent"></div>
        <div id="ktHistoryContent" style="display:none;"></div>
      </div>
    `;

    const feed = document.createElement('div');
    feed.id = 'bonkKillFeed';
    document.body.appendChild(panel);
    document.body.appendChild(feed);

    // ── Tab switching ─────────────────────────────────────────────────────
    let activeTab = 'live';
    panel.querySelectorAll('.kt-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        activeTab = tab.dataset.tab;
        panel.querySelectorAll('.kt-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('ktLiveContent').style.display  = activeTab === 'live'    ? '' : 'none';
        document.getElementById('ktHistoryContent').style.display = activeTab === 'history' ? '' : 'none';
        if (activeTab === 'live')    renderLiveTab();
        if (activeTab === 'history') { _historyView = null; renderHistoryTab(); }
      });
    });

    // ── Controls ──────────────────────────────────────────────────────────
    document.getElementById('ktReset').addEventListener('click', () => {
      const tracker = getTracker();
      if (tracker) tracker.reset();
      renderLiveTab();
    });

    document.getElementById('ktMin').addEventListener('click', () => {
      const body = document.getElementById('ktBody');
      const tabs = panel.querySelector('.kt-tabs');
      const btn  = document.getElementById('ktMin');
      const hidden = body.style.display === 'none';
      body.style.display = hidden ? '' : 'none';
      tabs.style.display = hidden ? '' : 'none';
      btn.textContent = hidden ? '–' : '+';
    });

    // ── Drag ─────────────────────────────────────────────────────────────
    let dragging = false, ox = 0, oy = 0;
    document.getElementById('ktHeader').addEventListener('mousedown', e => {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      panel.style.transform = 'none';
      panel.style.left = panel.getBoundingClientRect().left + 'px';
      ox = e.clientX - panel.offsetLeft;
      oy = e.clientY - panel.offsetTop;
    });
    document.addEventListener('mousemove', e => {
      if (dragging) {
        panel.style.left = (e.clientX - ox) + 'px';
        panel.style.top  = (e.clientY - oy) + 'px';
      }
    });
    document.addEventListener('mouseup', () => { dragging = false; });

    // ── Keyboard toggle ───────────────────────────────────────────────────
    function handleK(e) {
      if (e.key.toLowerCase() !== 'k') return;
      const active = e.target.ownerDocument.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
      e.preventDefault(); e.stopPropagation();
      const visible = panel.style.display === 'block';
      panel.style.display = visible ? 'none' : 'block';
      if (!visible) { if (activeTab === 'live') renderLiveTab(); else renderHistoryTab(); }
    }
    document.addEventListener('keydown', handleK, true);

    function attachIframeListener() {
      const iframe = document.getElementById('maingameframe');
      if (!iframe) { setTimeout(attachIframeListener, 500); return; }
      function tryAttach() { try { iframe.contentDocument.addEventListener('keydown', handleK, true); } catch (_) {} }
      iframe.addEventListener('load', tryAttach);
      tryAttach();
    }
    attachIframeListener();

    // ── Polling ───────────────────────────────────────────────────────────
    setInterval(() => { if (panel.style.display === 'block' && activeTab === 'live')    renderLiveTab();    }, 500);
    setInterval(() => { if (panel.style.display === 'block' && activeTab === 'history') renderHistoryTab(); }, 1000);
    setInterval(() => {
      const kt = getTracker();
      if (!kt?.pendingFeedEvents) return;
      while (kt.pendingFeedEvents.length > 0) showFeedEntry(kt.pendingFeedEvents.shift());
    }, 50);

    // Initial render
    renderLiveTab();
  }

  window.BonkverseKillTrackerUI = { attach: attachKillTrackerUI };
})();