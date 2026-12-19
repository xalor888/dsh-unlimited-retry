/**
 * Client half, v6: bundle shape, registration, i18n closure, and the static
 * state matrix of the five-tab settings page.
 *
 * The browser artifact is a script, not a module: it registers itself into
 * `window.__ModuleLoader__`. These tests install that facade, evaluate the file
 * exactly as the page would, and drive the exported `apply` against a fake
 * slots/locale context. Rendering goes through `react-dom/server`, so the whole
 * tree composes without a browser, a live host, or a running poll.
 *
 * What this file pins down: the bundle contract, the four registrations and
 * their faces, the locale closure over every key the panel can ask for, each
 * tab and every non-ready state, the id/aria wiring, and the "theme tokens
 * only" styling contract. Feed lifecycle, request shapes, the per-session
 * surfaces, and the data tables live in `client-v6-behavior.test.mjs`.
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
  const byName = (name) => fake.registered.find((entry) => entry.options.name === name);
  const section = byName("settings.section");
  const icon = byName("settings.section.icon");
  const dock = byName("conversation.input.dock");
  const sessionSection = byName("conversation.session.panel.section");
  const dictionary = fake.dictionaries.find((entry) => entry.namespace === exported.NS);
  return {
    exported,
    registration,
    source,
    ...fake,
    section,
    icon,
    dock,
    sessionSection,
    dictionary,
    t: fake.ctx.locale.bind(exported.NS),
    face: section.options.inject(),
  };
}

/** A feed double whose store can be set to any state the tests need. */
function fakeFeed(state, query = "") {
  let current = state;
  const listeners = new Set();
  const calls = { start: 0, stop: 0, load: 0 };
  return {
    query,
    interval: 1500,
    refs: 0,
    disposed: false,
    store: {
      getSnapshot: () => current,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    start() {
      calls.start += 1;
      this.refs += 1;
    },
    stop() {
      calls.stop += 1;
      this.refs = Math.max(0, this.refs - 1);
    },
    async load() {
      calls.load += 1;
    },
    dispose() {
      this.disposed = true;
    },
    set(next) {
      current = next;
      for (const listener of listeners) listener();
    },
    get calls() {
      return calls;
    },
  };
}

/** The `status`/`data`/`error` envelope a store carries. */
function readyState(data, extra = {}) {
  const now = Date.now();
  return {
    status: "ready",
    data,
    error: null,
    errorCode: null,
    fetchedAt: now,
    lastSuccessAt: now,
    consecutiveFailures: 0,
    ...extra,
  };
}

/** Render the settings page with a chosen store state and props. */
function renderPanel(client, options = {}) {
  const { state, feed, ...props } = options;
  return renderToStaticMarkup(React.createElement(client.section.component, {
    ...client.face,
    feed: feed ?? fakeFeed(state ?? readyState(sampleSnapshot())),
    t: client.t,
    ...props,
  }));
}

/** Strip the stylesheet and tags, leaving the visible text nodes. */
function textNodes(html) {
  const visible = html.replace(/<style>[\s\S]*?<\/style>/g, "");
  return [...visible.matchAll(/>([^<>]+)</g)]
    .map((match) => match[1].replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim())
    .filter((text) => text.length > 0);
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

test("apply registers the settings page, its icon, and both session surfaces under one id", async () => {
  const client = await boot("en");
  assert.equal(client.registered.length, 4, "settings section + icon + input dock + session panel section");
  assert.deepEqual(
    client.registered.map((entry) => entry.options.name).sort(),
    ["conversation.input.dock", "conversation.session.panel.section", "settings.section", "settings.section.icon"],
  );

  // One id across every surface: the settings nav, the composer banner and the
  // session-panel section are the same plugin, and the icon replaces its glyph.
  for (const entry of client.registered) {
    assert.equal(entry.options.id, "unlimited-retry", entry.options.name);
    assert.equal(entry.options.locale, "unlimitedRetry", entry.options.name);
    assert.equal(typeof entry.component, "function", entry.options.name);
  }
  // Every surface that a nav or a panel section names carries a label thunk.
  for (const entry of [client.section, client.dock, client.sessionSection]) {
    assert.equal(typeof entry.options.label, "function", `${entry.options.name} needs a label thunk`);
  }
  assert.equal(client.dock.options.order, 60);
  assert.equal(client.sessionSection.options.order, 200);
  assert.equal(client.section.options.order, 35);
  assert.equal(client.icon.options.order, 35);

  // The nav label is a thunk so a locale switch relabels without a re-register.
  assert.equal(client.section.options.label(), "Retry");
  assert.equal(client.dock.options.label(), "Retrying");
  assert.equal(client.sessionSection.options.label(), "Retry");

  // The page receives one poll feed, shared by every panel instance.
  const face = client.section.options.inject();
  assert.equal(typeof face.feed.start, "function");
  assert.equal(face.hooks.feed, face.feed.store, "the store is projected as the feed hook");
  assert.equal(client.section.options.inject().feed, face.feed, "inject must not create a second feed");
  assert.equal(typeof face.sessionFeedFor, "function", "the Sessions tab needs per-session feeds");

  // The two session surfaces receive one ref-counted `?sessionId=` feed.
  const dockFace = client.dock.options.inject("session-abc");
  assert.equal(dockFace.sessionId, "session-abc");
  assert.equal(dockFace.feed.query, "?sessionId=session-abc");
  assert.equal(dockFace.hooks.sessionFeed, dockFace.feed.store);
  const sectionFace = client.sessionSection.options.inject("session-abc");
  assert.equal(sectionFace.feed, dockFace.feed, "the dock and the session section share one feed");
  assert.notEqual(
    client.sessionSection.options.inject("session-other").feed,
    dockFace.feed,
    "a different session gets its own feed",
  );
  assert.equal(dockFace.feed.interval, 1500, "the session feed polls faster than the settings page");

  const icon = client.icon;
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
  assert.ok(Object.keys(en).length > 400, "v6 copy is substantially larger than the 5.x panel");
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), "both dictionaries carry the same keys");
});

