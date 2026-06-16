function generateBracket(players) {
  const shuffled = [...players].sort(() => Math.random() - 0.5);
  const rounds = [];

  let current = shuffled;

  while (current.length > 1) {
    const round = [];

    for (let i = 0; i < current.length; i += 2) {
      round.push({
        p1: current[i],
        p2: current[i + 1] || null,
        winner: null
      });
    }

    rounds.push(round);
    current = new Array(round.length);
  }

  return rounds;
}

function startTournament() {
  const t = window.bonkverse.tournament;

  // reset state
  const players = [...t.queue];
  t.queue = [];

  t.status = "running";
  t.bracket = [];
  t.round = 0;

  BonkverseTournamentUI.splash();

  setTimeout(() => {
    t.bracket = generateBracket(players);

    BonkverseTournamentUI.update();
    BonkverseTournamentUI.render();
    BonkverseTournamentUI.toggle(true);

    BonkverseTournamentUI.simulate();
  }, 2000);
}

function advanceWinner(winner, r, m) {
  const t = window.bonkverse.tournament;
  const next = t.bracket[r + 1];
  if (!next) return;

  const idx = Math.floor(m / 2);
  const match = next[idx];

  if (!match.p1) {
    match.p1 = winner;
  } else if (!match.p2) {
    match.p2 = winner;
  }
}