#!/usr/bin/env node
/**
 * Bonkverse Extension Build Script
 *
 * manifest.json at the repo root is the single source of truth (it's also
 * what you load with "Load unpacked" during development). This script copies
 * it into per-browser builds and applies only the browser differences.
 *
 * Usage:
 *   node build.js chrome           → dist/chrome/   (release)
 *   node build.js firefox          → dist/firefox/  (release)
 *   node build.js all              → both
 *   add --dev to keep dev-only mods (the Tournament prototype) and the
 *   "(dev)" name suffix.
 */

const fs = require("fs");
const path = require("path");

const ROOT = __dirname;

// Mods that only ship in dev builds (RFC-0007: the Tournament prototype is
// removed from release builds until the matchmaking/tournaments RFC).
const DEV_ONLY_DIRS = ["mods/tournament"];

// Files and folders copied into every build.
const FILES = ["background.js", "boot.js", "rules.json", "popup.html", "popup.js", "popup.css", "NOTICE"];
const DIRS = ["icons", "background", "core", "mods", "fonts"];

// Background scripts in load order. Chrome's service worker loads the
// rest itself (importScripts in background.js); Firefox gets the list.
const BACKGROUND_SCRIPTS = ["background/identity.js", "background/updates.js", "background.js"];

// Dev builds also talk to a local Bonkverse (`manage.py runserver`).
const isDevHost = (pattern) => pattern.startsWith("http://localhost");

function readSourceManifest() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
}

/**
 * Build the manifest for one target. Pure function so tests can call it.
 * @param {object} source  the parsed root manifest.json
 * @param {"chrome"|"firefox"} target
 * @param {{dev?: boolean}} opts
 */
function buildManifest(source, target, opts = {}) {
  const dev = Boolean(opts.dev);
  const m = JSON.parse(JSON.stringify(source));

  m.name = dev ? m.name : m.name.replace(/\s*\(dev\)\s*$/, "");

  if (!dev) {
    const isDevOnly = (p) => DEV_ONLY_DIRS.some((d) => p === d || p.startsWith(d + "/"));
    for (const war of m.web_accessible_resources || []) {
      war.resources = war.resources.filter((r) => !isDevOnly(r));
    }
    for (const cs of m.content_scripts || []) {
      if (cs.js) cs.js = cs.js.filter((f) => !isDevOnly(f));
      if (cs.matches) cs.matches = cs.matches.filter((p) => !isDevHost(p));
    }
    m.host_permissions = (m.host_permissions || []).filter((p) => !isDevHost(p));
  }

  if (target === "firefox") {
    m.background = { scripts: BACKGROUND_SCRIPTS };
    m.browser_specific_settings = {
      gecko: {
        id: "bonkverse@bonkverse.io",
        // 140: the first Firefox that shows the data consent below at install
        // (128 was the first with MAIN-world content scripts, RFC-0007 5.1).
        strict_min_version: "140.0",
        // Firefox's built-in data consent, required for new add-ons on AMO
        // since 2025-11-03 (store/LISTING.md). The extension sends Bonkverse
        // the sign-in tokens bonk.io gives your browser, which say who you
        // are on bonk.io: "authentication information".
        data_collection_permissions: { required: ["authenticationInfo"] },
      },
    };
  } else if (target !== "chrome") {
    throw new Error(`Unknown target: ${target}`);
  }
  return m;
}

function copyDir(src, dest, skip) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const srcPath = path.join(src, entry.name);
    const rel = path.relative(ROOT, srcPath).split(path.sep).join("/");
    if (skip(rel)) continue;
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(srcPath, destPath, skip);
    else fs.copyFileSync(srcPath, destPath);
  }
}

function build(target, opts = {}) {
  const manifest = buildManifest(readSourceManifest(), target, opts);
  const outDir = path.join(ROOT, "dist", target);
  console.log(`\nBuilding ${target}${opts.dev ? " (dev)" : ""} v${manifest.version} → dist/${target}/`);

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

  for (const f of FILES) {
    const src = path.join(ROOT, f);
    if (!fs.existsSync(src)) {
      console.warn(`  ⚠  Skipping missing file: ${f}`);
      continue;
    }
    fs.copyFileSync(src, path.join(outDir, f));
  }

  const skip = (rel) => !opts.dev && DEV_ONLY_DIRS.some((d) => rel === d || rel.startsWith(d + "/"));
  for (const d of DIRS) copyDir(path.join(ROOT, d), path.join(outDir, d), skip);

  // Firefox serves extension files from moz-extension://, not chrome-extension://.
  if (target === "firefox") {
    const css = path.join(outDir, "fonts", "jost.css");
    fs.writeFileSync(css, fs.readFileSync(css, "utf8").replaceAll("chrome-extension://", "moz-extension://"));
  }

  console.log(`  ✅ ${target} build complete`);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dev = args.includes("--dev");
  const target = args.find((a) => !a.startsWith("--")) || "all";
  const targets = target === "all" ? ["chrome", "firefox"] : [target];
  for (const t of targets) build(t, { dev });
}

module.exports = { buildManifest, DEV_ONLY_DIRS, BACKGROUND_SCRIPTS };