// ---------------------------------------------------------------------------
// i18n closure
// ---------------------------------------------------------------------------

/** Every copy key the artifact can ask for, including lookup-table values. */
function copyKeys(source) {
  const literal = [...source.matchAll(/\bt\(\s*"([^"]+)"\s*\)/g)].map((match) => match[1]);
  const labelKeys = [...source.matchAll(/(?:labelKey|hintKey):\s*"([^"]+)"/g)].map((match) => match[1]);
  // Keys resolved through a lookup table (reasons, outcomes, actions, verdicts,
  // evidence) are never written as a literal `t("...")`, so their values join
  // the closure too.
  const tables = [...source.matchAll(/const (\w+_KEYS) = \{([\s\S]*?)\n\s{4}\};/g)];
  const tableValues = tables.flatMap(([, , block]) =>
    [...block.matchAll(/:\s*"([A-Za-z][\w-]*)"/g)].map((match) => match[1]));
  return { literal, labelKeys, tables: tables.map(([, name]) => name), tableValues };
}

test("every key the panel asks for exists in both dictionaries", async () => {
  const client = await boot();
  const { en, zh } = client.dictionary.values;
  const { literal, labelKeys, tables, tableValues } = copyKeys(client.source);

  assert.ok(literal.length > 400, `the panel should ask for its copy by key (saw ${literal.length})`);
  // Five tabs plus three presets, each pairing a label with a hint.
  assert.equal(labelKeys.length, 11, "five tabs and three presets label themselves by key");
  assert.deepEqual(tables.sort(), ["ACTION_KEYS", "EVIDENCE_KEYS", "OUTCOME_KEYS", "REASON_KEYS", "VERDICT_KEYS"]);
  assert.ok(tableValues.length >= 30, "the lookup tables carry every host enum");

  const keys = [...new Set([...literal, ...labelKeys, ...tableValues])];
  const missingEnglish = keys.filter((key) => typeof en[key] !== "string");
  const missingChinese = keys.filter((key) => typeof zh[key] !== "string");
  assert.deepEqual(missingEnglish, [], `untranslated (en) keys: ${missingEnglish.join(", ")}`);
  assert.deepEqual(missingChinese, [], `untranslated (zh) keys: ${missingChinese.join(", ")}`);

  // No key is left pointing at itself: a missing dictionary entry renders the
  // raw key instead of copy, which is how the old panel leaked `tabPolicy`.
  // `never` is the one English word that is also its key, so it is not a leak.
  const selfNamed = new Set(["never"]);
  for (const key of keys) {
    if (!selfNamed.has(key)) assert.notEqual(en[key], key, `en["${key}"] is the key itself`);
    assert.notEqual(zh[key], key, `zh["${key}"] is the key itself`);
  }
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

/** A full snapshot rendered on every tab, in one language. */
function renderAllTabs(client, data = sampleSnapshot()) {
  const html = {};
  for (const tab of ["overview", "sessions", "policy", "activity", "diagnostics"]) {
    html[tab] = renderPanel(client, {
      feed: fakeFeed(readyState(data)),
      sessionFeedFor: sessionFeedFor(data),
      initialTab: tab,
    });
  }
  return html;
}

/** A per-session feed factory that answers the detail query for any id. */
function sessionFeedFor(data, overrides = {}) {
  return (id) => fakeFeed(readyState({
    schemaVersion: 3,
    session: { ...sessionDetail(id), ...overrides },
    runtime: { paused: false, pausedAt: null },
  }));
}

test("the same snapshot renders Chinese copy on every tab", async () => {
  const client = await boot("zh");
  const html = renderAllTabs(client);
  const everything = Object.values(html).join("\n");

  for (const label of [
    "模型请求重试", "总览", "会话", "策略", "记录", "诊断",
    "现在", "已恢复", "延迟分布", "会话详情",
  ]) {
    assert.ok(everything.includes(label), `Chinese panel must render "${label}"`);
  }
  assert.ok(html.sessions.includes("会话详情"), "the Sessions tab names its detail pane");
  assert.ok(html.policy.includes("没有未保存的修改"), "the save bar is localized");
  assert.ok(html.activity.includes("最近重试"), "the Activity tab is localized");
  assert.ok(html.diagnostics.includes("能力"), "the Diagnostics tab is localized");

  // No English copy may leak through the Chinese screen.
  assert.doesNotMatch(everything, />Overview</);
  assert.doesNotMatch(everything, />Waits in flight</);
  assert.doesNotMatch(everything, />No limit</);
  assert.doesNotMatch(everything, /Reading retry state/);
});

test("no English dictionary value leaks onto a Chinese screen", async () => {
  const client = await boot("zh");
  const { en, zh } = client.dictionary.values;
  // Values that are legitimately identical in both languages never count as a
  // leak, and neither does copy made only of symbols.
  const englishOnly = new Set();
  for (const [key, value] of Object.entries(en)) {
    if (value !== zh[key] && /[A-Za-z]{3}/.test(value)) englishOnly.add(value);
  }
  assert.ok(englishOnly.size > 300, "the two dictionaries are genuinely different screens");

  const html = renderAllTabs(client);
  const leaks = new Set();
  for (const tab of Object.keys(html)) {
    for (const text of textNodes(html[tab])) {
      const plain = text
        .replace(/\{[^}]*\}/g, "")
        .replace(/^(v|·|—|\s)+|(\s|·|—)+$/g, "")
        .trim();
      if (englishOnly.has(plain)) leaks.add(`${tab}: ${plain}`);
    }
  }
  assert.deepEqual([...leaks], [], `English copy rendered on the Chinese screen: ${[...leaks].join(" | ")}`);
});

// ---------------------------------------------------------------------------
// Static rendering: the five tabs
// ---------------------------------------------------------------------------

test("the ready page renders five tabs and the overview cards from a v3 snapshot", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())) });

  assert.match(html, /Model request retry/);
  for (const label of ["Overview", "Sessions", "Policy", "Activity", "Diagnostics"]) {
    assert.ok(html.includes(`>${label}</button>`), `tab "${label}" must render`);
  }
  assert.match(html, /role="tablist"/);
  assert.match(html, /role="tabpanel"/);
  for (const card of ["Now", "Retries in the last 60 minutes", "Delay distribution", "Recent sessions", "Recent retries"]) {
    assert.ok(html.includes(card), `overview card "${card}" must render`);
  }
  assert.ok(html.includes("Recovered") && html.includes("Performed"), "the KPI strip renders");
  assert.ok(html.includes("v6.0.0 · pid 4242"), "the footer names the running half");

  // The stylesheet also mentions [aria-selected="true"], so the count has to
  // look at rendered tab buttons, not at raw markup.
  const markup = html.replace(/<style>[\s\S]*?<\/style>/g, "");
  const selected = [...markup.matchAll(/role="tab"[^>]*aria-selected="true"/g)];
  assert.equal(selected.length, 1, "exactly one tab is selected");
});

