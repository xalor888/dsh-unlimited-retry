/**
 * v6 host surface: per-session detail, recovery, the delay histogram, and the
 * `/retry` command.
 *
 * `v5-routes.test.mjs` covers the v5 routes; this file pins the additions a v6
 * client depends on, through the real plugin handler and the real HTTP route
 * handlers. Everything here is process-wide state, so each test resets the
 * counters first and compares deltas where a previous test could have written.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { DELAY_BUCKET_LABELS } from "../src/host/stats.js";
import { KNOWN_KEYS, PLUGIN_VERSION } from "../src/host/constants.js";
import { POLICY_KEYS, USAGE } from "../src/host/command.js";

process.env.DSH_PROFILE = process.env.DSH_PROFILE ?? "web";
process.env.DSH_PROFILE_DIR = process.env.DSH_PROFILE_DIR ?? `${process.env.HOME}/.dsh/profiles/web`;

const plugin = await import("../index.js");

const STATS = "/unlimited-retry/stats";
const CONFIG = "/unlimited-retry/config";
const RESET = "/unlimited-retry/reset";
const CONTROL = "/unlimited-retry/control";

/** Build a fake context that records listeners, routes, and log warnings. */
function fakeContext(options = {}) {
  const listeners = new Map();
  const disposers = [];
  const services = new Map(Object.entries(options.services ?? {}));
  const warnings = [];

  function serviceProps() {
    return Object.fromEntries(services);
  }

  function base() {
    return {
      logger: {
        info: () => {},
        warn: (...args) => warnings.push(args.join(" ")),
        error: (...args) => warnings.push(args.join(" ")),
        debug: () => {},
      },
      fiber: options.fiber ?? { entry: { options: { id: "unlimited-retry", name: "dsh-unlimited-retry" } } },
      ...serviceProps(),
      on(event, listener) {
        listeners.set(event, listener);
        const off = () => listeners.delete(event);
        disposers.push(off);
        return off;
      },
      effect(create) {
        const dispose = create();
        const off = typeof dispose === "function" ? dispose : () => {};
        disposers.push(off);
        return off;
      },
      get(name) {
        return services.get(name);
      },
      inject(deps, callback) {
        if (deps.every((dep) => services.has(dep))) callback(base());
        return { then: (fn) => Promise.resolve(fn?.()) };
      },
    };
  }

  return {
    ctx: base(),
    listeners,
    services,
    warnings,
    fire(payload, next = async () => undefined) {
      const listener = listeners.get("agent/request-error");
      assert.ok(listener, "the plugin must register its request-error listener");
      return listener(payload, next);
    },
    async dispose() {
      for (const off of [...disposers].reverse()) await off();
      disposers.length = 0;
    },
  };
}

/** Minimal HTTP response double. */
function capture() {
  const state = { status: 0, headers: {}, chunks: [] };
  const res = {
    writeHead(status, headers) {
      state.status = status;
      state.headers = headers ?? {};
    },
    end(chunk) {
      if (chunk !== undefined) state.chunks.push(Buffer.from(chunk));
    },
  };
  return {
    res,
    get status() {
      return state.status;
    },
    get headers() {
      return state.headers;
    },
    text() {
      return Buffer.concat(state.chunks).toString("utf8");
    },
  };
}

/** Minimal HTTP request double that streams an optional body. */
function fakeRequest(method, headers = {}, body) {
  const stream = (async function* generate() {
    if (body !== undefined) yield Buffer.from(body);
  })();
  return { method, headers, [Symbol.asyncIterator]: () => stream };
}

/** Invoke one route the way the Web server does, with an optional query URL. */
async function call(route, method = "GET", body, url) {
  assert.ok(route, "the route must be registered");
  const response = capture();
  const headers = body === undefined ? {} : { "content-type": "application/json" };
  const request = fakeRequest(method, headers, body === undefined ? undefined : JSON.stringify(body));
  if (url !== undefined) request.url = url;
  await route.handler(request, response.res);
  const text = response.text();
  return { status: response.status, headers: response.headers, text, json: text === "" ? undefined : JSON.parse(text) };
}

