/**
 * v6 client behaviour: everything that depends on time, on the host payload
 * shape, or on a mounted page.
 *
 * `client.test.mjs` covers the bundle, registration, i18n closure, the static
 * five-tab matrix and the styling contract. This file covers:
 *
 * - the poll lifecycle and its ref-counted per-session feeds (`stop()` must not
 *   be a one-way door, and two surfaces on one session must share one loop),
 * - the v3 snapshot tables (waits, sessions, recent retries, declines, policy),
 * - the decline-reason copy, checked against the host's own reason enum,
 * - the in-session surfaces (`conversation.input.dock`, the Session-panel
 *   section), including the null cases that keep them invisible when idle,
 * - the controls that write to the host (`/control`, `/reset`, `/config`,
 *   `/simulate`, `/diagnostics`) and the flags that gate them.
 *
 * Timers are mocked at the node:test level and `fetch` is a counted stub, so the
 * assertions are about how many requests the page makes, not how fast they are.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { CONTROL_ACTIONS, DECLINE_REASONS, KNOWN_KEYS, PLUGIN_VERSION } from "../src/host/constants.js";

const here = dirname(fileURLToPath(import.meta.url));
const requireLocal = createRequire(join(here, "..", "package.json"));
const React = requireLocal("react");
const { renderToStaticMarkup } = requireLocal("react-dom/server");

const CLIENT_PATH = join(here, "..", "client.js");
const STATS_PATH = "/unlimited-retry/stats";

const readSource = () => readFile(CLIENT_PATH, "utf8");

/** Wait for every pending microtask, including a chained `await fetch(...)`. */
async function flush(rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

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
 * Evaluate the bundle and apply it against a fake context.
 *
 * @param options.language - dictionary used by the bound `t`.
 * @param options.fetch - transport stub; defaults to a JSON stats answer.
 */
async function boot(options = {}) {
  const source = await readSource();
  const language = options.language ?? "en";
  const requests = [];
  const bodies = [];

  globalThis.window = { __ModuleLoader__: { load() {} } };
  const transport = options.fetch ?? (async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ schemaVersion: 3 }),
  }));
  // Count every request, including the ones a test makes fail.
  globalThis.fetch = async (url, init) => {
    requests.push(String(url));
    bodies.push(init?.body === undefined ? undefined : init.body);
    return transport(url, init);
  };

  let registration;
  globalThis.window.__ModuleLoader__.load = (candidate) => {
    registration = candidate;
  };
  new Function(`${source}\nreturn window.__ModuleLoader__;`)();

  const exported = registration.factory((specifier) => {
    if (specifier === "react") return React;
    if (specifier === "react/jsx-runtime") return requireLocal("react/jsx-runtime");
    if (specifier === "@deepseek-ai/dsh-client-store") return { createSnapshotStore: snapshotStoreDouble };
    throw new Error(`unexpected require: ${specifier}`);
  });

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
      register(options_, component) {
        registered.push({ options: options_, component });
        return () => {};
      },
    },
  };
  exported.apply(ctx);

  const byName = (name) => registered.find((entry) => entry.options.name === name);
  const section = byName("settings.section");
  const dictionary = dictionaries.find((entry) => entry.namespace === exported.NS);
  return {
    exported,
    source,
    registered,
    registeredDictionaries: dictionaries,
    disposers,
    section,
    icon: byName("settings.section.icon"),
    dock: byName("conversation.input.dock"),
    sessionSection: byName("conversation.session.panel.section"),
    dictionary,
    requests,
    bodies,
    t: ctx.locale.bind(exported.NS),
    face: section.options.inject(),
  };
}

const idsOf = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);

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

