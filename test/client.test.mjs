/**
 * Client-half tests for the v5 settings page.
 *
 * The browser artifact is a script, not a module: it registers itself into
 * `window.__ModuleLoader__`. These tests install that facade, evaluate the file
 * exactly as the page would, and drive the exported `apply` against a fake
 * slots/locale context. Rendering goes through `react-dom/server`, so the whole
 * tree composes without a browser, a live host, or a running poll.
 *
 * What this file pins down: the bundle shape (id, exports, require whitelist),
 * both registrations (settings page + nav icon), the locale closure over every
 * `t()` call, the four tabs, every non-ready state, and the "theme tokens only"
 * styling contract. The polling lifecycle, the v2 data tables, and the decline
 * copy are covered by `client-v5.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
// React is a devDependency of this plugin (19.x), so it resolves locally.
const requireLocal = createRequire(join(here, "..", "package.json"));
const React = requireLocal("react");
const { renderToStaticMarkup } = requireLocal("react-dom/server");

const CLIENT_PATH = join(here, "..", "client.js");

/** Modules the client loader seeds; nothing else may be required. */
const PLATFORM_SEEDS = ["react", "react/jsx-runtime", "@deepseek-ai/dsh-client-store"];

const readSource = () => readFile(CLIENT_PATH, "utf8");

/**
 * A minimal, faithful double of `@deepseek-ai/dsh-client-store`.
 *
 * The panel only needs the three snapshot operations, and a local double keeps
 * the test independent of the browser client package (which is not published to
 * this profile's `node_modules`).
 */
function snapshotStoreDouble(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(mutate) {
      const draft = { ...state };
      mutate(draft);
      state = draft;
      for (const listener of listeners) listener();
    },
  };
}

/**
 * Evaluate the browser bundle and return its registration plus exported module.
 *
 * @param options - `fetch` overrides the transport stub.
 */
async function loadClient(options = {}) {
  const source = await readSource();
  const moduleTable = {
    react: React,
    "react/jsx-runtime": requireLocal("react/jsx-runtime"),
    "@deepseek-ai/dsh-client-store": { createSnapshotStore: snapshotStoreDouble },
  };

  let registration;
  globalThis.window = {
    __ModuleLoader__: {
      load(candidate) {
        registration = candidate;
      },
    },
  };
  globalThis.fetch = options.fetch ?? (async () => {
    throw new Error("network disabled in this test");
  });

  // The bundle is a browser script; evaluate it in function scope with the
  // loader facade installed, exactly like the page does.
  new Function(`${source}\nreturn window.__ModuleLoader__;`)();
  assert.ok(registration, "the bundle must register one factory");

  const exported = registration.factory((specifier) => {
    if (!Object.hasOwn(moduleTable, specifier)) throw new Error(`unexpected require: ${specifier}`);
    return moduleTable[specifier];
  });
  return { exported, registration, source };
}

/**
 * Build a fake client context recording slot registrations and dictionaries.
 *
 * @param language - active locale for the bound `t` helper.
 */
function fakeClientContext(language = "en") {
  const registered = [];
  const dictionaries = [];
  const disposers = [];
  const ctx = {
    effect(create, label) {
      const dispose = create();
      const off = typeof dispose === "function" ? dispose : () => {};
      off.label = label;
      disposers.push(off);
      return off;
    },
    locale: {
      // The real service takes one namespace and a per-language dictionary map.
      register(namespace, values) {
        dictionaries.push({ namespace, values });
        return () => {};
      },
      bind(namespace) {
        return (key) => {
          const entry = dictionaries.find((candidate) => candidate.namespace === namespace);
          const template = entry?.values?.[language]?.[key];
          return typeof template === "string" ? template : key;
        };
      },
    },
    slots: {
      inject(_owner, callback) {
        callback();
        return () => {};
      },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
  };
  return { ctx, registered, dictionaries, disposers };
}

/**
 * Load, apply, and hand back everything a rendering test needs.
 *
 * @param language - dictionary to render with.
 */
async function boot(language = "en", options = {}) {
  const { exported, registration, source } = await loadClient(options);
  const fake = fakeClientContext(language);
  exported.apply(fake.ctx);
  const section = fake.registered.find((entry) => entry.options.name === "settings.section");
  const icon = fake.registered.find((entry) => entry.options.name === "settings.section.icon");
  const dictionary = fake.dictionaries.find((entry) => entry.namespace === exported.NS);
  return {
    exported,
    registration,
    source,
    ...fake,
    section,
    icon,
    dictionary,
    t: fake.ctx.locale.bind(exported.NS),
    face: section.options.inject(),
  };
}

/** Render the settings page itself, with the feed face and a `t` bound to it. */
function renderPanel(client, props = {}) {
  return renderToStaticMarkup(React.createElement(client.section.component, {
    ...client.face,
    t: client.t,
    ...props,
  }));
}

/** The `status`/`data`/`error` envelope `RetryFeed.store` carries. */
function readyState(data, extra = {}) {
  return {
    status: "ready",
    data,
    error: null,
    errorCode: null,
    fetchedAt: Date.now(),
    consecutiveFailures: 0,
    ...extra,
  };
}

const idsOf = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);

