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

const allScripts = (m) => m.content_scripts.flatMap((c) => c.js || []);

test("release builds drop the (dev) suffix and dev-only mods", () => {
  const m = buildManifest(source, "chrome");
  assert.equal(m.name, "Bonkverse");
  const files = [...m.web_accessible_resources.flatMap((w) => w.resources), ...allScripts(m)];
  for (const d of DEV_ONLY_DIRS) {
    assert.ok(!files.some((r) => r.startsWith(d)), `${d} should not ship in release`);
  }
});

test("dev builds keep the (dev) name and dev-only mods", () => {
  const m = buildManifest(source, "chrome", { dev: true });
  assert.match(m.name, /\(dev\)$/);
  assert.ok(allScripts(m).some((r) => r.startsWith("mods/tournament")));
});

test("page scripts run in the MAIN world, core first and boot last", () => {
  const pageLists = source.content_scripts.filter((c) => c.world === "MAIN");
  assert.equal(pageLists.length, 2, "one list for the game frame, one for the main page");
  for (const cs of pageLists) {
    assert.equal(cs.js[0], "core/bonkverse-core.js");
    assert.equal(cs.js.at(-1), "boot.js");
    assert.equal(cs.run_at, "document_start");
  }
  const game = pageLists.find((c) => c.matches.some((u) => u.includes("gameframe")));
  assert.ok(game.js.includes("core/game-hooks.js"));
  assert.ok(game.all_frames, "the game runs in an iframe");
});

test("every file the manifest references exists", () => {
  const files = [
    ...allScripts(source),
    ...source.content_scripts.flatMap((c) => c.css || []),
    source.background.service_worker,
    "background/identity.js",
    "background/updates.js",
    source.action.default_popup,
    ...source.declarative_net_request.rule_resources.map((r) => r.path),
  ];
  for (const f of files) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} is missing`);
});

test("the alpha2s.js redirect points at a web-accessible runner", () => {
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, "rules.json"), "utf8"));
  const target = rules[0].action.redirect.extensionPath.replace(/^\//, "");
  assert.ok(fs.existsSync(path.join(ROOT, target)));
  const resources = source.web_accessible_resources.flatMap((w) => w.resources);
  assert.ok(resources.includes(target), "redirect targets must be web-accessible");
  assert.deepEqual(rules[0].condition.resourceTypes, ["script"], "fetch() of alpha2s.js must not be redirected");
});

test("firefox build uses background scripts and a gecko id", () => {
  const m = buildManifest(source, "firefox");
  assert.deepEqual(m.background, { scripts: ["background/identity.js", "background/updates.js", "background.js"] });
  assert.equal(m.browser_specific_settings.gecko.id, "bonkverse@bonkverse.io");
});

test("only permissions in use are declared", () => {
  // Permissions are added in the phase that first uses them (RFC-0007 5.11).
  // Phase 1: the alpha2s.js redirect needs declarativeNetRequest.
  // Phase 2b: the Kill Tracker's saved history needs storage.
  assert.deepEqual(source.permissions, ["declarativeNetRequestWithHostAccess", "storage"]);
});

test("firefox needs 128+ for MAIN-world content scripts", () => {
  assert.equal(buildManifest(source, "firefox").browser_specific_settings.gecko.strict_min_version, "140.0");
});

test("buildManifest does not mutate its input", () => {
  const before = JSON.stringify(source);
  buildManifest(source, "firefox");
  assert.equal(JSON.stringify(source), before);
});

test("release builds talk only to bonkverse.io; dev builds also to a local server", () => {
  const release = buildManifest(source, "chrome");
  assert.deepEqual(release.host_permissions, ["https://bonk.io/*", "https://bonkverse.io/*"]);
  const connect = release.content_scripts.find((c) => c.js.includes("core/connect-bridge.js"));
  assert.deepEqual(connect.matches, ["https://bonkverse.io/extension/connect/*"]);
  const dev = buildManifest(source, "chrome", { dev: true });
  assert.ok(dev.host_permissions.includes("http://localhost:8000/*"));
});

test("the connect bridge runs only on the connect page, the watcher only on bonk.io's top page", () => {
  const connect = source.content_scripts.find((c) => (c.js || []).includes("core/connect-bridge.js"));
  for (const url of connect.matches) assert.match(url, /\/extension\/connect\/\*$/);
  assert.equal(connect.world, undefined, "isolated world: the page can't reach the extension's messaging");
  const watcher = source.content_scripts.find((c) => (c.js || []).includes("core/identity-watcher.js"));
  assert.deepEqual(watcher.matches, ["https://bonk.io/*"]);
  assert.ok(watcher.exclude_matches.some((u) => u.includes("gameframe")));
  assert.equal(watcher.world, undefined);
  assert.ok(!watcher.all_frames);
});

test("firefox build declares the data it sends (Firefox's built-in consent)", () => {
  const gecko = buildManifest(source, "firefox").browser_specific_settings.gecko;
  assert.deepEqual(gecko.data_collection_permissions, { required: ["authenticationInfo"] });
  assert.equal(buildManifest(source, "chrome").browser_specific_settings, undefined);
});
