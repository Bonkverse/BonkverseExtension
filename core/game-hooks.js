/**
 * Bonkverse — game-hooks.js
 *
 * Hooks into bonk.io's obfuscated game source using the same pattern as
 * Game Mode Maker (MIT © SneezingCactus). Instead of matching specific
 * obfuscated token strings (which break on every game update), we find
 * the classes we care about via semantic regexes, expose them as named
 * window globals, then wrap them with Proxy constructors so we can
 * intercept instantiation and patch prototype methods.
 *
 * Which hooks are required: an entry with required: true must be found, or
 * the injector goes into safe mode and leaves bonk's source untouched.
 * Missing optional hooks only turn off the features that use them.
 *
 * Classes we hook:
 *   PhysicsClass       — step function, disc deaths, scores, round counters
 *   NewBonkLobby       — player list, game settings, round/match end signals
 *   NetworkEngine      — host detection, room join/create
 *   GenericGameSessionHandler — round start (go / goInProgress)
 */

(function () {
  if (!window.bonkverse) return;

  // ─── Semantic regexes to find obfuscated class names ─────────────────────
  // Each entry: { name, regex, isConstructor }
  //   name          → becomes window[name] and window[name + 'OLD']
  //   regex         → match[1] is the obfuscated identifier in the source
  //   isConstructor → true = wrap with Proxy construct trap
  //                   false = wrap with a plain function forwarder
  //   required      → true = safe mode if this one isn't found (RFC-0007 5.2)
  //
  // These are adapted from GMM's injector.js (MIT © SneezingCactus) and
  // extended with Bonkverse-specific needs.

  const FUNC_HOOKS = [
    // PhysicsClass — the step engine. Carries disc state, scores, deaths.
    {
      name: 'PhysicsClass',
      regex: '[\\{\\};\\n]([A-Za-z$_])\\[.{0,100}\\]={discs:',
      isConstructor: true,
      required: true,
    },
    // NewBonkLobby — lobby state, player list, round/win-limit settings.
    {
      name: 'NewBonkLobby',
      regex: 'function (..)\\(.{15}\\).{0,20000}newbonklobby',
      isConstructor: true,
    },
    // NetworkEngine — lets us know host ID and our own player ID.
    {
      name: 'NetworkEngine',
      regex: 'function ([^\\)]*)\\([^\\)]{11}\\).{0,8000}reconnection:false',
      isConstructor: true,
    },
    // GenericGameSessionHandler — fires on round start (go / goInProgress).
    {
      name: 'GenericGameSessionHandler',
      regex: 'new (..)\\(null\\)',
      isConstructor: true,
    },
  ];

  // ─── Source replacements ──────────────────────────────────────────────────
  // These are surgical regex replacements inside the raw game source.
  // We keep these minimal — only what we need to read state we can't get
  // from prototype hooks alone.

  const SOURCE_REPLACEMENTS = [
    // Expose the step counter (game length) globally so we can read it
    // from our prototype hook without needing to find it in the closure.
    {
      regex: '(< 100[^0-9].{0,100}\\+ 1.{0,1500}}([^+]+?)\\+\\+;)',
      to: '$1window.__bvAccessors.gameLength = $2;',
      description: 'gameLength exposure',
    },
  ];

  // ─── Injection point ─────────────────────────────────────────────────────
  // After we've built all the hook code, we inject it just before the last
  // closing braces of the script (same approach as GMM).
  const INJECT_REGEX = '([\\}]+?([\\)]+)?;?)(function .{5,8}\\(\\)\\{retur|$)';

  // ─────────────────────────────────────────────────────────────────────────

  // --- Logging utility ---
  // All Bonkverse logs go through bvLog so they're easy to filter in DevTools
  // with the query "[BV]". Each category has its own color + symbol.
  //
  //  Category  Symbol  Color
  //  --------  ------  -----
  //  GAME      🎮      teal
  //  ROUND     🔔      blue
  //  KILL      ⚔️      red
  //  SCORE     📊      green
  //  SETTINGS  ⚙️      orange
  //  MATCH     🏆      gold
  //  DEBUG     🔍      grey

  const BV_STYLES = {
    GAME:     'color:#00e6c3;font-weight:bold',
    ROUND:    'color:#4db8ff;font-weight:bold',
    KILL:     'color:#ff6b6b;font-weight:bold',
    SCORE:    'color:#69db7c;font-weight:bold',
    SETTINGS: 'color:#ffa94d;font-weight:bold',
    MATCH:    'color:#ffd700;font-weight:bold',
    DEBUG:    'color:#868e96;font-weight:bold',
  };

  const BV_ICONS = {
    GAME: '🎮', ROUND: '🔔', KILL: '⚔️ ', SCORE: '📊',
    SETTINGS: '⚙️ ', MATCH: '🏆', DEBUG: '🔍',
  };

  function bvLog(category, label, data) {
    const style = BV_STYLES[category] || BV_STYLES.DEBUG;
    const icon  = BV_ICONS[category]  || '▸';
    if (data !== undefined) {
      console.log(`%c[BV] ${icon} ${label}`, style, data);
    } else {
      console.log(`%c[BV] ${icon} ${label}`, style);
    }
  }

  function bvGroup(category, label, fn) {
    const style = BV_STYLES[category] || BV_STYLES.DEBUG;
    const icon  = BV_ICONS[category]  || '▸';
    console.groupCollapsed(`%c[BV] ${icon} ${label}`, style);
    try { fn(); } finally { console.groupEnd(); }
  }

  // ─── Shared injector list ────────────────────────────────────────────────
  // window.bonkCodeInjectors is the list every bonk.io mod pushes its source
  // patchers onto. Some userscripts create it with `= []`; if one of them runs
  // after us and replaces the array, our patcher would be lost. Make the
  // property keep our entries when it's reassigned.
  function ensureInjectorArray() {
    const desc = Object.getOwnPropertyDescriptor(window, 'bonkCodeInjectors');
    if (desc && desc.get && desc.get.__bonkverse) return window.bonkCodeInjectors;

    let list = Array.isArray(window.bonkCodeInjectors) ? window.bonkCodeInjectors : [];
    const get = function () {
      return list;
    };
    get.__bonkverse = true;
    try {
      Object.defineProperty(window, 'bonkCodeInjectors', {
        configurable: true,
        enumerable: true,
        get,
        set(value) {
          if (!Array.isArray(value)) return;
          for (const fn of list) if (!value.includes(fn)) value.push(fn);
          list = value;
        },
      });
    } catch (_) {
      // Someone made it non-configurable; fall back to a plain array.
      if (!Array.isArray(window.bonkCodeInjectors)) window.bonkCodeInjectors = list;
      return window.bonkCodeInjectors;
    }
    return list;
  }

  window.bonkverse.registerGameHooks = function registerGameHooks() {
    const bonkverse = window.bonkverse;
    const detector = bonkverse.gameDetector;
    const stepsApi = bonkverse.confirmedSteps;
    if (!detector || !stepsApi) {
      console.error('[Bonkverse] game-detector.js or confirmed-steps.js did not load; hooks not registered.');
      return;
    }

    // Initialise the shared accessor bag (equivalent to gmReplaceAccessors).
    window.__bvAccessors = {};

    // confirmedStep carries live game state; it stays inside the game frame.
    bonkverse._unclonable?.add('confirmedStep');

    const gameDetector = detector.createGameDetector();
    const confirmed = stepsApi.createConfirmedSteps({
      onStep: (c) => tracker.onConfirmedStep(c),
      onLate: (info) => tracker.noteLateCorrection(info),
    });
    bonkverse.confirmed = confirmed;
    // ── Kill / event tracker ──────────────────────────────────────────────
    // Same public shape the Kill Tracker UI already reads (kills, deaths,
    // getRows, session.games[].rounds[].kills), now fed only by confirmed
    // steps through core/game-detector.js (RFC-0007 5.3). Adds assists.
    const tracker = {
      kills: {},
      deaths: {},
      assists: {},
      teamKills: {},
      scores: [],          // indexed by score slot (player id in FFA, team id in teams)
      roundNumber: 0,
      matchOver: false,
      joinedMidGame: false,
      lateCorrections: 0,
      events: [],
      pendingFeedEvents: [],

      session: { games: [] },
      _currentGame: null,
      _currentRound: null,
      _players: null,       // bonk's player array from go()/goInProgress()
      _lastKnownPlayers: null,
      _liveGameSettings: null,
      _isTeamMode: null,
      _lastKnownWl: null,

      getName(id) {
        if (id == null) return '?';
        const own = this._players?.[id];
        if (own?.userName) return own.userName;
        const p = window.top.playerids?.[id];
        if (p?.userName) return p.userName;
        const d = window.top.delplayerids?.[id];
        if (d?.userName) return d.userName;
        return 'Disc#' + id;
      },

      // bonk.io team scheme: 0=Spec, 1=FFA, 2=Red, 3=Blue, 4=Green, 5=Yellow.
      TEAM_NAMES: { 2: 'Red', 3: 'Blue', 4: 'Green', 5: 'Yellow' },

      isTeamMode() {
        if (this._isTeamMode != null) return this._isTeamMode;
        return !!this._liveGameSettings?.tea;
      },

      getTeamName(teamId) {
        return this.TEAM_NAMES[teamId] || ('Team ' + teamId);
      },

      // Score-array name: team colour in team mode, player name in FFA.
      getScoreName(idx) {
        return this.isTeamMode() ? this.getTeamName(idx) : this.getName(idx);
      },

      getTeamPlayers(teamId) {
        const players = this._lastKnownPlayers || this._players || [];
        const result = [];
        for (let i = 0; i < players.length; i++) {
          if (players[i]?.team === teamId) result.push({ slot: i, name: this.getName(i) });
        }
        return result;
      },

      getRows() {
        const ids = new Set([...Object.keys(this.kills), ...Object.keys(this.deaths), ...Object.keys(this.assists)]);
        return [...ids]
          .map((id) => ({
            id: Number(id),
            player: this.getName(Number(id)),
            kills: this.kills[id] || 0,
            deaths: this.deaths[id] || 0,
            assists: this.assists[id] || 0,
          }))
          .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists || a.player.localeCompare(b.player));
      },

      reset() {
        this.kills = {};
        this.deaths = {};
        this.assists = {};
        this.teamKills = {};
        this.scores = [];
        this.roundNumber = 0;
        this.matchOver = false;
        this.joinedMidGame = false;
        this.lateCorrections = 0;
        this.events = [];
        this.pendingFeedEvents = [];
        this._currentRound = null;
        this._lastKnownPlayers = null;
        this._liveGameSettings = null;
        this._isTeamMode = null;
        this._lastKnownWl = null;
        bonkverse.emit('killTrackerReset', {});
      },

      // A new game session (go / goInProgress). Closes the previous game.
      startNewGame({ players, settings, joinedMidGame } = {}) {
        if (this._currentGame && this._currentGame.winnerId === null) this._currentGame.abandoned = true;
        this.reset();
        this._players = players || null;
        this.joinedMidGame = !!joinedMidGame;
        if (settings) {
          this._liveGameSettings = settings;
          this._isTeamMode = !!settings.tea;
          this._lastKnownWl = settings.wl ?? null;
        }
        const ge = {
          gameNumber: this.session.games.length + 1,
          winnerId: null, winnerName: null,
          finalScores: {}, abandoned: false, rounds: [],
          joinedMidGame: !!joinedMidGame,
          mode: detector.classifyMode(settings),
        };
        this.session.games.push(ge);
        this._currentGame = ge;
      },

      // Called for every confirmed step (core/confirmed-steps.js).
      onConfirmedStep(c) {
        const state = c.state;
        if (c.settings && typeof c.settings === 'object') {
          this._liveGameSettings = c.settings;
          this._isTeamMode = !!c.settings.tea;
          if (c.settings.wl != null) this._lastKnownWl = c.settings.wl;
        }
        if (state?.scores) this.scores = state.scores.slice();
        if (state?.players) this._lastKnownPlayers = state.players;

        bonkverse.emit('confirmedStep', { step: c.step, inputs: c.inputs, state, settings: c.settings });
        for (const ev of gameDetector.step(c)) this.applyEvent(ev);
      },

      applyEvent(ev) {
        switch (ev.type) {
          case 'roundStart': return this._roundStart(ev);
          case 'kill':
          case 'death': return this.recordDeath(ev);
          case 'roundEnd': return this._roundEnd(ev);
          case 'matchEnd': return this._matchEnd(ev);
        }
      },

      _roundStart(ev) {
        this.roundNumber++;
        this.matchOver = false;
        const re = {
          roundNumber: this.roundNumber, rc: ev.round, startStep: ev.step,
          winnerId: null, winnerName: null, kills: [],
          mode: ev.mode, lateCorrection: false,
        };
        if (this._currentGame) this._currentGame.rounds.push(re);
        this._currentRound = re;
        bonkverse.emit('roundStart', { round: this.roundNumber, step: ev.step, scores: this.scores.slice(), mode: ev.mode });
        bvLog('ROUND', `ROUND ${this.roundNumber} START (step ${ev.step}, mode ${ev.mode?.mode}${ev.mode?.builtIn ? '' : ', not counted: ' + ev.mode?.reason})`);
      },

      _roundEnd(ev) {
        const r = this._currentRound;
        const winnerName = ev.winner != null ? this.getScoreName(ev.winner) : null;
        if (r) {
          r.winnerId = ev.winner;
          r.winnerName = winnerName;
          r.endStep = ev.step;
          r.isTeamMode = ev.teams;
          if (ev.teams && ev.winner != null) r.winnerTeamPlayers = this.getTeamPlayers(ev.winner);
        }
        bonkverse.emit('roundEnd', { round: this.roundNumber, step: ev.step, winnerId: ev.winner, winnerName, scores: ev.scores });
        bvLog('ROUND', `ROUND ${this.roundNumber} END — ${winnerName ?? 'draw'}`);
      },

      _matchEnd(ev) {
        this.matchOver = true;
        const winnerName = this.getScoreName(ev.winner);
        const g = this._currentGame;
        if (g) {
          g.winnerId = ev.winner;
          g.winnerName = winnerName;
          g.isTeamMode = ev.teams;
          if (ev.teams) g.winnerTeamPlayers = this.getTeamPlayers(ev.winner);
          g.abandoned = false;
          const snap = {};
          (ev.scores || []).forEach((v, i) => { if (v != null) snap[i] = v; });
          g.finalScores = snap;
        }
        bonkverse.emit('matchEnd', { winnerId: ev.winner, winnerName, scores: ev.scores, gameNumber: g?.gameNumber ?? 0 });
        bvLog('MATCH', `MATCH END — ${winnerName}`);
      },

      noteLateCorrection(info) {
        this.lateCorrections++;
        if (this._currentRound) this._currentRound.lateCorrection = true;
        bonkverse.emit('lateCorrection', info);
        bvLog('DEBUG', `Late input re-simulated confirmed step ${info.step}; this round's stream may differ from other players'.`);
      },

      recordDeath(ev) {
        const { victim, killer, assisters = [], cause, deathType, via, step } = ev;
        const victimName = this.getName(victim);
        const killerName = killer != null ? this.getName(killer) : null;
        const assisterNames = assisters.map((a) => this.getName(a));

        this.deaths[victim] = (this.deaths[victim] || 0) + 1;
        if (killer != null) {
          this.kills[killer] = (this.kills[killer] || 0) + 1;
          for (const a of assisters) this.assists[a] = (this.assists[a] || 0) + 1;
          if (this.isTeamMode()) {
            const killerTeam = (this._lastKnownPlayers || this._players)?.[killer]?.team;
            if (killerTeam != null) this.teamKills[killerTeam] = (this.teamKills[killerTeam] || 0) + 1;
          }
        }

        const eventData = { step, victim, victimName, killer, killerName, assisters, assisterNames, via, deathType, cause };
        this.events.push(eventData);
        if (this._currentRound) {
          this._currentRound.kills.push({ step, killer, killerName, victim, victimName, assisters, assisterNames, via, cause });
        }

        const assistText = assisterNames.length ? ` (assist ${assisterNames.join(', ')})` : '';
        let icon, msg, color;
        if (killerName != null) {
          icon = '⚔️'; msg = `${killerName} killed ${victimName}${assistText}`; color = '#ff6b6b';
          bvLog('KILL', `${msg} — ${cause}, ${via}  [slot ${killer} → ${victim}]`);
          bonkverse.emit('kill', eventData);
        } else {
          icon = '💀'; msg = `${victimName} died`; color = '#868e96';
          bvLog('KILL', `${victimName} died (${cause})  [slot ${victim}]`);
          bonkverse.emit('death', eventData);
        }
        this.pendingFeedEvents.push({ icon, msg, color });
        bonkverse.emit('killFeedEvent', { icon, msg, color, raw: eventData });
      },
    };

    window.top.bonkKillTracker = tracker;

    // ── Register the code injector ────────────────────────────────────────
    // core/run-injectors.js (or another mod's injector) passes alpha2s.js
    // through every function in window.bonkCodeInjectors before running it.
    ensureInjectorArray().push(function bonkverseInjector(src) {
      try {
        return _injectBonkSource(src);
      } catch (err) {
        console.error('[Bonkverse] Source injection failed — game will run without hooks.', err);
        _reportStatus({ status: 'safe', found: [], missing: [], reason: 'error: ' + (err && err.message) });
        return src;
      }
    });

    console.log('[Bonkverse] Game hook injector registered.');

    // ── The actual source patcher ─────────────────────────────────────────
    // Safe mode (RFC-0007 5.2): if a REQUIRED hook can't be found, or the
    // patched source doesn't parse, return bonk's source untouched. The game
    // then runs normally and only Bonkverse's tracking is off.
    function _injectBonkSource(src) {
      if (src.includes('__BONKVERSE_HOOKED__')) {
        console.log('[Bonkverse] Already patched, skipping.');
        return src;
      }

      const found = [];
      const missing = [];
      for (const entry of FUNC_HOOKS) {
        const match = src.match(entry.regex);
        if (match) found.push({ ...entry, obfName: match[1] });
        else missing.push(entry.name);
      }

      const missingRequired = FUNC_HOOKS.filter((e) => e.required && missing.includes(e.name)).map((e) => e.name);
      if (missingRequired.length) {
        return _safeMode(src, found, missing, 'required hook not found: ' + missingRequired.join(', '));
      }
      if (!new RegExp(INJECT_REGEX).test(src)) {
        return _safeMode(src, found, missing, 'injection point not found');
      }

      let hookCode = '/*__BONKVERSE_HOOKED__*/\n';

      // 1. Expose each class and wrap it so our patches see every instance.
      for (const entry of found) {
        const obfName = entry.obfName;
        if (entry.isConstructor) {
          hookCode += `
window.${entry.name} = ${obfName};
window.${entry.name}OLD = ${obfName};
${obfName} = new Proxy(${obfName}, {
  construct(target, args) {
    return new window.${entry.name}(...args);
  }
});\n`;
        } else {
          hookCode += `
window.${entry.name} = ${obfName};
window.${entry.name}OLD = ${obfName};
${obfName} = function() { return window.${entry.name}(...arguments); };\n`;
        }
      }

      // 2. Add the post-hook bootstrap call.
      hookCode += `
if (window.__bonkversePostHook) {
  window.__bonkversePostHook();
} else {
  window.__bonkversePostHookPending = true;
}\n`;

      // 3. Inject hook code into the source.
      let newSrc = src.replace(new RegExp(INJECT_REGEX), hookCode + '\n$1$3');

      // 4. Apply source-level replacements (all optional).
      for (const rep of SOURCE_REPLACEMENTS) {
        if (!src.match(rep.regex)) {
          missing.push(rep.description);
          console.warn(`[Bonkverse] Source replacement regex failed: ${rep.description}`);
          continue;
        }
        newSrc = newSrc.replace(new RegExp(rep.regex), ' /*BV:' + rep.description + '*/ ' + rep.to);
      }

      // 5. Make sure the result still parses. new Function only compiles it;
      //    nothing runs. If the page forbids eval, skip the check.
      try {
        new Function(newSrc);
      } catch (err) {
        if (err instanceof SyntaxError) {
          return _safeMode(src, found, missing, 'patched source does not parse: ' + err.message);
        }
      }

      _reportStatus({
        status: missing.length ? 'partial' : 'ok',
        found: found.map((f) => f.name),
        missing,
        reason: missing.length ? 'optional hooks missing: ' + missing.join(', ') : '',
      });
      console.log('[Bonkverse] Hooks resolved:', found.map((f) => `${f.name}=${f.obfName}`));
      return newSrc;
    }

    function _safeMode(src, found, missing, reason) {
      console.warn(`[Bonkverse] Safe mode — ${reason}. bonk.io runs unmodified; tracking is off until the extension is updated.`);
      _reportStatus({ status: 'safe', found: found.map((f) => f.name), missing, reason });
      return src;
    }

    function _reportStatus(status) {
      bonkverse.hooks = status;
      bonkverse.emit('hooksStatus', status);
    }

    // ── Post-hook: runs after the game classes are exposed as globals ─────
    // This is the safe place to patch prototypes, because the Proxy wrappers
    // mean our code runs on every construction, before any game logic.

    function _postHook() {
      console.log('[Bonkverse] Post-hook initialising class patches...');

      _patchPhysicsClass();
      _patchNewBonkLobby();
      _patchNetworkEngine();
      _patchGenericGameSessionHandler();
    }

    window.__bonkversePostHook = function () {
      try {
        _postHook();
      } catch (err) {
        console.error('[Bonkverse] Post-hook error', err);
      }
    };

    // If the game source already ran before our post-hook was registered
    // (shouldn't happen normally but just in case):
    if (window.__bonkversePostHookPending) {
      window.__bonkversePostHook();
    }

    // ── Contact side channel ──────────────────────────────────────────────
    // A disc that dies isn't copied into the next state, so its last hitter
    // is lost by the time we see the death. Physics.contactListener.
    // BeginContact runs during each step; we note this step's hits there and
    // attach them to the step's output (they are re-noted on re-simulation).
    // We only keep contacts bonk left enabled: bonk disables teammate bumps in
    // team games, bumps when player collisions are off, and arrows hitting
    // their own shooter or a teammate.
    let sideChannel = { bumps: [], arrowHits: [] };
    let _patchedListener = null;

    function _patchContactListener() {
      const cl = window.PhysicsClass && PhysicsClass.contactListener;
      if (!cl || cl === _patchedListener) return;
      const _beginOLD = cl.BeginContact;

      cl.BeginContact = function (contact) {
        const result = _beginOLD.apply(this, arguments);
        try {
          if (typeof contact.IsEnabled === 'function' && !contact.IsEnabled()) return result;
          const a = contact.GetFixtureA().GetBody().GetUserData();
          const b = contact.GetFixtureB().GetBody().GetUserData();
          if (!a || !b) return result;
          if (a.type === 'disc' && b.type === 'disc') {
            sideChannel.bumps.push([a.arrayID, b.arrayID]);
          } else if (a.type === 'arrow' && b.type === 'disc') {
            sideChannel.arrowHits.push({ shooter: a.discID, victim: b.arrayID });
          } else if (b.type === 'arrow' && a.type === 'disc') {
            sideChannel.arrowHits.push({ shooter: b.discID, victim: a.arrayID });
          }
        } catch (_) {}
        return result;
      };

      _patchedListener = cl;
      console.log('[Bonkverse] contactListener.BeginContact patched.');
    }

    // ── PhysicsClass patches ──────────────────────────────────────────────
    // Physics.prototype.step(state, inputs, adminInputs, stepLength,
    // gameSettings, passes, isTutorial, quickMaps). bonk calls it for every
    // step, again for every re-simulated step, and for its own replay
    // playback. confirmed-steps.js sorts that out.
    function _patchPhysicsClass() {
      if (!window.PhysicsClass) return;

      const _stepOLD = PhysicsClass.prototype.step;
      if (!_stepOLD) {
        console.warn('[Bonkverse] PhysicsClass.prototype.step not found.');
        return;
      }

      PhysicsClass.prototype.step = function (oldState, inputs, adminInputs, _len, gameSettings) {
        sideChannel = { bumps: [], arrowHits: [] };
        _patchContactListener();
        const newState = _stepOLD.apply(this, arguments);
        // contactListener is created lazily inside the first step call.
        _patchContactListener();
        try {
          if (newState && confirmed.active) {
            confirmed.computed(oldState, inputs, adminInputs, gameSettings, newState, sideChannel);
          }
        } catch (err) {
          // Never let our code crash the game.
          console.error('[Bonkverse] Error in step hook', err);
        }
        return newState;
      };

      console.log('[Bonkverse] PhysicsClass.prototype.step patched.');
    }

    // ── NewBonkLobby patches ──────────────────────────────────────────────
    // Only exposes the lobby. Match end now comes from confirmed steps
    // (game-detector.js), so the old updateGameSettings workaround is gone.
    function _patchNewBonkLobby() {
      if (!window.NewBonkLobby) return;
      const _LobbyOLD = window.NewBonkLobby;

      window.NewBonkLobby = function (...args) {
        const lobby = new _LobbyOLD(...args);
        window.__bvLobby = lobby;
        const _updateOLD = lobby.updateGameSettings?.bind(lobby);
        if (_updateOLD) {
          lobby.updateGameSettings = function (...uArgs) {
            const result = _updateOLD(...uArgs);
            try { bonkverse.emit('lobbySettingsUpdate', {}); } catch (_) {}
            return result;
          };
        }
        return lobby;
      };

      Object.assign(window.NewBonkLobby, _LobbyOLD);
      console.log('[Bonkverse] NewBonkLobby patched.');
    }
    // ── NetworkEngine patches ─────────────────────────────────────────────
    function _patchNetworkEngine() {
      if (!window.NetworkEngine) return;

      const _NEOld = window.NetworkEngine;

      window.NetworkEngine = function (...args) {
        const engine = new _NEOld(...args);
        window.__bvNetworkEngine = engine;

        bonkverse.emit('networkEngineCreated', { engine });
        return engine;
      };

      Object.assign(window.NetworkEngine, _NEOld);
      console.log('[Bonkverse] NetworkEngine patched.');
    }

    // ── GenericGameSessionHandler patches ─────────────────────────────────
    // In bonk's source this is the in-game session handler (LobbyHandler in
    // the deobfuscated build). It holds the step history and inputs.
    //   go(state, step, remainingTime, localId, gameSettings, players, admin)
    //   goInProgress(state, step, currentStep, inputs, admin, remainingTime,
    //                localId, gameSettings, players)
    //   destroy()
    // `new X(null)` (no room) is the main-menu tutorial; we don't track it.
    function _patchGenericGameSessionHandler() {
      if (!window.GenericGameSessionHandler) return;

      const _GSHOld = window.GenericGameSessionHandler;

      window.GenericGameSessionHandler = function (...args) {
        const handler = _GSHOld.apply(this, args);
        const tutorial = args[0] == null;

        const _goOLD = this.go?.bind(this);
        if (_goOLD) {
          this.go = function (...g) {
            if (!tutorial) {
              try {
                const [state, step, , localId, settings, players] = g;
                _startSession({ state, step, localId, settings, players, joinedMidGame: false });
              } catch (err) {
                console.error('[Bonkverse] go hook failed', err);
              }
            }
            return _goOLD(...g);
          };
        }

        const _gipOLD = this.goInProgress?.bind(this);
        if (_gipOLD) {
          this.goInProgress = function (...g) {
            if (!tutorial) {
              try {
                const [state, step, , , , , localId, settings, players] = g;
                _startSession({ state, step, localId, settings, players, joinedMidGame: true });
                bonkverse.emit('joinedMidGame', { step });
              } catch (err) {
                console.error('[Bonkverse] goInProgress hook failed', err);
              }
            }
            return _gipOLD(...g);
          };
        }

        const _destroyOLD = this.destroy?.bind(this);
        if (_destroyOLD) {
          this.destroy = function (...d) {
            if (!tutorial) {
              try {
                confirmed.end();
                bonkverse.emit('gameSessionEnd', { gameNumber: tracker._currentGame?.gameNumber ?? 0 });
              } catch (err) {
                console.error('[Bonkverse] destroy hook failed', err);
              }
            }
            return _destroyOLD(...d);
          };
        }

        return handler;
      };

      Object.assign(window.GenericGameSessionHandler, _GSHOld);
      console.log('[Bonkverse] GenericGameSessionHandler patched.');
    }

    function _startSession({ state, step, localId, settings, players, joinedMidGame }) {
      confirmed.end();
      gameDetector.reset();
      tracker.startNewGame({ players, settings, joinedMidGame });
      tracker.localId = localId ?? null;
      confirmed.seed(state, step, { settings });
      bonkverse.emit('gameStart', { step, joinedMidGame, mode: detector.classifyMode(settings) });
      bvLog('GAME', `MATCH START — Game ${tracker._currentGame?.gameNumber ?? '?'}${joinedMidGame ? ' (joined mid-game)' : ''}`);
    }
  };
})();