/**
 * Assert no DOM id is rendered twice.
 *
 * Duplicates matter here because every control is wired to its own element by
 * id: a repeated id silently renames the second control for assistive tech.
 */
function assertUniqueIds(html, label) {
  const ids = idsOf(html);
  assert.ok(ids.length > 0, `${label}: the panel must render id-carrying controls`);
  const seen = new Set();
  const duplicates = [];
  for (const id of ids) {
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);
  }
  assert.deepEqual(duplicates, [], `${label}: duplicate DOM id(s): ${duplicates.join(", ")}`);
  return ids;
}

/** Assert every aria/for reference resolves to an element rendered beside it. */
function assertResolvableReferences(html, label) {
  const ids = new Set(idsOf(html));
  const refs = [...html.matchAll(/(?:aria-labelledby|aria-controls|aria-describedby|for)="([^"]+)"/g)]
    .flatMap((match) => match[1].split(/\s+/))
    .filter((ref) => ref.length > 0);
  assert.ok(refs.length > 0, `${label}: the panel must label its controls`);
  const dangling = [...new Set(refs.filter((ref) => !ids.has(ref)))];
  assert.deepEqual(dangling, [], `${label}: dangling reference(s): ${dangling.join(", ")}`);
}

// ---------------------------------------------------------------------------
// Bundle shape
// ---------------------------------------------------------------------------

test("the bundle registers one factory exporting NS, apply and inject", async () => {
  const { exported, registration } = await loadClient();

  assert.equal(registration.id, "dsh-unlimited-retry");
  assert.equal(typeof registration.factory, "function");
  assert.deepEqual(Object.keys(exported).sort(), ["NS", "apply", "inject"]);
  assert.equal(exported.NS, "unlimitedRetry");
  assert.equal(typeof exported.apply, "function");
  assert.deepEqual(exported.inject, ["slots", "locale"]);
});

