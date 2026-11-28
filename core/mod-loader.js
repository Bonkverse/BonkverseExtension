/**
 * Bonkverse — mod-loader.js (main page)
 *
 * Starts every registered mod, and shows a short toast once the game frame
 * reports whether its hooks loaded (hooksStatus, RFC-0007 5.2):
 *
 *   ok       "Bonkverse ready"
 *   partial  "Bonkverse ready — some features are off for this bonk.io version"
 *   safe     "Bonkverse is waiting for an update…" (stays longer; game unaffected)
 */
(function () {
  if (!window.bonkverse) return;

  const MESSAGES = {
    ok: { text: "Bonkverse ready", ms: 3000, border: "#009688" },
    partial: {
      text: "Bonkverse ready — some features are off for this bonk.io version",
      ms: 6000,
      border: "#c58b1b",
    },
    safe: {
      text: "Bonkverse is waiting for an update for this bonk.io version. The game runs normally; tracking is off.",
      ms: 10000,
      border: "#c0392b",
    },
  };

  function whenBody(fn) {
    if (document.body) return fn();
    const observer = new MutationObserver(() => {
      if (document.body) {
        observer.disconnect();
        fn();
      }
    });
    observer.observe(document.documentElement, { childList: true });
  }

  function showToast(status) {
    const msg = MESSAGES[status.status] || MESSAGES.ok;
    whenBody(() => {
      document.getElementById("bonkverseStatusToast")?.remove();
      const toast = document.createElement("div");
      toast.id = "bonkverseStatusToast";
      toast.setAttribute("role", "status");
      Object.assign(toast.style, {
        position: "fixed",
        top: "20px",
        right: "20px",
        maxWidth: "320px",
        background: "#1a2733",
        color: "white",
        padding: "12px 18px",
        borderRadius: "8px",
        fontFamily: "Jost, system-ui, sans-serif",
        fontSize: "14px",
        lineHeight: "1.35",
        zIndex: "999999",
        boxShadow: "0 8px 30px rgba(0,0,0,0.4)",
        border: `2px solid ${msg.border}`,
      });
      const version = window.bonkverse.version;
      toast.textContent = msg.text;
      const small = document.createElement("div");
      Object.assign(small.style, { opacity: "0.6", fontSize: "12px", marginTop: "4px" });
      small.textContent = `v${version}`;
      if (status.status !== "ok" && status.reason) small.title = status.reason;
      toast.appendChild(small);
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), msg.ms);
    });
  }

  window.bonkverse.loadMods = function loadMods() {
    console.log("[Bonkverse] Loading mods...");

    // Sticky event: fires right away if the game frame already reported.
    window.bonkverse.on("hooksStatus", showToast);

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
