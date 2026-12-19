/**
 * v5 client behaviour: the audit regressions this page exists to keep fixed.
 *
 * `client.test.mjs` covers the bundle shape, registration, i18n closure and the
 * static state matrix. This file covers what depends on time, on the host
 * payload shape, or on a mounted page:
 *
 * - the poll lifecycle (`stop()` must not be a one-way door — audit item D-03),
 * - the v2 snapshot tables (waits, recent retries, declines, provider policies),
 * - the decline-reason copy, checked against the host's own reason enum,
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

import { DECLINE_REASONS } from "../src/host/constants.js";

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

  globalThis.window = { __ModuleLoader__: { load() {} } };
  const transport = options.fetch ?? (async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ schemaVersion: 2 }),
  }));
  // Count every request, including the ones a test makes fail.
  globalThis.fetch = async (url, init) => {
    requests.push(String(url));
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

  const section = registered.find((entry) => entry.options.name === "settings.section");
  const dictionary = dictionaries.find((entry) => entry.namespace === exported.NS);
  return {
    exported,
    source,
    registered,
    registeredDictionaries: dictionaries,
    disposers,
    section,
    dictionary,
    requests,
    t: ctx.locale.bind(exported.NS),
    face: section.options.inject(),
  };
}

const idsOf = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);

function duplicatesOf(list) {
  const seen = new Set();
  const duplicates = [];
  for (const value of list) {
    if (seen.has(value)) duplicates.push(value);
    seen.add(value);
  }
  return duplicates;
}

function readyState(data) {
  return {
    status: "ready",
    data,
    error: null,
    errorCode: null,
    fetchedAt: Date.now(),
    consecutiveFailures: 0,
  };
}

/** A complete v2 snapshot — the exact shape `index.js` serves. */
function sampleSnapshot(overrides = {}) {
  const now = Date.now();
  const ago = (ms) => new Date(now - ms).toISOString();
  const base = {
    schemaVersion: 2,
    plugin: {
      name: "dsh-unlimited-retry",
      version: "5.0.0",
      pid: 4242,
      mountedAt: ago(120_000),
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
    },
    runtime: { paused: false, pausedAt: null, waitsSkipped: 0, waitsCancelled: 2 },
    capabilities: {
      unlimited: true,
      retriesEveryCode: true,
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
          seenAt: ago(2000),
          observations: 7,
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
      activeWaits: 2,
      sessionsRetrying: 2,
      lastRetryAt: ago(12_000),
      lastCode: "TRANSPORT",
      lastProvider: "deepseek",
      lastDelayMs: 2000,
      lastAttempt: 2,
      byCode: [{ code: "TRANSPORT", count: 6 }, { code: "TIMEOUT", count: 2 }],
      byProvider: [{ provider: "deepseek", count: 8 }],
      declinesByReason: [{ reason: "permanent", count: 1 }],
      terminalSeen: [{ code: "AUTH", count: 1 }],
      recent: [
        {
          at: ago(12_000),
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
        at: ago(1000 * (index + 1)),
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
        startedAt: ago(500),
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
        startedAt: ago(30_000),
        delayMs: 1000,
        remainingMs: 0,
        retryId: "retry-b",
      },
    ],
  };
  // Deep-merge one level so a test can replace a whole section without losing
  // the rest of the fixture.
  return { ...base, ...overrides };
}

function renderPanel(client, props = {}) {
  return renderToStaticMarkup(React.createElement(client.section.component, {
    ...client.face,
    t: client.t,
    ...props,
  }));
}

// ---------------------------------------------------------------------------
// Multi-instance rendering
// ---------------------------------------------------------------------------

test("two panels in one tree render every DOM id exactly once", async () => {
  const client = await boot();
  const panel = (key) => React.createElement(client.section.component, {
    key,
    ...client.face,
    t: client.t,
    useFeed: () => readyState(sampleSnapshot()),
  });

  const html = renderToStaticMarkup(React.createElement("div", null, panel("left"), panel("right")));
  const ids = idsOf(html);
  assert.deepEqual(duplicatesOf(ids), [], "useId must prefix every instance separately");
  assert.equal((html.match(/role="tablist"/g) ?? []).length, 2, "both panels render their tab strip");
  assert.equal(
    (html.match(/class="duCardTitle">Waits in flight</g) ?? []).length,
    2,
    "both panels render the waits card",
  );

  // Both instances share the one store the registration hands out, so a second
  // mount cannot create a second poll loop.
  assert.equal(client.section.options.inject().feed, client.face.feed);
  assert.equal(client.section.options.inject().hooks.feed, client.face.feed.store);
});

// ---------------------------------------------------------------------------
// Poll lifecycle (audit item D-03)
// ---------------------------------------------------------------------------

test("the feed starts, stops, and starts again", async (t) => {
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

  // D-03: the settings shell unmounts the page whenever the operator switches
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
      return { ok: true, status: 200, text: async () => JSON.stringify({ schemaVersion: 2 }) };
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
      return { ok: true, status: 200, text: async () => JSON.stringify({ schemaVersion: 2 }) };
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

test("the plugin's own disposal stops the poll", async (t) => {
  const client = await boot();
  const feed = client.face.feed;

  t.mock.timers.enable({ apis: ["setTimeout"] });

  feed.start();
  t.mock.timers.tick(1);
  await flush();
  assert.equal(client.requests.length, 1);

  // `apply` registers the teardown; running the context's effects is exactly
  // what the Loader does when the plugin is disabled or the page reloads.
  for (const dispose of client.disposers) dispose();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(client.requests.length, 1, "the context teardown disposes the feed");
});

// ---------------------------------------------------------------------------
// v2 snapshot rendering
// ---------------------------------------------------------------------------

test("the overview renders waits with a countdown, a due marker, and Retry now", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()) });

  assert.match(html, /Waits in flight/);
  assert.match(html, /sess_012…/, "a long session id is shortened for the cell");
  assert.match(html, /title="sess_0123456789abcdef"/, "the full id stays in the title");
  assert.match(html, /TRANSPORT/);
  assert.match(html, /due now/, "an elapsed wait says it is due rather than showing 0 ms");
  assert.match(html, /Retry now/);
  assert.match(html, /siliconflow/, "each wait names its provider");
});