/** Wait until a predicate holds; used instead of racing fixed timers. */
async function until(predicate, description, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`${description} did not happen within ${timeoutMs}ms`);
}

/** Mount the plugin with routes, and normalize shared control state first. */
async function mount(config = {}, options = {}) {
  const routes = options.routes ?? new Map();
  const commands = options.commands ?? [];
  const services = {
    webServer: {
      register(route) {
        routes.set(route.path, route);
        return () => routes.delete(route.path);
      },
    },
    ...(options.commands === undefined
      ? {}
      : {
          commands: {
            register(definition) {
              commands.push(definition);
              return () => {};
            },
          },
        }),
    ...options.services,
  };
  const fake = fakeContext({ ...options, services });
  plugin.apply(fake.ctx, {
    log: false,
    recordSessionEvents: false,
    initialDelayMs: 1,
    maxDelayMs: 2,
    jitterRatio: 0,
    ...config,
  });
  await call(routes.get(CONTROL), "POST", { action: "resume" });
  return {
    ...fake,
    routes,
    commands,
    read: () => call(routes.get(STATS), "GET").then((out) => out.json),
    readSession: (id) => call(routes.get(STATS), "GET", undefined, `${STATS}?sessionId=${encodeURIComponent(id)}`),
    async reset() {
      const response = await call(routes.get(RESET), "POST", { confirm: true });
      assert.equal(response.status, 200, "the reset route must clear counters");
    },
    /** Read once the listener has registered its wait (after one microtask). */
    async readWaiting(expected = 1) {
      let snapshot;
      await until(async () => {
        snapshot = await call(routes.get(STATS), "GET").then((out) => out.json);
        return snapshot.waits.length === expected;
      }, `${expected} live wait(s)`);
      return snapshot;
    },
  };
}

/** A provider-neutral failure payload. */
function failurePayload(overrides = {}) {
  const {
    sessionId = "v6-session", turn = 1, step = 1, provider = "provider",
    code = "TRANSPORT", message = "boom", signal, retryPolicy, extra = {},
  } = overrides;
  return {
    agent: { session: { id: sessionId, append: () => ({}) } },
    turn,
    step,
    provider,
    failure: { code, message, ...extra },
    ...(retryPolicy === undefined ? {} : { retryPolicy }),
    signal: signal ?? new AbortController().signal,
  };
}

/** A session whose `append` also dispatches the session/event listener. */
function fakeSession(fake, id) {
  return {
    id,
    appended: [],
    append(type, data) {
      this.appended.push({ type, data });
      fake.listeners.get("session/event")?.(this, { type, data });
      return { seq: this.appended.length };
    },
  };
}

// ---------------------------------------------------------------------------
// Snapshot: sessions, session query, recovery, histogram.
// ---------------------------------------------------------------------------

test("the snapshot carries schemaVersion 3, a bounded sessions list, and a null session", async () => {
  const fake = await mount({ recordSessionEvents: false });
  await fake.reset();
  const body = await fake.read();
  assert.equal(body.schemaVersion, 3);
  assert.ok(Array.isArray(body.sessions));
  assert.equal(body.session, null, "no query means no session detail");
  assert.equal(body.plugin.version, PLUGIN_VERSION);
  await fake.dispose();
});