/** A feed double whose store can be set to any state the tests need. */
function fakeFeed(state) {
  let current = state;
  const listeners = new Set();
  return {
    store: {
      getSnapshot: () => current,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    start() {},
    stop() {},
    async load() {},
    set(next) {
      current = next;
      for (const listener of listeners) listener();
    },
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

/** Render one in-session surface with a chosen snapshot. */
function renderSurface(client, entry, data, props = {}) {
  const face = entry.options.inject(props.sessionId ?? "sess_surface");
  return renderToStaticMarkup(React.createElement(entry.component, {
    ...face,
    ...props,
    feed: props.feed ?? fakeFeed(readyState(data)),
    t: client.t,
  }));
}

// ---------------------------------------------------------------------------
// Poll lifecycle
// ---------------------------------------------------------------------------

test("the settings feed starts, stops, and starts again", async (t) => {
  const client = await boot();
  const feed = client.face.feed;
  const calls = () => client.requests.length;

  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls(), 1, "start() polls once immediately");
  assert.equal(client.requests[0], STATS_PATH, "the poll reads the snapshot route");
  assert.equal(feed.store.getSnapshot().status, "ready");

  // The nominal cadence keeps polling.
  t.mock.timers.tick(1200);
  await flush();
  assert.equal(calls(), 2, "the feed keeps polling while active");

  feed.stop();
  const settled = calls();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(calls(), settled, "stop() clears the timer");

  // The settings shell unmounts the page whenever the operator switches
  // section. Returning to the page must poll again, so stop() is a pause.
  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls(), settled + 1, "start() after stop() resumes polling");

  feed.dispose();
  const atDispose = calls();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(calls(), atDispose, "a disposed feed never polls again");
});

test("start() is idempotent and never doubles the poll rate", async (t) => {
  const client = await boot();
  const feed = client.face.feed;

  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  feed.start();
  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(client.requests.length, 1, "three starts, one poll");
  assert.equal(feed.refs, 3, "each start is counted so one stop cannot silence the others");

  feed.dispose();
});

test("dispose() is permanent, even for a late mount", async (t) => {
  const client = await boot();
  const feed = client.face.feed;

  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(client.requests.length, 1);

  feed.dispose();
  feed.start();
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(client.requests.length, 1, "a component mounting after teardown is dead, not revived");
  assert.equal(feed.disposed, true);
});

test("one poll is in flight at a time and a disposed feed drops its answer", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const client = await boot({
    fetch: async () => {
      await gate;
      return { ok: true, status: 200, text: async () => JSON.stringify({ schemaVersion: 3 }) };
    },
  });
  const feed = client.face.feed;

  const running = feed.load();
  assert.equal(feed.load(), running, "a second load joins the request already in flight");

  feed.dispose();
  release();
  await running;
  await flush();
  // The answer arrived after teardown: it must not repopulate a disposed page.
  assert.equal(feed.store.getSnapshot().status, "loading");
  assert.equal(feed.store.getSnapshot().data, null);
});

test("a failing poll reports the error and backs off instead of hammering", async (t) => {
  let fail = true;
  const client = await boot({
    fetch: async () => {
      if (fail) throw new Error("offline");
      return { ok: true, status: 200, text: async () => JSON.stringify({ schemaVersion: 3 }) };
    },
  });
  const feed = client.face.feed;
  const calls = () => client.requests.length;

  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  t.mock.timers.tick(1);
  await flush();
  const state = feed.store.getSnapshot();
  assert.equal(state.status, "error");
  assert.equal(state.error, "offline");
  assert.equal(state.consecutiveFailures, 1);

  // The next attempt is one doubled interval away, not the 1.2 s cadence.
  t.mock.timers.tick(1199);
  await flush();
  assert.equal(calls(), 1, "the retry waits out the backoff");
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls(), 2, "then it polls once");
  assert.equal(feed.store.getSnapshot().consecutiveFailures, 2);

  // A recovery clears the failure count, so the cadence returns to normal.
  fail = false;
  t.mock.timers.tick(4800);
  await flush();
  const recovered = feed.store.getSnapshot();
  assert.equal(recovered.status, "ready");
  assert.equal(recovered.consecutiveFailures, 0);
  assert.equal(recovered.error, null);

  feed.dispose();
});

test("the plugin's own disposal stops the poll and the session feeds", async (t) => {
  const client = await boot();
  const feed = client.face.feed;

  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  const sessionFeed = client.dock.options.inject("sess_dispose").feed;
  sessionFeed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(client.requests.length, 2, "one request per scope");

  // `apply` registers the teardown; running the context's effects is exactly
  // what the Loader does when the plugin is disabled or the page reloads.
  for (const dispose of client.disposers) dispose();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(client.requests.length, 2, "the context teardown disposes every feed");
  assert.equal(feed.disposed, true);
  assert.equal(sessionFeed.disposed, true);
});

test("a session feed polls its own ?sessionId= route", async (t) => {
  const client = await boot();
  const feed = client.dock.options.inject("sess/with space").feed;
  assert.equal(feed.query, "?sessionId=sess%2Fwith%20space", "the id is URL-encoded");

  t.mock.timers.enable({ apis: ["setTimeout"] });
  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(client.requests, [`${STATS_PATH}?sessionId=sess%2Fwith%20space`]);

  feed.dispose();
});