test("the overview lists the local ladder and the provider policies", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()) });

  assert.match(html, /Effective retry ladder/);
  assert.match(html, /Attempt 1/);
  assert.match(html, /Attempt 2/);
  assert.match(html, /Provider retry policies/);
  // ProviderPolicy fields, including the ones a v1 snapshot never carried.
  assert.match(html, /deepseek/);
  assert.match(html, /normal/);
  assert.match(html, /TRANSPORT, TIMEOUT/, "the policy's retryable codes are readable");
  assert.match(html, /No limit/, "a null maxRetries reads as no limit");
  // The by-code breakdown draws one bar per code, from the same snapshot.
  assert.ok((html.match(/class="duBar"/g) ?? []).length >= 2, "the by-code and by-provider bars render");
});

test("activity renders recent retries, declines, filters and the counter reset", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()), initialTab: "activity" });

  assert.match(html, /Recent retries/);
  assert.match(html, /retried/, "the outcome is translated");
  assert.match(html, /Left to the loop/);
  assert.match(html, /Reason/, "the declines table names its reason column");
  assert.equal((html.match(/<select/g) ?? []).length, 2, "code and provider filters render");
  assert.match(html, /Clear filters/);
  assert.match(html, /Reset counters/);
  // The confirm step is a state transition, not initial markup: the source must
  // gate a destructive request behind an explicit confirmation.
  assert.match(client.source, /setResetConfirm\(true\)/);
  assert.match(client.source, /t\("resetConfirm"\)/);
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
      useFeed: () => readyState(sampleSnapshot()),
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
  const html = renderPanel(client, { useFeed: () => readyState(data), initialTab: "activity" });
  assert.match(html, /future-reason/);
});