test("stats?sessionId returns the documented session view", async () => {
  const fake = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000, maxRetriesPerTurn: 40, maxAttempts: null });
  await fake.reset();
  const session = fakeSession(fake, "v6-detail");
  const payload = failurePayload({ sessionId: "v6-detail", provider: "deepseek" });
  payload.agent = { session };
  const pending = fake.fire(payload);
  await fake.readWaiting(1);

  const detail = await fake.readSession("v6-detail");
  assert.equal(detail.status, 200);
  const view = detail.json.session;
  for (const key of [
    "id", "known", "activeWaits", "waits", "createdAt", "lastAt", "scheduled", "performed",
    "skipped", "cancelled", "declined", "recovered", "lastCode", "lastProvider",
    "lastDelayMs", "lastAttempt", "chain", "budget", "recent", "declines",
  ]) {
    assert.ok(Object.hasOwn(view, key), `session.${key} must be present`);
  }
  assert.equal(view.id, "v6-detail");
  assert.equal(view.known, true);
  assert.equal(view.activeWaits, 1);
  assert.equal(view.waits.length, 1);
  assert.equal(view.waits[0].code, "TRANSPORT");
  assert.equal(view.waits[0].provider, "deepseek");
  assert.equal(view.waits[0].sessionId, "v6-detail");
  assert.equal(view.scheduled, 1);
  assert.equal(view.lastCode, "TRANSPORT");
  assert.equal(view.lastProvider, "deepseek");
  assert.equal(view.lastAttempt, 1);
  assert.equal(view.chain.attempt, 1);
  assert.equal(view.chain.turn, 1);
  assert.equal(view.chain.step, 1);
  assert.equal(view.chain.provider, "deepseek");
  assert.equal(view.chain.turnAttempts, 1);
  assert.deepEqual(
    Object.keys(view.budget).sort(),
    ["maxAttempts", "maxRetriesPerTurn", "maxRetryTimePerTurnMs", "remainingAttempts", "remainingTurnRetries", "remainingTurnWaitMs"],
  );
  assert.equal(view.budget.maxAttempts, null);
  assert.equal(view.budget.remainingAttempts, null, "an unbounded attempt budget stays null, not 0");
  assert.equal(view.budget.maxRetriesPerTurn, 40);
  assert.equal(view.budget.remainingTurnRetries, 39);
  assert.equal(view.recent.length, 1);
  assert.deepEqual(
    Object.keys(view.recent[0]).sort(),
    ["at", "attempt", "code", "delayMs", "id", "outcome", "provider", "retryId", "sessionId", "step", "turn"],
  );

  // The same session is in the list the overview reads.
  const row = detail.json.sessions.find((candidate) => candidate.id === "v6-detail");
  assert.ok(row, "the session list must include the retried session");
  assert.deepEqual(
    Object.keys(row).sort(),
    [
      "activeWaits", "budget", "cancelled", "chain", "createdAt", "declined", "id", "known",
      "lastAt", "lastAttempt", "lastCode", "lastDelayMs", "lastProvider", "performed",
      "recovered", "scheduled", "skipped",
    ],
  );

  assert.equal((await pending).kind, "retry");
  await fake.dispose();
});

test("an unknown sessionId returns a blank, unproven session instead of an error", async () => {
  const fake = await mount({ recordSessionEvents: false });
  await fake.reset();
  const detail = await fake.readSession("never-retried");
  assert.equal(detail.status, 200);
  const view = detail.json.session;
  assert.equal(view.id, "never-retried");
  assert.equal(view.known, false);
  assert.equal(view.scheduled, 0);
  assert.equal(view.activeWaits, 0);
  assert.deepEqual(view.waits, []);
  assert.equal(view.chain.attempt, 0);
  assert.equal(view.budget.maxRetriesPerTurn, 40, "the budget is still the mounted policy");
  await fake.dispose();
});

test("a malformed sessionId is refused before the snapshot is built", async () => {
  const fake = await mount();
  const cases = [
    `${STATS}?sessionId=`,
    `${STATS}?sessionId=${"x".repeat(201)}`,
    `${STATS}?sessionId=a%00b`,
    `${STATS}?sessionId=a%0Ab`,
  ];
  for (const url of cases) {
    const response = await call(fake.routes.get(STATS), "GET", undefined, url);
    assert.equal(response.status, 400, url);
    assert.equal(response.json.code, "invalid-session-id", url);
    assert.match(response.json.message, /at most 200 characters/);
  }
  // The largest accepted id is still served.
  const longest = "y".repeat(200);
  const accepted = await call(fake.routes.get(STATS), "GET", undefined, `${STATS}?sessionId=${longest}`);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.json.session.id, longest);
  await fake.dispose();
});