test("every tab renders unique ids and resolvable aria references", async () => {
  const client = await boot();
  const data = sampleSnapshot();
  for (const tab of ["overview", "sessions", "policy", "activity", "diagnostics"]) {
    const html = renderPanel(client, {
      feed: fakeFeed(readyState(data)),
      sessionFeedFor: sessionFeedFor(data),
      initialTab: tab,
    });
    const ids = assertUniqueIds(html, tab);
    assertResolvableReferences(html, tab);
    assert.ok(
      ids.some((id) => id.endsWith(`-panel-${tab}`)),
      `${tab}: the mounted panel must carry the id its tab points at`,
    );
  }
});

test("two panels in one tree render every DOM id exactly once", async () => {
  const client = await boot();
  const panel = (key) => React.createElement(client.section.component, {
    key,
    ...client.face,
    feed: fakeFeed(readyState(sampleSnapshot())),
    t: client.t,
  });

  const html = renderToStaticMarkup(React.createElement("div", null, panel("left"), panel("right")));
  assert.deepEqual(assertUniqueIds(html, "two panels"), idsOf(html), "the report itself is the id list");
  assert.equal((html.match(/role="tablist"/g) ?? []).length, 2, "both panels render their tab strip");
  assert.equal(
    (html.match(/class="duCardTitle">Now</g) ?? []).length,
    2,
    "both panels render the live-waits card",
  );
});

