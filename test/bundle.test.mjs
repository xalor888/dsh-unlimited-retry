/**
 * Bundle-shape tests: the manifest, the patch, and the display resources must
 * all agree with what the Loader and the Plugin Manager actually read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (name) => readFile(join(root, name), "utf8");

test("the manifest declares the bundle patch, the client half, and every runtime file", async () => {
  const manifest = JSON.parse(await read("package.json"));
  assert.equal(manifest.name, "dsh-unlimited-retry");
  assert.equal(manifest.version, "6.2.0", "the 0.4 host adaptation is a minor release");
  assert.equal(manifest.type, "module");
  assert.equal(manifest.dsh.bundle.patch, "./cordis.patch.yml");
  assert.equal(manifest.dsh.client.platform, "web");
  // The settings page must be available as soon as the page boots.
  assert.equal(manifest.dsh.client.immediately, true);

  assert.equal(manifest.exports["."], "./index.js");
  assert.equal(manifest.exports["./client"], "./client.js");
  assert.equal(manifest.exports["./locale/*.json"], "./locale/*.json");
  assert.equal(manifest.exports["./icon"], "./icon.svg");

  for (const required of ["index.js", "src", "client.js", "cordis.patch.yml", "icon.svg"]) {
    assert.ok(manifest.files.includes(required), `${required} must be published`);
  }
  // `files` publishes the whole `src` tree, so every host module ships by
  // directory rather than by an entry that can drift out of sync. Assert the
  // two v6 additions are covered by that rule (an explicit per-file list that
  // forgot them would still pass a directory check, so both shapes are read).
  for (const module of ["src/host/sessions.js", "src/host/command.js"]) {
    const published = manifest.files.includes(module)
      || manifest.files.some((entry) => entry === "src" || entry === "src/" || entry === "src/**" || entry === "src/**/*");
    assert.ok(published, `${module} must be in the published tarball`);
  }
  for (const file of [
    "index.js",
    "client.js",
    "cordis.patch.yml",
    "icon.svg",
    "locale/en.json",
    "locale/zh.json",
    // The v6 host split: every module the public entry imports must ship.
    "src/host/constants.js",
    "src/host/classify.js",
    "src/host/config.js",
    "src/host/backoff.js",
    "src/host/stats.js",
    "src/host/policy.js",
    "src/host/http.js",
    // v6 additions: the per-session view and the human /retry command.
    "src/host/sessions.js",
    "src/host/command.js",
  ]) {
    await stat(join(root, file));
  }
});

test("the client activation order names only real Harness client packages", async () => {
  const manifest = JSON.parse(await read("package.json"));
  const allowed = new Set([
    "@deepseek-ai/dsh-client-store",
    "@deepseek-ai/dsh-client-ui-react",
    "@deepseek-ai/dsh-client-locale",
    "@deepseek-ai/dsh-client-ui-slots",
    "@deepseek-ai/dsh-client-ui-settings-general",
    "@deepseek-ai/dsh-client-ui-settings",
    "@deepseek-ai/dsh-client-ui-conversation",
    "@deepseek-ai/dsh-client-ui-session-panel",
    "@deepseek-ai/dsh-client-ui-session",
    "@deepseek-ai/dsh-client-ui-chat",
  ]);
  for (const specifier of manifest.dsh.client.inject) {
    assert.ok(allowed.has(specifier), `unexpected activation dependency: ${specifier}`);
  }
  assert.equal(manifest.dsh.client.inject.length, 8, "v6 activates eight client packages");
  // The v6 panel renders through the official React/locale/slots/settings and
  // session surfaces; a silently dropped activation dependency turns a page blank.
  assert.deepEqual(manifest.dsh.client.inject, [
    "@deepseek-ai/dsh-client-ui-react",
    "@deepseek-ai/dsh-client-locale",
    "@deepseek-ai/dsh-client-ui-slots",
    "@deepseek-ai/dsh-client-ui-settings-general",
    "@deepseek-ai/dsh-client-ui-conversation",
    "@deepseek-ai/dsh-client-ui-session-panel",
    "@deepseek-ai/dsh-client-ui-session",
    "@deepseek-ai/dsh-client-ui-chat",
  ]);
});