test("an assistant message after a retry marks recovery once and resets the chain", async () => {
  const fake = await mount({ initialDelayMs: 1, maxDelayMs: 1 });
  await fake.reset();
  const session = fakeSession(fake, "v6-recover");
  const payload = failurePayload({ sessionId: "v6-recover" });
  payload.agent = { session };
  assert.equal((await fake.fire(payload)).kind, "retry");
  await until(async () => (await fake.read()).waits.length === 0, "the wait to settle");

  const before = await fake.readSession("v6-recover");
  assert.equal(before.json.session.recovered, 0);
  const recoveredBefore = before.json.stats.recovered;

  session.append("assistant/message", { turn: 1, step: 1 });
  const after = await fake.readSession("v6-recover");
  assert.equal(after.json.session.recovered, 1);
  assert.equal(after.json.stats.recovered, recoveredBefore + 1);
  assert.equal(after.json.session.recent[0].outcome, "recovered");
  assert.equal(after.json.session.chain.attempt, 0, "the recovered chain is closed");
  assert.equal(after.json.session.chain.step, null);

  // A second message for the same step is not a second recovery.
  session.append("assistant/message", { turn: 1, step: 1 });
  const twice = await fake.readSession("v6-recover");
  assert.equal(twice.json.session.recovered, 1, "one retried step can only recover once");
  assert.equal(twice.json.stats.recovered, recoveredBefore + 1);
  await fake.dispose();
});

test("a turn boundary resets the session chain without inventing a recovery", async () => {
  const fake = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 });
  await fake.reset();
  const session = fakeSession(fake, "v6-boundary");
  const payload = failurePayload({ sessionId: "v6-boundary" });
  payload.agent = { session };
  const pending = fake.fire(payload);
  await fake.readWaiting(1);

  session.append("turn/start", { turn: 2 });
  const detail = await fake.readSession("v6-boundary");
  assert.equal(detail.json.session.chain.attempt, 0);
  assert.equal(detail.json.session.recovered, 0);
  // The waiting row keeps its own identity; only the chain is closed.
  assert.equal(detail.json.session.waits.length, 1);
  await call(fake.routes.get(CONTROL), "POST", { action: "cancel-waits" });
  assert.equal(await pending, undefined);
  await fake.dispose();
});

test("delayBuckets is a fixed histogram whose counts follow scheduled delays", async () => {
  const fake = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000, jitterRatio: 0 });
  await fake.reset();
  const empty = await fake.read();
  assert.deepEqual(empty.stats.delayBuckets.map((bucket) => bucket.label), [...DELAY_BUCKET_LABELS]);
  assert.equal(empty.stats.delayBuckets.length, 8);
  for (const bucket of empty.stats.delayBuckets) {
    assert.equal(bucket.count, 0);
  }

  const pending = fake.fire(failurePayload());
  const live = await fake.readWaiting(1);
  const row = live.stats.delayBuckets.find((bucket) => bucket.label === "4–8 s");
  assert.equal(row.count, 1, "a 5 s delay lands in the 4–8 s bucket");
  assert.equal(live.stats.delayBuckets.reduce((sum, bucket) => sum + bucket.count, 0), 1);
  assert.equal(live.stats.scheduled, 1);
  assert.equal(await pending.then((result) => result.kind), "retry");
  await fake.dispose();
});

test("the histogram keeps counting after a completed wait", async () => {
  const fake = await mount({ initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 });
  await fake.reset();
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const result = await fake.fire(failurePayload({ turn: 1, step: attempt }));
    assert.equal(result.kind, "retry");
  }
  const body = await fake.read();
  assert.equal(body.stats.delayBuckets.find((bucket) => bucket.label === "0–1 s").count, 2);
  assert.equal(body.stats.delayBuckets.reduce((sum, bucket) => sum + bucket.count, 0), 2);
  // A reset clears the histogram with the other counters.
  await fake.reset();
  assert.equal((await fake.read()).stats.delayBuckets.every((bucket) => bucket.count === 0), true);
  await fake.dispose();
});

test("stats.recovered is present on every snapshot and starts at zero", async () => {
  const fake = await mount();
  await fake.reset();
  const body = await fake.read();
  assert.equal(typeof body.stats.recovered, "number");
  assert.equal(body.stats.recovered, 0);
  await fake.dispose();
});

