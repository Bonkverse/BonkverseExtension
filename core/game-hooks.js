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

    // Initialise the shared accessor bag (equivalent to gmReplaceAccessors).
    window.__bvAccessors = {};

    // ── Kill / event tracker (same public API as before) ──────────────────
    const tracker = {
      kills: {},
      deaths: {},
      scores: [],          // indexed by player slot — populated each step
      teamScores: [],       // [team1score, team2score, ...]
      roundNumber: 0,
      matchOver: false,
      events: [],
      pendingFeedEvents: [],
      recentDeathKeys: new Map(),

      session: { games: [] },
      _currentGame: null,
      _currentRound: null,

      getName(id) {
        if (id == null) return '?';
        const p = window.top.playerids?.[id];
        if (p?.userName) return p.userName;
        const d = window.top.delplayerids?.[id];
        if (d?.userName) return d.userName;
        return 'Disc#' + id;
      },

      // bonk.io team scheme: 0=Spec, 1=FFA, 2=Red, 3=Blue, 4=Green, 5=Yellow.
      // In FFA every active player has team=1. Team games have 2+ distinct
      // values from {2,3,4,5}. gt in gameSettings is map/mode type, NOT this.
      TEAM_NAMES: { 2: 'Red', 3: 'Blue', 4: 'Green', 5: 'Yellow' },

      _detectTeamMode() {
        const players = this._lastKnownPlayers || [];
        for (const p of players) {
          if (p && p.team != null && p.team >= 2) return true;
        }
        return false;
      },

      isTeamMode() {
        if (this._isTeamMode != null) return this._isTeamMode;
        return this._detectTeamMode();
      },

      getTeamName(teamId) {
        return this.TEAM_NAMES[teamId] || ('Team ' + teamId);
      },

      // Score-array name: team colour in team mode, player name in FFA.
      getScoreName(idx) {
        return this.isTeamMode() ? this.getTeamName(idx) : this.getName(idx);
      },

      // All players currently on a given team.
      getTeamPlayers(teamId) {
        const players = this._lastKnownPlayers || [];
        const result = [];
        for (let i = 0; i < players.length; i++) {
          if (players[i]?.team === teamId) result.push({ slot: i, name: this.getName(i) });
        }
        return result;
      },

      getRows() {
        const ids = new Set([
          ...Object.keys(this.kills),
          ...Object.keys(this.deaths),
        ]);
        return [...ids]
          .map((id) => ({
            id: Number(id),
            player: this.getName(Number(id)),
            kills: this.kills[id] || 0,
            deaths: this.deaths[id] || 0,
          }))
          .sort(
            (a, b) =>
              b.kills - a.kills ||
              a.deaths - b.deaths ||
              a.player.localeCompare(b.player),
          );
      },

      reset() {
        this.kills = {};
        this.deaths = {};
        this.scores = [];
        this.teamScores = [];
        this.roundNumber = 0;
        this.matchOver = false;
        this.events = [];
        this.pendingFeedEvents = [];
        this.recentDeathKeys.clear();
        this._currentRound = null;
        this._roundEndPending = false;
        this._roundEndStep = 0;
        this._stepCount = 0;
        this._lastKnownLscr = null;
        this._liveGameSettings = null;
        this._lastKnownPlayers = null;
        this._isTeamMode = null;
        this.teamKills = {};
        bonkverse.emit('killTrackerReset', {});
      },

      startNewGame() {
        if (this._currentRound) {
          // Close any open round — the last round of a match ends as the match
          // ends, so it may still be open here if the step-hook didn't close it
          // (e.g. we joined mid-game and go() fires immediately).
          this._currentRound = null;
        }
        if (this._currentGame && this._currentGame.winnerId === null) {
          // Safety net: if we missed the match-end detection (e.g. globalStepVars
          // was unavailable at the critical step), try to resolve the winner now
          // from final scores + last known wl before we write 'abandoned'.
          let resolved = false;
          try {
            const wl = this._liveGameSettings?.wl ?? this._lastKnownWl;
            const sc = this.scores;
            if (wl != null && wl !== Infinity && sc.length) {
              for (let si = 0; si < sc.length; si++) {
                if (sc[si] != null && sc[si] >= wl) {
                  this._currentGame.winnerId = si;
                  this._currentGame.winnerName = this.getScoreName(si);
                  this._currentGame.abandoned = false;
                  const snap = {};
                  for (let sj = 0; sj < sc.length; sj++) { if (sc[sj] != null) snap[sj] = sc[sj]; }
                  this._currentGame.finalScores = snap;
                  resolved = true;
                  console.log(`[Bonkverse] Retroactively resolved match winner: ${this._currentGame.winnerName}`);
                  break;
                }
              }
            }
          } catch (_) {}
          if (!resolved) {
            this._currentGame.abandoned = true;
          }
        }
        const ge = {
          gameNumber: this.session.games.length + 1,
          winnerId: null, winnerName: null,
          finalScores: {}, abandoned: false, rounds: [],
        };
        this.session.games.push(ge);
        this._currentGame = ge;
        this._lastKnownWl = null;
        this.reset();
      },
      _cleanupDeathKeys() {
        const now = Date.now();
        this.recentDeathKeys.forEach((ts, key) => {
          if (now - ts > 2000) this.recentDeathKeys.delete(key);
        });
      },

      shouldCountDeath(victim, dtype, killer, lhid, lht) {
        this._cleanupDeathKeys();
        const key = [victim, dtype, killer, lhid, Math.floor((lht || 0) / 5)].join('|');
        const now = Date.now();
        const prev = this.recentDeathKeys.get(key);
        if (prev && now - prev < 500) return false;
        this.recentDeathKeys.set(key, now);
        return true;
      },

      recordDeath(opts) {
        const { victim, killer, dtype, cause, selfKill } = opts;
        const victimName = this.getName(victim);
        const killerName = killer != null && killer >= 0 ? this.getName(killer) : null;

        this.deaths[victim] = (this.deaths[victim] || 0) + 1;
        if (killerName != null) {
          this.kills[killer] = (this.kills[killer] || 0) + 1;
          // Also track kills by team in team mode
          if (this.isTeamMode()) {
            const killerTeam = this._lastKnownPlayers?.[killer]?.team;
            if (killerTeam != null) {
              this.teamKills = this.teamKills || {};
              this.teamKills[killerTeam] = (this.teamKills[killerTeam] || 0) + 1;
            }
          }
        }

        const eventData = { victim, victimName, killer, killerName, selfKill, deathType: dtype, cause };
        this.events.push(eventData);
        if (this._currentRound) {
          this._currentRound.kills.push({ killer, killerName, victim, victimName, cause, selfKill });
        }
        // Log every kill/death as it happens
        if (killerName != null) {
          bvLog('KILL', `${killerName} killed ${victimName} (${cause || 'unknown'})  [slot ${killer} → ${victim}]`);
        } else if (selfKill) {
          bvLog('KILL', `${victimName} self-destructed (${cause || 'unknown'})  [slot ${victim}]`);
        } else {
          bvLog('KILL', `${victimName} died (${cause || 'unknown'})  [slot ${victim}]`);
        }

        let icon, msg, color;

        if (killerName != null) {
          icon = '⚔️'; msg = `${killerName} killed ${victimName}`; color = '#ff6b6b';
          window.postMessage({ type: 'BONKVERSE_KILL', killer, victim, method: cause || 'unknown' }, '*');
          bonkverse.emit('kill', eventData);
        } else if (selfKill) {
          icon = '💥'; msg = `${victimName} self-destructed`; color = '#ffa94d';
          bonkverse.emit('selfKill', eventData);
        } else {
          icon = '💀'; msg = `${victimName} has died`; color = '#868e96';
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

    // ── lhid side channel ─────────────────────────────────────────────────
    // Problem: in normal (non-respawn) mode, a killed disc is removed from
    // newState.discs entirely. We cannot read lhid/lht from newState after
    // the step returns. oldState has values from the PREVIOUS step output,
    // missing same-step collisions — the most common kill scenario (bump
    // someone off the stage in the same frame you hit them).
    //
    // Solution: patch Physics.contactListener.BeginContact which fires
    // DURING Physics.world.Step(). We capture lhid updates into a side-channel
    // map keyed by disc index. This is cleared before each step and is always
    // current. Physics.contactListener is created lazily on the first step,
    // so we patch it after the first step call completes.
    const _lhidThisStep = {};  // { discIndex: { lhid, lht } } — cleared each step
    let _contactListenerPatched = false;

    function _patchContactListener() {
      if (_contactListenerPatched) return;
      if (!window.PhysicsClass || !PhysicsClass.contactListener) return;

      const cl = PhysicsClass.contactListener;
      const _beginOLD = cl.BeginContact;

      cl.BeginContact = function (contact) {
        const result = _beginOLD.apply(this, arguments);
        try {
          const bodyA = contact.GetFixtureA().GetBody().GetUserData();
          const bodyB = contact.GetFixtureB().GetBody().GetUserData();

          // Disc-disc collision: each disc's last-hitter becomes the other
          if (bodyA.type === 'disc' && bodyB.type === 'disc') {
            _lhidThisStep[bodyA.arrayID] = { lhid: bodyB.arrayID, lht: 120 };
            _lhidThisStep[bodyB.arrayID] = { lhid: bodyA.arrayID, lht: 120 };
          }
          // Arrow hitting a disc (ard mode): shooter is the arrow's owner
          if (bodyA.type === 'arrow' && bodyB.type === 'disc') {
            _lhidThisStep[bodyB.arrayID] = { lhid: bodyA.discID, lht: 180 };
          }
          if (bodyB.type === 'arrow' && bodyA.type === 'disc') {
            _lhidThisStep[bodyA.arrayID] = { lhid: bodyB.discID, lht: 180 };
          }
        } catch (_) {}
        return result;
      };

      _contactListenerPatched = true;
      console.log('[Bonkverse] contactListener.BeginContact patched.');
    }

    // ── PhysicsClass patches ──────────────────────────────────────────────
    function _patchPhysicsClass() {
      if (!window.PhysicsClass) return;

      const _stepOLD = PhysicsClass.prototype.step;
      if (!_stepOLD) {
        console.warn('[Bonkverse] PhysicsClass.prototype.step not found.');
        return;
      }

      PhysicsClass.prototype.step = function (oldState, inputs, _a2, _a3, gameSettings, _a5) {
        // Clear side channel so we only see THIS step's collisions.
        for (const k in _lhidThisStep) delete _lhidThisStep[k];

        const newState = _stepOLD.apply(this, arguments);
        if (!newState) return newState;

        // arg[4] = gameSettings object: { wl, gt, q, tl, map, ... }
        // Cache it every step — it's the authoritative source for wl.
        if (gameSettings && typeof gameSettings === 'object') {
          tracker._liveGameSettings = gameSettings;
          if (gameSettings.wl != null) tracker._lastKnownWl = gameSettings.wl;
        }

        // contactListener is created lazily inside the first step call.
        // Patch it as soon as it exists.
        if (!_contactListenerPatched) _patchContactListener();

        try {
          _processStep(oldState, newState);
        } catch (err) {
          // Never let our code crash the game.
          console.error('[Bonkverse] Error in step hook', err);
        }

        return newState;
      };

      console.log('[Bonkverse] PhysicsClass.prototype.step patched.');
    }

    // Called after every physics step. Reads deaths, scores, round state.
    function _processStep(oldState, newState) {
      if (!newState) return;

      // ── Scores & players ──────────────────────────────────────────────
      if (newState.scores) {
        tracker.scores = newState.scores.slice();
      }
      if (newState.players) {
        tracker._lastKnownPlayers = newState.players;
        // Latch team mode true as soon as any player with team>=2 is seen.
        // Never revert to false within a game — players can leave mid-round.
        if (!tracker._isTeamMode && tracker._detectTeamMode()) {
          tracker._isTeamMode = true;
          bvLog('SETTINGS', 'Team mode detected');
        } else if (tracker._isTeamMode == null) {
          tracker._isTeamMode = false;
        }
      }

      // wl and full gameSettings are now cached from arg[4] of the step call
      // directly in the step wrapper above — nothing to do here.

      // ── Disc deaths ───────────────────────────────────────────────────
      // From the deobfuscated source, discDeaths entries are:
      //   { i: discIndex, x, y, xv, yv, f: 0, m: diedThisStep }
      //   f = 0 means pushed this step (fresh). m is the death type:
      //     1 = touched a death fixture
      //     3 = cap zone kill or instant-win zone
      //     4 = fell out of bounds (> 850/ppm from centre, or y > 500/ppm)
      //
      // lhid resolution priority (highest first):
      //   1. _lhidThisStep[victim]  — set by our BeginContact patch this step.
      //      Covers same-step bump-then-death (most common kill scenario).
      //   2. oldState.discs[victim] — set by the previous step's output.
      //      Covers hits from earlier steps where victim died later.
      const deaths = newState.discDeaths;
      if (Array.isArray(deaths)) {
        for (let i = 0; i < deaths.length; i++) {
          const d = deaths[i];
          if (!d || d.f !== 0) continue;

          const victim = d.i;
          const dtype  = d.m;

          const thisStepHit = _lhidThisStep[victim];
          const oldDisc     = oldState?.discs?.[victim];

          let lhid, lht;
          if (thisStepHit) {
            lhid = thisStepHit.lhid;
            lht  = thisStepHit.lht;
          } else if (oldDisc) {
            lhid = oldDisc.lhid;
            lht  = oldDisc.lht;
          } else {
            lhid = -1;
            lht  = 0;
          }

          const killer   = (lhid !== undefined && lhid >= 0 && lht > 0 && lhid !== victim)
            ? lhid : null;
          const selfKill = lhid === victim;
          const cause    = { 1: 'death zone', 3: 'cap zone', 4: 'out of bounds' }[dtype] || 'unknown';

          if (!tracker.shouldCountDeath(victim, dtype, killer, lhid, lht)) continue;

          tracker.recordDeath({ victim, killer, dtype, cause, selfKill });
        }
      }

      const wasRound = (oldState?.rl ?? 0) > 0;
      const isRound  = newState.rl > 0;
      // ftu resets to ~60-90 at EVERY round boundary, so it cannot be used
      // as a warmup guard — it would block all round starts after the first.
      // Safety comes from _currentGame being null before go() fires.

      // ── Cache lscr during active rounds ──────────────────────────────
      // lscr (last scorer) and score increments sometimes land in the step
      // AFTER rl drops to 0, not in the same step. We cache lscr whenever
      // it's a valid slot during or just after a round so we can use it
      // at round-end even if the step timing is off.
      if (newState.lscr != null && newState.lscr >= 0) {
        tracker._lastKnownLscr = newState.lscr;
        tracker._lastKnownLscrStep = tracker._stepCount || 0;
      }
      tracker._stepCount = (tracker._stepCount || 0) + 1;

      if (!wasRound && isRound) {
        tracker.roundNumber++;
        tracker.matchOver = false;
        tracker._roundEndPending = false;
        tracker._lastKnownLscr = null; // clear for the new round
        if (tracker._currentGame) {
          const re = { roundNumber: tracker.roundNumber, winnerId: null, winnerName: null, kills: [] };
          tracker._currentGame.rounds.push(re);
          tracker._currentRound = re;
        }
        bonkverse.emit('roundStart', { round: tracker.roundNumber, scores: tracker.scores.slice() });
        bvGroup('ROUND', `ROUND ${tracker.roundNumber} START  (Game ${tracker._currentGame?.gameNumber ?? '?'})`, () => {
          bvLog('SETTINGS', 'Win limit (wl)', tracker._liveGameSettings?.wl ?? tracker._lastKnownWl ?? '(not yet cached)');
          bvLog('SETTINGS', 'Full game settings', tracker._liveGameSettings ?? '(none)');
          _logScores('Scores going in');
        });
      }

      if (wasRound && !isRound) {
        // Round just ended. Read lscr — but it may be -1/-null on THIS step
        // if bonk.io writes the scorer and drops rl in the same pipeline flush.
        // We set a pending flag and resolve on the NEXT step if needed.
        const lscrNow = (newState.lscr ?? -1) >= 0 ? newState.lscr : null;
        const rwId   = lscrNow ?? tracker._lastKnownLscr ?? null;
        const rwName = rwId != null ? tracker.getScoreName(rwId) : null;
        if (tracker._currentRound) {
          tracker._currentRound.winnerId = rwId;
          tracker._currentRound.winnerName = rwName;
          tracker._currentRound.isTeamMode = tracker.isTeamMode();
          if (tracker.isTeamMode() && rwId != null) tracker._currentRound.winnerTeamPlayers = tracker.getTeamPlayers(rwId);
          // Don't null _currentRound yet — keep it open so the next step
          // can patch the winner in if lscr arrives late.
          tracker._roundEndPending = true;
          tracker._roundEndStep = tracker._stepCount;
        }
        bonkverse.emit('roundEnd', { round: tracker.roundNumber, winnerId: rwId, winnerName: rwName, scores: tracker.scores.slice() });
        bvGroup('ROUND', `ROUND ${tracker.roundNumber} END  (Game ${tracker._currentGame?.gameNumber ?? '?'})`, () => {
          bvLog('ROUND', 'Round winner', rwId != null ? `${rwName} (slot ${rwId})` : '(none / draw)');
          bvLog('DEBUG', 'lscr this step', newState.lscr);
          bvLog('DEBUG', '_lastKnownLscr', tracker._lastKnownLscr);
          _logScores('Scores after round');
          _logRoundKills(tracker._currentRound || (tracker._currentGame?.rounds?.at(-1)));
        });
        _tryResolveMatchWinner(newState);
      }

      // ── Late lscr / score arrival (step after round ends) ────────────
      // lscr and the winning score increment both arrive one step after rl
      // drops to 0. We stay pending for up to 5 steps to catch them.
      if (!wasRound && !isRound && tracker._roundEndPending) {
        const stepsSinceEnd = tracker._stepCount - tracker._roundEndStep;
        bvLog('DEBUG', `Late-arrival check: step ${stepsSinceEnd} after round end, lscr=${newState.lscr}, scores=${JSON.stringify(tracker.scores.map((v,i)=>v!=null?{slot:i,score:v}:null).filter(Boolean))}`);

        if (stepsSinceEnd <= 5) {
          // Patch round winner if lscr just arrived
          const lscrLate = (newState.lscr ?? -1) >= 0 ? newState.lscr : null;
          const rwId = lscrLate ?? tracker._lastKnownLscr ?? null;
          if (tracker._currentRound && rwId != null && tracker._currentRound.winnerId == null) {
            const rwName = tracker.getScoreName(rwId);
            tracker._currentRound.winnerId = rwId;
            tracker._currentRound.winnerName = rwName;
            tracker._currentRound.isTeamMode = tracker.isTeamMode();
            if (tracker.isTeamMode()) tracker._currentRound.winnerTeamPlayers = tracker.getTeamPlayers(rwId);
            bvLog('ROUND', `Late round winner patched: ${rwName} (score index ${rwId})`);
          }
          // Re-check match winner — tracker.scores is now updated for this step
          if (!tracker.matchOver) _tryResolveMatchWinner(newState);
        }
        if (stepsSinceEnd >= 5) {
          bvLog('DEBUG', `Late-arrival window closed after ${stepsSinceEnd} steps`);
          tracker._roundEndPending = false;
          tracker._currentRound = null;
        }
      }
    }

    // ── Match winner resolution (extracted so it can be called twice) ──

    // ── Logging helpers ───────────────────────────────────────────────────
    function _logScores(label, scOverride) {
      const sc = scOverride || tracker.scores;
      if (!sc || !sc.length) { bvLog('SCORE', `${label}: (empty)`); return; }
      const rows = sc
        .map((v, i) => v != null ? `${tracker.getName(i)} (slot ${i}): ${v}` : null)
        .filter(Boolean);
      bvLog('SCORE', label, rows.length ? rows.join(' | ') : '(no scores)');
    }

    function _logRoundKills(round) {
      if (!round) { bvLog('KILL', 'Round kills: (no round ref)'); return; }
      const kills = round.kills || [];
      if (!kills.length) { bvLog('KILL', 'Round kills: none'); return; }
      bvLog('KILL', `Round kills (${kills.length} total):`);
      kills.forEach((k, i) => {
        if (k.killer != null) {
          bvLog('KILL', `  ${i + 1}. ${k.killerName} killed ${k.victimName} (${k.cause})`);
        } else if (k.selfKill) {
          bvLog('KILL', `  ${i + 1}. ${k.victimName} self-destructed`);
        } else {
          bvLog('KILL', `  ${i + 1}. ${k.victimName} died (${k.cause})`);
        }
      });
    }

    function _tryResolveMatchWinner(newState) {
      if (tracker.matchOver) return;
      let mwId = null;
      try {
        // wl comes from gameSettings (arg[4] of step), cached each step.
        let wl = tracker._liveGameSettings?.wl ?? tracker._lastKnownWl ?? Infinity;

        // IMPORTANT: use tracker.scores, not newState.scores.
        // tracker.scores is updated at the very top of _processStep on every
        // step, so it always holds the latest value. newState.scores in the
        // late-arrival window is the stale state from when wasRound&&!isRound
        // fired — the winning score increment lands one step later in
        // tracker.scores but newState is already a closed-over old reference.
        const sc = tracker.scores;

        bvLog('DEBUG', `_tryResolveMatchWinner: wl=${wl}, scores=${JSON.stringify(sc.filter(v=>v!=null).map((v,i)=>({slot:i,score:v})))}`);

        for (let si = 0; si < sc.length; si++) {
          if (sc[si] != null && sc[si] >= wl) { mwId = si; break; }
        }
      } catch (_) {}
      if (mwId != null) {
        tracker.matchOver = true;
        tracker._roundEndPending = false;
        tracker._currentRound = null;
        const mwName = tracker.getScoreName(mwId);
        if (tracker._currentGame) {
          tracker._currentGame.winnerId = mwId;
          tracker._currentGame.winnerName = mwName;
          tracker._currentGame.isTeamMode = tracker.isTeamMode();
          if (tracker.isTeamMode()) tracker._currentGame.winnerTeamPlayers = tracker.getTeamPlayers(mwId);
          tracker._currentGame.abandoned = false;
          const sc = newState.scores || [];
          const snap = {};
          for (let si = 0; si < sc.length; si++) { if (sc[si] != null) snap[si] = sc[si]; }
          tracker._currentGame.finalScores = snap;
        }
        bonkverse.emit('matchEnd', { winnerId: mwId, winnerName: mwName, scores: tracker.scores.slice(), gameNumber: tracker._currentGame?.gameNumber ?? 0 });
        bvGroup('MATCH', `MATCH END — Game ${tracker._currentGame?.gameNumber ?? '?'} — Winner: ${mwName}`, () => {
          bvLog('MATCH', 'Winner', `${mwName} (slot ${mwId})`);
          bvLog('MATCH', 'Win limit (wl)', tracker._liveGameSettings?.wl ?? tracker._lastKnownWl);
          bvLog('MATCH', 'Game settings', tracker._liveGameSettings ?? '(none)');
          _logScores('Final scores');
          const game = tracker._currentGame;
          if (game) {
            bvLog('MATCH', 'Total rounds played', game.rounds.length);
            bvLog('MATCH', 'Total kills this game', game.rounds.reduce((s, r) => s + r.kills.length, 0));
            game.rounds.forEach((r, i) => {
              bvLog('ROUND', `  Round ${i + 1}: winner=${r.winnerName ?? 'none'}, kills=${r.kills.length}`);
            });
          }
        });
      }
    }

    // ── NewBonkLobby patches ──────────────────────────────────────────────
    function _patchNewBonkLobby() {
      if (!window.NewBonkLobby) return;

      // Wrap the constructor so we capture `this` (the lobby instance).
      const _LobbyOLD = window.NewBonkLobby;

      window.NewBonkLobby = function (...args) {
        const lobby = new _LobbyOLD(...args);

        // Expose lobby globally so other hooks can read player info.
        window.__bvLobby = lobby;

        // Patch updateGameSettings to detect score/settings changes.
        // Like everything in alpha2s.js, the lobby runs in the game frame;
        // the tracker is also published on window.top.bonkKillTracker.
        // When updateGameSettings fires mid-round, it signals that bonk.io has
        // ended the match — the physics sim stops without rl ever dropping to 0
        // through our step hook. We use this as our match-end trigger.
        const _updateOLD = lobby.updateGameSettings?.bind(lobby);
        if (_updateOLD) {
          lobby.updateGameSettings = function (...uArgs) {
            const result = _updateOLD(...uArgs);
            try {
              bonkverse.emit('lobbySettingsUpdate', {});
              bvLog('SETTINGS', 'Game settings updated');

              // Reach into the gameframe tracker via window.top
              const kt = window.top.bonkKillTracker;
              if (!kt) return result;

              bvGroup('DEBUG', 'updateGameSettings mid-round check', () => {
                bvLog('DEBUG', '_currentRound open?', !!kt._currentRound);
                bvLog('DEBUG', 'matchOver?', kt.matchOver);
                bvLog('DEBUG', 'tracker.scores', JSON.stringify(kt.scores.map((v,i)=>v!=null?{slot:i,score:v}:null).filter(Boolean)));
                bvLog('DEBUG', '_lastKnownWl', kt._lastKnownWl);
                bvLog('DEBUG', '_lastKnownLscr', kt._lastKnownLscr);
              });

              // If a round is currently open and the match isn't already over,
              // updateGameSettings firing is our signal that bonk.io ended the
              // match — close the round and resolve the winner now.
              if (kt._currentRound && !kt.matchOver) {
                // Close the round using the last known scorer
                const rwId = kt._lastKnownLscr ?? null;
                const rwName = rwId != null ? kt.getScoreName(rwId) : null;
                if (kt._currentRound.winnerId == null && rwId != null) {
                  kt._currentRound.winnerId = rwId;
                  kt._currentRound.winnerName = rwName;
                  kt._currentRound.isTeamMode = kt.isTeamMode();
                  if (kt.isTeamMode()) kt._currentRound.winnerTeamPlayers = kt.getTeamPlayers(rwId);
                  bvLog('ROUND', `Round winner resolved from updateGameSettings: ${rwName} (score index ${rwId})`);
                }
                kt._currentRound = null;
                kt._roundEndPending = false;

                bonkverse.emit('roundEnd', {
                  round: kt.roundNumber,
                  winnerId: kt._currentRound?.winnerId ?? rwId,
                  winnerName: kt._currentRound?.winnerName ?? rwName,
                  scores: kt.scores.slice(),
                });

                // Now resolve match winner from tracker.scores vs wl
                const wl = kt._lastKnownWl ?? Infinity;
                let mwId = null;
                const sc = kt.scores;
                for (let si = 0; si < sc.length; si++) {
                  if (sc[si] != null && sc[si] >= wl) { mwId = si; break; }
                }

                bvLog('DEBUG', `Match winner check: wl=${wl}, mwId=${mwId}`);

                if (mwId != null && !kt.matchOver) {
                  kt.matchOver = true;
                  const mwName = kt.getScoreName(mwId);
                  if (kt._currentGame) {
                    kt._currentGame.winnerId = mwId;
                    kt._currentGame.winnerName = mwName;
                    kt._currentGame.isTeamMode = kt.isTeamMode();
                    if (kt.isTeamMode()) kt._currentGame.winnerTeamPlayers = kt.getTeamPlayers(mwId);
                    kt._currentGame.abandoned = false;
                    const snap = {};
                    for (let si = 0; si < sc.length; si++) { if (sc[si] != null) snap[si] = sc[si]; }
                    kt._currentGame.finalScores = snap;
                  }
                  bonkverse.emit('matchEnd', {
                    winnerId: mwId, winnerName: mwName,
                    scores: kt.scores.slice(),
                    gameNumber: kt._currentGame?.gameNumber ?? 0,
                  });
                  bvGroup('MATCH', `MATCH END (via updateGameSettings) — Game ${kt._currentGame?.gameNumber ?? '?'} — Winner: ${mwName}`, () => {
                    bvLog('MATCH', 'Winner', `${mwName} (slot ${mwId})`);
                    bvLog('MATCH', 'Win limit (wl)', wl);
                    const scoreRows = sc.map((v,i)=>v!=null?`${kt.getScoreName(i)}: ${v}`:null).filter(Boolean);
                    bvLog('MATCH', 'Final scores', scoreRows.join(' | '));
                    if (kt._currentGame) {
                      bvLog('MATCH', 'Total rounds', kt._currentGame.rounds.length);
                      bvLog('MATCH', 'Total kills', kt._currentGame.rounds.reduce((s,r)=>s+r.kills.length,0));
                    }
                  });
                }
              }
            } catch (_err) {
              bvLog('DEBUG', 'updateGameSettings hook error', _err.message);
            }
            return result;
          };
        }

        return lobby;
      };

      // Preserve static members if any.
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
    function _patchGenericGameSessionHandler() {
      if (!window.GenericGameSessionHandler) return;

      const _GSHOld = window.GenericGameSessionHandler;

      window.GenericGameSessionHandler = function (...args) {
        const handler = _GSHOld.apply(this, args);

        // go() = round start from lobby
        const _goOLD = this.go?.bind(this);
        if (_goOLD) {
          this.go = function (...gArgs) {
            tracker.startNewGame();
            bonkverse.emit('gameStart', {});
            bvGroup('GAME', `MATCH START — Game ${tracker._currentGame?.gameNumber ?? '?'}`, () => {
              bvLog('SETTINGS', 'Win limit (wl)', tracker._lastKnownWl ?? '(not yet available — arrives with first step)');
              bvLog('SETTINGS', 'Game settings (from last lobby update)', tracker._liveGameSettings ?? '(none yet)');
            });
            return _goOLD(...gArgs);
          };
        }

        // goInProgress() = joining a game already in progress
        const _gipOLD = this.goInProgress?.bind(this);
        if (_gipOLD) {
          this.goInProgress = function (...gArgs) {
            bonkverse.emit('joinedMidGame', {});
            return _gipOLD(...gArgs);
          };
        }

        return handler;
      };

      Object.assign(window.GenericGameSessionHandler, _GSHOld);
      console.log('[Bonkverse] GenericGameSessionHandler patched.');
    }
  };
})();