test("the policy tab renders every v5 config field", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()), initialTab: "policy" });

  for (const label of [
    "Retry enabled",
    "Attempt limit",
    "First delay",
    "Delay ceiling",
    "Jitter",
    "Retry without a provider policy",
    "Read the failure message",
    "Retry every code",
    "Retry codes",
    "Retries per turn",
    "Time budget per turn",
    "Always terminal",
    "Record session events",
    "Write the plugin log",
    "Marker file",
  ]) {
    assert.ok(html.includes(label), `policy field "${label}" must render`);
  }

  // The v5 additions carry their values into the draft fields.
  assert.match(html, /value="240000"/, "maxRetryTimePerTurnMs is editable");
  assert.match(html, /value="40"/, "maxRetriesPerTurn is editable");
  assert.match(html, /Remove TRANSPORT/, "retry codes are removable chips");
  assert.match(html, /Remove AUTH/, "excluded codes are removable chips");
  assert.match(html, /Use recommended set/, "the recommended exclusion preset is offered");
  assert.match(html, /ABORTED always stay terminal/, "the always-terminal rule is stated");
});

test("the policy tab states the two extremes of the code set", async () => {
  const client = await boot();

  const none = renderPanel(client, {
    useFeed: () => readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, retryAllCodes: false, retryCodes: [] },
    })),
    initialTab: "policy",
  });
  assert.match(none, /Nothing is retried by code/, "an empty retry set explains itself");

  const all = renderPanel(client, {
    useFeed: () => readyState(sampleSnapshot({
      config: { ...sampleSnapshot().config, retryAllCodes: true, retryCodes: [] },
    })),
    initialTab: "policy",
  });
  assert.match(all, /Every code is eligible/, "retryAllCodes explains what it means");
});

test("a save keeps the submitted body as the baseline while the host reloads", async () => {
  // Audit item D-15: a config write restarts the host half, so the first polls
  // after a save still carry the old values. Without the hold, "unsaved" flickers
  // back on over a save that actually landed.
  const source = await readSource();
  assert.match(source, /const SAVE_HOLD_MS = \d+/);
  assert.match(source, /pendingRef\.current = \{ rawKey: JSON\.stringify\(merged\), until/);
  assert.match(source, /if \(rawKey === pending\.rawKey\)/, "the echoed snapshot clears the hold");
  assert.match(source, /Date\.now\(\) < pending\.until/, "a stale snapshot is ignored while the hold is open");
  assert.match(source, /draftState\.commit\(body\)/, "the saved body becomes the baseline at once");
  // The window must still end when the host never echoes the submitted body,
  // or the draft would stay out of sync with the config the host really holds.
  assert.match(source, /holdTimerRef\.current = setTimeout\(/, "the hold ends on its own timer");
  // The exact offset is an implementation detail; what matters is that the
  // window is bounded by the hold constant rather than left open forever.
  assert.match(source, /SAVE_HOLD_MS \+ \d+/, "the timer fires just after the window closes");
});

test("a rejected code entry is announced, not silently dropped", async () => {
  const client = await boot();
  const source = client.source;
  // Audit item D-08: the input's error had no styling, so a rejected entry looked
  // like a no-op.
  assert.match(source, /className: "duError", role: "alert"/);
  assert.match(source, /\.duError \{/);
});

test("a relative marker path is rejected before the save, not after", async () => {
  const client = await boot();
  const html = renderPanel(client, {
    useFeed: () => readyState(sampleSnapshot({ config: { ...sampleSnapshot().config, markerFile: "retry.log" } })),
    initialTab: "policy",
  });
  assert.match(html, /Enter an absolute path/, "the field says why it is invalid");
  assert.match(html, /aria-invalid="true"/, "the field is marked invalid for assistive tech");
  assert.match(html, /data-variant="primary" disabled=""/, "Apply stays disabled while the path is relative");
});

test("the diagnostics tab renders the simulator, the JSON panel, and the capability flags", async () => {
  const client = await boot();
  const html = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()), initialTab: "diagnostics" });

  assert.match(html, /Policy simulator/);
  assert.match(html, /Failure code/);
  assert.match(html, /HTTP status/);
  assert.match(html, />Simulate</);
  assert.match(html, /Diagnostics JSON/);
  assert.match(html, /Load diagnostics/);
  assert.match(html, /Session projection/);
  assert.match(html, /Session events are recorded and the projection is mounted/);
  assert.match(html, /Capabilities/);
  // Eight capability chips, each with a translated on/off word.
  assert.equal((html.match(/class="duTag"/g) ?? []).length, 8);
});