test("the dock and the Session-panel section share one ref-counted feed", async (t) => {
  const client = await boot();
  const dockFace = client.dock.options.inject("sess_shared");
  const sectionFace = client.sessionSection.options.inject("sess_shared");
  assert.equal(sectionFace.feed, dockFace.feed, "one feed per session, not one per surface");

  const feed = dockFace.feed;
  const requests = () => client.requests.length;
  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  feed.start();
  assert.equal(feed.refs, 2, "both surfaces hold the feed");
  t.mock.timers.tick(1);
  await flush();
  assert.equal(requests(), 1, "two mounts, one poll loop");

  // One surface unmounting must not stop the other's feed.
  feed.stop();
  assert.equal(feed.refs, 1);
  assert.equal(feed.active, true);
  const before = requests();
  t.mock.timers.tick(1500);
  await flush();
  assert.equal(requests(), before + 1, "the feed keeps polling while one surface is mounted");

  // The last surface unmounting pauses the loop; the next mount revives it.
  feed.stop();
  assert.equal(feed.refs, 0);
  assert.equal(feed.active, false);
  const stopped = requests();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(requests(), stopped, "no timer survives the last stop");

  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(requests(), stopped + 1, "a remounted surface polls again");

  feed.dispose();
});

// ---------------------------------------------------------------------------
// In-session surfaces
// ---------------------------------------------------------------------------

test("the composer dock renders the active attempt, its budgets, and its controls", async () => {
  const client = await boot();
  const html = renderSurface(client, client.dock, {
    schemaVersion: 3,
    session: sessionDetail("sess_surface"),
    runtime: { paused: false, pausedAt: null },
  });

  assert.match(html, /class="duInputDock"/);
  assert.match(html, /Retrying/, "the banner names the state");
  assert.match(html, /TRANSPORT · deepseek · attempt 3/, "the attempt line names code, provider and attempt");
  assert.match(html, /data-paused="false"/);
  // All three budgets are visible; the unbounded one reads as no limit.
  assert.match(html, /duDockMeter/);
  assert.match(html, /Step/, "the per-step budget is labelled");
  assert.match(html, /Turn/, "the per-turn retry budget is labelled");
  assert.match(html, /Wait/, "the per-turn wait budget is labelled");
  assert.match(html, />Retry now</);
  assert.match(html, />Pause</);
  assert.match(html, /aria-label="Per-step attempts No limit"|aria-label="Per-step attempts [^"]+"/);
  // The countdown is a time, never a raw millisecond count.
  assert.match(html, /duDockTime/);
});

test("the composer dock shows the paused state and hides itself when idle", async () => {
  const client = await boot();
  const paused = renderSurface(client, client.dock, {
    schemaVersion: 3,
    session: { ...sessionDetail("sess_surface"), waits: [] },
    runtime: { paused: true, pausedAt: new Date().toISOString() },
  });
  assert.match(paused, /Retries paused/, "a paused process explains itself even with no wait in flight");
  assert.match(paused, /data-paused="true"/);
  assert.match(paused, />Resume</, "the control flips to resume");
  assert.doesNotMatch(paused, />Retry now</, "there is no wait to release");

  // No session object at all: the slot must render nothing, not a broken shell.
  const nullSession = renderSurface(client, client.dock, { schemaVersion: 3, session: null });
  assert.equal(nullSession, "");
  // A known session with nothing waiting and no pause is also invisible.
  const idle = renderSurface(client, client.dock, {
    schemaVersion: 3,
    session: { ...sessionDetail("sess_surface"), waits: [], known: true },
    runtime: { paused: false, pausedAt: null },
  });
  assert.equal(idle, "");
});

test("the Session-panel section renders the chain, budgets and history", async () => {
  const client = await boot();
  const html = renderSurface(client, client.sessionSection, {
    schemaVersion: 3,
    session: sessionDetail("sess_surface"),
    runtime: { paused: false, pausedAt: null },
  });

  assert.match(html, /class="duSession"/);
  assert.match(html, /Budget/);
  assert.match(html, /Per-step attempts/);
  assert.match(html, /Per-turn retries/);
  assert.match(html, /Per-turn wait/);
  assert.match(html, /Waits in flight/);
  assert.match(html, /#3/, "the wait row names its attempt");
  assert.match(html, /TRANSPORT/);
  assert.match(html, /deepseek/);
  assert.match(html, />Retry now</);
  assert.match(html, /Chain: attempt 3 · turn 2 · step 3 · 4 this turn/);
  assert.match(html, /Recent retries/);
  assert.match(html, /data-outcome="recovered"/, "the recovered row keeps its outcome");
  assert.match(html, /Not retried/);
  assert.match(html, /The failure itself says a retry cannot clear it/, "the decline reason is copy");
  assert.match(html, /role="status"/, "the section announces its state");
});

test("the Session-panel section hides itself when there is nothing to say", async () => {
  const client = await boot();
  assert.equal(renderSurface(client, client.sessionSection, { schemaVersion: 3, session: null }), "");
  assert.equal(renderSurface(client, client.sessionSection, {
    schemaVersion: 3,
    session: { ...sessionDetail("sess_surface"), known: false, waits: [], scheduled: 0, declined: 0 },
    runtime: { paused: false },
  }), "", "an unretried session adds no section");

  const pausedUnknown = renderSurface(client, client.sessionSection, {
    schemaVersion: 3,
    session: { ...sessionDetail("sess_surface"), known: false, waits: [] },
    runtime: { paused: true },
  });
  assert.equal(pausedUnknown, "", "a paused process does not grow a section in every session");
  const pausedKnown = renderSurface(client, client.sessionSection, {
    schemaVersion: 3,
    session: { ...sessionDetail("sess_surface"), known: true, waits: [] },
    runtime: { paused: true },
  });
  assert.match(pausedKnown, /Retries paused/, "a session this plugin has retried still shows the pause");
});

// ---------------------------------------------------------------------------
// v3 snapshot tables
// ---------------------------------------------------------------------------

test("the overview renders waits with a countdown, a due marker, and Retry now", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())) });

  assert.match(html, /class="duCardTitle">Now</);
  assert.match(html, /sess_abcde…/, "a long session id is shortened for the cell");
  assert.match(html, /#2/, "the wait row names its attempt");
  assert.match(html, /TRANSPORT/);
  assert.match(html, /due now/, "an elapsed wait says it is due rather than showing 0 ms");
  assert.match(html, /Retry now/);
  assert.match(html, /siliconflow/, "each wait names its provider");
  // The wait table has one row per live wait.
  assert.equal((html.match(/class="duWaitRow"/g) ?? []).length, 2);
});