// ---------------------------------------------------------------------------
// State matrix
// ---------------------------------------------------------------------------

test("the loading state is a skeleton, not a blank page", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed({
      status: "loading",
      data: null,
      error: null,
      errorCode: null,
      fetchedAt: 0,
      lastSuccessAt: 0,
      consecutiveFailures: 0,
    }),
  });

  assert.match(html, /class="duSkeleton"/);
  assert.match(html, /Reading retry state/);
  assert.match(html, />Connecting</, "the header says it is still connecting");
  assert.match(html, />Unknown</, "the run state is not invented before the first snapshot");
  assert.doesNotMatch(html, /did not answer/, "a pending first poll is not an outage");
});

test("an unreachable host renders the error state with its cause", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed({
      status: "error",
      data: null,
      error: "Failed to fetch",
      errorCode: null,
      fetchedAt: 0,
      lastSuccessAt: 0,
      consecutiveFailures: 5,
    }),
  });

  assert.match(html, /role="alert"/);
  assert.match(html, /did not answer/, "the panel explains what an empty page means");
  assert.match(html, /Failed to fetch/, "the underlying cause stays visible");
  assert.match(html, />Unreachable</, "the status pill turns red");
  assert.match(html, /unlimited-retry plugin is enabled/, "the checklist names the first fix");
  assert.match(html, />Refresh</, "a failed first poll can be retried by hand");
});

test("a stale snapshot keeps the last data and says so", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot(), {
      status: "error",
      error: "Failed to fetch",
      consecutiveFailures: 3,
    })),
  });

  assert.match(html, />Stale</, "the header distinguishes stale from unreachable");
  assert.match(html, /Showing the last snapshot/, "the notice explains what is on screen");
  assert.match(html, /Failed to fetch/, "three consecutive failures expose the cause");
  assert.match(html, /Model request retry/, "the data from the previous poll is still shown");
  assert.match(html, /class="duCardTitle">Now</, "the live-waits card is still rendered");
  assert.match(html, /TRANSPORT/, "the wait rows from the last snapshot are still rendered");
  // Controls stay disabled until the host answers again.
  assert.match(html, /data-variant="default" disabled=""/);
});

