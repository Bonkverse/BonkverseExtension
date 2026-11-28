/**
 * Bonkverse — version.js (isolated-world content script)
 *
 * Page scripts run in the MAIN world and can't read the manifest, so this
 * writes the extension's name and version onto <html> for them.
 */
(function () {
  const manifest = chrome.runtime.getManifest();
  const root = document.documentElement;
  if (!root) return;
  root.dataset.bonkverseVersion = manifest.version;
  root.dataset.bonkverseDev = /\(dev\)\s*$/.test(manifest.name) ? '1' : '0';
})();
