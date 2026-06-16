// mods/tournament/ui.js

(function () {
  if (window.top !== window) return;

  // ================= UTILS =================

  function wait(ms) {
    return new Promise(res => setTimeout(res, ms));
  }

  function generateFakePlayers(n) {
    return Array.from({ length: n }, (_, i) => `Player${i + 1}`);
  }

  // ================= UI SETUP =================

  function createTournamentUI() {
    if (document.getElementById("bonkverseTournamentPanel")) return;

    const backdrop = document.createElement("div");
    backdrop.id = "tourneyBackdrop";

    const panel = document.createElement("div");
    panel.id = "bonkverseTournamentPanel";

    panel.innerHTML = `
      <h2>🏆 Bonkverse Tournaments</h2>

      <div class="tourney-header" id="tourneyStatus">Status: Idle</div>
      <div class="tourney-header" id="tourneyQueue">Players: 0 / 8</div>

      <div style="margin-bottom:10px;">
        <button class="tourney-btn" id="joinTourneyBtn">Join Queue</button>
        <button class="tourney-btn" id="fillQueueBtn">Fill Queue (DEV)</button>
      </div>

      <div id="tourneyBracket"></div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(panel);

    panel.style.display = "none";
    backdrop.style.display = "none";

    document.getElementById("joinTourneyBtn").onclick = joinQueue;

    document.getElementById("fillQueueBtn").onclick = () => {
      const t = window.bonkverse.tournament;
      t.queue = generateFakePlayers(t.maxPlayers);
      startTournament();
    };

    attachIframeKeyListener();
  }

  // ================= TOGGLE =================

  function toggleTournamentUI(force = null) {
    const panel = document.getElementById("bonkverseTournamentPanel");
    const backdrop = document.getElementById("tourneyBackdrop");

    const visible = panel.style.display === "block";
    const show = force !== null ? force : !visible;

    panel.style.display = show ? "block" : "none";
    backdrop.style.display = show ? "block" : "none";
  }

  // ================= KEY (iframe FIX) =================

  function attachIframeKeyListener() {
    const iframe = document.getElementById("maingameframe");

    if (!iframe) {
      setTimeout(attachIframeKeyListener, 500);
      return;
    }

    function handleKey(e) {
      if (e.key.toLowerCase() !== "t") return;

      const active = e.target.ownerDocument.activeElement;

      if (
        active &&
        (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.isContentEditable)
      ) {
        return; // 🚫 ignore typing inside game/chat
      }

      e.preventDefault();
      e.stopPropagation();

      toggleTournamentUI();
    }

    function tryAttach() {
      try {
        iframe.contentDocument.addEventListener("keydown", handleKey, true);
      } catch {}
    }

    iframe.addEventListener("load", tryAttach);
    tryAttach();
  }

  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "t") return;

    const active = document.activeElement;

    if (
      active &&
      (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.isContentEditable)
    ) {
      return; // 🚫 ignore typing
    }

    e.preventDefault();
    e.stopPropagation();

    toggleTournamentUI();
  });

  // ================= UI UPDATE =================

  function updateTournamentUI() {
    const t = window.bonkverse.tournament;

    document.getElementById("tourneyQueue").innerText =
      `Players: ${t.queue.length} / ${t.maxPlayers}`;

    document.getElementById("tourneyStatus").innerText =
      `Status: ${t.status}`;
  }

  // ================= SPLASH (INSIDE PANEL) =================

  function showTournamentSplash() {
    const container = document.getElementById("tourneyBracket");

    container.innerHTML = `
      <div class="tourney-panel-splash">
        <div class="tourney-title">🏆 Tournament Starting</div>
        <div class="tourney-sub">Generating bracket...</div>
      </div>
    `;
  }

  // ================= BRACKET =================

  function renderBracket() {
    const t = window.bonkverse.tournament;
    const container = document.getElementById("tourneyBracket");

    container.innerHTML = "";

    const wrapper = document.createElement("div");
    wrapper.className = "bracket-wrapper";

    t.bracket.forEach((round, r) => {
      const col = document.createElement("div");
      col.className = "round-column";

      col.innerHTML = `<div class="round-title">Round ${r + 1}</div>`;

      round.forEach((match, m) => {
        const box = document.createElement("div");
        box.className = "match-box spawn";

        if (r < t.bracket.length - 1) box.classList.add("has-next");
        if (match.winner) box.classList.add("match-complete");

        box.innerHTML = `
          <div class="player ${
            match.winner === match.p1
              ? `winner ${match.justWon ? "animate-win" : ""}`
              : ""
          }">
            ${match.p1 || "?"}
          </div>
          <div class="player ${
            match.winner === match.p2
              ? `winner ${match.justWon ? "animate-win" : ""}`
              : ""
          }">
            ${match.p2 || "?"}
          </div>
        `;

        col.appendChild(box);
      });

      wrapper.appendChild(col);
    });

    container.appendChild(wrapper);
  }

  // ================= SIMULATION =================

  async function simulateMatch(match, r, m) {
    await wait(1200);

    const winner = Math.random() > 0.5 ? match.p1 : match.p2;

    match.winner = winner;
    match.justWon = true;

    advanceWinner(winner, r, m);

    renderBracket();

    setTimeout(() => {
      match.justWon = false;
    }, 200);
  }

  async function runTournamentSimulation() {
    const t = window.bonkverse.tournament;

    for (let r = 0; r < t.bracket.length; r++) {
      for (let m = 0; m < t.bracket[r].length; m++) {
        await simulateMatch(t.bracket[r][m], r, m);
      }
    }

    const final = t.bracket.at(-1)[0];
    showWinnerScreen(final.winner);
  }

  // ================= WINNER PANEL =================

  function showWinnerScreen(winner) {
    const container = document.getElementById("tourneyBracket");

    container.innerHTML = `
      <div class="tourney-winner-panel">
        🏆 WINNER 🏆
        <div class="winner-name">${winner}</div>
      </div>
    `;
  }

  // ================= JOIN =================

  function joinQueue() {
    const t = window.bonkverse.tournament;
    const player =
      document.querySelector(".newbonklobby_playername")?.innerText ||
      "Unknown";

    if (t.queue.includes(player)) return;

    t.queue.push(player);
    t.status = "waiting";

    updateTournamentUI();

    if (t.queue.length === t.maxPlayers) {
      startTournament();
    }
  }

  // ================= STYLES =================

  const style = document.createElement("style");
  style.textContent = `
#tourneyBackdrop {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.6);
  backdrop-filter: blur(3px);
  z-index:2147483646;
}