test("one failed poll after a save is not painted as an outage", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot(), {
      status: "error",
      error: "Failed to fetch",
      consecutiveFailures: 1,
    })),
  });

  assert.doesNotMatch(html, /did not answer/, "one failed poll is not an outage");
  assert.match(html, /Model request retry/, "the data from the previous poll is still shown");
});

test("a paused runtime is visible in the header and on the waits card", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot({
      runtime: { paused: true, pausedAt: new Date().toISOString(), waitsSkipped: 0, waitsCancelled: 0 },
    }))),
  });

  assert.match(html, />Paused</, "the header shows the paused pill");
  assert.match(html, />Resume retries</, "the pause control flips to Resume");
  assert.match(html, /New retries are paused/, "the waits card explains what paused means");
  assert.match(html, /waits still counting down/, "the header names what keeps running");
});

test("a disabled policy is a separate fact from a paused runtime", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, autoRetry: false },
    }))),
  });

  assert.match(html, />Disabled</, "the header separates disabled from paused");
  assert.match(html, /Failures go straight to the agent loop/, "the notice says failures go back to the loop");
  assert.doesNotMatch(html, />Paused</, "disabled is not mislabelled as paused");
});

test("a read-only composition keeps rendering the policy and says why", async () => {
  const client = await boot();
  const data = sampleSnapshot({
    capabilities: { ...sampleSnapshot().capabilities, canWriteConfig: false },
  });
  const html = renderPanel(client, { feed: fakeFeed(readyState(data)), initialTab: "policy" });

  assert.match(html, /no config editor/i);
  assert.match(html, /read-only/i);
  // The policy is still readable: every control is disabled, not hidden.
  assert.match(html, /Retry enabled/);
  assert.match(html, /disabled=""/);
  assert.match(html, /Export JSON/, "a read-only deployment can still export the policy");
});

test("the empty snapshot renders every empty state instead of a blank card", async () => {
  const client = await boot();
  const empty = sampleSnapshot({
    waits: [],
    sessions: [],
    stats: {
      scheduled: 0, performed: 0, skipped: 0, cancelled: 0, declined: 0, recovered: 0,
      activeWaits: 0, sessionsRetrying: 0,
      lastRetryAt: null, lastCode: null, lastProvider: null, lastDelayMs: null, lastAttempt: 0,
      byCode: [], byProvider: [], declinesByReason: [], delayBuckets: [], terminalSeen: [],
      recent: [], declines: [],
    },
    ladder: { local: [], providers: [] },
  });
  const html = renderPanel(client, { feed: fakeFeed(readyState(empty)) });

  for (const emptyText of [
    "No request is waiting to retry.",
    "No retry in the last 60 minutes.",
    "No delay has been scheduled yet.",
    "No failure has been declined yet.",
    "No retry has been performed since this process started.",
    "No session has retried yet.",
  ]) {
    assert.ok(html.includes(emptyText), `empty state "${emptyText}" must render`);
  }
  assert.doesNotMatch(html, /NaN|undefined/, "an empty snapshot never renders a missing number");
});

test("the overview shows all three budgets and renders null as no limit", async () => {
  const client = await boot();
  const limited = sampleSnapshot({
    config: {
      ...sampleSnapshot().config,
      maxAttempts: 5,
      maxRetriesPerTurn: 40,
      maxRetryTimePerTurnMs: 120000,
    },
  });
  const html = renderPanel(client, { feed: fakeFeed(readyState(limited)) });
  assert.match(html, /40 per turn/);
  assert.match(html, /wait 2\.0 min per turn/);
  assert.match(html, /5 per step/);

  const unbounded = sampleSnapshot({
    config: {
      ...sampleSnapshot().config,
      maxAttempts: null,
      maxRetriesPerTurn: null,
      maxRetryTimePerTurnMs: null,
    },
  });
  const text = renderPanel(client, { feed: fakeFeed(readyState(unbounded)) });
  assert.match(text, /per turn: no limit/);
  assert.match(text, /wait per turn: no limit/);
  assert.match(text, /per step: no limit/);
  // Null is never rendered as a zero.
  assert.doesNotMatch(text, /per turn: 0/);
});

