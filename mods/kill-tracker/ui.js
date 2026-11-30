/**
 * Bonkverse — Kill Tracker UI (main page)
 *
 * The panel (Tab to toggle) and the kill feed. It reads the tracker that lives
 * in the game frame (window.bonkKillTracker there) and the saved history
 * (mods/kill-tracker/history.js, kept in extension storage).
 *
 * Look: RFC-0002's Bonkverse theme. Colors come only from the --bv-*
 * variables set on the panel and feed below (the values of the default
 * Bonkverse theme), plus bonk's own team colors for team names.
 */
(function () {
  const History = window.BonkverseKillTrackerHistory;

  // ── Helpers ───────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  // bonk.io's own team colors (IDs 2-5), kept as the game shows them.
  const TEAM_COLORS = { Red: '#ff5555', Blue: '#5599ff', Green: '#55cc77', Yellow: '#ffcc33' };
  function teamColor(name) { return TEAM_COLORS[name] || null; }

  function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

  function timeAgo(ms) {
    if (!ms) return '';
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    const d = new Date(ms);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  const ARROW_MODES = new Set(['ar', 'ard']);
  const FEAT_PART_NAMES = { kill_360: '360 kill', pad_shot: 'pad shot', pad_boost: 'pad boost', long_range: 'long range', fast_arrow: 'fast arrow', fast_target: 'fast target', from_grave: 'from the grave', wall_bounce: 'wall bounce' };
  // Same wording as core/feats.js featLabel (that file runs in the game frame).
  function featDetail(key, f) {
    if (key === 'long_range' && f.distance) return ` ${Math.round(f.distance)} m`;
    if (key === 'kill_360' && f.spin) return ` (${Math.abs(f.spin)}°)`;
    if (key === 'fast_arrow' && f.arrowSpeed) return ` ${Math.round(f.arrowSpeed)} m/s`;
    if (key === 'fast_target' && f.targetSpeed) return ` ${Math.round(f.targetSpeed)} m/s`;
    if (key === 'pad_shot' && f.pads > 1) return ` ×${f.pads}`;
    return '';
  }
  function featLabel(f) {
    if (f.key === 'trick_combo' && f.parts) return `${f.name}: ${f.parts.map((k) => (FEAT_PART_NAMES[k] || k) + featDetail(k, f)).join(' + ')}`;
    const d = featDetail(f.key, f).trim();
    return d ? `${f.name} · ${d}` : f.name;
  }
  const MODE_NAMES = { b: 'Classic', bs: 'Simple', ar: 'Arrows', ard: 'Death Arrows', sp: 'Grapple', v: 'VTOL', f: 'Football' };
  function modeName(mode) {
    if (!mode || !mode.mode) return '';
    return MODE_NAMES[mode.mode] || 'Custom';
  }

  function nameHTML(name) {
    const c = teamColor(name);
    return c ? `<span class="kt-team" style="color:${c}">${esc(name)}</span>` : esc(name);
  }

  window.getTracker = function getTracker() {
    try {
      const iframe = document.getElementById('maingameframe');
      return iframe?.contentWindow?.bonkKillTracker || window.top.bonkKillTracker || null;
    } catch (_) { return null; }
  };

  // ── Saved history ─────────────────────────────────────────────────────────
  let savedGames = [];          // snapshots from storage, oldest first
  let savedLoaded = false;
  let saving = Promise.resolve();

  async function loadSaved() {
    if (!History || !window.bonkverse?.store) return;
    const value = await window.bonkverse.store.get(History.STORAGE_KEY);
    savedGames = History.mergeHistory(value, []);
    savedLoaded = true;
  }

  // Save every finished game of this session that isn't saved yet.
  function saveFinished() {
    saving = saving.then(async () => {
      const kt = getTracker();
      if (!History || !kt?.session || !window.bonkverse?.store) return;
      if (!savedLoaded) await loadSaved();
      const have = new Set(savedGames.map((g) => g.id));
      const fresh = kt.session.games
        .filter((g) => g.id && !have.has(g.id) && History.isFinished(g))
        .map((g) => History.snapshotGame(g, kt, false));
      if (!fresh.length) return;
      savedGames = History.mergeHistory(savedGames, fresh);
      await window.bonkverse.store.set(History.STORAGE_KEY, savedGames);
    }).catch((err) => console.error('[Bonkverse] Saving Kill Tracker history failed', err));
    return saving;
  }

  async function clearSaved() {
    savedGames = [];
    await window.bonkverse?.store?.remove(History.STORAGE_KEY);
  }

  // Everything the History tab lists: this session's games (live snapshots)
  // and saved games from earlier sessions. Newest first.
  function historyGames() {
    const kt = getTracker();
    const session = [];
    if (kt?.session && History) {
      kt.session.games.forEach((g, i) => {
        if (!g.rounds.length && !History.isFinished(g)) return; // nothing to show yet
        session.push({ ...History.snapshotGame(g, kt, kt._currentGame === g), session: true, label: `Game ${i + 1}` });
      });
    }
    const inSession = new Set(session.map((g) => g.id));
    const earlier = savedGames.filter((g) => !inSession.has(g.id));
    return {
      session: session.reverse(),
      earlier: earlier.slice().reverse(),
    };
  }

  function findGame(id) {
    const { session, earlier } = historyGames();
    return session.find((g) => g.id === id) || earlier.find((g) => g.id === id) || null;
  }

  // ── Kill feed overlay ─────────────────────────────────────────────────────
  // One toast per kill ("A killed B"), and assists on their own gold toast
  // right under it, so neither gets cut off.
  function addFeedRow(kind, icon, text) {
    const feed = document.getElementById('bonkKillFeed');
    if (!feed) return;
    const row = document.createElement('div');
    row.className = 'kt-feed-row kt-feed-row--' + kind;
    row.innerHTML = `<span class="kt-feed-icon" aria-hidden="true">${icon}</span><span class="kt-feed-text">${esc(text)}</span>`;
    feed.appendChild(row);
    const rows = feed.querySelectorAll('.kt-feed-row');
    if (rows.length > 6) rows[0].remove();
    setTimeout(() => { row.classList.add('kt-feed-out'); setTimeout(() => row.remove(), 400); }, 3500);
  }

  // Player settings (core/settings.js). Missing store → everything on.
  const setting = (key) => (window.bonkverse?.settings ? window.bonkverse.settings.enabled(key) : true);

  function showFeedEntry(entry) {
    const raw = entry.raw;
    if (entry.kind === 'clash') return; // arrow-on-arrow hits aren't shown
    if (entry.kind === 'feat') {
      if (!setting('feats')) return;
      // Your rare feats and milestones get the big callout over the game;
      // everything else is a toast.
      const callout = setting('featCallouts') ? window.BonkverseFeatCallout : null;
      if (raw?.items && raw.isMe && callout) {
        const rare = raw.items.filter((i) => i.tier === 'rare');
        if (rare.length) callout.show({ ...raw, items: rare });
        const rest = raw.items.filter((i) => i.tier !== 'rare');
        if (rest.length) addFeedRow(raw.milestone ? 'milestone' : 'feat', raw.milestone ? '🏆' : '⭐', `${raw.playerName} · ${rest.map((i) => i.label).join(' · ')}`);
        return;
      }
      addFeedRow(raw?.milestone ? 'milestone' : 'feat', raw?.milestone ? '🏆' : '⭐', entry.msg);
      return;
    }
    if (!setting('killFeed')) return;
    if (entry.kind === 'block' && raw) {
      const forWhom = raw.target !== raw.blocker ? ` for ${raw.targetName}` : '';
      addFeedRow('block', '🛡️', `${raw.blockerName} blocked ${raw.shooterName}${forWhom}`);
      return;
    }
    if (!raw) {
      // Older tracker without the raw event: show its text as is.
      addFeedRow(entry.icon === '💀' ? 'death' : 'kill', entry.icon || '⚔️', entry.msg);
      return;
    }
    if (raw.killerName == null) {
      addFeedRow('death', '💀', `${raw.victimName} died`);
      return;
    }
    addFeedRow('kill', '⚔️', `${raw.killerName} killed ${raw.victimName}`);
    if (raw.assisterNames?.length) {
      // "(deflect)" marks an assist made by knocking the killing arrow.
      const deflect = new Set(raw.deflectorNames || []);
      const names = raw.assisterNames.map((n) => (deflect.has(n) ? `${n} (deflect)` : n));
      addFeedRow('assist', '🤝', `${names.join(', ')} assisted`);
    }
  }

  // ── Settings view (⚙) ─────────────────────────────────────────────────────
  // One plain list of switches, grouped. Every feature gets a line here
  // (owner, 2026-11-28); new players start with only kill messages on.
  let closeSettings = () => {};
  function renderSettings() {
    const container = document.getElementById('ktSettingsContent');
    const S = window.bonkverse?.settings;
    if (!container) return;
    if (!S) { container.innerHTML = '<div class="kt-empty">Settings aren’t available.</div>'; return; }
    let html = `<nav class="kt-breadcrumb"><button type="button" class="kt-back" id="ktSettingsBack">‹ Back</button><span class="kt-sep">/</span><span>Settings</span></nav>`;
    html += `<div class="kt-section-label">Bonkverse account</div><div class="kt-switches" id="ktAccount">${accountRow(lastAccount)}</div>`;
    let group = null;
    for (const d of S.DEFINITIONS) {
      if (d.group !== group) {
        if (group) html += '</div>';
        group = d.group;
        html += `<div class="kt-section-label">${esc(group)}</div><div class="kt-switches">`;
      }
      if (d.type === 'choice') {
        const cur = S.get(d.key);
        html += `
        <div class="kt-switch kt-choice">
          <span class="kt-switch-text"><span class="kt-switch-label">${esc(d.label)}</span><span class="kt-switch-help">${esc(d.help)}</span></span>
          <span class="kt-seg" role="radiogroup" aria-label="${esc(d.label)}">${d.options.map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === cur}" class="kt-seg-btn${v === cur ? ' active' : ''}" data-choice="${esc(d.key)}" data-value="${esc(v)}">${esc(label)}</button>`).join('')}</span>
        </div>`;
        continue;
      }
      const blocked = d.needs && !S.enabled(d.needs);
      const on = !!S.get(d.key);
      html += `
        <label class="kt-switch${blocked ? ' kt-switch--off' : ''}">
          <span class="kt-switch-text"><span class="kt-switch-label">${esc(d.label)}</span><span class="kt-switch-help">${esc(d.help)}${blocked ? ' Turn on Feats first.' : ''}</span></span>
          <input type="checkbox" role="switch" data-setting="${esc(d.key)}" ${on ? 'checked' : ''} ${blocked ? 'disabled' : ''}>
          <span class="kt-toggle" aria-hidden="true"></span>
        </label>`;
    }
    if (group) html += '</div>';
    html += `<div class="kt-settings-actions">
      <button type="button" class="kt-btn" id="ktResetGame" title="Start this game's counts over">Reset this game’s counts</button>
      <button type="button" class="kt-btn" id="ktResetSettings">Back to default settings</button>
    </div>`;
    container.innerHTML = html;
    container.querySelectorAll('[data-setting]').forEach((input) => {
      input.addEventListener('change', () => {
        // Keep everything where it is: the page, the panel's scroll, and
        // focus on the switch you just used.
        const body = document.getElementById('ktBody');
        const pageX = window.scrollX, pageY = window.scrollY, bodyY = body ? body.scrollTop : 0;
        S.set(input.dataset.setting, input.checked);
        renderSettings();
        if (body) body.scrollTop = bodyY;
        window.scrollTo(pageX, pageY);
        container.querySelector(`[data-setting="${input.dataset.setting}"]`)?.focus({ preventScroll: true });
      });
    });
    container.querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => {
      const body = document.getElementById('ktBody');
      const y = body ? body.scrollTop : 0;
      S.set(b.dataset.choice, b.dataset.value);
      renderSettings();
      if (body) body.scrollTop = y;
    }));
    document.getElementById('ktSettingsBack').addEventListener('click', () => closeSettings());
    fillAccount();
    document.getElementById('ktResetGame').addEventListener('click', () => { getTracker()?.reset(); });
    document.getElementById('ktResetSettings').addEventListener('click', () => { S.resetAll(); renderSettings(); });
  }

  // Who the extension is signed in as (bonkverse.identity, read only;
  // signing out is in the extension's popup). Short: one line and, when
  // not signed in, the one thing to do about it.
  let lastAccount;
  function accountRow(a) {
    if (a === undefined) return `<div class="kt-switch"><span class="kt-switch-text"><span class="kt-switch-help">Checking…</span></span></div>`;
    const row = (label, help, button = '') =>
      `<div class="kt-switch"><span class="kt-switch-text"><span class="kt-switch-label">${label}</span><span class="kt-switch-help">${esc(help)}</span></span>${button}</div>`;
    if (!a) return row('Not available', 'Reload bonk.io if this stays.');
    if (a.signedIn) return row(`Signed in as ${esc(a.account)}`, 'Linked to Bonkverse. It follows whoever is logged in on bonk.io.');
    // Follows bonk.io (owner, 2026-11-29): nobody logged in, or not linked yet.
    if (!a.bonkAccount) return row('Not logged in on bonk.io', 'Log in on bonk.io (not as a guest) and Bonkverse knows it’s you.');
    const link = a.connectUrl ? `<button type="button" class="kt-btn" id="ktConnect">Link</button>` : '';
    const help = a.signedOut
      ? 'This browser was unlinked. Log in on bonk.io again, or link on bonkverse.io.'
      : 'Not linked to Bonkverse yet (soon: your stats saved to your profile). Log in on bonk.io again, or link it from the Bonkverse button.';
    return row(`Playing as ${esc(a.bonkAccount)}`, help, link);
  }
  async function fillAccount(known) {
    const a = known !== undefined ? known : window.bonkverse?.identity ? await window.bonkverse.identity.get() : null;
    lastAccount = a;
    const box = document.getElementById('ktAccount');
    if (!box) return;
    box.innerHTML = accountRow(a);
    document.getElementById('ktConnect')?.addEventListener('click', () => {
      window.open(a.connectUrl, '_blank', 'noopener');
    });
  }
  // Signed in or out while the panel is open: the row follows.
  window.bonkverse?.identity?.onChange?.((a) => fillAccount(a));

  // ── Live tab ──────────────────────────────────────────────────────────────
  // ── Game tab: what a player needs at a glance ─────────────────────────────
  // Owner, 2026-11-28: players look here for a second while dead or while
  // chatting in the lobby. So: the room (mode, map, round, host) and each
  // player's skin, name, level, score and K / D / K/D / A, live as people
  // join and leave. Everything else (blocks, shots, accuracy, feats) sits
  // behind "More stats".
  const TEAM_BY_ID = { 2: 'Red', 3: 'Blue', 4: 'Green', 5: 'Yellow' };
  const MORE_KEY = 'bonkverse.moreStats';
  let moreStats = (() => { try { return localStorage.getItem(MORE_KEY) === '1'; } catch (_) { return false; } })();

  // Skins: drawn from each player's skin data (sent when they join) with
  // bonk's own shape pictures, by mods/kill-tracker/avatar.js.
  let skinShapes = null;
  function avatarHTML(p) {
    const A = window.BonkverseAvatar;
    const url = A && p.skin && skinShapes ? A.ready(p.skin, skinShapes, 28, () => {
      if (document.getElementById('ktLiveContent') && !document.getElementById('ktLiveContent').hidden) renderLiveTab();
    }) : null;
    if (url) return `<img class="kt-avatar" src="${esc(url)}" alt="">`;
    const c = teamColor(TEAM_BY_ID[p.team]) || 'var(--bv-outline)';
    return `<span class="kt-avatar kt-avatar--blank" style="background:${c}"></span>`;
  }

  function kdText(k, d) {
    return d === 0 ? (k > 0 ? String(k) : '—') : (k / d).toFixed(2);
  }

  function renderLiveTab() {
    const kt = getTracker();
    const content = document.getElementById('ktLiveContent');
    if (!content) return;
    const lobby = kt?.lobbyInfo?.() || null;
    const inGame = !!kt?._currentGame;
    if (!lobby && !inGame) {
      content.innerHTML = `<div class="kt-empty">Join a room and the players show up here.</div>`;
      return;
    }
    skinShapes = skinShapes || kt?.skinShapes?.() || null;

    const rows = kt?.getRows?.() || [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const scores = kt?.scores || [];
    const isTeams = inGame ? (kt.isTeamMode?.() ?? false) : !!lobby?.teams;
    const wl = kt?._lastKnownWl ?? lobby?.winLimit ?? null;
    const modeKey = inGame ? kt._currentGame.mode?.mode : lobby?.mode;
    const mode = MODE_NAMES[modeKey] || (modeKey ? 'Custom mode' : '');

    // Room card: mode and round on top, map under it.
    const status = !inGame ? 'In the lobby'
      : kt.matchOver ? 'Match over'
      : kt.roundNumber > 0 ? `Round ${kt.roundNumber}${wl ? ` · first to ${wl}` : ''}`
      : 'Starting…';
    let html = `
      <div class="kt-room">
        <div class="kt-room-top"><span class="kt-room-mode">${esc(mode || 'Bonk')}</span><span class="kt-badge${inGame && !kt.matchOver ? ' kt-badge--live' : ''}">${esc(status)}</span></div>
        ${lobby?.mapName ? `<div class="kt-room-map">${esc(lobby.mapName)}${lobby.mapAuthor ? ` <span class="kt-muted">by ${esc(lobby.mapAuthor)}</span>` : ''}</div>` : ''}
      </div>`;
    if (inGame && kt._currentGame.mode && !kt._currentGame.mode.builtIn && kt._currentGame.mode.mode) {
      html += `<div class="kt-note">${esc(modeName(kt._currentGame.mode))} mode: kills show here but won’t count for Bonkverse stats.</div>`;
    }

    // Players: from bonk's live list (joins and leaves show at once); anyone
    // with stats who left is listed after.
    const people = lobby ? lobby.players.slice() : rows.map((r) => ({ id: r.id, name: r.player, level: null, team: null }));
    const playing = people.filter((p) => p.team !== 0);
    const watching = people.filter((p) => p.team === 0);
    const present = new Set(people.map((p) => p.id));
    const left = rows.filter((r) => !present.has(r.id));

    const statCells = (r, score) => {
      const k = r?.kills || 0, d = r?.deaths || 0;
      return `${isTeams ? '' : `<td class="kt-td-score">${score ?? 0}</td>`}<td class="kt-td-k">${k}</td><td class="kt-td-d">${d}</td><td class="kt-td-kd">${kdText(k, d)}</td><td class="kt-td-a">${r?.assists || 0}</td>`;
    };
    const playerRow = (p, extraClass = '') => {
      const r = byId.get(p.id);
      const me = lobby && p.id === lobby.localId;
      const host = lobby && p.id === lobby.hostId;
      return `<tr class="${me ? 'kt-me' : ''} ${extraClass}">
        <td class="kt-td-player"><span class="kt-player">${avatarHTML(p)}<span class="kt-player-text"><span class="kt-player-name">${esc(p.name)}${host ? ' <span class="kt-host" title="Host">👑</span>' : ''}</span>${p.level != null ? `<span class="kt-player-level">${p.guest ? 'Guest' : `Level ${esc(p.level)}`}</span>` : ''}</span></span></td>
        ${statCells(r, scores[p.id])}
      </tr>`;
    };
    const head = `<thead><tr><th class="kt-th-player">${inGame ? 'Player' : 'Player · last game'}</th>${isTeams ? '' : '<th title="Rounds won">Score</th>'}<th title="Kills">K</th><th title="Deaths">D</th><th title="Kills per death">K/D</th><th title="Assists">A</th></tr></thead>`;
    const cols = isTeams ? 5 : 6;

    let body = '';
    if (isTeams) {
      const teamIds = [...new Set(playing.map((p) => p.team))].sort();
      for (const t of teamIds) {
        const name = TEAM_BY_ID[t] || `Team ${t}`;
        body += `<tr class="kt-team-row"><td colspan="${cols}"><span style="color:${teamColor(name) || 'inherit'}">${esc(name)}</span>${inGame ? ` <span class="kt-muted">· ${plural(scores[t] ?? 0, 'round')}</span>` : ''}</td></tr>`;
        body += playing.filter((p) => p.team === t).map((p) => playerRow(p)).join('');
      }
    } else {
      body += playing.slice().sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0)).map((p) => playerRow(p)).join('');
    }
    if (left.length) {
      body += `<tr class="kt-team-row"><td colspan="${cols}" class="kt-muted">Left the game</td></tr>`;
      body += left.map((r) => playerRow({ id: r.id, name: r.player, level: null, team: null }, 'kt-left')).join('');
    }
    html += playing.length || left.length
      ? `<table class="kt-table kt-table--game">${head}<tbody>${body}</tbody></table>`
      : `<div class="kt-empty">No one is playing yet.</div>`;
    if (watching.length) {
      html += `<div class="kt-watching"><span class="kt-muted">Watching:</span> ${watching.map((p) => esc(p.name)).join(', ')}</div>`;
    }

    // More stats: blocks, shots and accuracy (arrow modes), feats (if on).
    const arrows = ARROW_MODES.has(modeKey) || rows.some((r) => r.shots || r.blocks);
    const featsOn = setting('feats');
    if (arrows && rows.length) {
      html += `<button type="button" class="kt-more" id="ktMoreStats" aria-expanded="${moreStats}">${moreStats ? 'Hide more stats ▴' : 'More stats ▾'}</button>`;
      if (moreStats) {
        const acc = (s) => (s ? History.pct(History.accuracy(s.fired - (s.inFlight || 0), s.hits, s.blocked)) : '—');
        html += `<table class="kt-table kt-table--more">
          <thead><tr><th class="kt-th-player">Player</th><th title="Arrows you stopped with your own">Blocks</th><th title="Arrows fired">Shots</th><th title="Arrows that touched an enemy">Hit</th><th title="Arrows that reached no one">Miss</th><th title="Hits ÷ shots not stopped by another arrow">Acc</th>${featsOn ? '<th title="Feats">⭐</th>' : ''}</tr></thead>
          <tbody>${rows.map((r) => {
            const s = r.shots;
            const flying = s?.inFlight || 0;
            const missed = s ? s.fired - s.hits - s.blocked - flying : 0;
            const tip = s ? `${s.fired} shots: ${s.hits} hit · ${s.blocked} blocked by an arrow · ${missed} missed${flying ? ` · ${flying} in the air` : ''}` : '';
            return `<tr><td class="kt-td-player">${esc(r.player)}</td><td>${r.blocks || 0}</td><td title="${esc(tip)}">${s?.fired || 0}</td><td>${s?.hits || 0}</td><td>${missed}</td><td>${acc(s)}</td>${featsOn ? `<td>${kt.feats?.[r.id] || 0}</td>` : ''}</tr>`;
          }).join('')}</tbody>
        </table>`;
      }
    }

    content.innerHTML = html;
    document.getElementById('ktMoreStats')?.addEventListener('click', () => {
      moreStats = !moreStats;
      try { localStorage.setItem(MORE_KEY, moreStats ? '1' : '0'); } catch (_) {}
      renderLiveTab();
    });
  }

  // ── Stats tab: your career over saved games ───────────────────────────────
  // Wins and losses, K/D, accuracy, with 1v1 and mode filters (owner,
  // 2026-11-28: 1v1 numbers feed competitive rankings later). Built from the
  // saved History (last 100 games on this browser) plus this session's
  // finished games.
  let statsView = { name: null, filter: 'all' };
  const statsOpen = new Set();

  function renderStatsTab() {
    const container = document.getElementById('ktStatsContent');
    if (!container || !History) return;
    const { session, earlier } = historyGames();
    const games = [...session.filter((g) => History.isFinished(g)), ...earlier];
    const names = History.myNames(games);
    if (!names.length) {
      container.innerHTML = '<div class="kt-empty">Finish a game and your stats show up here.</div>';
      return;
    }
    const current = getTracker()?._currentGame?.meName;
    if (!statsView.name || !names.includes(statsView.name)) statsView.name = names.includes(current) ? current : names[0];
    const mine = games.filter((g) => g.meName === statsView.name || (g.participants || []).includes(statsView.name));
    const modes = [...new Set(mine.map((g) => g.mode?.mode).filter((m) => m && MODE_NAMES[m]))];
    const filters = [['all', 'All games'], ['1v1', '1v1'], ...modes.map((m) => ['mode:' + m, MODE_NAMES[m]])];
    if (!filters.some(([k]) => k === statsView.filter)) statsView.filter = 'all';
    const f = statsView.filter;
    const { totals: t, games: used } = History.careerStats(mine, statsView.name, {
      oneVsOne: f === '1v1',
      mode: f.startsWith('mode:') ? f.slice(5) : null,
    });

    let html = '';
    if (names.length > 1) {
      html += `<div class="kt-filter">${names.map((n) => `<button type="button" class="kt-pill${n === statsView.name ? ' active' : ''}" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>`;
    }
    html += `<div class="kt-filter">${filters.map(([k, label]) => `<button type="button" class="kt-pill${k === f ? ' active' : ''}" data-filter="${esc(k)}">${esc(label)}</button>`).join('')}</div>`;

    if (!t.games) {
      html += '<div class="kt-empty">No games for this filter yet.</div>';
    } else {
      const pctOrDash = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
      const tilesHTML = (tiles) => `<div class="kt-tiles">${tiles.map(([l, v]) => `<div class="kt-tile"><div class="kt-tile-num">${esc(v)}</div><div class="kt-tile-label">${l}</div></div>`).join('')}</div>`;
      // Short first: four numbers and your recent form; the rest on tap.
      const kd = (Math.round(t.kd * 100) / 100).toString();
      html += tilesHTML([['Wins', t.wins], ['Losses', t.losses], ['K/D', kd], t.fired ? ['Accuracy', pctOrDash(t.accuracy)] : ['Win rate', pctOrDash(t.winRate)]]);
      // Form: the last 10 results, newest first (letters, not color alone).
      const form = used.slice(0, 10).filter((u) => u.result != null);
      if (form.length) {
        html += `<div class="kt-section-label">Last ${form.length} results</div><div class="kt-form">${form.map((u) => `<span class="kt-form-${u.result ? 'w' : 'l'}" title="${u.result ? 'Win' : 'Loss'}">${u.result ? 'W' : 'L'}</span>`).join('')}</div>`;
      }
      const more = [
        ['Games', t.games], ...(t.fired ? [['Win rate', pctOrDash(t.winRate)]] : []), ['Kills', t.kills], ['Deaths', t.deaths],
        ...(t.fired ? [['Shots', t.fired], ['Hits', t.hits], ['Misses', t.fired - t.hits - t.shotsBlocked]] : []),
        ...(t.feats ? [['Feats', t.feats]] : []), ['Best streak', t.bestStreak],
      ];
      let moreBody = tilesHTML(more);
      if (t.fired) moreBody += `<div class="kt-note">Arrows stopped by another arrow are neither a hit nor a miss (${t.shotsBlocked} so far), and accuracy leaves them out.</div>`;
      html += `<details class="kt-acc" data-acc="more"${statsOpen.has('more') ? ' open' : ''}><summary>More numbers</summary><div class="kt-acc-body">${moreBody}</div></details>`;
      html += `<details class="kt-acc" data-acc="recent"${statsOpen.has('recent') ? ' open' : ''}><summary>Recent games</summary><div class="kt-acc-body"><div class="kt-list">`;
      for (const u of used.slice(0, 15)) {
        const g = u.g;
        const others = (g.participants || []).filter((n) => n !== statsView.name);
        const vs = g.oneVsOne && others.length ? `vs ${esc(others[0])}` : esc(modeName(g.mode) || 'Game');
        const res = u.result === true ? '<span class="kt-status kt-status--win">Win</span>' : u.result === false ? '<span class="kt-status kt-status--quiet">Loss</span>' : '<span class="kt-status kt-status--quiet">—</span>';
        const line = u.me ? `${u.me.kills}–${u.me.deaths}${u.me.fired ? ' · ' + History.pct(u.me.accuracy) + ' acc' : ''}` : '';
        html += `
          <button type="button" class="kt-row" data-summary="${esc(g.id)}">
            <span class="kt-row-top"><span class="kt-row-label">${g.oneVsOne ? '1v1 · ' : ''}${vs}</span>${res}</span>
            <span class="kt-row-bottom"><span class="kt-muted">${[g.oneVsOne ? modeName(g.mode) : '', line, timeAgo(g.endedAt || g.startedAt)].filter(Boolean).join(' · ')}</span></span>
            <span class="kt-chevron" aria-hidden="true">›</span>
          </button>`;
      }
      html += '</div></div></details>';
      html += '<div class="kt-note">From your last 100 games on this browser.</div>';
    }

    container.innerHTML = html;
    container.querySelectorAll('details[data-acc]').forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) statsOpen.add(d.dataset.acc); else statsOpen.delete(d.dataset.acc);
    }));
    container.querySelectorAll('[data-name]').forEach((b) => b.addEventListener('click', () => { statsView.name = b.dataset.name; renderStatsTab(); }));
    container.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { statsView.filter = b.dataset.filter; renderStatsTab(); }));
    container.querySelectorAll('[data-summary]').forEach((b) => b.addEventListener('click', () => {
      const g = findGame(b.dataset.summary);
      if (g && window.BonkverseMatchSummary) window.BonkverseMatchSummary.open(g);
    }));
  }

  // ── History tab ───────────────────────────────────────────────────────────
  // null = game list; { gameId } = a game's rounds; { gameId, roundIdx } = a round.
  let historyView = null;
  let clearArmed = false;

  function renderHistoryTab() {
    const container = document.getElementById('ktHistoryContent');
    if (!container) return;
    if (historyView && !findGame(historyView.gameId)) historyView = null;
    if (!historyView) renderGameList(container);
    else if (historyView.roundIdx === undefined) renderRoundList(container, findGame(historyView.gameId));
    else renderRoundDetail(container, findGame(historyView.gameId), historyView.roundIdx);
  }

  function gameStatusHTML(g) {
    if (g.winnerName) return `<span class="kt-status kt-status--win">🏆 ${nameHTML(g.winnerName)}</span>`;
    if (g.live) return '<span class="kt-status kt-status--live">In progress</span>';
    return '<span class="kt-status kt-status--quiet">Abandoned</span>';
  }

  function roundStatusHTML(r) {
    switch (r.state) {
      case 'won': return `<span class="kt-status kt-status--win">🥇 ${nameHTML(r.winnerName)}</span>`;
      case 'draw': return '<span class="kt-status kt-status--quiet">Draw</span>';
      case 'live': return '<span class="kt-status kt-status--live">In progress</span>';
      default: return '<span class="kt-status kt-status--quiet">Not finished</span>';
    }
  }

  function gameRowHTML(g, label) {
    const kills = History.totalKills(g);
    const assists = History.totalAssists(g);
    const blocks = History.totalBlocks(g);
    const feats = History.totalFeats(g);
    const scores = g.finalScores.map((s) => `${esc(s.name)}: ${s.score}`).join(' · ');
    const meta = [g.oneVsOne ? '1v1' : '', modeName(g.mode), plural(g.rounds.length, 'round'), plural(kills, 'kill'), assists ? plural(assists, 'assist') : '', blocks ? plural(blocks, 'block') : '', feats ? plural(feats, 'feat') : '']
      .filter(Boolean).join(' · ');
    return `
      <button type="button" class="kt-row" data-game="${esc(g.id)}">
        <span class="kt-row-top"><span class="kt-row-label">${esc(label)}</span>${gameStatusHTML(g)}</span>
        <span class="kt-row-bottom"><span class="kt-muted">${meta}</span>${scores ? `<span class="kt-muted">${scores}</span>` : ''}</span>
        <span class="kt-chevron" aria-hidden="true">›</span>
      </button>`;
  }

  function renderGameList(container) {
    const { session, earlier } = historyGames();

    // Wins this session.
    const wins = {};
    for (const g of session) if (g.winnerName) wins[g.winnerName] = (wins[g.winnerName] || 0) + 1;
    const winList = Object.entries(wins).sort((a, b) => b[1] - a[1]);

    let html = '';
    if (winList.length) {
      html += `<div class="kt-summary">
        <div class="kt-section-label">Wins this session</div>
        <div class="kt-chips">${winList.map(([n, w]) => `<span class="kt-chip">${nameHTML(n)} <strong>${w}</strong></span>`).join('')}</div>
      </div>`;
    }

    html += '<div class="kt-section-label">This session</div>';
    if (session.length) {
      html += '<div class="kt-list">' + session.map((g) => gameRowHTML(g, g.label)).join('') + '</div>';
    } else {
      html += '<div class="kt-empty">No games yet this session.</div>';
    }

    if (earlier.length) {
      html += '<div class="kt-section-label kt-section-label--gap">Earlier</div>';
      html += '<div class="kt-list">' + earlier.map((g) => gameRowHTML(g, timeAgo(g.endedAt || g.startedAt) || 'Earlier game')).join('') + '</div>';
    }

    const savedCount = savedGames.length;
    html += `<div class="kt-footer">
      <span class="kt-muted">${savedCount ? `${plural(savedCount, 'game')} saved on this browser (last ${History.MAX_GAMES})` : 'Finished games are saved on this browser'}</span>
      ${savedCount ? `<button type="button" class="kt-btn kt-btn--ghost${clearArmed ? ' kt-btn--danger' : ''}" id="ktClearHistory">${clearArmed ? 'Click again to clear' : 'Clear saved'}</button>` : ''}
    </div>`;

    container.innerHTML = html;
    container.querySelectorAll('[data-game]').forEach((el) => {
      el.addEventListener('click', () => { historyView = { gameId: el.dataset.game }; renderHistoryTab(); });
    });
    document.getElementById('ktClearHistory')?.addEventListener('click', async () => {
      if (!clearArmed) {
        clearArmed = true;
        renderHistoryTab();
        setTimeout(() => { clearArmed = false; renderHistoryTab(); }, 3000);
        return;
      }
      clearArmed = false;
      await clearSaved();
      renderHistoryTab();
    });
  }

  function breadcrumb(parts) {
    return `<nav class="kt-breadcrumb">${parts.map((p) => p.back
      ? `<button type="button" class="kt-back" data-back="${p.back}">‹ ${esc(p.label)}</button>`
      : `<span>${esc(p.label)}</span>`).join('<span class="kt-sep">/</span>')}</nav>`;
  }

  function wireBack(container) {
    container.querySelectorAll('[data-back]').forEach((el) => {
      el.addEventListener('click', () => {
        historyView = el.dataset.back === 'games' ? null : { gameId: historyView.gameId };
        renderHistoryTab();
      });
    });
  }

  function gameTitle(g) {
    return g.session ? g.label : (timeAgo(g.endedAt || g.startedAt) || 'Earlier game');
  }

  function renderRoundList(container, g) {
    if (!g) return;
    const stats = History.playerStats(g);

    let html = breadcrumb([{ label: 'All games', back: 'games' }, { label: gameTitle(g) }]);
    if (g.rounds.length && window.BonkverseMatchSummary) {
      html += `<button type="button" class="kt-btn kt-btn--wide" id="ktOpenSummary">📊 Match summary</button>`;
    }
    if (g.winnerName) {
      const team = g.isTeamMode && g.winnerTeamPlayers.length ? ` <span class="kt-muted">${g.winnerTeamPlayers.map((p) => esc(p.name)).join(', ')}</span>` : '';
      html += `<div class="kt-banner">🏆 ${nameHTML(g.winnerName)} won${team}</div>`;
    }
    if (g.finalScores.length) {
      html += `<div class="kt-chips">${g.finalScores.map((s) => `<span class="kt-chip">${nameHTML(s.name)} <strong>${s.score}</strong></span>`).join('')}</div>`;
    }
    if (stats.length) {
      const withBlocks = ARROW_MODES.has(g.mode?.mode) || stats.some((p) => p.blocks);
      const withFeats = stats.some((p) => p.feats);
      const withAcc = stats.some((p) => p.fired);
      // Short first: K / D / K/D / A. Blocks, feats and shots on tap.
      html += `
        <table class="kt-table kt-table--game">
          <thead><tr><th class="kt-th-player">Player</th><th title="Kills">K</th><th title="Deaths">D</th><th title="Kills per death">K/D</th><th title="Assists">A</th></tr></thead>
          <tbody>${stats.map((p) => `<tr class="${p.name === g.meName ? 'kt-me' : ''}">
            <td class="kt-td-player">${esc(p.name)}</td>
            <td class="kt-td-k">${p.kills}</td>
            <td class="kt-td-d">${p.deaths}</td>
            <td class="kt-td-kd">${kdText(p.kills, p.deaths)}</td>
            <td class="kt-td-a">${p.assists}</td>
          </tr>`).join('')}</tbody>
        </table>`;
      if (withBlocks || withFeats || withAcc) {
        html += `<details class="kt-acc"><summary>More stats</summary><div class="kt-acc-body">
          <table class="kt-table">
            <thead><tr><th class="kt-th-player">Player</th>${withBlocks ? '<th title="Arrows you stopped with your own">Blocks</th>' : ''}${withFeats ? '<th title="Feats">⭐</th>' : ''}${withAcc ? '<th title="Arrows fired">Shots</th><th title="Arrows that touched an enemy">Hit</th><th title="Arrows that reached no one">Miss</th><th title="Hits ÷ shots not stopped by another arrow">Acc</th>' : ''}</tr></thead>
            <tbody>${stats.map((p) => `<tr>
              <td class="kt-td-player">${esc(p.name)}</td>
              ${withBlocks ? `<td>${p.blocks}</td>` : ''}
              ${withFeats ? `<td>${p.feats}</td>` : ''}
              ${withAcc ? `<td title="${p.fired} shots: ${p.hits} hit · ${p.shotsBlocked} blocked by an arrow · ${p.fired - p.hits - p.shotsBlocked} missed">${p.fired}</td><td>${p.hits}</td><td>${p.fired - p.hits - p.shotsBlocked}</td><td>${History.pct(p.accuracy)}</td>` : ''}
            </tr>`).join('')}</tbody>
          </table></div></details>`;
      }
    }

    html += '<div class="kt-section-label">Rounds</div><div class="kt-list">';
    g.rounds.forEach((r, i) => {
      const { kills, assists, blocks, feats } = History.countRound(r);
      html += `
        <button type="button" class="kt-row" data-round="${i}">
          <span class="kt-row-top"><span class="kt-row-label">Round ${r.roundNumber}</span>${roundStatusHTML(r)}</span>
          <span class="kt-row-bottom"><span class="kt-muted">${plural(kills, 'kill')}${assists ? ' · ' + plural(assists, 'assist') : ''}${blocks ? ' · ' + plural(blocks, 'block') : ''}${feats ? ' · ' + plural(feats, 'feat') : ''}</span></span>
          <span class="kt-chevron" aria-hidden="true">›</span>
        </button>`;
    });
    if (!g.rounds.length) html += '<div class="kt-empty">No rounds recorded.</div>';
    html += '</div>';

    container.innerHTML = html;
    wireBack(container);
    document.getElementById('ktOpenSummary')?.addEventListener('click', () => window.BonkverseMatchSummary.open(g));
    container.querySelectorAll('[data-round]').forEach((el) => {
      el.addEventListener('click', () => { historyView = { gameId: g.id, roundIdx: Number(el.dataset.round) }; renderHistoryTab(); });
    });
  }

  function renderRoundDetail(container, g, roundIdx) {
    const r = g?.rounds[roundIdx];
    if (!r) return;

    let banner;
    if (r.state === 'won') {
      const team = r.isTeamMode && r.winnerTeamPlayers.length ? ` <span class="kt-muted">${r.winnerTeamPlayers.map((p) => esc(p.name)).join(', ')}</span>` : '';
      banner = `🥇 ${nameHTML(r.winnerName)} scored${team}`;
    } else {
      banner = { draw: 'Draw: nobody scored', live: 'In progress', unfinished: 'Not finished' }[r.state] || '';
    }

    let html = breadcrumb([{ label: 'All games', back: 'games' }, { label: gameTitle(g), back: 'game' }, { label: `Round ${r.roundNumber}` }]);
    html += `<div class="kt-banner">${banner}</div>`;

    const blocks = r.blocks || [];
    const { moments, records, milestones = [] } = History.roundFeats(r);
    if (records.length) {
      html += `<div class="kt-records">${records.map((f) => `<span>${esc(f.name)} <strong>${Number(f.value).toFixed(1)} m/s</strong> ${esc(f.playerName)}</span>`).join('')}</div>`;
    }
    if (!r.kills.length && !blocks.length && !moments.length) {
      html += '<div class="kt-empty">No kills this round.</div>';
    } else {
      html += '<ol class="kt-kills">';
      for (const k of r.kills) {
        const deflect = new Set(k.deflectorNames || []);
        const assistNames = k.assisterNames.map((n) => esc(n) + (deflect.has(n) ? ' (deflect)' : ''));
        const assist = k.assisterNames.length ? ` <span class="kt-kill-assist">assist ${assistNames.join(', ')}</span>` : '';
        const cause = k.cause ? ` <span class="kt-kill-cause">${esc(k.cause)}</span>` : '';
        html += k.killerName
          ? `<li class="kt-kill kt-kill--kill"><span aria-hidden="true">⚔️</span><span><strong class="kt-kill-actor">${esc(k.killerName)}</strong> killed <span class="kt-kill-victim">${esc(k.victimName)}</span>${assist}${cause}</span></li>`
          : `<li class="kt-kill kt-kill--death"><span aria-hidden="true">💀</span><span><span class="kt-kill-victim">${esc(k.victimName)}</span> died${cause}</span></li>`;
      }
      for (const f of moments) {
        const text = esc(featLabel(f));
        const on = f.otherName ? ` <span class="kt-kill-cause">on ${esc(f.otherName)}</span>` : '';
        html += `<li class="kt-kill kt-kill--feat"><span aria-hidden="true">⭐</span><span><strong>${esc(f.playerName)}</strong> ${text}${on}</span></li>`;
      }
      for (const m of milestones) {
        html += `<li class="kt-kill kt-kill--feat"><span aria-hidden="true">🏆</span><span><strong>${esc(m.playerName)}</strong> ${esc(m.name)}</span></li>`;
      }
      for (const b of blocks) {
        const forWhom = b.targetName && b.targetName !== b.blockerName ? ` for ${esc(b.targetName)}` : '';
        html += `<li class="kt-kill kt-kill--block"><span aria-hidden="true">🛡️</span><span><strong>${esc(b.blockerName)}</strong> blocked ${esc(b.shooterName)}'s arrow${forWhom}</span></li>`;
      }
      html += '</ol>';
    }

    container.innerHTML = html;
    wireBack(container);
  }

  // ── Styles ────────────────────────────────────────────────────────────────
  // RFC-0002 tokens, default "Bonkverse" theme values.
  const CSS = `
#bonkKillTrackerPanel, #bonkKillFeed {
  --bv-page: #192630;
  --bv-card: #263845;
  --bv-thumb: #1C2B36;
  --bv-header: #2A4054;
  --bv-outline: #405464;
  --bv-control-border: #83949E;
  --bv-text: #E7ECEE;
  --bv-muted: #B3BEC4;
  --bv-link: #8BD2C5;
  --bv-selected: #314B4C;
  --bv-gold: #E5BF68;
  --bv-danger: #FF8A80;
  --bv-action: #79554A;
  --bv-action-hover: #855E52;
  --bv-action-ink: #F5EDE7;
  --bv-action-border: #A37B69;
  font-family: "Jost", system-ui, sans-serif;
  font-feature-settings: "ss01" 1;
  color: var(--bv-text);
  text-align: left;
  line-height: 1.35;
  letter-spacing: normal;
}
#bonkKillTrackerPanel *, #bonkKillFeed * { box-sizing: border-box; }

/* Panel */
#bonkKillTrackerPanel {
  display: none;
  position: fixed;
  top: 80px;
  left: 50%;
  transform: translateX(-50%);
  width: 480px;
  max-width: calc(100vw - 32px);
  background: var(--bv-card);
  border: 1px solid var(--bv-outline);
  border-radius: 9px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45);
  z-index: 2147483647;
  overflow: hidden;
  font-size: 14px;
}
#bonkKillTrackerPanel button { font: inherit; }

#ktHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  background: var(--bv-header);
  cursor: move;
  user-select: none;
}
.kt-title { font-size: 15px; font-weight: 700; }
.kt-hint { font-size: 12px; font-weight: 400; color: var(--bv-muted); margin-left: 8px; }
.kt-header-btns { display: flex; gap: 6px; }

.kt-btn {
  min-height: 28px;
  padding: 3px 10px;
  border-radius: 9px;
  border: 1px solid var(--bv-control-border);
  background: transparent;
  color: var(--bv-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.kt-btn:hover { background: var(--bv-selected); }
.kt-btn:focus-visible, .kt-tab:focus-visible, .kt-row:focus-visible, .kt-back:focus-visible {
  outline: 2px solid var(--bv-link);
  outline-offset: 2px;
}
.kt-btn--danger { color: var(--bv-danger); border-color: var(--bv-danger); }
.kt-room { background: var(--bv-thumb); border: 1px solid var(--bv-outline); border-radius: 10px; padding: 9px 12px; margin-bottom: 10px; }
.kt-room-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kt-room-mode { font-size: 17px; font-weight: 700; }
.kt-room-map { font-size: 13px; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kt-player { display: flex; align-items: center; gap: 8px; min-width: 0; }
.kt-player-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.15; }
.kt-player-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 170px; }
.kt-player-level { font-size: 11px; color: var(--bv-muted); }
.kt-avatar { width: 28px; height: 28px; border-radius: 50%; flex: none; object-fit: contain; }
.kt-avatar--blank { display: inline-block; opacity: .7; }
.kt-host { font-size: 12px; }
.kt-me td { background: var(--bv-selected); }
.kt-left td { opacity: .55; }
.kt-team-row td { font-size: 12px; font-weight: 600; padding-top: 8px; border-bottom: none; text-align: left !important; }
.kt-table--game td { vertical-align: middle; }
.kt-td-score { font-weight: 700; color: var(--bv-gold); }
.kt-watching { font-size: 12px; margin-top: 8px; }
.kt-more { display: block; margin: 10px auto 0; background: none; border: none; color: var(--bv-link); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; padding: 4px 8px; }
.kt-more:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; border-radius: 6px; }
.kt-table--more { margin-top: 6px; }
.kt-acc { margin-top: 8px; border: 1px solid var(--bv-outline); border-radius: 10px; background: var(--bv-thumb); }
.kt-acc > summary { cursor: pointer; padding: 9px 12px; font-size: 14px; font-weight: 600; list-style: none; display: flex; justify-content: space-between; }
.kt-acc > summary::-webkit-details-marker { display: none; }
.kt-acc > summary::after { content: '▾'; color: var(--bv-muted); }
.kt-acc[open] > summary::after { content: '▴'; }
.kt-acc > summary:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; border-radius: 10px; }
.kt-acc-body { padding: 0 10px 10px; }
.kt-btn--icon { min-width: 30px; padding: 3px 0; font-size: 15px; line-height: 1; }
.kt-btn.active { background: var(--bv-selected); border-color: var(--bv-link); }
.kt-switches { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.kt-switch { position: relative; display: flex; align-items: center; gap: 12px; padding: 9px 12px; border-radius: 10px; background: var(--bv-thumb); border: 1px solid var(--bv-outline); cursor: pointer; }
.kt-switch--off { opacity: .55; cursor: default; }
.kt-switch-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.kt-switch-label { font-size: 14px; font-weight: 600; }
.kt-switch-help { font-size: 12px; color: var(--bv-muted); margin-top: 1px; }
.kt-switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit; }
.kt-toggle { flex: none; position: relative; width: 40px; height: 22px; border-radius: 999px; background: var(--bv-outline); transition: background .15s; }
.kt-toggle::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--bv-text); transition: transform .15s; }
.kt-switch input:checked + .kt-toggle { background: var(--bv-link); }
.kt-switch input:checked + .kt-toggle::after { transform: translateX(18px); background: var(--bv-page); }
.kt-switch input:focus-visible + .kt-toggle { outline: 2px solid var(--bv-link); outline-offset: 2px; }
.kt-choice { cursor: default; }
.kt-seg { display: inline-flex; flex: none; border: 1px solid var(--bv-control-border); border-radius: 9px; overflow: hidden; }
.kt-seg-btn { background: transparent; border: none; color: var(--bv-text); font-size: 13px; font-weight: 600; padding: 5px 10px; cursor: pointer; }
.kt-seg-btn.active { background: var(--bv-link); color: var(--bv-page); }
.kt-seg-btn:focus-visible { outline: 2px solid var(--bv-link); outline-offset: -2px; }
.kt-settings-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.kt-btn--wide { display: block; width: 100%; margin: 0 0 10px; padding: 8px; font-size: 14px; }

/* Tabs */
.kt-tabs { display: flex; border-bottom: 1px solid var(--bv-outline); }
.kt-tab {
  flex: 1;
  padding: 9px 0;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--bv-muted);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.kt-tab:hover { color: var(--bv-text); }
.kt-tab.active { color: var(--bv-link); border-bottom-color: var(--bv-link); }

/* Body */
#ktBody {
  padding: 12px 14px 14px;
  max-height: 380px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--bv-outline) transparent;
}

.kt-muted { color: var(--bv-muted); font-size: 13px; }
.kt-empty { padding: 18px 8px; text-align: center; color: var(--bv-muted); font-size: 13px; }
.kt-note {
  margin: 0 0 10px;
  padding: 7px 10px;
  border-radius: 9px;
  background: var(--bv-thumb);
  color: var(--bv-muted);
  font-size: 13px;
}
.kt-section-label {
  margin: 0 0 6px;
  color: var(--bv-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.kt-section-label--gap { margin-top: 14px; }

/* Live: score pills and status */
.kt-live-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
.kt-score-pills { display: flex; flex-wrap: wrap; gap: 6px; flex: 1; }
.kt-score-pill {
  display: flex;
  align-items: baseline;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--bv-thumb);
}
.kt-score-pill--lead { background: var(--bv-selected); }
.kt-score-pill-name { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--bv-muted); font-size: 13px; }
.kt-score-pill-score { font-size: 20px; font-weight: 700; line-height: 1; }
.kt-score-pill--lead .kt-score-pill-score { color: var(--bv-link); }
.kt-score-pill-wl { color: var(--bv-muted); font-size: 12px; }

.kt-badge {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 9px;
  border: 1px solid var(--bv-outline);
  color: var(--bv-muted);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.kt-badge--live { color: var(--bv-link); border-color: var(--bv-link); }
.kt-badge--done { color: var(--bv-text); background: var(--bv-selected); border-color: var(--bv-selected); }

/* Live: table */
.kt-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.kt-table th {
  padding: 5px 8px;
  border-bottom: 1px solid var(--bv-outline);
  color: var(--bv-muted);
  font-size: 12px;
  font-weight: 600;
  text-align: center;
}
.kt-table .kt-th-player { text-align: left; }
.kt-table td { padding: 7px 8px; text-align: center; border-bottom: 1px solid var(--bv-thumb); }
.kt-table tbody tr:hover { background: var(--bv-thumb); }
.kt-td-player { text-align: left !important; }
.kt-td-k { font-weight: 700; color: var(--bv-link); }
.kt-td-d { font-weight: 700; color: var(--bv-danger); }
.kt-td-a { font-weight: 700; color: var(--bv-gold); }
.kt-td-b { font-weight: 700; }
.kt-td-f { font-weight: 700; color: var(--bv-gold); }
.kt-kill--feat { background: var(--bv-selected); }
.kt-records { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 10px; color: var(--bv-muted); font-size: 12px; }
.kt-records strong { color: var(--bv-text); }
.kt-table--game { margin-bottom: 12px; }
.kt-td-kd { color: var(--bv-muted); font-size: 13px; }
.kt-td-acc { font-variant-numeric: tabular-nums; }
.kt-td-num { font-variant-numeric: tabular-nums; }

/* History: lists */
.kt-summary { margin-bottom: 12px; }
.kt-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.kt-filter { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.kt-pill { background: var(--bv-page); border: 1px solid var(--bv-outline); color: var(--bv-muted); border-radius: 999px; padding: 3px 11px; font: inherit; font-size: 13px; cursor: pointer; }
.kt-pill.active { background: var(--bv-selected); color: var(--bv-text); border-color: var(--bv-link); }
.kt-pill:focus-visible { outline: 2px solid var(--bv-link); outline-offset: 2px; }
.kt-tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 8px; }
.kt-tile { background: var(--bv-thumb); border: 1px solid var(--bv-outline); border-radius: 9px; padding: 8px 4px; text-align: center; }
.kt-tile-num { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.kt-tile-label { font-size: 12px; color: var(--bv-muted); }
.kt-form { display: flex; gap: 4px; margin-bottom: 8px; }
.kt-form span { width: 24px; height: 24px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; }
.kt-form-w { background: var(--bv-selected); color: var(--bv-link); border: 1px solid var(--bv-link); }
.kt-form-l { background: var(--bv-thumb); color: var(--bv-muted); border: 1px solid var(--bv-outline); }
.kt-chip { padding: 3px 9px; border-radius: 9px; background: var(--bv-thumb); font-size: 13px; }
.kt-chip strong { margin-left: 3px; }

.kt-list { display: flex; flex-direction: column; gap: 6px; }
.kt-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: var(--bv-thumb);
  color: var(--bv-text);
  text-align: left;
  cursor: pointer;
}
.kt-row:hover { background: var(--bv-selected); }
.kt-row-top, .kt-row-bottom { grid-column: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.kt-row-label { font-weight: 600; }
.kt-chevron { grid-column: 2; grid-row: 1 / 3; align-self: center; color: var(--bv-muted); font-size: 18px; }

.kt-status { font-size: 13px; font-weight: 600; }
.kt-status--win { color: var(--bv-gold); }
.kt-status--live { color: var(--bv-link); }
.kt-status--quiet { color: var(--bv-muted); font-weight: 400; font-style: italic; }
.kt-team { font-weight: 700; }

.kt-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--bv-outline);
}

/* History: detail */
.kt-breadcrumb {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--bv-outline);
  color: var(--bv-muted);
  font-size: 13px;
}
.kt-back { padding: 0; border: 0; background: none; color: var(--bv-link); font-weight: 600; cursor: pointer; }
.kt-back:hover { text-decoration: underline; }
.kt-sep { color: var(--bv-outline); }
.kt-banner { margin-bottom: 10px; padding: 8px 10px; border-radius: 9px; background: var(--bv-thumb); font-weight: 600; }

.kt-kills { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
.kt-kill {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--bv-thumb);
  font-size: 13px;
  line-height: 1.4;
}
.kt-kill-actor { color: var(--bv-link); }
.kt-kill-victim { color: var(--bv-danger); }
.kt-kill-assist { color: var(--bv-gold); font-size: 12px; }
.kt-kill-cause { color: var(--bv-muted); font-size: 12px; }
.kt-kill-cause::before { content: "· "; }
.kt-kill--death { color: var(--bv-muted); }

/* Kill feed */
#bonkKillFeed {
  position: fixed;
  top: 60px;
  right: 16px;
  width: 300px;
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  pointer-events: none;
}
.kt-feed-row {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 300px;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--bv-card);
  border-left: 3px solid var(--bv-outline);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.4);
  animation: ktFeedIn 0.18s ease forwards;
  transition: opacity 0.35s ease, transform 0.35s ease;
}
.kt-feed-row--kill { border-left-color: var(--bv-link); }
.kt-feed-row--death { border-left-color: var(--bv-control-border); color: var(--bv-muted); }
.kt-feed-row--assist { border-left-color: var(--bv-gold); color: var(--bv-gold); margin-top: -2px; }
.kt-feed-row--assist .kt-feed-text { white-space: normal; }
.kt-feed-row--block { border-left-color: var(--bv-text); }
.kt-feed-row--feat { border-left-color: var(--bv-gold); background: var(--bv-selected); }
.kt-feed-row--feat .kt-feed-text { white-space: normal; }
.kt-feed-row--milestone { border-left-color: var(--bv-link); background: var(--bv-selected); }
.kt-feed-row--milestone .kt-feed-text { white-space: normal; }
.kt-feed-row.kt-feed-out { opacity: 0; transform: translateX(12px); }
@keyframes ktFeedIn {
  from { opacity: 0; transform: translateX(12px); }
  to { opacity: 1; transform: translateX(0); }
}
.kt-feed-text { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (prefers-reduced-motion: reduce) {
  .kt-feed-row { animation: none; transition: none; }
}
`;

  // ── Main UI attachment ────────────────────────────────────────────────────
  function attachKillTrackerUI() {
    if (window.top !== window) return;
    if (document.getElementById('bonkKillTrackerPanel')) return;

    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const panel = document.createElement('div');
    panel.id = 'bonkKillTrackerPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Bonkverse Kill Tracker');
    panel.innerHTML = `
      <div id="ktHeader">
        <span class="kt-title">Bonkverse<span class="kt-hint" id="ktHint">Tab to open or close</span></span>
        <div class="kt-header-btns">
          <button type="button" class="kt-btn kt-btn--icon" id="ktSettingsBtn" aria-label="Settings" title="Settings">⚙</button>
          <button type="button" class="kt-btn kt-btn--icon" id="ktMin" aria-label="Minimize" title="Minimize">–</button>
          <button type="button" class="kt-btn kt-btn--icon" id="ktClose" aria-label="Close" title="Close">✕</button>
        </div>
      </div>
      <div class="kt-tabs" role="tablist">
        <button type="button" class="kt-tab active" role="tab" data-tab="live">Game</button>
        <button type="button" class="kt-tab" role="tab" data-tab="history">History</button>
        <button type="button" class="kt-tab" role="tab" data-tab="stats">Stats</button>
      </div>
      <div id="ktBody">
        <div id="ktLiveContent"></div>
        <div id="ktHistoryContent" hidden></div>
        <div id="ktStatsContent" hidden></div>
        <div id="ktSettingsContent" hidden></div>
      </div>
    `;

    const feed = document.createElement('div');
    feed.id = 'bonkKillFeed';
    feed.setAttribute('aria-live', 'polite');
    document.body.appendChild(panel);
    document.body.appendChild(feed);

    // Tabs (and the ⚙ settings view, which takes the tabs' place)
    let activeTab = 'live';
    function showView(view) {
      activeTab = view;
      const settingsOpen = view === 'settings';
      panel.querySelector('.kt-tabs').style.display = settingsOpen ? 'none' : '';
      panel.querySelectorAll('.kt-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === view));
      document.getElementById('ktSettingsBtn').classList.toggle('active', settingsOpen);
      document.getElementById('ktSettingsBtn').setAttribute('aria-pressed', String(settingsOpen));
      for (const [id, v] of [['ktLiveContent', 'live'], ['ktHistoryContent', 'history'], ['ktStatsContent', 'stats'], ['ktSettingsContent', 'settings']]) {
        document.getElementById(id).hidden = view !== v;
      }
      renderActive();
    }
    function renderActive() {
      if (activeTab === 'live') renderLiveTab();
      else if (activeTab === 'stats') renderStatsTab();
      else if (activeTab === 'settings') renderSettings();
      else renderHistoryTab();
    }
    panel.querySelectorAll('.kt-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        if (tab.dataset.tab === 'history') historyView = null;
        showView(tab.dataset.tab);
      });
    });
    let lastTab = 'live';
    closeSettings = () => showView(lastTab);
    document.getElementById('ktSettingsBtn').addEventListener('click', () => {
      if (activeTab === 'settings') showView(lastTab);
      else { lastTab = activeTab; showView('settings'); }
    });

    // Open / close from anywhere (Tab key, the top-bar button).
    function setOpen(open) {
      panel.style.display = open ? 'block' : 'none';
      if (open) renderActive();
    }
    const isOpen = () => panel.style.display === 'block';
    document.getElementById('ktClose').addEventListener('click', () => setOpen(false));
    window.BonkverseKillTrackerUI.toggle = () => setOpen(!isOpen());
    window.BonkverseKillTrackerUI.open = (view) => { setOpen(true); if (view) showView(view); };
    window.BonkverseKillTrackerUI.isOpen = isOpen;

    // Settings changes: hint text, re-render the open view.
    window.bonkverse?.settings?.onChange((key) => {
      if (key === 'tabKey') document.getElementById('ktHint').hidden = !setting('tabKey');
      if (isOpen()) renderActive();
    });
    document.getElementById('ktHint').hidden = !setting('tabKey');
    document.getElementById('ktMin').addEventListener('click', () => {
      const body = document.getElementById('ktBody');
      const tabs = panel.querySelector('.kt-tabs');
      const btn = document.getElementById('ktMin');
      const show = body.style.display === 'none';
      body.style.display = show ? '' : 'none';
      tabs.style.display = show && activeTab !== 'settings' ? '' : 'none';
      btn.textContent = show ? '–' : '+';
      btn.setAttribute('aria-label', show ? 'Minimize' : 'Expand');
    });

    // Drag
    let dragging = false, ox = 0, oy = 0;
    document.getElementById('ktHeader').addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      panel.style.transform = 'none';
      panel.style.left = panel.getBoundingClientRect().left + 'px';
      ox = e.clientX - panel.offsetLeft;
      oy = e.clientY - panel.offsetTop;
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.top = (e.clientY - oy) + 'px';
    });
    document.addEventListener('mouseup', () => { dragging = false; });

    // Tab toggles the panel (not while typing, and not with Shift/Ctrl/Alt,
    // so the browser's own Tab shortcuts still work).
    function handleK(e) {
      if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      if (!setting('tabKey')) return;
      const active = e.target.ownerDocument.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
      e.preventDefault(); e.stopPropagation();
      setOpen(!isOpen());
    }
    document.addEventListener('keydown', handleK, true);
    (function attachIframeListener() {
      const iframe = document.getElementById('maingameframe');
      if (!iframe) { setTimeout(attachIframeListener, 500); return; }
      const tryAttach = () => { try { iframe.contentDocument.addEventListener('keydown', handleK, true); } catch (_) {} };
      iframe.addEventListener('load', tryAttach);
      tryAttach();
    })();

    // Save finished games (events come from the game frame over the bridge).
    const bv = window.bonkverse;
    if (bv) {
      for (const ev of ['matchEnd', 'gameSessionEnd', 'gameStart']) {
        bv.on(ev, () => setTimeout(() => {
          saveFinished().then(() => { if (activeTab === 'history') renderHistoryTab(); else if (activeTab === 'stats') renderStatsTab(); });
        }, 0));
      }
      // The match summary pops up when a match ends (after bonk's winner
      // moment), and closes when the next game starts.
      bv.on('matchEnd', () => setTimeout(() => {
        if (!setting('matchSummary')) return; // off by default; History always has it
        const kt = getTracker();
        const g = kt?._currentGame;
        if (!g || !window.BonkverseMatchSummary || !History) return;
        window.BonkverseMatchSummary.open(History.snapshotGame(g, kt, false), { lobby: kt.lobbyStats?.() || [] });
      }, 1500));
      bv.on('gameStart', () => window.BonkverseMatchSummary?.close());
      // Someone joined, left or switched team: update the Game tab now.
      bv.on('lobbyPlayers', () => { if (panel.style.display === 'block' && activeTab === 'live') setTimeout(renderLiveTab, 50); });
    }
    loadSaved().then(() => { if (activeTab === 'history') renderHistoryTab(); else if (activeTab === 'stats') renderStatsTab(); });

    // Polling
    setInterval(() => { if (panel.style.display === 'block' && activeTab === 'live') renderLiveTab(); }, 500);
    setInterval(() => { if (panel.style.display === 'block' && activeTab === 'history') renderHistoryTab(); }, 1000);
    setInterval(() => {
      const kt = getTracker();
      if (!kt?.pendingFeedEvents) return;
      while (kt.pendingFeedEvents.length > 0) showFeedEntry(kt.pendingFeedEvents.shift());
    }, 50);

    renderLiveTab();
  }

  window.BonkverseKillTrackerUI = { attach: attachKillTrackerUI };
  Object.assign(window.BonkverseKillTrackerUI, { toggle() {}, open() {}, isOpen: () => false }); // replaced on attach
})();
