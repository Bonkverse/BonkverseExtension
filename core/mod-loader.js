(function () {
  if (!window.bonkverse) return;

  function showStartupPopup() {
    function createPopup() {
      const popup = document.createElement("div");

      popup.style.position = "fixed";
      popup.style.top = "20px";
      popup.style.right = "20px";
      popup.style.background = "#1a2733";
      popup.style.color = "white";
      popup.style.padding = "12px 18px";
      popup.style.borderRadius = "8px";
      popup.style.fontFamily = "Jost, system-ui, sans-serif";
      popup.style.zIndex = "999999";
      popup.style.boxShadow = "0 8px 30px rgba(0,0,0,0.4)";
      popup.style.border = "2px solid #009688";

      popup.innerHTML = `
        ⚡ Bonkverse Loaded<br>
        Version: ${window.bonkverse.version}
      `;

      document.body.appendChild(popup);

      setTimeout(() => popup.remove(), 3000);
    }

    // wait for body (important)
    if (document.body) {
      createPopup();
    } else {
      const observer = new MutationObserver(() => {
        if (document.body) {
          observer.disconnect();
          createPopup();
        }
      });
      observer.observe(document.documentElement, { childList: true });
    }
  }

  window.bonkverse.loadMods = function loadMods() {
    
    console.log("[Bonkverse] Loading mods...");
    showStartupPopup();

    for (const mod of window.bonkverse.mods) {
      try {
        if (typeof mod.init === "function") {
          mod.init(window.bonkverse);
          console.log(`[Bonkverse] Loaded mod: ${mod.name}`);
        }
      } catch (err) {
        console.error(`[Bonkverse] Failed to load mod: ${mod.name}`, err);
      }
    }
  };
})();