test("the bundle requires only the two platform seed modules", async () => {
  const source = await readSource();
  const specifiers = [...source.matchAll(/require\(\s*"([^"]+)"\s*\)/g)].map((match) => match[1]);

  assert.ok(specifiers.length >= 2, "the panel must require react and the snapshot store");
  for (const specifier of specifiers) {
    assert.ok(
      PLATFORM_SEEDS.includes(specifier),
      `unexpected client dependency: ${specifier} (declare it in dsh.client.external or drop it)`,
    );
  }
  assert.deepEqual([...new Set(specifiers)].sort(), ["@deepseek-ai/dsh-client-store", "react"]);

  // The factory must survive on exactly those two seeds: the loader double above
  // throws on anything else, so a successful load is the positive proof.
  const { exported } = await loadClient();
  assert.equal(exported.NS, "unlimitedRetry");
});

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

test("apply registers the settings page and its nav icon under one id", async () => {
  const client = await boot("en");
  assert.equal(client.registered.length, 2, "the page registers a section and an icon");

  const { options, component } = client.section;
  assert.equal(options.name, "settings.section");
  assert.equal(options.id, "unlimited-retry");
  assert.equal(options.order, 35);
  assert.equal(options.locale, "unlimitedRetry");
  assert.equal(typeof component, "function");
  // The nav label is a thunk so a locale switch relabels without a re-register.
  assert.equal(typeof options.label, "function");
  assert.equal(options.label(), "Retry");

  // The page receives one poll feed, shared by every panel instance.
  const face = options.inject();
  assert.equal(typeof face.feed.start, "function");
  assert.equal(face.hooks.feed, face.feed.store, "the store is projected as the feed hook");
  assert.equal(options.inject().feed, face.feed, "inject must not create a second feed");

  const icon = client.icon;
  assert.equal(icon.options.name, "settings.section.icon");
  assert.equal(icon.options.id, "unlimited-retry", "the icon replaces the host glyph for this id");
  assert.equal(icon.options.order, 35);
  assert.equal(icon.options.locale, "unlimitedRetry");

  // The icon is an inline SVG: no asset request, no <img>, no href.
  const painted = renderToStaticMarkup(React.createElement(icon.component, { size: 18, active: true }));
  assert.match(painted, /^<svg/);
  assert.match(painted, /viewBox="0 0 16 16"/);
  assert.match(painted, /aria-hidden="true"/);
  assert.doesNotMatch(painted, /<img|<link|href=|src=/);
});

test("the nav label follows the active locale", async () => {
  assert.equal((await boot("en")).section.options.label(), "Retry");
  assert.equal((await boot("zh")).section.options.label(), "重试");
});

test("apply registers both dictionaries under the plugin namespace", async () => {
  const client = await boot();
  assert.ok(client.dictionary, "the page must register its own dictionaries");
  const { en, zh } = client.dictionary.values;
  assert.equal(typeof en, "object");
  assert.equal(typeof zh, "object");
  assert.ok(Object.keys(en).length > 200, "v5 copy is substantially larger than the 4.x panel");
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), "both dictionaries carry the same keys");
});

// ---------------------------------------------------------------------------
// i18n closure
// ---------------------------------------------------------------------------

test("every key the panel asks for exists in both dictionaries", async () => {
  const client = await boot();
  const source = await readSource();
  const { en, zh } = client.dictionary.values;

  const literal = [...source.matchAll(/\bt\(\s*"([^"]+)"\s*\)/g)].map((match) => match[1]);
  const labelKeys = [...source.matchAll(/labelKey:\s*"([^"]+)"/g)].map((match) => match[1]);
  // Keys resolved through a lookup table (reasons, outcomes, actions) are never
  // written as a literal `t("...")`, so the table values join the closure.
  const tableBlocks = [...source.matchAll(/const (?:REASON_KEYS|OUTCOME_KEYS|ACTION_KEYS) = \{([\s\S]*?)\n\s{4}\};/g)]
    .map((match) => match[1]);
  const mapped = tableBlocks.flatMap((block) => [...block.matchAll(/:\s*"([A-Za-z][\w-]*)"/g)].map((match) => match[1]));

  assert.ok(literal.length > 150, `the panel should ask for its copy by key (saw ${literal.length})`);
  assert.deepEqual(labelKeys.length, 4, "the four tabs label themselves by key");
  assert.equal(tableBlocks.length, 3, "reasons, outcomes and actions each have a lookup table");

  const keys = [...new Set([...literal, ...labelKeys, ...mapped])];
  const missingEnglish = keys.filter((key) => typeof en[key] !== "string");
  const missingChinese = keys.filter((key) => typeof zh[key] !== "string");
  assert.deepEqual(missingEnglish, [], `untranslated (en) keys: ${missingEnglish.join(", ")}`);
  assert.deepEqual(missingChinese, [], `untranslated (zh) keys: ${missingChinese.join(", ")}`);
});

test("both dictionaries use the same placeholders for every key", async () => {
  const { values } = (await boot()).dictionary;
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of Object.keys(values.en)) {
    assert.deepEqual(
      placeholders(values.en[key]),
      placeholders(values.zh[key]),
      `placeholder mismatch on "${key}": a fill() call would leave a raw "{n}" on screen`,
    );
  }
});

test("the same snapshot renders Chinese copy when the locale is Chinese", async () => {
  const client = await boot("zh");
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()) });

  for (const label of ["模型请求重试", "总览", "策略", "活动", "诊断", "等待中的重试", "实际重试顺序", "不设上限"]) {
    assert.ok(html.includes(label), `Chinese panel must render "${label}"`);
  }
  // No English label may leak through the Chinese screen.
  assert.doesNotMatch(html, />Overview</);
  assert.doesNotMatch(html, />Waits in flight</);
});