test("the overview lists the local ladder and the provider policies", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())) });

  assert.match(html, /This plugin&#x27;s ladder|This plugin's ladder/);
  assert.match(html, /Attempt 1/);
  assert.match(html, /Attempt 2/);
  assert.match(html, /Provider retry policies/);
  assert.match(html, /deepseek/);
  assert.match(html, /normal/);
  assert.match(html, /TRANSPORT, TIMEOUT/, "the policy's retryable codes are readable");
  assert.match(html, /No limit/, "a null maxRetries reads as no limit");
  assert.match(html, /capped/, "the clamped rung is marked");
  assert.match(html, /Excluded: INVALID_REQUEST, AUTH/, "the terminal list is stated");
});

test("the overview shows sessions and opens one into the Sessions tab", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())) });
  assert.match(html, /Recent sessions/);
  assert.match(html, /class="duSessionItem"|duSessionItem/);
  // The session rows carry the scheduled/recovered/declined triplet.
  assert.match(html, /14 ↻ · 7 ✓ · 3 ×/);
  assert.match(html, /Open sessions/);
});

test("activity renders recent retries, declines, filters and the counter reset", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot())),
    initialTab: "activity",
  });

  assert.match(html, /Recent retries/);
  assert.match(html, /retried/, "the outcome is translated");
  assert.match(html, /Not retried/);
  assert.match(html, /Reason/, "the declines table names its reason column");
  assert.equal((html.match(/<select/g) ?? []).length, 4, "window, code, provider and outcome filters render");
  assert.match(html, /Clear filters/);
  assert.match(html, /Reset counters/);
  assert.match(html, /Counters survive plugin reloads/);
  // The confirm step is a state transition, not initial markup: the source must
  // gate a destructive request behind an explicit confirmation.
  assert.match(client.source, /setResetConfirm\(true\)/);
  assert.match(client.source, /resetConfirmTitle/);
});