test("a deployment without the optional endpoints says so instead of failing", async () => {
  const client = await boot();
  const data = sampleSnapshot({
    capabilities: { ...sampleSnapshot().capabilities, diagnostics: false, simulate: false },
  });
  const html = renderPanel(client, { useFeed: () => readyState(data), initialTab: "diagnostics" });

  assert.match(html, /does not expose the simulator/);
  assert.match(html, /does not expose the diagnostics endpoint/);
  assert.doesNotMatch(html, />Simulate</);
});

test("a v1 snapshot still renders instead of crashing the settings page", async () => {
  const client = await boot();
  // The mixed-deploy case: an older host half, or a half that has not finished
  // reloading, answers with the flat 4.x shape.
  const html = renderPanel(client, {
    useFeed: () => readyState({
      schemaVersion: 1,
      plugin: { name: "unlimited-retry", version: "2.0.0", pid: 7, uptimeMs: 1000 },
      config: { autoRetry: true, maxAttempts: null, excludeCodes: ["AUTH"] },
      capabilities: { canWriteConfig: true },
      ladder: [{ attempt: 1, delayMs: 1000, clamped: false }],
      knownFailureCodes: ["TRANSPORT"],
      alwaysTerminalCodes: ["ABORTED"],
      recommendedExclude: ["AUTH"],
      stats: { totalRetries: 3, activeWaits: 0, byCode: [], byProvider: [], recent: [] },
    }),
  });

  assert.match(html, /Model request retry/);
  assert.match(html, /No request is waiting to retry right now/, "a missing waits array is an empty table");
  assert.match(html, /Attempt 1/, "the pre-2.0 array ladder is still understood");
});

// ---------------------------------------------------------------------------
// Controls and the routes they call
// ---------------------------------------------------------------------------

test("the page exposes the controls the host routes accept", async () => {
  const client = await boot();
  const overview = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()) });
  assert.match(overview, />Pause</, "pause is offered while running");
  assert.match(overview, />Retry now</);
  assert.match(overview, />Refresh</);

  const paused = renderPanel(client, {
    useFeed: () => readyState(sampleSnapshot({ runtime: { paused: true, pausedAt: new Date().toISOString() } })),
  });
  assert.match(paused, />Resume</, "resume replaces pause while paused");

  const activity = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()), initialTab: "activity" });
  assert.match(activity, /Reset counters/);

  const diagnostics = renderPanel(client, { useFeed: () => readyState(sampleSnapshot()), initialTab: "diagnostics" });
  for (const control of ["Load diagnostics", "Copy", "Download"]) {
    assert.ok(diagnostics.includes(control), `diagnostics control "${control}" must render`);
  }
});

test("the client targets the host routes and payloads exactly", async () => {
  const source = await readSource();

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

  // Control bodies: the host accepts pause/resume/retry-now and a waitId.
  assert.match(source, /postJson\(ENDPOINTS\.control, waitId === undefined \? \{ action \} : \{ action, waitId \}\)/);
  assert.match(source, /control\("retry-now", wait\.id\)/);
  // Reset is destructive, so the body confirms it.
  assert.match(source, /postJson\(ENDPOINTS\.reset, \{ confirm: true \}\)/);
  // A save writes the whole v5 patch, and the time budget is part of it.
  assert.match(source, /postJson\(ENDPOINTS\.config, body\)/);
  assert.match(source, /maxRetryTimePerTurnMs: boundedIntOrNull\(merged\.maxRetryTimePerTurnMs, 1\)/);
  // The simulator never mutates counters: it is a separate endpoint.
  assert.match(source, /postJson\(ENDPOINTS\.simulate, body\)/);
});

test("capabilities gate the controls they describe", async () => {
  const client = await boot();
  const data = sampleSnapshot({
    capabilities: { ...sampleSnapshot().capabilities, control: false },
  });
  const html = renderPanel(client, { useFeed: () => readyState(data), initialTab: "activity" });

  assert.equal(html.includes(">Pause</button>"), false, "no pause control when the host has none");
  assert.match(html, /Reset counters/);
  assert.match(html, /disabled=""/, "the reset button is disabled rather than missing");
});