test("the bundled patch inserts exactly the row the host module answers to", async () => {
  const patch = await read("cordis.patch.yml");
  assert.match(patch, /- insert:/);
  assert.match(patch, /id: unlimited-retry/);
  assert.match(patch, /name: dsh-unlimited-retry/);

  const plugin = await import("../index.js");
  assert.equal(plugin.name, "unlimited-retry", "the row id and the plugin name must agree");
});

test("the bundled patch states every config field, because an override replaces the whole config", async (t) => {
  const plugin = await import("../index.js");
  const patch = await read("cordis.patch.yml");

  // The schema is built from a schemastery copy that ships with the Harness. CI
  // has no Harness, so there is nothing to compare against there — that is a
  // missing prerequisite, not a passing assertion. The patch's own completeness
  // is still checked below from the full documented key list, so coverage never
  // silently drops.
  const fields = plugin.Config === undefined
    ? ["autoRetry", "maxAttempts", "initialDelayMs", "maxDelayMs", "jitterRatio",
       "retryWithoutProviderPolicy", "classifyTransientFailures", "retryCodes", "retryAllCodes",
       "maxRetriesPerTurn", "maxRetryTimePerTurnMs", "excludeCodes",
       "recordSessionEvents", "log", "markerFile"]
    : Object.keys(plugin.Config.dict ?? {});
  if (plugin.Config === undefined) {
    t.diagnostic("no Harness schemastery available; checking the patch against the known field list");
  }
  assert.equal(fields.length, 15, "the v5 config surface is fifteen keys");
  for (const key of fields) {
    assert.match(patch, new RegExp(`\\n\\s+${key}:`), `bundled patch must restate ${key}`);
  }
});

test("display metadata describes the capability in both shipped locales", async () => {
  for (const language of ["en", "zh"]) {
    const locale = JSON.parse(await read(`locale/${language}.json`));
    assert.equal(typeof locale.meta.title, "string");
    assert.equal(typeof locale.meta.description, "string");
    assert.ok(locale.meta.title.length > 0 && locale.meta.title.length < 60);
    assert.ok(locale.meta.description.length > 20, "the description must actually describe the plugin");
    assert.doesNotMatch(locale.meta.title, /My |template|lorem/i);
  }
  const en = JSON.parse(await read("locale/en.json"));
  const zh = JSON.parse(await read("locale/zh.json"));
  assert.notEqual(en.meta.title, zh.meta.title, "the Chinese title is translated, not copied");
});

test("the icon is a real SVG within the size budget", async () => {
  const svg = await read("icon.svg");
  assert.match(svg, /^<svg[\s>]/);
  assert.match(svg, /viewBox="0 0 64 64"/);
  assert.match(svg, /<\/svg>\s*$/);
  const info = await stat(join(root, "icon.svg"));
  assert.ok(info.size < 256 * 1024, "icons must stay under 256 KiB");
  assert.ok(info.size > 200, "the icon must not be an empty placeholder");
});