test("sessionsRetrying counts distinct sessions with a wait in flight", async () => {
  const fake = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 });
  await fake.reset();
  const first = fake.fire(failurePayload({ sessionId: "s-1" }));
  await fake.readWaiting(1);
  const second = fake.fire(failurePayload({ sessionId: "s-2" }));
  await fake.readWaiting(2);

  const body = await fake.read();
  assert.equal(body.stats.activeWaits, 2);
  assert.equal(body.stats.sessionsRetrying, 2);
  const ids = body.sessions.map((row) => row.id).sort();
  assert.deepEqual(ids, ["s-1", "s-2"]);

  await call(fake.routes.get(CONTROL), "POST", { action: "cancel-waits" });
  await Promise.all([first, second]);
  assert.equal((await fake.read()).stats.sessionsRetrying, 0);
  await fake.dispose();
});

// ---------------------------------------------------------------------------
// /retry command registration and dispatch
// ---------------------------------------------------------------------------

test("/retry registers one command that documents every verb", async () => {
  const fake = await mount({}, { commands: [] });
  assert.equal(fake.commands.length, 1);
  const command = fake.commands[0];
  assert.equal(command.name, "retry");
  assert.match(command.description, /status \| pause \| resume \| retry-now \| cancel-waits \| policy/);
  for (const verb of ["status", "pause", "resume", "retry-now", "cancel-waits", "policy"]) {
    assert.ok(command.input.hint.includes(verb), `the hint must name ${verb}`);
  }
  assert.equal(typeof command.handler, "function");
  await fake.dispose();
});

test("/retry status reports the live runtime and waits", async () => {
  const fake = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 }, { commands: [] });
  await fake.reset();
  const command = fake.commands[0];
  const invoke = (rawInput, sessionId = "v6-cmd") => command.handler({
    agent: { session: fakeSession(fake, sessionId) },
    rawInput,
    signal: new AbortController().signal,
  });

  const idle = await invoke("status");
  assert.equal(idle.kind, "success");
  assert.match(idle.text, /^Retry: active/);
  assert.match(idle.text, /Waiting now: none/);

  const pending = fake.fire(failurePayload({ sessionId: "v6-cmd" }));
  await fake.readWaiting(1);
  const live = await invoke("status");
  assert.match(live.text, /Waiting now: 1/);
  assert.match(live.text, /#1 TRANSPORT via provider/);
  assert.match(live.text, /Budget:/);

  await invoke("cancel-waits");
  assert.equal(await pending, undefined);
  assert.match((await invoke("status")).text, /Waiting now: none/);
  await fake.dispose();
});

test("/retry pause and resume share the panel's runtime state", async () => {
  const fake = await mount({}, { commands: [] });
  await fake.reset();
  const command = fake.commands[0];
  const invoke = (rawInput) => command.handler({
    agent: { session: { id: "v6-cmd" } },
    rawInput,
    signal: new AbortController().signal,
  });

  assert.match((await invoke("pause")).text, /paused for every session/);
  assert.equal((await fake.read()).runtime.paused, true);
  assert.match((await invoke("status")).text, /^Retry: paused/);
  assert.match((await invoke("resume")).text, /resumed for every session/);
  assert.equal((await fake.read()).runtime.paused, false);
  await fake.dispose();
});

test("/retry retry-now and cancel-waits act on the live waits", async () => {
  const fake = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 }, { commands: [] });
  await fake.reset();
  const command = fake.commands[0];
  const invoke = (rawInput) => command.handler({
    agent: { session: { id: "v6-cmd" } },
    rawInput,
    signal: new AbortController().signal,
  });

  const skipped = fake.fire(failurePayload());
  await fake.readWaiting(1);
  const released = await invoke("retry-now");
  assert.equal(released.kind, "success");
  assert.match(released.text, /Released 1 wait/);
  assert.deepEqual(await skipped, { kind: "retry" });

  const cancelled = fake.fire(failurePayload({ step: 2 }));
  await fake.readWaiting(1);
  const dropped = await invoke("cancel-waits");
  assert.match(dropped.text, /Cancelled 1 wait/);
  assert.equal(await cancelled, undefined);

  // Nothing is waiting any more: both verbs say so instead of claiming work.
  assert.equal((await invoke("retry-now")).text, "No retry is waiting right now.");
  assert.equal((await invoke("cancel-waits")).text, "No retry is waiting right now.");
  await fake.dispose();
});