// ---------------------------------------------------------------------------
// Static rendering: the four tabs and the v2 cards
// ---------------------------------------------------------------------------

test("the ready page renders four tabs and the overview cards from a v2 snapshot", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()) });

  // Title, tabs, and the overview's cards.
  assert.match(html, /Model request retry/);
  for (const label of ["Overview", "Policy", "Activity", "Diagnostics"]) {
    assert.ok(html.includes(`>${label}</button>`), `tab "${label}" must render`);
  }
  assert.match(html, /role="tablist"/);
  assert.match(html, /role="tabpanel"/);
  for (const card of ["Waits in flight", "Effective retry ladder", "By failure code", "By provider"]) {
    assert.ok(html.includes(card), `overview card "${card}" must render`);
  }
  assert.ok(html.includes("Scheduled") && html.includes("Performed"), "the stat strip renders");
  assert.ok(html.includes("v5.0.0 · pid 4242"), "the footer names the running half");

  // The stylesheet also mentions [aria-selected="true"], so the count has to
  // look at rendered tab buttons, not at raw markup.
  const markup = html.replace(/<style>[\s\S]*?<\/style>/g, "");
  const selected = [...markup.matchAll(/role="tab"[^>]*aria-selected="true"/g)];
  assert.equal(selected.length, 1, "exactly one tab is selected");
});

test("every tab renders unique ids and resolvable aria references", async () => {
  const client = await boot();
  for (const tab of ["overview", "policy", "activity", "diagnostics"]) {
    const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()), initialTab: tab });
    const ids = assertUniqueIds(html, tab);
    assertResolvableReferences(html, tab);
    assert.ok(
      ids.some((id) => id.endsWith(`-panel-${tab}`)),
      `${tab}: the mounted panel must carry the id its tab points at`,
    );
  }
});

test("the loading state is a skeleton, not a blank page", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => null });

  assert.match(html, /class="duSkeleton"/);
  assert.match(html, /Reading retry state/);
  assert.match(html, />Connecting</, "the header says it is still connecting");
  assert.doesNotMatch(html, /did not answer/, "a pending first poll is not an outage");
});

test("an unreachable host renders the error state with its cause", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    useFeed: () => ({
      status: "error",
      data: null,
      error: "Failed to fetch",
      errorCode: null,
      fetchedAt: 0,
      consecutiveFailures: 5,
    }),
  });

  assert.match(html, /role="alert"/);
  assert.match(html, /did not answer/, "the panel explains what an empty page means");
  assert.match(html, /Failed to fetch/, "the underlying cause stays visible");
  assert.match(html, />Unreachable</, "the status pill turns red");
});

test("one failed poll after a save is not painted as an outage", async () => {
  const client = await boot();
  // A config write reloads the host half, so the first poll after a save can
  // legitimately fail; the last good snapshot must stay on screen.
  const html = renderPanel(client, {
    useFeed: () => readyState(sampleSnapshot(), { status: "error", error: "Failed to fetch", consecutiveFailures: 1 }),
  });

  assert.doesNotMatch(html, /did not answer/, "one failed poll is not an outage");
  assert.match(html, /Model request retry/, "the data from the previous poll is still shown");
});

test("a paused runtime is visible in the header and on the waits card", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    useFeed: () => readyState(snapshotWith({ runtime: { paused: true, pausedAt: new Date().toISOString() } })),
  });

  assert.match(html, />Paused</, "the header shows the paused pill");
  assert.match(html, />Resume</, "the pause control flips to Resume");
  assert.match(html, /New retries are paused/, "the waits card explains what paused means");
});

test("a read-only composition keeps rendering the policy and says why", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    useFeed: () => readyState(snapshotWith({
      capabilities: { ...sampleSnapshot().capabilities, canWriteConfig: false },
    })),
    initialTab: "policy",
  });

  assert.match(html, /no config editor/i);
  assert.match(html, /read-only here/i);
  // The policy is still readable: every control is disabled, not hidden.
  assert.match(html, /Retry enabled/);
  assert.match(html, /disabled=""/);
});

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