test("the host module imports nothing outside Node and the Harness", async () => {
  // The v5 host is `index.js` plus a local `src/host/` tree. A relative import
  // inside that tree is a first-party module, not a runtime dependency, so the
  // rule is: Node builtins, Harness packages, and this package's own files.
  const modules = (await readdir(join(root, "src", "host")))
    .filter((name) => name.endsWith(".js"))
    .map((name) => `src/host/${name}`)
    .sort();
  assert.ok(modules.length >= 9, "the documented v6 host modules must all be present");
  for (const required of ["src/host/sessions.js", "src/host/command.js"]) {
    assert.ok(modules.includes(required), `${required} must ship with the host half`);
  }

  for (const file of ["index.js", ...modules]) {
    const source = await read(file);
    const specifiers = [
      ...source.matchAll(/(?:^|\s)import\(\s*["']([^"']+)["']\s*\)/g),
      ...source.matchAll(/(?:^|\n)import\s+[^;]*?from\s+["']([^"']+)["']/g),
    ].map((match) => match[1]);
    for (const specifier of specifiers) {
      assert.ok(
        specifier.startsWith("node:")
          || specifier.startsWith("./")
          || specifier.startsWith("../")
          || specifier.startsWith("@deepseek-ai/"),
        `${file}: unexpected host dependency: ${specifier}`,
      );
    }
    if (file === "index.js") {
      // The public entry owns lifecycle only; its first-party imports must be
      // exactly the split host modules, never a stray local helper.
      for (const specifier of specifiers.filter((entry) => entry.startsWith("./"))) {
        assert.match(specifier, /^\.\/src\/host\/[a-z]+\.js$/, `index.js: unexpected local import ${specifier}`);
      }
    }
  }
});

test("the README documents the retry ladder and the unbounded default", async () => {
  for (const file of ["README.md", "README.zh.md"]) {
    const text = await read(file);
    assert.ok(text.length > 1500, `${file} must be real documentation`);
  }
  const zh = await read("README.zh.md");
  assert.match(zh, /无限重试|重试/);
  assert.match(zh, /excludeCodes/);
  assert.match(zh, /maxDelayMs/);

  const en = await read("README.md");
  assert.match(en, /excludeCodes/);
  assert.match(en, /maxAttempts/);
});

test("a LICENSE file ships with the package", async () => {
  const text = await read("LICENSE");
  assert.match(text, /MIT License/);
  assert.match(text, /Permission is hereby granted/);
});

// ---------------------------------------------------------------------------
// README badges.
//
// A broken badge is invisible in review and obvious to every visitor: the wrong
// shields.io endpoint renders a red "404 badge not found" rather than failing
// anything. The `dependency-version` endpoint was used for a while to show
// `engines.node`, which it cannot do — it queries a dependency version.
// ---------------------------------------------------------------------------

test("every README carries its headline badges", async () => {
  for (const file of ["README.md", "README.zh.md"]) {
    const text = await read(file);
    const badges = [...text.matchAll(/https:\/\/img\.shields\.io(\/[^)\s]*)/g)].map((match) => match[1]);
    assert.ok(badges.length >= 3, `${file} should carry the headline badges`);
  }
});

test("the manifest declares the DSH range the host enforces", async () => {
  const manifest = JSON.parse(await read("package.json"));
  const range = manifest.engines?.dsh;
  assert.equal(typeof range, "string", "engines.dsh is what the host's compatibility preflight reads");
  assert.equal(
    range,
    ">=0.3.0-0 <0.4.0-0 || >=0.4.0-alpha.2 <0.5.0-0",
    "6.2.0 keeps the 0.3 line and adds the 0.4 line it was verified against",
  );

  const semver = (await import("node:module")).createRequire(import.meta.url)("semver");
  // The tested runtime, its release form, and its prerelease form must all
  // satisfy the range. A lower bound without `-0` silently excludes every
  // prerelease build, which is exactly how 0.3.0-rc.* was once locked out.
  for (const runtime of ["0.3.0", "0.3.0-rc.4", "0.3.0-rc.5", "0.3.0-alpha.1", "0.4.0-alpha.2", "0.4.0-rc.1", "0.4.0"]) {
    assert.ok(
      semver.satisfies(runtime, range, { includePrerelease: true }),
      `${runtime} must satisfy engines.dsh ${range}`,
    );
  }
  // The 0.2.x host API (old projection handle, old session-data contract) must
  // not be claimed as compatible by a 6.0.0 bundle.
  for (const runtime of ["0.2.3", "0.2.3-alpha.2", "0.2.2-rc.5"]) {
    assert.ok(
      !semver.satisfies(runtime, range, { includePrerelease: true }),
      `${runtime} must be outside engines.dsh ${range}`,
    );
  }
  // The 0.4 prerelease the suite never ran against stays out, and so does the
  // next minor: a range may only claim what was verified.
  for (const runtime of ["0.4.0-alpha.1", "0.5.0-alpha.1", "0.5.0", "1.0.0"]) {
    assert.ok(!semver.satisfies(runtime, range, { includePrerelease: true }));
  }
});

