const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { buildManifest, DEV_ONLY_DIRS } = require("../build.js");

const ROOT = path.join(__dirname, "..");
const source = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

test("manifest.json is the only version source", () => {
  for (const target of ["chrome", "firefox"]) {
    assert.equal(buildManifest(source, target).version, source.version);
  }
  assert.equal(pkg.version, source.version, "package.json version should match manifest.json");
});

test("release builds drop the (dev) suffix and dev-only mods", () => {
  const m = buildManifest(source, "chrome");
  assert.equal(m.name, "Bonkverse");
  const resources = m.web_accessible_resources.flatMap((w) => w.resources);
  for (const d of DEV_ONLY_DIRS) {
    assert.ok(!resources.some((r) => r.startsWith(d)), `${d} should not be web-accessible in release`);
  }
});

test("dev builds keep the (dev) name and dev-only mods", () => {
  const m = buildManifest(source, "chrome", { dev: true });
  assert.match(m.name, /\(dev\)$/);
  const resources = m.web_accessible_resources.flatMap((w) => w.resources);
  assert.ok(resources.some((r) => r.startsWith("mods/tournament")));
});

test("firefox build uses background scripts and a gecko id", () => {
  const m = buildManifest(source, "firefox");
  assert.deepEqual(m.background, { scripts: ["background.js"] });
  assert.equal(m.browser_specific_settings.gecko.id, "bonkverse@bonkverse.io");
});

test("no unused permissions are declared", () => {
  // Permissions are added in the phase that first uses them (RFC-0007 5.11).
  assert.deepEqual(source.permissions, []);
});

test("buildManifest does not mutate its input", () => {
  const before = JSON.stringify(source);
  buildManifest(source, "firefox");
  assert.equal(JSON.stringify(source), before);
});
