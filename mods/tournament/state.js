// mods/tournament/state.js

window.bonkverse = window.bonkverse || {};

window.bonkverse.tournament = {
  queue: [],
  maxPlayers: 8,
  status: "idle", // idle | waiting | running | finished
  bracket: [],
  round: 0,
};