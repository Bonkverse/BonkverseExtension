#!/usr/bin/env node
/**
 * Bonkverse Extension Build Script
 * 
 * Usage:
 *   node build.js chrome    → builds dist/chrome/
 *   node build.js firefox   → builds dist/firefox/
 *   node build.js all       → builds both
 */

const fs = require("fs");
const path = require("path");

const TARGET = process.argv[2] || "all";

// ── Shared base (everything in manifest.json except background) ──────────────
const base = {
  manifest_version: 3,
  name: "Bonkverse",
  version: "1.0.0",
  description: "Bonkverse extension for Bonk.io enhancements and stats tracking",
  icons: {
    16: "icons/icon16.png",
    32: "icons/icon32.png",
    48: "icons/icon48.png",
    128: "icons/icon128.png",
  },
  permissions: ["storage", "scripting"],
  host_permissions: ["https://bonk.io/*"],
  action: {
    default_popup: "popup.html",
    default_icon: {
      16: "icons/icon16.png",
      32: "icons/icon32.png",
    },
  },
  content_scripts: [
    {
      matches: ["https://bonk.io/*"],
      js: ["content.js"],
      run_at: "document_start",
      all_frames: true,
    },
  ],
  web_accessible_resources: [
    {
      resources: [
        "core/*",
        "mods/kill-tracker/*",
        "mods/tournament/*",
        "inject.js",
      ],
      matches: ["https://bonk.io/*"],
    },
  ],
};

// ── Browser-specific overrides ───────────────────────────────────────────────
const targets = {
  chrome: {
    ...base,
    background: {
      service_worker: "background.js",
    },
  },

  firefox: {
    ...base,
    background: {
      scripts: ["background.js"],
    },
    browser_specific_settings: {
      gecko: {
        id: "bonkverse@bonkverse.io",
        strict_min_version: "109.0",
      },
    },
  },
};

// ── File copy helpers ─────────────────────────────────────────────────────────
function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyFile(src, dest) {
  if (!fs.existsSync(src)) {
    console.warn(`  ⚠  Skipping missing file: ${src}`);
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

// ── Build a single target ─────────────────────────────────────────────────────
function build(targetName) {
  const manifest = targets[targetName];
  if (!manifest) {
    console.error(`Unknown target: ${targetName}. Use chrome, firefox, or all.`);
    process.exit(1);
  }

  const outDir = path.join("dist", targetName);
  console.log(`\nBuilding ${targetName} → ${outDir}/`);

  // Clean output dir
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  // Write manifest
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2)
  );
  console.log("  ✓  manifest.json");

  // Copy source files
  const filesToCopy = [
    "background.js",
    "content.js",
    "inject.js",
    "popup.html",
    "popup.js",
    "popup.css",
  ];
  for (const f of filesToCopy) {
    copyFile(f, path.join(outDir, f));
    console.log(`  ✓  ${f}`);
  }

  // Copy directories
  for (const dir of ["icons", "core", "mods"]) {
    copyDir(dir, path.join(outDir, dir));
    console.log(`  ✓  ${dir}/`);
  }

  console.log(`  ✅ ${targetName} build complete`);
}

// ── Entry point ───────────────────────────────────────────────────────────────
if (TARGET === "all") {
  build("chrome");
  build("firefox");
} else {
  build(TARGET);
}