test("every host decline reason is rendered as copy, not as its enum value", async () => {
  const source = await readSource();
  // The reason → copy-key table is the thing under test; read it from the
  // artifact so a new reason without copy fails here rather than on screen.
  const block = source.match(/const REASON_KEYS = \{([\s\S]*?)\n\s{4}\};/);
  assert.ok(block, "the panel must map every reason to a copy key");
  const reasonKeys = new Map(
    [...block[1].matchAll(/(?:"([^"]+)"|([\w-]+)):\s*"([A-Za-z]+)"/g)]
      .map((match) => [match[1] ?? match[2], match[3]]),
  );

  for (const reason of DECLINE_REASONS) {
    assert.ok(reasonKeys.has(reason), `the client has no copy key for the host reason "${reason}"`);
  }

  const samples = [];
  for (const language of ["en", "zh"]) {
    const client = await boot({ language });
    const html = renderPanel(client, {
      feed: fakeFeed(readyState(sampleSnapshot())),
      initialTab: "activity",
    });
    const cells = [...html.matchAll(/<td(?:\s[^>]*)?>([^<]*)<\/td>/g)].map((match) => match[1].trim());
    samples.push({ language, client, html, cells });
  }

  for (const { language, client, cells } of samples) {
    const { en, zh } = client.dictionary.values;
    for (const reason of DECLINE_REASONS) {
      assert.equal(cells.includes(reason), false, `${language}: the raw reason "${reason}" reached the table`);
      const copy = (language === "zh" ? zh : en)[reasonKeys.get(reason)];
      assert.equal(typeof copy, "string", `${language}: reason "${reason}" has no copy`);
      assert.ok(cells.includes(copy), `${language}: reason "${reason}" renders as "${copy}", not at all`);
    }
  }

  // The two languages are genuinely different screens, not the same strings.
  const english = samples.find((sample) => sample.language === "en");
  const chinese = samples.find((sample) => sample.language === "zh");
  assert.match(chinese.html, /重试已关闭/);
  assert.match(chinese.html, /适配器没有发布重试策略/);
  assert.doesNotMatch(chinese.html, /The adapter published no retry policy/);
  assert.match(english.html, /The adapter published no retry policy/);
});

test("a decline with an unknown reason still shows something", async () => {
  const client = await boot();
  const data = sampleSnapshot();
  // A newer host may add a reason this build has never seen. The table must
  // degrade to the raw value rather than blanking the cell.
  data.stats.declines = [{ at: new Date().toISOString(), code: "BRAND_NEW", provider: "x", reason: "future-reason" }];
  const html = renderPanel(client, { feed: fakeFeed(readyState(data)), initialTab: "activity" });
  assert.match(html, /future-reason/);
});

test("the policy tab renders every v6 config field", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot())),
    initialTab: "policy",
  });

  for (const label of [
    "Retry enabled",
    "Per-step attempt limit",
    "First delay",
    "Delay ceiling",
    "Jitter",
    "Retry without a provider policy",
    "Classify by failure message",
    "Retry every code",
    "Retry codes",
    "Per-turn retry limit",
    "Per-turn wait budget",
    "Terminal codes (never retried)",
    "Record session events",
    "Write the plugin log",
    "Marker file",
  ]) {
    assert.ok(html.includes(label), `policy field "${label}" must render`);
  }

  // The values carry into the draft fields.
  assert.match(html, /≈ 240000 ms/, "the per-turn wait budget shows its exact milliseconds");
  assert.match(html, /value="240"/, "maxRetryTimePerTurnMs is editable in seconds");
  assert.match(html, /value="40"/, "maxRetriesPerTurn is editable");
  assert.match(html, /Remove TRANSPORT/, "retry codes are removable chips");
  assert.match(html, /Remove AUTH/, "excluded codes are removable chips");
  assert.match(html, /Use recommended set/, "the recommended exclusion preset is offered");
  assert.match(html, /ABORTED/, "the always-terminal rule is stated");
});

test("the policy tab states the two extremes of the code set", async () => {
  const client = await boot();

  const none = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, retryAllCodes: false, retryCodes: [] },
    }))),
    initialTab: "policy",
  });
  assert.match(none, /Nothing is retried by code/, "an empty retry set explains itself");

  const all = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, retryAllCodes: true, retryCodes: [] },
    }))),
    initialTab: "policy",
  });
  assert.match(all, /Every code is eligible/, "retryAllCodes explains what it means");
});

test("a relative marker path is rejected before the save, not after", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, markerFile: "retry.log" },
    }))),
    initialTab: "policy",
  });
  assert.match(html, /Enter an absolute path/, "the field says why it is invalid");
  assert.match(html, /aria-invalid="true"/, "the field is marked invalid for assistive tech");
  assert.match(html, /data-variant="primary"[^>]*disabled=""/, "Apply stays disabled while the path is relative");
});

test("the diagnostics tab renders the capability flags and the JSON panel", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot())),
    initialTab: "diagnostics",
  });

  assert.match(html, /Copy support bundle/);
  assert.match(html, /Diagnostics JSON/);
  assert.match(html, /Capabilities/);
  assert.match(html, /Session projection/);
  assert.match(html, /Session events are recorded and the projection is mounted/);
  assert.match(html, /Unbounded attempts: on/);
  assert.match(html, /Retries every code: on/);
  // Eight capability chips, each with a translated on/off word.
  assert.equal((html.match(/class="duTag"/g) ?? []).length, 8);
  // Loading is a state of the diagnostics fetch, not a missing panel.
  assert.match(html, /No environment loaded yet/, "the environment panel says it has not loaded");
});

test("a deployment without the optional endpoints says so instead of failing", async () => {
  const client = await boot();
  const data = sampleSnapshot({
    capabilities: { ...sampleSnapshot().capabilities, diagnostics: false, simulate: false },
  });
  const diagnostics = renderPanel(client, { feed: fakeFeed(readyState(data)), initialTab: "diagnostics" });
  assert.match(diagnostics, /does not expose the diagnostics endpoint/);

  const policy = renderPanel(client, { feed: fakeFeed(readyState(data)), initialTab: "policy" });
  assert.match(policy, /does not expose the simulator/);
  assert.doesNotMatch(policy, />Simulate</);
});