test("the panel styles itself with platform theme tokens only", async () => {
  const source = await readSource();
  const start = source.indexOf("const CSS = `");
  const end = source.indexOf("`;", start);
  const css = source.slice(start, end);
  assert.ok(css.length > 5_000, "the panel ships its own stylesheet");

  // Every colour comes from a token, so light/dark and rethemes both follow.
  const colourLiterals = [...css.matchAll(/(?:color|background|background-color|border-color|outline|fill|stroke)\s*:\s*([^;}]+)/g)]
    .map((match) => match[1].trim())
    .filter((value) => /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(value))
    .filter((value) => !value.includes("var(--dsw-"));
  assert.deepEqual(colourLiterals, [], `hard-coded colours: ${colourLiterals.join(" | ")}`);

  const tokens = [...new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]))];
  assert.ok(tokens.length > 0, "the panel must consume theme tokens");
  for (const token of tokens) {
    assert.ok(
      token.startsWith("--dsw-") || token.startsWith("--ds-"),
      `${token} is not a platform token`,
    );
  }

  // v5 uses the code font token; the 4.x mono token no longer exists.
  assert.ok(css.includes("--ds-font-family-code"), "the panel uses the platform code font token");
  assert.equal(source.includes("--dsw-font-family-mono"), false, "the removed 4.x font token must not return");

  // No string is ever turned into markup, and nothing is fetched from an origin.
  assert.equal(source.includes("dangerouslySetInnerHTML"), false);
  assert.equal(/https?:\/\//.test(source), false, "the bundle must not reference an external URL");
  assert.equal(/url\(/.test(css), false, "no stylesheet may load an external resource");
  assert.equal(/@import/.test(css), false);

  const html = renderPanel(await boot(), { useFeed: () => readyState(sampleSnapshot()) });
  assert.match(html, /<style>/, "the stylesheet travels with the component");
  assert.doesNotMatch(html, /<link|<script|src="http/);
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DEFAULT_RETRY_CODES = [
  "EMPTY_RESPONSE",
  "INVALID_TOOL_ARGUMENTS",
  "RATE_LIMIT",
  "SERVER",
  "TIMEOUT",
  "TRANSPORT",
];

/** A representative v2 host snapshot: waits, recent retries, declines, policies. */
function sampleSnapshot() {
  const now = Date.now();
  const ago = (ms) => new Date(now - ms).toISOString();
  return {
    schemaVersion: 2,
    plugin: {
      name: "dsh-unlimited-retry",
      version: "5.0.0",
      pid: 4242,
      mountedAt: ago(300_000),
      uptimeMs: 3_725_000,
      mounts: 2,
    },
    config: {
      autoRetry: true,
      maxAttempts: null,
      initialDelayMs: 1000,
      maxDelayMs: 60_000,
      jitterRatio: 0.2,
      retryWithoutProviderPolicy: true,
      classifyTransientFailures: true,
      retryCodes: [...DEFAULT_RETRY_CODES],
      retryAllCodes: false,
      maxRetriesPerTurn: 40,
      maxRetryTimePerTurnMs: 120_000,
      excludeCodes: ["INVALID_REQUEST", "AUTH"],
      recordSessionEvents: true,
      log: true,
    },
    runtime: { paused: false, pausedAt: null, waitsSkipped: 0, waitsCancelled: 1 },
    capabilities: {
      unlimited: true,
      retriesEveryCode: false,
      canWriteConfig: true,
      recordSessionEvents: true,
      sessionProjection: true,
      sessionProjectionError: null,
      diagnostics: true,
      simulate: true,
      control: true,
    },
    ladder: {
      local: [
        { attempt: 1, delayMs: 1000, clamped: false },
        { attempt: 2, delayMs: 2000, clamped: false },
        { attempt: 8, delayMs: 60_000, clamped: true },
      ],
      providers: [
        {
          provider: "deepseek",
          mode: "normal",
          maxRetries: 5,
          retryableCodes: ["TRANSPORT", "TIMEOUT"],
          initialDelayMs: 500,
          maxDelayMs: 10_000,
          jitterRatio: 0.1,
          seenAt: ago(4000),
          observations: 3,
        },
        {
          provider: "siliconflow",
          mode: "always",
          maxRetries: null,
          retryableCodes: [],
          initialDelayMs: 250,
          maxDelayMs: 5000,
          jitterRatio: 0,
          seenAt: ago(9000),
          observations: 1,
        },
      ],
    },
    codes: {
      known: ["ABORTED", "AUTH", "INVALID_REQUEST", "RATE_LIMIT", "TIMEOUT", "TRANSPORT"],
      harnessRetryable: ["EMPTY_RESPONSE", "INVALID_TOOL_ARGUMENTS", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT"],
      alwaysTerminal: ["ABORTED"],
      recommendedExclude: ["AUTH", "QUOTA", "CONTEXT_WINDOW_EXCEEDED"],
      defaultRetry: [...DEFAULT_RETRY_CODES],
      declineReasons: ["permanent", "unknown-code"],
    },
    stats: {
      scheduled: 14,
      performed: 12,
      skipped: 2,
      cancelled: 1,
      declined: 3,
      activeWaits: 2,
      sessionsRetrying: 1,
      lastRetryAt: ago(42_000),
      lastCode: "TRANSPORT",
      lastProvider: "deepseek",
      lastDelayMs: 4000,
      lastAttempt: 3,
      byCode: [{ code: "TRANSPORT", count: 9 }, { code: "RATE_LIMIT", count: 3 }],
      byProvider: [{ provider: "deepseek", count: 12 }],
      declinesByReason: [{ reason: "permanent", count: 2 }, { reason: "unknown-code", count: 1 }],
      terminalSeen: [{ code: "AUTH", count: 1 }],
      recent: [
        {
          at: ago(42_000),
          attempt: 3,
          code: "TRANSPORT",
          provider: "deepseek",
          sessionId: "sess_abcdefghijklmnop",
          turn: 1,
          step: 2,
          delayMs: 4000,
          outcome: "retried",
        },
        {
          at: ago(96_000),
          attempt: 2,
          code: "TRANSPORT",
          provider: "deepseek",
          sessionId: "sess_abcdefghijklmnop",
          turn: 1,
          step: 2,
          delayMs: 2000,
          outcome: "cancelled",
        },
      ],
      declines: [
        {
          at: ago(60_000),
          code: "AUTH",
          provider: "deepseek",
          reason: "permanent",
          detail: "credential rejected",
          message: "invalid api key",
          turn: 1,
          step: 1,
          sessionId: "sess_abcdefghijklmnop",
        },
      ],
    },
    waits: [
      {
        id: "wait-1",
        sessionId: "sess_abcdefghijklmnop",
        attempt: 2,
        code: "TRANSPORT",
        provider: "deepseek",
        turn: 1,
        step: 2,
        startedAt: ago(500),
        delayMs: 4000,
        remainingMs: 3500,
        retryId: "retry-1",
      },
      {
        id: "wait-2",
        sessionId: "sess_overdue",
        attempt: 1,
        code: "TIMEOUT",
        provider: "siliconflow",
        turn: 1,
        step: 1,
        startedAt: ago(10_000),
        delayMs: 1000,
        remainingMs: 0,
        retryId: "retry-2",
      },
    ],
  };
}

/** The sample snapshot with one top-level section replaced. */
function snapshotWith(overrides) {
  return { ...sampleSnapshot(), ...overrides };
}

// The host's `capabilities.sessionProjection` is a status string, not a
// boolean. Treating it as a boolean made a healthy "registered" projection
// render as "off"; this keeps the two shapes from drifting again.
test("a registered projection status is not rendered as an unavailable capability", async () => {
  const client = await boot();
  const registered = snapshotWith({
    capabilities: { ...sampleSnapshot().capabilities, sessionProjection: "registered" },
  });
  const running = renderPanel(client, {
    useFeed: () => readyState(registered),
    initialTab: "diagnostics",
  });
  assert.match(running, /projection is mounted/i);
  assert.doesNotMatch(running, /projection is not available/i);

  const degraded = snapshotWith({
    capabilities: {
      ...sampleSnapshot().capabilities,
      sessionProjection: "service-absent",
      sessionProjectionError: "sessionProjections is not mounted",
    },
  });
  const html = renderPanel(client, {
    useFeed: () => readyState(degraded),
    initialTab: "diagnostics",
  });
  assert.match(html, /projection reports service-absent/i);
  assert.match(html, /sessionProjections is not mounted/);
});
