(function () {
  if (!window.bonkverse) return;

  const killTrackerMod = {
    name: "Kill Tracker",

    init(bonkverse) {
      function boot() {
        if (
          document.body &&
          window.BonkverseKillTrackerUI &&
          typeof window.BonkverseKillTrackerUI.attach === "function"
        ) {
          window.BonkverseKillTrackerUI.attach();
          bonkverse.emit("modLoaded", { name: "Kill Tracker" });
        } else {
          setTimeout(boot, 50);
        }
      }

      if (window.top === window) {
        boot();
      }
    }
  };

  window.bonkverse.registerMod(killTrackerMod);
})();