test("capabilities gate the controls they describe", async () => {
  const client = await boot();
  const data = sampleSnapshot({
    capabilities: { ...sampleSnapshot().capabilities, control: false },
  });
  const html = renderPanel(client, { feed: fakeFeed(readyState(data)), initialTab: "activity" });

  assert.equal(html.includes(">Pause new retries</button>"), false, "no pause control when the host has none");
  assert.match(html, /Reset counters/);
  assert.match(html, /disabled=""/, "the reset button is disabled rather than missing");
});

// ---------------------------------------------------------------------------
// Controls and the routes they call
// ---------------------------------------------------------------------------

test("the page targets the host routes and payloads exactly", async () => {
  const client = await boot();
  const source = client.source;

  // Route table: the paths must match the host half's exact routes.
  for (const path of [
    "/unlimited-retry/stats",
    "/unlimited-retry/config",
    "/unlimited-retry/reset",
    "/unlimited-retry/control",
    "/unlimited-retry/simulate",
    "/unlimited-retry/diagnostics",
  ]) {
    assert.ok(source.includes(`"${path}"`), `the client must call ${path}`);
  }

  // Control bodies: one broadcast shape `{ action }` and one targeted shape
  // `{ action, waitId }`. The host accepts pause, resume, retry-now and
  // cancel-waits; the panel uses the first three, the `/retry` command adds
  // cancel-waits, and both go through the same host function.
  assert.deepEqual(CONTROL_ACTIONS, ["pause", "resume", "retry-now", "cancel-waits"]);
  assert.match(source, /postJson\(ENDPOINTS\.control, waitId === undefined \? \{ action \} : \{ action, waitId \}\)/);
  assert.match(source, /control\("retry-now", wait\.id\)/);
  assert.match(source, /control\(paused \? "resume" : "pause"\)/);

  // Reset is destructive, so the body confirms it.
  assert.match(source, /postJson\(ENDPOINTS\.reset, \{ confirm: true \}\)/);
  // A save writes the whole policy patch.
  assert.match(source, /postJson\(ENDPOINTS\.config, body\)/);
  // The simulator never mutates counters: it is a separate endpoint.
  assert.match(source, /postJson\(ENDPOINTS\.simulate, body\)/);
  // Diagnostics is a GET with an explicit accept header.
  assert.match(source, /requestJson\(ENDPOINTS\.diagnostics, \{ headers: \{ accept: "application\/json" \} \}\)/);
});

test("the config patch carries exactly the fifteen documented keys", async () => {
  const client = await boot();
  const body = client.source.match(/function configBody\(config\) \{([\s\S]*?)\n    \}/);
  assert.ok(body, "configBody must be a named function so the patch shape is readable");
  const keys = [...body[1].matchAll(/^\s{8}([A-Za-z][\w]*):/gm)].map((match) => match[1]);
  assert.deepEqual(keys, [...KNOWN_KEYS], "the panel writes every key the host validates, and nothing else");
  assert.equal(keys.length, 15);

  // An empty retry set is a real value: it must survive normalization instead
  // of being replaced by the defaults (`[]` means "message evidence only").
  assert.match(client.source, /const codeList = \(value, fallback\) => \{|function codeList\(value, fallback\)/);
  assert.match(client.source, /retryCodes: codeList\(merged\.retryCodes, DEFAULT_RETRY_CODES\)/);
  assert.match(client.source, /excludeCodes: codeList\(merged\.excludeCodes, \[\]\)/);
  assert.match(client.source, /if \(!Array\.isArray\(merged\.retryCodes\)\)/);
});

test("a save keeps the submitted body as the baseline while the host reloads", async () => {
  // A config write restarts the host half, so the first polls after a save still
  // carry the old values. Without the hold, "unsaved" flickers back on over a
  // save that actually landed.
  const source = await readSource();
  assert.match(source, /const SAVE_HOLD_MS = \d+/);
  assert.match(source, /pendingRef\.current = \{ rawKey: JSON\.stringify\(merged\), until/);
  assert.match(source, /if \(rawKey === pending\.rawKey\)/, "the echoed snapshot clears the hold");
  assert.match(source, /Date\.now\(\) < pending\.until/, "a stale snapshot is ignored while the hold is open");
  assert.match(source, /draftState\.commit\(body\)/, "the saved body becomes the baseline at once");
  // The window must still end when the host never echoes the submitted body,
  // or the draft would stay out of sync with the config the host really holds.
  assert.match(source, /holdTimerRef\.current = setTimeout\(/, "the hold ends on its own timer");
  assert.match(source, /SAVE_HOLD_MS \+ \d+/, "the timer fires just after the window closes");
});

test("presets only edit the draft; Apply is the only writer", async () => {
  const client = await boot();
  const source = client.source;

  // The preset buttons patch the draft; they never post.
  assert.match(source, /onClick: \(\) => onPatch\(preset\.config\)/);
  const presetBlock = source.match(/const PRESETS = \[([\s\S]*?)\n    \];/);
  assert.ok(presetBlock, "the presets are a table, not inline handlers");
  const presetKeys = [...new Set([...presetBlock[1].matchAll(/^\s{10}([A-Za-z][\w]*):/gm)].map((match) => match[1]))];
  assert.deepEqual(presetKeys, ["maxAttempts", "maxRetriesPerTurn", "maxRetryTimePerTurnMs", "initialDelayMs", "maxDelayMs", "jitterRatio"]);
  // Only budget/delay knobs are touched, so a preset cannot silently change
  // what is retried.
  for (const key of presetKeys) {
    assert.ok(KNOWN_KEYS.includes(key), `${key} is not a config key`);
  }
  assert.equal(presetKeys.includes("retryCodes"), false);
  assert.equal(presetKeys.includes("autoRetry"), false);
  assert.equal(presetKeys.includes("retryAllCodes"), false);

  // The three presets are rendered with a diff against the draft, and using one
  // announces that it is only a draft edit.
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())), initialTab: "policy" });
  assert.match(html, /Start from a preset/);
  assert.match(html, /A preset only edits the draft/);
  assert.match(html, /Changed:/);
  assert.match(html, /Custom/);
  assert.match(html, /Apply/);
  assert.equal((html.match(/class="duPreset"/g) ?? []).length, 3);
});