test("the manifest declares the Node runtime the host supports", async () => {
  const manifest = JSON.parse(await read("package.json"));
  const range = manifest.engines?.node;
  assert.equal(typeof range, "string", "engines.node is what npm warns the user about");

  const semver = (await import("node:module")).createRequire(import.meta.url)("semver");
  // The dev runtime (26.x) and the oldest supported 24.x line must both work.
  for (const runtime of ["24.22.3", "24.23.0", "26.13.1", "26.15.1", "28.0.0"]) {
    assert.ok(semver.satisfies(runtime, range), `${runtime} must satisfy engines.node ${range}`);
  }
  // Neither an unsupported old line, nor the odd-numbered line between the two
  // supported ones, nor a 24.x below the security floor.
  for (const runtime of ["20.0.0", "22.0.0", "24.0.0", "24.22.2", "25.0.0", "26.13.0"]) {
    assert.ok(!semver.satisfies(runtime, range), `${runtime} must be outside engines.node ${range}`);
  }
});

test("the DSH badge states the same range engines.dsh declares", async () => {
  const manifest = JSON.parse(await read("package.json"));
  const range = manifest.engines.dsh;

  // A hard-coded badge drifts the moment the range changes, and a badge claiming
  // support the manifest does not is worse than no badge. Derive the expected
  // encoding from the manifest and require the README to carry exactly it.
  const encoded = `dsh-${encodeURIComponent(range).replace(/-/g, "--")}`;
  for (const file of ["README.md", "README.zh.md"]) {
    const text = await read(file);
    const badge = text.match(/img\.shields\.io\/badge\/(dsh-[^)\s]*)\.svg/);
    assert.ok(badge, `${file} is missing the DSH badge`);
    // Compare against the decoded label rather than the exact escaping, since
    // percent-encoding has several valid spellings for the same text.
    // shields.io appends the colour as a final `-<colour>` segment; drop it
    // before decoding, then collapse `--` back to the `-` it escapes.
    const withoutColour = badge[1].slice(4).replace(/-[^-]*$/, "");
    const label = decodeURIComponent(withoutColour).replace(/--/g, "-");
    assert.equal(label, range, `${file}: the DSH badge must state engines.dsh verbatim`);
  }
  assert.ok(encoded.length > 0);
});

test("every README image points at a file in this repository", async () => {
  // A relative image path that no longer exists renders as a broken box on the
  // repository page and in the marketplace, and nothing else would catch it.
  for (const file of ["README.md", "README.zh.md"]) {
    const text = await read(file);
    const images = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1]);
    assert.ok(images.length > 0, `${file} should show the panel`);
    // Badges are hosted images and are checked separately; only the panel shots
    // are expected to live in this repository.
    const local = images.filter((target) => !/^https?:/.test(target));
    assert.ok(local.length >= 1, `${file} should show the panel from this repository`);
    for (const target of local) {
      const exists = await read(target).then(() => true, () => false);
      assert.ok(exists, `${file}: ${target} does not exist`);
    }
  }
});

test("the screenshots the marketplace reads are declared and present", async () => {
  const declared = JSON.parse(await read("screenshots.json"));
  assert.ok(Array.isArray(declared) && declared.length >= 1 && declared.length <= 8, "1-8 screenshots");
  for (const target of declared) {
    // Storefronts resolve these relative to this file, and reject a path that
    // escapes the plugin directory.
    assert.doesNotMatch(target, /^\/|\.\./, `${target} must stay inside the repository`);
    const exists = await read(target).then(() => true, () => false);
    assert.ok(exists, `${target} is declared but missing`);
  }
});
