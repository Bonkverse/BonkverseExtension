(async function injectBonkverse() {
  const manifest = chrome.runtime.getManifest();

  const files = [
    "core/bonkverse-core.js",
    "core/game-hooks.js",
    "core/mod-loader.js",

    // Kill Tracker
    "mods/kill-tracker/ui.js",
    "mods/kill-tracker/mod.js",

    // ✅ Tournament Mod (ADD THESE)
    "mods/tournament/state.js",
    "mods/tournament/bracket.js",
    "mods/tournament/ui.js",
    "mods/tournament/mod.js",

    "inject.js"
  ];

  for (const file of files) {
    await new Promise((resolve) => {
      const script = document.createElement("script");

      script.src = chrome.runtime.getURL(file) + `?v=${manifest.version}`;

      script.onload = resolve;
      script.onerror = () => {
        console.error("Failed to load:", file);
        resolve();
      };

      (document.head || document.documentElement).appendChild(script);
    });
  }
})();