test("the policy JSON panel can import and export", async () => {
  const client = await boot();
  const source = client.source;
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())), initialTab: "policy" });

  // Export is a download of the canonical patch; import parses and validates
  // before it touches the draft.
  assert.match(html, /Export JSON/);
  assert.match(html, /Import JSON/);
  assert.match(source, /downloadText\(`unlimited-retry-policy-/);
  assert.match(source, /validatePolicyJson\(importText, t, fmt\)/);
  assert.match(source, /if \(!result\.ok\) \{[\s\S]*?setImportErrors/, "an invalid import reports its fields");
  assert.match(source, /onPatch\(result\.patch\)/, "a valid import edits the draft, not the host");
  // Import validation mirrors the host's bounds instead of trusting the paste.
  for (const key of ["autoRetry", "maxAttempts", "initialDelayMs", "maxDelayMs", "jitterRatio", "retryCodes", "excludeCodes", "markerFile"]) {
    assert.ok(source.includes(`${key}: "`), `POLICY_TYPES must know ${key}`);
  }
  assert.match(source, /importUnknownKey/, "an unknown key is named, not dropped silently");
  assert.match(source, /delayOrderError/, "the delay ceiling is validated against the first delay");
});

test("the simulator posts to its own route and never saves the policy", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())), initialTab: "policy" });

  assert.match(html, /Try this policy/);
  assert.match(html, /Failure code/);
  assert.match(html, /HTTP status/);
  assert.match(html, />Simulate</);
  assert.match(html, /Use the latest decline/);

  const source = client.source;
  const simulate = source.match(/function Simulator\([\s\S]*?\n    \}\n/);
  assert.ok(simulate, "the simulator is its own component");
  assert.match(simulate[0], /postJson\(ENDPOINTS\.simulate, body\)/);
  assert.doesNotMatch(simulate[0], /ENDPOINTS\.config/, "simulating must never write the policy");
  assert.match(source, /simDirtyHint/, "the simulator says unsaved edits are not part of the run");
});