test("/retry policy renders the policy and refuses unknown keys", async () => {
  const fake = await mount({ maxRetryTimePerTurnMs: 120_000 }, { commands: [] });
  await fake.reset();
  const command = fake.commands[0];
  const invoke = (rawInput) => command.handler({
    agent: { session: { id: "v6-cmd" } },
    rawInput,
    signal: new AbortController().signal,
  });

  const shown = await invoke("policy");
  assert.equal(shown.kind, "success");
  assert.match(shown.text, /Retry policy \(process-wide\)/);
  assert.match(shown.text, /per turn: 40 retries, 2\.0 min wait budget/);

  const unknown = await invoke("policy markerFile=/tmp/x");
  assert.equal(unknown.kind, "error");
  assert.match(unknown.text, /unknown policy key "markerFile"/);
  assert.ok(unknown.text.includes(USAGE));
  await fake.dispose();
});

test("/retry policy writes through the config editor exactly once", async () => {
  const edits = [];
  const fake = await mount({}, {
    commands: [],
    services: {
      configEditor: {
        documentPath: "/tmp/cordis.patch.yml",
        entries: () => [{ options: { id: "unlimited-retry" } }],
        edit: async (entry, mutate) => {
          edits.push({ entry, next: mutate({ maxDelayMs: 60_000 }) });
        },
      },
    },
  });
  await fake.reset();
  const command = fake.commands[0];
  const result = await command.handler({
    agent: { session: { id: "v6-cmd" } },
    rawInput: "policy maxDelayMs=30000 retryCodes=SERVER, TIMEOUT",
    signal: new AbortController().signal,
  });
  assert.equal(result.kind, "success");
  assert.match(result.text, /Retry policy updated \(maxDelayMs=30000, retryCodes=SERVER,TIMEOUT\)/);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].entry.options.id, "unlimited-retry");
  assert.equal(edits[0].next.maxDelayMs, 30000);
  assert.deepEqual(edits[0].next.retryCodes, ["SERVER", "TIMEOUT"]);
  await fake.dispose();
});

test("/retry policy reports a composition without a config editor", async () => {
  const fake = await mount({}, { commands: [] });
  const command = fake.commands[0];
  const result = await command.handler({
    agent: { session: { id: "v6-cmd" } },
    rawInput: "policy maxDelayMs=30000",
    signal: new AbortController().signal,
  });
  assert.equal(result.kind, "error");
  assert.match(result.text, /no configEditor service/);
  await fake.dispose();
});

test("a bad /retry subcommand is a readable error, never a thrown one", async () => {
  const fake = await mount({}, { commands: [] });
  const command = fake.commands[0];
  for (const rawInput of ["nope", "pause please", "policy maxAttempts=abc", "policy 1=2"]) {
    const result = await command.handler({
      agent: { session: { id: "v6-cmd" } },
      rawInput,
      signal: new AbortController().signal,
    });
    assert.equal(result.kind, "error", rawInput);
    assert.ok(result.text.length > 0);
    assert.ok(result.text.includes(USAGE), rawInput);
  }
  await fake.dispose();
});

test("no commands service means no /retry, and the routes still mount", async () => {
  const fake = await mount(); // no commands service injected at all
  assert.equal(fake.commands.length, 0);
  const body = await fake.read();
  assert.equal(body.schemaVersion, 3);
  assert.ok(fake.routes.has(STATS));
  assert.ok(fake.routes.has(CONFIG));
  await fake.dispose();
});

test("the policy keys the command writes are a subset of the config document", async () => {
  // `markerFile` is the one key the panel writes but the command does not; a
  // command-only key would be written into a document that rejects it.
  for (const key of Object.keys(POLICY_KEYS)) {
    assert.ok(KNOWN_KEYS.includes(key), `${key} is not a known config key`);
  }
  assert.deepEqual(KNOWN_KEYS.filter((key) => !Object.hasOwn(POLICY_KEYS, key)), ["markerFile"]);
});
