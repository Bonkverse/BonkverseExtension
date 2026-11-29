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

    const debugFrames = bonkverse.debugFrame ? bonkverse.debugFrame.createDebugFrames() : null;
    const gameDetector = detector.createGameDetector();   // confirmed pass
    const liveDetector = detector.createGameDetector();   // live pass (Kill Tracker)
    const featsApi = bonkverse.feats || null;
    const confirmedFeats = featsApi ? featsApi.createFeatDetector() : null;
    const liveFeats = featsApi ? featsApi.createFeatDetector() : null;
    // Lobby milestones (streaks, totals, feat counts): one room, many games.
    const milestones = bonkverse.milestones ? bonkverse.milestones.createMilestones() : null;
    // Hit / blocked / miss per arrow, confirmed pass only (for rankings later).
    // A player's skin as plain data: { bc, layers: [{ id, scale, angle, x, y,
    // flipX, flipY, color }] } (what each player sends when they join).
    function plainSkin(avatar) {
      if (!avatar || !Array.isArray(avatar.layers)) return null;
      return {
        bc: avatar.bc,
        layers: avatar.layers.map((l) => ({ id: l.id, scale: l.scale, angle: l.angle, x: l.x, y: l.y, flipX: !!l.flipX, flipY: !!l.flipY, color: l.color })),
      };
    }

    // Feats and milestones only run when the player turned Feats on (off by
    // default, owner 2026-11-28). Shots and kills are always tracked.
    const featsOn = () => !bonkverse.settings || bonkverse.settings.enabled('feats');
    const shotsApi = bonkverse.shots || null;
    const shotTracker = shotsApi ? shotsApi.createShotTracker() : null;
    const liveShotTracker = shotsApi ? shotsApi.createShotTracker() : null;
    const confirmed = stepsApi.createConfirmedSteps({
      onHead: (c) => tracker.onHeadStep(c),
      onStep: (c) => tracker.onConfirmedStep(c),
      onLate: (info) => tracker.noteLateCorrection(info),
    });
    bonkverse.confirmed = confirmed;
    // ── Kill / event tracker ──────────────────────────────────────────────
    // Same public shape the Kill Tracker UI already reads (kills, deaths,
    // getRows, session.games[].rounds[].kills), plus assists.
    //
    // Two passes over the game (RFC-0007 5.3):
    //   live       the newest step as soon as bonk computes it. The Kill
    //              Tracker updates from this, so kills show up instantly.
    //   confirmed  each step once no late input can change it (3 s behind).
    //              This is the truth. A live kill that the confirmed pass
    //              agrees with is marked confirmed; one it disagrees with
    //              (a rollback changed it) is taken back and replaced.
    // Bus events: killLive / deathLive and killFeedEvent fire on the live
    // pass; kill / death fire only once confirmed (stats and uploads use
    // these); killCorrected fires when a live kill was taken back. Round and
    // match events fire the first time either pass sees them.
    const tracker = {
      kills: {},
      deaths: {},
      assists: {},
      blocks: {},
      feats: {},            // player → feats this game (moments, not records)
      shots: {},            // player → { fired, hits, blocked } this game (confirmed)
      _liveShots: new Map(),  // "player:firedStep" → live arrow not yet confirmed
      teamKills: {},
      scores: [],          // indexed by score slot (player id in FFA, team id in teams)
      roundNumber: 0,
      matchOver: false,
      joinedMidGame: false,
      lateCorrections: 0,
      liveCorrections: 0,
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
      _live: new Map(),     // "step:victim" → live death waiting for confirmation
      _liveBlocks: new Map(), // "step:blocker:shooter" → live block waiting for confirmation
      _liveFeats: new Map(),  // "key:step:player" → live feat waiting for confirmation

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
        const ids = new Set([...Object.keys(this.kills), ...Object.keys(this.deaths), ...Object.keys(this.assists), ...Object.keys(this.blocks), ...Object.keys(this.shots), ...[...this._liveShots.values()].map((l) => String(l.player))]);
        return [...ids]
          .map((id) => ({
            id: Number(id),
            player: this.getName(Number(id)),
            kills: this.kills[id] || 0,
            deaths: this.deaths[id] || 0,
            assists: this.assists[id] || 0,
            blocks: this.blocks[id] || 0,
            shots: this._shotsFor(id),
          }))
          .filter((r) => r.kills || r.deaths || r.assists || r.blocks || r.shots)
          .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists || a.player.localeCompare(b.player));
      },

      reset() {
        this.kills = {};
        this.deaths = {};
        this.assists = {};
        this.blocks = {};
        this.feats = {};
        this.shots = {};
        this._liveShots = new Map();
        this.teamKills = {};
        this.scores = [];
        this.roundNumber = 0;
        this.matchOver = false;
        this.joinedMidGame = false;
        this.lateCorrections = 0;
        this.liveCorrections = 0;
        this.events = [];
        this.pendingFeedEvents = [];
        this._currentRound = null;
        this._lastKnownPlayers = null;
        this._liveGameSettings = null;
        this._isTeamMode = null;
        this._lastKnownWl = null;
        this._live = new Map();
        this._liveBlocks = new Map();
        this._liveFeats = new Map();
        bonkverse.emit('killTrackerReset', {});
      },

      // A new game session (go / goInProgress). Closes the previous game.
      startNewGame({ players, settings, joinedMidGame } = {}) {
        if (this._currentGame && this._currentGame.winnerId == null) {
          this._currentGame.abandoned = true;
          this._currentGame.endedAt ??= Date.now();
        }
        this.reset();
        this._players = players || null;
        this.joinedMidGame = !!joinedMidGame;
        if (settings) this._noteSettings(settings);
        const ge = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          startedAt: Date.now(),
          endedAt: null,
          gameNumber: this.session.games.length + 1,
          winnerId: null, winnerName: null,
          finalScores: {}, abandoned: false, rounds: [],
          joinedMidGame: !!joinedMidGame,
          mode: detector.classifyMode(settings),
        };
        this.session.games.push(ge);
        this._currentGame = ge;
      },

      _noteSettings(settings) {
        if (!settings || typeof settings !== 'object') return;
        this._liveGameSettings = settings;
        this._isTeamMode = !!settings.tea;
        if (settings.wl != null) this._lastKnownWl = settings.wl;
      },

      // ── Debug overlay (mods/debug-overlay): off unless turned on ───────
      // The main page sets debug.enabled; a frame goes out every step (30 a
      // second) so the block-range ring follows the player smoothly.
      debug: { enabled: false, every: 1 },
      _debugTick(c) {
        if (!this.debug.enabled || !debugFrames) return;
        if (c.step % this.debug.every !== 0) {
          // Keep arrow distances accurate between frames.
          debugFrames.build(c, (id) => this.getName(id), this._currentRound?.startStep ?? null);
          return;
        }
        const frame = debugFrames.build(c, (id) => this.getName(id), this._currentRound?.startStep ?? null);
        frame.mode = this._currentGame?.mode?.mode ?? null;
        frame.round = this.roundNumber;
        frame.localId = this.localId ?? null;
        frame.blockRange = detector.BLOCK_RANGE;
        bonkverse.emit('debugFrame', frame);
      },

      // ── Live pass: the newest step, no wait ────────────────────────────
      onHeadStep(c) {
        this._noteSettings(c.settings);
        try { this._debugTick(c); } catch (err) { console.error('[Bonkverse] debug frame failed', err); }
        if (c.state?.scores) this.scores = c.state.scores.slice();
        if (c.state?.players) this._lastKnownPlayers = c.state.players;
        const events = liveDetector.step(c);
        for (const ev of events) {
          if (ev.type === 'kill' || ev.type === 'death') this._applyLiveDeath(ev);
          else if (ev.type === 'block') this._applyLiveBlock(ev);
          else if (ev.type === 'clash') this._noteClash(ev);
          else this._applyRoundEvent(ev);
        }
        if (liveShotTracker) for (const sh of liveShotTracker.step(c)) this._applyLiveShot(sh);
        if (liveFeats && featsOn()) {
          const fresh = [];
          for (const f of liveFeats.step(c, events)) {
            const added = this._applyLiveFeat(f);
            if (added) fresh.push(f);
          }
          if (fresh.length) this._featToasts(fresh);
        }
      },

      // ── Confirmed pass: the truth ──────────────────────────────────────
      onConfirmedStep(c) {
        this._noteSettings(c.settings);
        bonkverse.emit('confirmedStep', { step: c.step, inputs: c.inputs, state: c.state, settings: c.settings });
        const events = gameDetector.step(c);
        for (const ev of events) {
          if (ev.type === 'kill' || ev.type === 'death') this._applyConfirmedDeath(ev);
          else if (ev.type === 'block') this._applyConfirmedBlock(ev);
          else if (ev.type === 'clash') continue;
          else this._applyRoundEvent(ev);
        }
        this._noteParticipants(c.state);
        if (shotTracker) {
          for (const sh of shotTracker.step(c)) if (sh.type === 'shot') this._applyShot(sh);
          this._dropStaleLiveShots(c.step);
        }
        if (confirmedFeats && featsOn()) {
          const missed = [];
          for (const f of confirmedFeats.step(c, events)) {
            if (this._applyConfirmedFeat(f)) missed.push(f);
          }
          if (missed.length) this._featToasts(missed);
        }
        for (const [key, live] of this._liveFeats) {
          if (live.ev.step <= c.step) {
            this._liveFeats.delete(key);
            this._retractFeat(live);
          }
        }
        for (const [key, live] of this._liveBlocks) {
          if (live.ev.step <= c.step) {
            this._liveBlocks.delete(key);
            this._retractBlock(live);
          }
        }
        // Live deaths at or before this step that the confirmed pass didn't
        // see didn't really happen (a rollback undid them): take them back.
        for (const [key, live] of this._live) {
          if (live.ev.step <= c.step) {
            this._live.delete(key);
            this._retract(live);
            this.liveCorrections++;
            bonkverse.emit('killCorrected', { removed: this._publicEvent(live.ev), added: null });
          }
        }
      },

      // The confirmed pass catches up when the game ends (left, or session
      // destroyed); anything still unconfirmed after that is dropped.
      onSessionEnd() {
        for (const live of this._live.values()) this._retract(live);
        this._live.clear();
        for (const live of this._liveBlocks.values()) this._retractBlock(live);
        for (const live of this._liveFeats.values()) this._retractFeat(live);
        this._liveFeats.clear();
        this._liveBlocks.clear();
        // Left before the match had a winner.
        if (this._currentGame && this._currentGame.winnerId == null) {
          this._currentGame.abandoned = true;
          this._currentGame.endedAt ??= Date.now();
        }
      },

      // ── Arrow clashes (logged, not shown: the owner dropped the toasts) ─
      clashes: 0,
      _noteClash(ev) {
        this.clashes++;
        const near = (x, found) => (!found ? 'arrow not found' : !x ? 'no player'
          : `${x.dist.toFixed(1)} m from ${this.getName(x.id)}, ${x.closing ? 'closing in' : 'moving away'}`);
        const a = this.getName(ev.a), b = this.getName(ev.b);
        bvLog('DEBUG', `arrow clash (step ${ev.step}): ${a}'s arrow #${ev.ia} → ${near(ev.aNearest, ev.found.a)}; ${b}'s arrow #${ev.ib} → ${near(ev.bNearest, ev.found.b)}`);
        bonkverse.emit('arrowClash', { step: ev.step, a, b, aNearest: ev.aNearest, bNearest: ev.bNearest });
      },

      // ── Feats (core/feats.js) ──────────────────────────────────────────
      _featKey(f) {
        return f.key + ':' + f.step + ':' + f.player;
      },

      _publicFeat(f) {
        return {
          key: f.key, name: f.name, step: f.step, round: f.round,
          player: f.player, playerName: this.getName(f.player),
          other: f.other ?? null, otherName: f.other != null ? this.getName(f.other) : null,
          level: f.level ?? null, parts: f.parts || null, value: f.value ?? null,
          record: !!f.record, spin: f.spin ?? null, distance: f.distance ?? null, pads: f.pads ?? null,
          arrowSpeed: f.arrowSpeed ?? null, targetSpeed: f.targetSpeed ?? null, tier: f.tier || null, stat: f.stat || null,
        };
      },

      _countFeat(f) {
        const pub = this._publicFeat(f);
        if (!f.record) bump(this.feats, f.player, 1);
        const rec = { ...pub, confirmed: false };
        const round = this._roundByRc(f.round) || this._currentRound;
        if (round) {
          (round.feats ||= []).push(rec);
          rec._round = round;
        }
        return rec;
      },

      _retractFeat(live) {
        if (!live.ev.record) bump(this.feats, live.ev.player, -1);
        const r = live.record._round;
        if (r && r.feats) {
          const i = r.feats.indexOf(live.record);
          if (i >= 0) r.feats.splice(i, 1);
        }
      },

      // Returns true when the feat is new (for toasts).
      _applyLiveFeat(f) {
        const key = this._featKey(f);
        if (this._liveFeats.has(key)) return false;
        this._liveFeats.set(key, { ev: f, record: this._countFeat(f) });
        bonkverse.emit('featLive', this._publicFeat(f));
        return true;
      },

      // Returns true when the live pass had missed it (so it still needs a toast).
      _applyConfirmedFeat(f) {
        const key = this._featKey(f);
        const live = this._liveFeats.get(key);
        let missed = false;
        if (live) {
          this._liveFeats.delete(key);
          live.record.confirmed = true;
        } else {
          this._countFeat(f).confirmed = true;
          missed = true;
        }
        bonkverse.emit('feat', this._publicFeat(f));
        return missed;
      },

      // One toast per player per step; a trick combo replaces its parts.
      _featToasts(list) {
        const byPlayer = new Map();
        for (const f of list) {
          if (f.record) continue;
          (byPlayer.get(f.player) || byPlayer.set(f.player, []).get(f.player)).push(f);
        }
        for (const [player, fs] of byPlayer) {
          const name = this.getName(player);
          const combo = fs.find((f) => f.key === 'trick_combo');
          const others = fs.filter((f) => !(combo && (f.key === 'trick_combo' || combo.parts.includes(f.key))));
          const moments = combo ? [combo, ...others] : others;
          const texts = moments.map((f) => featsApi.featLabel(f));
          const items = moments.map((f) => this._featItem(f));
          const msg = `${name} · ${texts.join(' · ')}`;
          const tier = items.some((i) => i.tier === 'rare') ? 'rare' : 'common';
          this.pendingFeedEvents.push({ kind: 'feat', icon: '⭐', msg, raw: { player, playerName: name, texts, items, tier, isMe: this._isMe(name) } });
          bvLog('KILL', `feat: ${msg}`);
          if (milestones) this._applyMilestones(milestones.feats(name, fs.map((f) => f.key), moments.length), fs[0].round);
        }
      },

      _isMe(name) {
        return this.localId != null && name != null && name === this.getName(this.localId);
      },

      // What the main page needs to draw a feat (toast or callout).
      _featItem(f) {
        return {
          key: f.key, name: f.name, label: featsApi.featLabel(f), tier: f.tier || 'common', stat: f.stat || null,
          parts: f.parts ? f.parts.map((k) => featsApi.partName(k, f)) : null,
          otherName: f.other != null ? this.getName(f.other) : null,
        };
      },

      // Lobby milestones: saved with the round (not counted as feats), shown
      // like feats.
      _applyMilestones(list, rc) {
        if (!featsOn()) return; // still counted, just not shown or saved
        for (const m of list || []) {
          const round = this._roundByRc(rc) || this._currentRound;
          const rec = { key: m.key, name: m.name, step: null, round: rc, player: null, playerName: m.player, value: m.value, tier: m.tier, stat: m.stat, feat: m.feat || null, milestone: true, confirmed: true };
          if (round) (round.feats ||= []).push(rec);
          const item = { key: m.key, name: m.name, label: m.name, tier: m.tier, stat: m.stat, parts: null, otherName: null, milestone: true };
          this.pendingFeedEvents.push({ kind: 'feat', icon: '🏆', msg: `${m.player} · ${m.name}`, raw: { playerName: m.player, texts: [m.name], items: [item], tier: m.tier, isMe: this._isMe(m.player), milestone: true } });
          bonkverse.emit('milestone', { key: m.key, name: m.name, playerName: m.player, value: m.value, tier: m.tier });
          bvLog('KILL', `milestone: ${m.player} · ${m.name}`);
        }
      },

      // Everyone who had a disc in the game (for the 1v1 tag and win/loss).
      _noteParticipants(state) {
        const g = this._currentGame;
        if (!g || !state?.discs) return;
        g.participants ||= {};
        for (const id of Object.keys(state.discs)) {
          if (!state.discs[id]) continue;
          const name = this.getName(Number(id));
          if (name != null) g.participants[name] = true;
        }
      },

      // ── Shots, live: fired and hits show at once (owner, 2026-11-28) ──────
      // A live arrow waits in _liveShots until the confirmed pass settles it
      // (same player and fire step). The Live table adds the waiting ones to
      // the confirmed counts; History and Stats use confirmed counts only.
      _applyLiveShot(sh) {
        const key = shotsApi.shotKey(sh.player, sh.firedStep);
        if (sh.type === 'fire') {
          if (!this._liveShots.has(key)) this._liveShots.set(key, { player: sh.player, firedStep: sh.firedStep, hit: false, outcome: null });
          return;
        }
        const live = this._liveShots.get(key);
        if (!live) return;
        if (sh.type === 'hit') live.hit = true;
        else if (sh.type === 'shot') live.outcome = sh.outcome;
      },

      // A live arrow the confirmed pass never saw by the time it must have
      // finished was undone by a rollback: drop it.
      _dropStaleLiveShots(confirmedStep) {
        for (const [key, live] of this._liveShots) {
          if (confirmedStep > live.firedStep + shotsApi.ARROW_LIFE + 5) this._liveShots.delete(key);
        }
      },

      // Confirmed counts plus live arrows still waiting: { fired, hits,
      // blocked, inFlight }, or null.
      _shotsFor(id) {
        const conf = this.shots[id];
        const s = { fired: conf?.fired || 0, hits: conf?.hits || 0, blocked: conf?.blocked || 0, inFlight: 0 };
        for (const live of this._liveShots.values()) {
          if (live.player !== Number(id)) continue;
          s.fired++;
          if (live.hit || live.outcome === 'hit') s.hits++;
          else if (live.outcome === 'blocked') s.blocked++;
          else if (!live.outcome) s.inFlight++;
        }
        return s.fired ? s : null;
      },

      // One arrow's outcome: counted for the game and the round it was fired in.
      _applyShot(sh) {
        this._liveShots.delete(shotsApi.shotKey(sh.player, sh.firedStep));
        const add = (map) => {
          const s = (map[sh.player] ||= { fired: 0, hits: 0, blocked: 0 });
          s.fired++;
          if (sh.outcome === 'hit') s.hits++;
          else if (sh.outcome === 'blocked') s.blocked++;
        };
        add(this.shots);
        const round = this._roundByRc(sh.round) || this._currentRound;
        if (round) {
          round.shots ||= {};
          round.shotNames ||= {};
          add(round.shots);
          round.shotNames[sh.player] = this.getName(sh.player);
        }
        bonkverse.emit('shot', { player: sh.player, playerName: this.getName(sh.player), outcome: sh.outcome, round: round?.roundNumber ?? null, step: sh.step });
      },

      /**
       * What the Game view shows at a glance: mode, map, host, and everyone in
       * the room (name, level, team, guest), live from bonk's own player list.
       */
      lobbyInfo() {
        const a = window.__bvLobbyArgs;
        const engine = window.__bvNetworkEngine;
        if (!a?.playerList) return null;
        const gs = a.settings || {};
        const m = gs.map?.m || {};
        const players = [];
        a.playerList.forEach((p, id) => {
          if (!p) return;
          players.push({ id, name: p.userName, level: p.level ?? null, guest: !!p.guest, team: p.team ?? null, skin: plainSkin(p.avatar) });
        });
        let localId = null;
        try { localId = engine?.getLSID?.() ?? null; } catch (_) {}
        return {
          mode: gs.mo ?? null,
          mapName: m.n || null,
          mapAuthor: m.a || null,
          teams: !!gs.tea,
          winLimit: gs.wl ?? null,
          hostId: engine?.hostID ?? null,
          localId,
          players,
        };
      },

      /**
       * bonk's skin shape pictures (white SVG data URIs, index = layer id),
       * from its GameResources script in this frame. null until it loads.
       */
      skinShapes() {
        try {
          // eslint-disable-next-line no-undef
          const GR = typeof GameResources !== 'undefined' ? GameResources : window.GameResources;
          return Array.isArray(GR?.svgStrings) ? GR.svgStrings : null;
        } catch (_) { return null; }
      },

      /** Lobby totals per player (milestones), for the match summary. */
      lobbyStats() {
        return milestones ? milestones.stats() : [];
      },

      newLobby() {
        milestones?.reset();
      },

      // ── Blocks (your arrow stops an enemy arrow heading for your side) ──
      _blockKey(ev) {
        return ev.step + ':' + ev.blocker + ':' + ev.shooter;
      },

      _publicBlock(ev) {
        return {
          step: ev.step, round: ev.round,
          blocker: ev.blocker, blockerName: this.getName(ev.blocker),
          shooter: ev.shooter, shooterName: this.getName(ev.shooter),
          target: ev.target, targetName: this.getName(ev.target),
        };
      },

      _countBlock(ev) {
        const pub = this._publicBlock(ev);
        bump(this.blocks, ev.blocker, 1);
        if (milestones) this._applyMilestones(milestones.block(pub.blockerName), ev.round);
        const record = { ...pub, confirmed: false };
        const round = this._roundByRc(ev.round) || this._currentRound;
        if (round) {
          (round.blocks ||= []).push(record);
          record._round = round;
        }
        this.pendingFeedEvents.push({ kind: 'block', icon: '🛡️', msg: '', raw: pub });
        bvLog('KILL', `${pub.blockerName} blocked ${pub.shooterName}'s arrow${ev.target !== ev.blocker ? ' at ' + pub.targetName : ''} (${ev.distance} m away)`);
        return record;
      },

      _retractBlock(live) {
        bump(this.blocks, live.ev.blocker, -1);
        milestones?.unblock(live.record.blockerName);
        const r = live.record._round;
        if (r && r.blocks) {
          const i = r.blocks.indexOf(live.record);
          if (i >= 0) r.blocks.splice(i, 1);
        }
      },

      _applyLiveBlock(ev) {
        const key = this._blockKey(ev);
        if (this._liveBlocks.has(key)) return;
        this._liveBlocks.set(key, { ev, record: this._countBlock(ev) });
        bonkverse.emit('blockLive', this._publicBlock(ev));
      },

      _applyConfirmedBlock(ev) {
        const key = this._blockKey(ev);
        const live = this._liveBlocks.get(key);
        if (live) {
          this._liveBlocks.delete(key);
          live.record.confirmed = true;
        } else {
          this._countBlock(ev).confirmed = true;
        }
        bonkverse.emit('block', this._publicBlock(ev));
      },

      _applyLiveDeath(ev) {
        const key = ev.step + ':' + ev.victim;
        if (this._live.has(key)) return;
        const record = this._count(ev, true);
        this._live.set(key, { ev, record });
        bonkverse.emit(ev.type === 'kill' ? 'killLive' : 'deathLive', this._publicEvent(ev));
      },

      _applyConfirmedDeath(ev) {
        const key = ev.step + ':' + ev.victim;
        const live = this._live.get(key);
        if (live) {
          this._live.delete(key);
          if (sameDeath(live.ev, ev)) {
            live.record.confirmed = true;
          } else {
            this._retract(live);
            this._count(ev, true).confirmed = true;
            this.liveCorrections++;
            bonkverse.emit('killCorrected', { removed: this._publicEvent(live.ev), added: this._publicEvent(ev) });
          }
        } else {
          // The live pass missed it (rare: only after a rollback).
          this._count(ev, true).confirmed = true;
        }
        const pub = this._publicEvent(ev);
        this.events.push(pub);
        bonkverse.emit(ev.type, pub);
      },

      _applyRoundEvent(ev) {
        switch (ev.type) {
          case 'roundStart': {
            if (this._currentRound && this._currentRound.rc === ev.round) return;
            return this._roundStart(ev);
          }
          case 'roundEnd': {
            const r = this._roundByRc(ev.round);
            if (r && r.endStep != null) {
              if (r.winnerId !== ev.winner) this._setRoundWinner(r, ev);
              return;
            }
            return this._roundEnd(ev);
          }
          case 'matchEnd': {
            const g = this._currentGame;
            if (this.matchOver && g) {
              if (g.winnerId !== ev.winner) this._matchEnd(ev, true);
              return;
            }
            return this._matchEnd(ev, false);
          }
        }
      },

      _roundByRc(rc) {
        const rounds = this._currentGame?.rounds || [];
        for (let i = rounds.length - 1; i >= 0; i--) if (rounds[i].rc === rc) return rounds[i];
        return this._currentRound && this._currentRound.rc === rc ? this._currentRound : null;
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

      _setRoundWinner(r, ev) {
        r.winnerId = ev.winner;
        r.winnerName = ev.winner != null ? this.getScoreName(ev.winner) : null;
        r.endStep = ev.step;
        r.isTeamMode = ev.teams;
        r.winnerTeamPlayers = ev.teams && ev.winner != null ? this.getTeamPlayers(ev.winner) : undefined;
      },

      _roundEnd(ev) {
        const r = this._roundByRc(ev.round);
        if (r) this._setRoundWinner(r, ev);
        const winnerName = ev.winner != null ? this.getScoreName(ev.winner) : null;
        bonkverse.emit('roundEnd', { round: r?.roundNumber ?? this.roundNumber, step: ev.step, winnerId: ev.winner, winnerName, scores: ev.scores });
        bvLog('ROUND', `ROUND ${r?.roundNumber ?? this.roundNumber} END — ${winnerName ?? 'draw'}`);
      },

      _matchEnd(ev, correction) {
        this.matchOver = true;
        const winnerName = this.getScoreName(ev.winner);
        const g = this._currentGame;
        if (g) {
          g.winnerId = ev.winner;
          g.winnerName = winnerName;
          g.isTeamMode = ev.teams;
          g.winnerTeamPlayers = ev.teams ? this.getTeamPlayers(ev.winner) : undefined;
          g.abandoned = false;
          g.endedAt = Date.now();
          const snap = {};
          (ev.scores || []).forEach((v, i) => { if (v != null) snap[i] = v; });
          g.finalScores = snap;
        }
        if (correction) return;
        bonkverse.emit('matchEnd', { winnerId: ev.winner, winnerName, scores: ev.scores, gameNumber: g?.gameNumber ?? 0 });
        bvLog('MATCH', `MATCH END — ${winnerName}`);
      },

      noteLateCorrection(info) {
        this.lateCorrections++;
        if (this._currentRound) this._currentRound.lateCorrection = true;
        bonkverse.emit('lateCorrection', info);
        bvLog('DEBUG', `Late input re-simulated confirmed step ${info.step}; this round's stream may differ from other players'.`);
      },

      _publicEvent(ev) {
        return {
          step: ev.step, round: ev.round,
          victim: ev.victim, victimName: this.getName(ev.victim),
          killer: ev.killer, killerName: ev.killer != null ? this.getName(ev.killer) : null,
          assisters: ev.assisters || [], assisterNames: (ev.assisters || []).map((a) => this.getName(a)),
          deflectors: ev.deflectors || [], deflectorNames: (ev.deflectors || []).map((a) => this.getName(a)),
          via: ev.via, deathType: ev.deathType, cause: ev.cause,
        };
      },

      // Add a death to the counts, its round and the live feed.
      _count(ev, withFeed) {
        const pub = this._publicEvent(ev);
        const { victim, killer, assisters } = pub;
        bump(this.deaths, victim, 1);
        if (killer != null) {
          bump(this.kills, killer, 1);
          for (const a of assisters) bump(this.assists, a, 1);
          if (this.isTeamMode()) {
            const team = (this._lastKnownPlayers || this._players)?.[killer]?.team;
            if (team != null) bump(this.teamKills, team, 1);
          }
        }
        const record = {
          step: pub.step, killer, killerName: pub.killerName, victim, victimName: pub.victimName,
          assisters, assisterNames: pub.assisterNames, via: pub.via, cause: pub.cause, confirmed: false,
        };
        const round = this._roundByRc(ev.round) || this._currentRound;
        if (round) {
          round.kills.push(record);
          round.kills.sort((a, b) => a.step - b.step);
          record._round = round;
        }
        if (withFeed) this._feed(pub);
        if (milestones) this._applyMilestones(milestones.kill(pub.killerName ?? null, pub.victimName), ev.round);
        return record;
      },

      // Undo a death added by _count (a rollback changed it).
      _retract(live) {
        const { victim, killer, assisters = [] } = live.ev;
        milestones?.unkill(live.record.killerName ?? null);
        bump(this.deaths, victim, -1);
        if (killer != null) {
          bump(this.kills, killer, -1);
          for (const a of assisters) bump(this.assists, a, -1);
          if (this.isTeamMode()) {
            const team = (this._lastKnownPlayers || this._players)?.[killer]?.team;
            if (team != null) bump(this.teamKills, team, -1);
          }
        }
        const r = live.record._round;
        if (r) {
          const i = r.kills.indexOf(live.record);
          if (i >= 0) r.kills.splice(i, 1);
        }
        bvLog('DEBUG', `Rollback took back: ${live.record.killerName ?? '—'} → ${live.record.victimName} (step ${live.ev.step})`);
      },

      _feed(pub) {
        const assistText = pub.assisterNames.length ? ` (assist ${pub.assisterNames.join(', ')})` : '';
        let icon, msg, color;
        if (pub.killerName != null) {
          icon = '⚔️'; msg = `${pub.killerName} killed ${pub.victimName}${assistText}`; color = '#ff6b6b';
          bvLog('KILL', `${msg} — ${pub.cause}, ${pub.via}  [slot ${pub.killer} → ${pub.victim}]`);
        } else {
          icon = '💀'; msg = `${pub.victimName} died`; color = '#868e96';
          bvLog('KILL', `${pub.victimName} died (${pub.cause})  [slot ${pub.victim}]`);
        }
        this.pendingFeedEvents.push({ icon, msg, color, raw: pub });
        bonkverse.emit('killFeedEvent', { icon, msg, color, raw: pub });
      },
    };

    function bump(map, id, n) {
      const v = (map[id] || 0) + n;
      if (v > 0) map[id] = v;
      else delete map[id];
    }

    function sameDeath(a, b) {
      return a.killer === b.killer && a.cause === b.cause &&
        (a.assisters || []).join(',') === (b.assisters || []).join(',');
    }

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
    // their own shooter or a teammate. Arrow-on-arrow contacts are always on.
    let sideChannel = { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [], discWalls: [] };

    // How bouncy the platform in a contact is (its fixture's restitution;
    // bounce pads are above 1). The platform is whichever side isn't ours.
    function _restitution(fixture) {
      try {
        if (typeof fixture.GetRestitution === 'function') return fixture.GetRestitution();
        return fixture.m_restitution ?? null;
      } catch (_) { return null; }
    }

    // Dev builds ("Bonkverse (dev)"): log every contact that involves an
    // arrow, at most a few a second, to check what bonk reports.
    // Read when needed: core/version.js (which sets it) starts at the same
    // time as this script.
    const isDev = () => document.documentElement?.dataset?.bonkverseDev === '1';
    let _arrowLogBudget = 0;
    let _arrowLogReset = 0;
    function _debugArrowContact(a, b) {
      const now = Date.now();
      if (now - _arrowLogReset > 1000) { _arrowLogReset = now; _arrowLogBudget = 8; }
      if (_arrowLogBudget-- <= 0) return;
      const show = (u) => u.type === 'arrow' ? `arrow(#${u.arrayID} of ${tracker.getName(u.discID)})`
        : u.type === 'disc' ? `disc(${tracker.getName(u.arrayID)})` : u.type;
      bvLog('DEBUG', `contact: ${show(a)} ↔ ${show(b)}`);
    }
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
            sideChannel.arrowHits.push({ shooter: a.discID, victim: b.arrayID, arrow: a.arrayID });
          } else if (b.type === 'arrow' && a.type === 'disc') {
            sideChannel.arrowHits.push({ shooter: b.discID, victim: a.arrayID, arrow: b.arrayID });
          } else if (a.type === 'arrow' && b.type === 'arrow') {
            // Arrows bounce off each other (bonk never turns this off).
            // arrayID is the arrow's index in the state this step started from.
            sideChannel.arrowClashes.push({ a: a.discID, b: b.discID, ia: a.arrayID, ib: b.arrayID });
          } else if (a.type === 'arrow' || b.type === 'arrow') {
            // An arrow touching anything else: a platform (feats: wall bounce,
            // pad shot when the platform is a bounce pad).
            const arrowIsA = a.type === 'arrow';
            const arrow = arrowIsA ? a : b;
            const platform = arrowIsA ? contact.GetFixtureB() : contact.GetFixtureA();
            sideChannel.arrowWalls.push({ arrow: arrow.arrayID, shooter: arrow.discID, re: _restitution(platform) });
          } else if (a.type === 'disc' || b.type === 'disc') {
            // A player touching a platform (feats: pad boost kill).
            const discIsA = a.type === 'disc';
            const disc = discIsA ? a : b;
            const platform = discIsA ? contact.GetFixtureB() : contact.GetFixtureA();
            sideChannel.discWalls.push({ disc: disc.arrayID, re: _restitution(platform) });
          }
          if ((a.type === 'arrow' || b.type === 'arrow') && isDev()) _debugArrowContact(a, b);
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
        sideChannel = { bumps: [], arrowHits: [], arrowClashes: [], arrowWalls: [], discWalls: [] };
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

      // new Lobby(networkEngine, playerList, gameSettings, token): bonk keeps
      // one live playerList and calls lobby.updatePlayers() on every join,
      // leave, team change and ready (seen in the deobfuscated build).
      window.NewBonkLobby = function (...args) {
        const lobby = new _LobbyOLD(...args);
        window.__bvLobby = lobby;
        window.__bvLobbyArgs = { playerList: args[1], settings: args[2] };
        const _playersOLD = lobby.updatePlayers?.bind(lobby);
        if (_playersOLD) {
          lobby.updatePlayers = function (...pArgs) {
            const result = _playersOLD(...pArgs);
            try { bonkverse.emit('lobbyPlayers', {}); } catch (_) {}
            return result;
          };
        }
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
        tracker.newLobby(); // a new room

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
                tracker.onSessionEnd();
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
      tracker.onSessionEnd();
      debugFrames?.reset();
      gameDetector.reset();
      liveDetector.reset();
      confirmedFeats?.reset();
      liveFeats?.reset();
      shotTracker?.reset();
      liveShotTracker?.reset();
      tracker.startNewGame({ players, settings, joinedMidGame });
      tracker.localId = localId ?? null;
      if (tracker._currentGame && localId != null) {
        tracker._currentGame.meName = tracker.getName(localId);
        tracker._currentGame.meTeam = players?.[localId]?.team ?? null;
      }
      confirmed.seed(state, step, { settings });
      bonkverse.emit('gameStart', { step, joinedMidGame, mode: detector.classifyMode(settings) });
      bvLog('GAME', `MATCH START — Game ${tracker._currentGame?.gameNumber ?? '?'}${joinedMidGame ? ' (joined mid-game)' : ''}`);
    }
  };
})();