test("diagnostics loads its own payload and offers copy and download", async () => {
  const client = await boot();
  const html = renderPanel(client, { feed: fakeFeed(readyState(sampleSnapshot())), initialTab: "diagnostics" });
  for (const control of ["Copy support bundle", "Reload", "Copy", "Download"]) {
    assert.ok(html.includes(control), `diagnostics control "${control}" must render`);
  }
  assert.match(client.source, /requestJson\(ENDPOINTS\.diagnostics/);
  assert.match(client.source, /copyText\(/);
  assert.match(client.source, /downloadText\(`unlimited-retry-diagnostics-/);
  // The support bundle redacts deployment paths; the raw payload says it does not.
  assert.match(client.source, /function buildSupportBundle/);
  assert.match(client.source, /redactDiagnostics/);
  assert.match(html, /Paths are redacted in the support bundle/);
});

test("a retry set emptied by the operator is explained, not hidden", async () => {
  const client = await boot();
  const source = client.source;
  // Removing the last code is a supported state: the copy explains that only
  // message evidence and the status can start a retry now.
  assert.match(source, /t\("retryNone"\)/);
  const html = renderPanel(client, {
    feed: fakeFeed(readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, retryCodes: [] },
    }))),
    initialTab: "policy",
  });
  assert.match(html, /Nothing is retried by code/);
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const AGO = (ms) => new Date(Date.now() - ms).toISOString();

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

/** A complete v3 snapshot — the exact shape `index.js` serves. */
function sampleSnapshot(overrides = {}) {
  const base = {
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
      version: PLUGIN_VERSION,
      pid: 4242,
      mountedAt: AGO(120_000),
      uptimeMs: 6_000_000,
      mounts: 3,
    },
    config: {
      autoRetry: true,
      maxAttempts: null,
      initialDelayMs: 1000,
      maxDelayMs: 60_000,
      jitterRatio: 0.2,
      retryWithoutProviderPolicy: true,
      classifyTransientFailures: true,
      retryCodes: ["TRANSPORT", "TIMEOUT", "RATE_LIMIT"],
      retryAllCodes: false,
      maxRetriesPerTurn: 40,
      maxRetryTimePerTurnMs: 240_000,
      excludeCodes: ["INVALID_REQUEST", "AUTH"],
      recordSessionEvents: true,
      log: true,
      markerFile: null,
    },
    runtime: { paused: false, pausedAt: null, waitsSkipped: 0, waitsCancelled: 2 },
    capabilities: {
      unlimited: true,
      retriesEveryCode: true,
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
        { attempt: 3, delayMs: 60_000, clamped: true },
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
          seenAt: AGO(2000),
          observations: 7,
        },
        {
          provider: "siliconflow",
          mode: "always",
          maxRetries: null,
          retryableCodes: [],
          initialDelayMs: 250,
          maxDelayMs: 5000,
          jitterRatio: 0,
          seenAt: AGO(9000),
          observations: 1,
        },
      ],
    },
    codes: {
      known: ["ABORTED", "AUTH", "INVALID_REQUEST", "RATE_LIMIT", "TIMEOUT", "TRANSPORT"],
      harnessRetryable: ["EMPTY_RESPONSE", "INVALID_TOOL_ARGUMENTS", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT"],
      alwaysTerminal: ["ABORTED"],
      recommendedExclude: ["AUTH", "QUOTA"],
      defaultRetry: ["EMPTY_RESPONSE", "INVALID_TOOL_ARGUMENTS", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT"],
      declineReasons: [...DECLINE_REASONS, "unclassified"],
    },
    stats: {
      scheduled: 9,
      performed: 8,
      skipped: 1,
      cancelled: 2,
      declined: DECLINE_REASONS.length,
      recovered: 4,
      activeWaits: 2,
      sessionsRetrying: 2,
      lastRetryAt: AGO(12_000),
      lastCode: "TRANSPORT",
      lastProvider: "deepseek",
      lastDelayMs: 2000,
      lastAttempt: 2,
      byCode: [{ code: "TRANSPORT", count: 6 }, { code: "TIMEOUT", count: 2 }],
      byProvider: [{ provider: "deepseek", count: 8 }],
      declinesByReason: [{ reason: "permanent", count: 1 }],
      delayBuckets: [
        { label: "0–1 s", count: 1 }, { label: "1–2 s", count: 2 }, { label: "2–4 s", count: 3 },
        { label: "4–8 s", count: 1 }, { label: "8–16 s", count: 0 }, { label: "16–32 s", count: 0 },
        { label: "32–60 s", count: 0 }, { label: "60 s+", count: 0 },
      ],
      terminalSeen: [{ code: "AUTH", count: 1 }],
      recent: [
        {
          at: AGO(12_000),
          attempt: 2,
          code: "TRANSPORT",
          provider: "deepseek",
          sessionId: "sess_0123456789abcdef",
          turn: 1,
          step: 2,
          delayMs: 2000,
          outcome: "retried",
        },
      ],
      declines: DECLINE_REASONS.map((reason, index) => ({
        at: AGO(1000 * (index + 1)),
        code: `DECLINED_${index}`,
        provider: "deepseek",
        reason,
        detail: null,
        message: null,
        turn: 1,
        step: 1,
        sessionId: "sess_0123456789abcdef",
      })),
    },
    waits: [
      {
        id: "wait-a",
        sessionId: "sess_0123456789abcdef",
        attempt: 2,
        code: "TRANSPORT",
        provider: "deepseek",
        turn: 1,
        step: 2,
        startedAt: AGO(500),
        delayMs: 4000,
        remainingMs: 3500,
        retryId: "retry-a",
      },
      {
        id: "wait-b",
        sessionId: "sess_overdue",
        attempt: 1,
        code: "TIMEOUT",
        provider: "siliconflow",
        turn: 1,
        step: 1,
        startedAt: AGO(30_000),
        delayMs: 1000,
        remainingMs: 0,
        retryId: "retry-b",
      },
    ],
  };
  // Shallow merge so a test can replace a whole section without losing the rest
  // of the fixture.
  return { ...base, ...overrides };
}