test("the overview renders the recovered counter and the delay histogram", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())) });
  const text = textNodes(html).join(" ");

  assert.match(text, /Recovered 7/);
  assert.match(text, /Performed 12/);
  assert.match(html, /Delay distribution/);
  // One column per bucket, including the empty ones, so the axis stays stable.
  assert.equal((html.match(/class="duHistCol"/g) ?? []).length, 8);
  assert.match(text, /0–1/);
  assert.match(text, /60\+|60 s\+/);
  // The delay chart is driven by stats.delayBuckets, not by the recent ring.
  const zero = sampleSnapshot();
  zero.stats = {
    ...zero.stats,
    delayBuckets: DELAY_BUCKETS.map((label) => ({ label, count: 0 })),
  };
  assert.match(renderPanel(client, { feed: fakeFeed(readyState(zero)) }), /No delay has been scheduled yet/);
});

test("the Sessions tab lists sessions and renders the ?sessionId detail", async () => {
  const client = await boot();
  const data = sampleSnapshot();
  const seen = [];
  const feedFor = (id) => {
    seen.push(id);
    return fakeFeed(readyState({ schemaVersion: 3, session: sessionDetail(id), runtime: { paused: false, pausedAt: null } }));
  };
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(data)),
    sessionFeedFor: feedFor,
    initialTab: "sessions",
  });

  assert.ok(seen.length > 0, "the Sessions tab must ask for the selected session's feed");
  assert.equal(seen[0], data.sessions[0].id, "the selected session is the first row of the list");
  assert.ok(html.includes(data.sessions[0].id), "the detail names its session");
  assert.match(html, /Session detail/);
  assert.match(html, /Budget/);
  assert.match(html, /Per-step attempts/);
  assert.match(html, /No limit/, "the unbounded attempt budget of the fixture");
  assert.match(html, /Per-turn retries/);
  assert.match(html, /Per-turn wait/);
  assert.match(html, /Chain/);
  assert.match(html, /attempt 3 · turn 2 · step 3/, "the chain is rendered from the session query");
  // Recent retries from the session feed, including the recovered outcome.
  assert.match(html, /recovered/);
  // The list also carries every session in `sessions[]`.
  for (const row of data.sessions) {
    assert.ok(html.includes(row.id.slice(0, 10)), `session ${row.id} must appear in the list`);
  }
});

test("a session detail that fails its own poll explains the failure", async () => {
  const client = await boot();
  const data = sampleSnapshot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(data)),
    sessionFeedFor: () => fakeFeed({
      status: "error",
      data: null,
      error: "Failed to fetch",
      errorCode: null,
      fetchedAt: 0,
      lastSuccessAt: 0,
      consecutiveFailures: 2,
    }),
    initialTab: "sessions",
  });
  assert.match(html, /role="alert"/);
  assert.match(html, /did not answer for this session/);
  assert.match(html, /Failed to fetch/);
});

test("a v1 snapshot still renders instead of crashing the settings page", async () => {
  const client = await boot();
  // The mixed-deploy case: an older host half, or a half that has not finished
  // reloading, answers with the flat 4.x shape.
  const html = renderPanel(client, {
    feed: fakeFeed(readyState({
      schemaVersion: 1,
      plugin: { name: "unlimited-retry", version: "2.0.0", pid: 7, uptimeMs: 1000 },
      config: { autoRetry: true, maxAttempts: null, excludeCodes: ["AUTH"] },
      capabilities: { canWriteConfig: true },
      ladder: [{ attempt: 1, delayMs: 1000, clamped: false }],
      knownFailureCodes: ["TRANSPORT"],
      alwaysTerminalCodes: ["ABORTED"],
      recommendedExclude: ["AUTH"],
      stats: { totalRetries: 3, activeWaits: 0, byCode: [], byProvider: [], recent: [] },
    })),
  });

  assert.match(html, /Model request retry/);
  assert.match(html, /No request is waiting to retry\./, "a missing waits array is an empty card");
  assert.match(html, /Attempt 1/, "the pre-2.0 array ladder is still understood");
});