#bonkverseTournamentPanel {
  position: fixed;
  top:50%; left:50%;
  transform:translate(-50%,-50%);
  width:700px;
  padding:16px;
  border-radius:12px;
  background: hsla(212,40%,20%,0.9);
  border:3px solid #009688;
  box-shadow:0 0 20px #009688;
  color:#ddd;
  z-index:2147483647;
}

/* SPLASH */
.tourney-panel-splash {
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  height:300px;
  animation:fadeIn .4s ease;
}

/* BRACKET */
.bracket-wrapper { display:flex; gap:40px; }
.round-column { display:flex; flex-direction:column; }
.round-title { color:#00e6c3; margin-bottom:10px; }

/* MATCH */
.match-box {
  background:rgba(0,0,0,0.4);
  border:2px solid #009688;
  border-radius:6px;
  padding:6px;
  margin-bottom:20px;
  width:140px;
  transition:all .3s;
}

.match-box.spawn {
  transform:scale(.6);
  opacity:0;
  animation:popIn .3s forwards;
}

@keyframes popIn {
  to { transform:scale(1); opacity:1; }
}

/* PLAYER */
.player {
  padding:4px;
  font-size:12px;
  position:relative;
  overflow:hidden;
}

.player.winner {
  color:#00ffcc;
}

/* WIN ANIMATION */
.player.animate-win {
  animation:winnerPop .4s ease;
}

@keyframes winnerPop {
  0% { transform:scale(.9); opacity:.5; }
  100% { transform:scale(1); opacity:1; }
}

.player.animate-win::after {
  content:"";
  position:absolute;
  inset:0;
  background:linear-gradient(90deg,transparent,#00ffcc,transparent);
  animation:sweep .6s ease;
}

@keyframes sweep {
  from { transform:translateX(-100%); }
  to { transform:translateX(100%); }
}

/* BOX GLOW */
.match-box.match-complete {
  animation:glow 1.5s ease;
}

@keyframes glow {
  0% { box-shadow:0 0 0 #00ffcc; }
  50% { box-shadow:0 0 20px #00ffcc; }
  100% { box-shadow:0 0 6px #00ffcc; }
}

/* WINNER PANEL */
.tourney-winner-panel {
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  height:300px;
}

.winner-name {
  font-size:28px;
  color:gold;
  margin-top:10px;
}
`;
  document.head.appendChild(style);

  // ================= EXPORT =================

  window.BonkverseTournamentUI = {
    attach: createTournamentUI,
    render: renderBracket,
    update: updateTournamentUI,
    splash: showTournamentSplash,
    simulate: runTournamentSimulation,
    toggle: toggleTournamentUI
  };
})();