test("a registered projection status is not rendered as an unavailable capability", async () => {
  const client = await boot();
  const registered = sampleSnapshot({
    capabilities: { ...sampleSnapshot().capabilities, sessionProjection: "registered" },
  });
  const running = renderPanel(client, { feed: fakeFeed(readyState(registered)), initialTab: "diagnostics" });
  assert.match(running, /projection is mounted/i);
  assert.doesNotMatch(running, /projection is not available/i);

  const degraded = sampleSnapshot({
    capabilities: {
      ...sampleSnapshot().capabilities,
      sessionProjection: "service-absent",
      sessionProjectionError: "sessionProjections is not mounted",
    },
  });
  const html = renderPanel(client, { feed: fakeFeed(readyState(degraded)), initialTab: "diagnostics" });
  assert.match(html, /projection reports service-absent/i);
  assert.match(html, /sessionProjections is not mounted/);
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

  // The code font is the platform token; the removed 4.x mono token must not return.
  assert.ok(css.includes("--ds-font-family-code"), "the panel uses the platform code font token");
  assert.equal(source.includes("--dsw-font-family-mono"), false, "the removed 4.x font token must not return");

  // No string is ever turned into markup, and nothing is fetched from an origin.
  assert.equal(source.includes("dangerouslySetInnerHTML"), false);
  assert.equal(/https?:\/\//.test(source), false, "the bundle must not reference an external URL");
  assert.equal(/url\(/.test(css), false, "no stylesheet may load an external resource");
  assert.equal(/@import/.test(css), false);

  const html = renderPanel(await boot(), { feed: fakeFeed(readyState(sampleSnapshot())) });
  assert.match(html, /<style>/, "the stylesheet travels with the component");
  assert.doesNotMatch(html, /<link|<script|src="http/);
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** The host's fixed histogram buckets. */
const DELAY_BUCKETS = ["0–1 s", "1–2 s", "2–4 s", "4–8 s", "8–16 s", "16–32 s", "32–60 s", "60 s+"];

const DEFAULT_RETRY_CODES = [
  "EMPTY_RESPONSE",
  "INVALID_TOOL_ARGUMENTS",
  "RATE_LIMIT",
  "SERVER",
  "TIMEOUT",
  "TRANSPORT",
];

const AGO = (ms) => new Date(Date.now() - ms).toISOString();

/** One session row as `sessions[]` carries it. */
function sessionRow(overrides = {}) {
  return {
    id: "sess_abcdefghijklmnop",
    known: true,
    activeWaits: 1,
    createdAt: AGO(600_000),
    lastAt: AGO(42_000),
    scheduled: 14,
    performed: 12,
    skipped: 2,
    cancelled: 1,
    declined: 3,
    recovered: 7,
    lastCode: "TRANSPORT",
    lastProvider: "deepseek",
    lastDelayMs: 4000,
    lastAttempt: 3,
    chain: chainOf(),
    budget: budgetOf(),
    ...overrides,
  };
}

function chainOf(overrides = {}) {
  return {
    attempt: 3,
    retryId: "retry-1",
    turn: 2,
    step: 3,
    provider: "deepseek",
    turnAttempts: 4,
    turnWaitedMs: 9000,
    ...overrides,
  };
}

function budgetOf(overrides = {}) {
  return {
    maxAttempts: null,
    maxRetriesPerTurn: 40,
    maxRetryTimePerTurnMs: 120_000,
    remainingAttempts: null,
    remainingTurnRetries: 36,
    remainingTurnWaitMs: 111_000,
    ...overrides,
  };
}

/** The `session` object `?sessionId=` serves. */
function sessionDetail(id, overrides = {}) {
  return {
    id,
    known: true,
    activeWaits: 1,
    waits: [
      {
        id: "wait-1",
        sessionId: id,
        attempt: 3,
        code: "TRANSPORT",
        provider: "deepseek",
        turn: 2,
        step: 3,
        startedAt: AGO(500),
        delayMs: 4000,
        remainingMs: 3500,
        retryId: "retry-1",
      },
    ],
    createdAt: AGO(600_000),
    lastAt: AGO(42_000),
    scheduled: 14,
    performed: 12,
    skipped: 2,
    cancelled: 1,
    declined: 3,
    recovered: 7,
    lastCode: "TRANSPORT",
    lastProvider: "deepseek",
    lastDelayMs: 4000,
    lastAttempt: 3,
    chain: chainOf(),
    budget: budgetOf(),
    recent: [
      {
        at: AGO(42_000),
        attempt: 3,
        code: "TRANSPORT",
        provider: "deepseek",
        delayMs: 4000,
        outcome: "recovered",
        retryId: "retry-1",
        sessionId: id,
        turn: 2,
        step: 3,
        id: "wait-1",
      },
    ],
    declines: [{ at: AGO(60_000), code: "AUTH", provider: "deepseek", reason: "permanent" }],
    ...overrides,
  };
}

/** A representative v3 host snapshot: sessions, waits, retries, declines, policies. */
function sampleSnapshot(overrides = {}) {
  return {
    schemaVersion: 3,
    sessions: [
      sessionRow(),
      sessionRow({
        id: "sess_overdue",
        activeWaits: 1,
        scheduled: 3,
        performed: 2,
        skipped: 0,
        cancelled: 0,
        declined: 1,
        recovered: 1,
        lastCode: "TIMEOUT",
        lastProvider: "siliconflow",
        lastDelayMs: 1000,
        lastAttempt: 1,
        chain: chainOf({ attempt: 1, retryId: "retry-2", turn: 1, step: 1, provider: "siliconflow", turnAttempts: 1, turnWaitedMs: 1000 }),
        budget: budgetOf({
          maxAttempts: 8,
          maxRetriesPerTurn: null,
          maxRetryTimePerTurnMs: null,
          remainingAttempts: 7,
          remainingTurnRetries: null,
          remainingTurnWaitMs: null,
        }),
      }),
    ],
    session: null,
    plugin: {
      name: "dsh-unlimited-retry",
      version: "6.0.0",
      pid: 4242,
      mountedAt: AGO(300_000),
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
      markerFile: null,
    },
    runtime: { paused: false, pausedAt: null, waitsSkipped: 0, waitsCancelled: 1 },
    capabilities: {
      unlimited: true,
      retriesEveryCode: false,
      canWriteConfig: true,
      recordSessionEvents: true,
      sessionProjection: "registered",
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
          seenAt: AGO(4000),
          observations: 3,
        },
      ],
    },
    codes: {
      known: ["ABORTED", "AUTH", "INVALID_REQUEST", "RATE_LIMIT", "TIMEOUT", "TRANSPORT"],
      harnessRetryable: [...DEFAULT_RETRY_CODES],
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
      recovered: 7,
      activeWaits: 2,
      sessionsRetrying: 1,
      lastRetryAt: AGO(42_000),
      lastCode: "TRANSPORT",
      lastProvider: "deepseek",
      lastDelayMs: 4000,
      lastAttempt: 3,
      byCode: [{ code: "TRANSPORT", count: 9 }, { code: "RATE_LIMIT", count: 3 }],
      byProvider: [{ provider: "deepseek", count: 12 }],
      declinesByReason: [{ reason: "permanent", count: 2 }, { reason: "unknown-code", count: 1 }],
      delayBuckets: DELAY_BUCKETS.map((label, index) => ({ label, count: [1, 4, 6, 3, 0, 0, 0, 0][index] })),
      terminalSeen: [{ code: "AUTH", count: 1 }],
      recent: [
        {
          at: AGO(42_000),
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
          at: AGO(96_000),
          attempt: 2,
          code: "TRANSPORT",
          provider: "deepseek",
          sessionId: "sess_abcdefghijklmnop",
          turn: 1,
          step: 2,
          delayMs: 2000,
          outcome: "recovered",
        },
      ],
      declines: [
        {
          at: AGO(60_000),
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
        startedAt: AGO(500),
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
        startedAt: AGO(10_000),
        delayMs: 1000,
        remainingMs: 0,
        retryId: "retry-2",
      },
    ],
    ...overrides,
  };
}
