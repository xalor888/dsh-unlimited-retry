/**
 * v5 route-surface tests: control, simulate, diagnostics, config persistence,
 * decline observability, provider-policy aggregation, and the snapshot shape.
 *
 * Every test mounts the real plugin on a fake Cordis context, exactly as the
 * host does, and speaks to the routes over their real handlers. Counters are
 * process-wide by design, so each test either resets them first or compares a
 * delta.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CONTROL_ACTIONS,
  DECLINE_REASONS,
  DEFAULT_RETRY_CODES,
  HARNESS_RETRYABLE_CODES,
  KNOWN_FAILURE_CODES,
  KNOWN_KEYS,
  LADDER_ROWS,
  PLUGIN_VERSION,
  RECOMMENDED_EXCLUDE,
} from "../src/host/constants.js";

process.env.DSH_PROFILE = process.env.DSH_PROFILE ?? "web";
process.env.DSH_PROFILE_DIR = process.env.DSH_PROFILE_DIR ?? `${process.env.HOME}/.dsh/profiles/web`;

const plugin = await import("../index.js");

const STATS = "/unlimited-retry/stats";
const CONFIG = "/unlimited-retry/config";
const RESET = "/unlimited-retry/reset";
const CONTROL = "/unlimited-retry/control";
const SIMULATE = "/unlimited-retry/simulate";
const DIAGNOSTICS = "/unlimited-retry/diagnostics";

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

/** Invoke one route the way the Web server does. */
async function call(route, method = "GET", body) {
  assert.ok(route, "the route must be registered");
  const response = capture();
  const headers = body === undefined ? {} : { "content-type": "application/json" };
  const request = fakeRequest(method, headers, body === undefined ? undefined : JSON.stringify(body));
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
  const fake = fakeContext({
    ...options,
    services: {
      webServer: {
        register(route) {
          routes.set(route.path, route);
          return () => routes.delete(route.path);
        },
      },
      ...options.services,
    },
  });
  plugin.apply(fake.ctx, {
    log: false,
    recordSessionEvents: false,
    initialDelayMs: 1,
    maxDelayMs: 2,
    jitterRatio: 0,
    ...config,
  });
  // Runtime pause is process-wide and survives a mount; normalize it so a
  // paused test cannot leak into the next one.
  await call(routes.get(CONTROL), "POST", { action: "resume" });
  return {
    ...fake,
    routes,
    read: () => call(routes.get(STATS), "GET").then((out) => out.json),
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
  const { sessionId = "v5-session", turn = 1, step = 1, provider = "provider", code = "TRANSPORT", message = "boom", signal, retryPolicy, extra = {} } = overrides;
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

// ---------------------------------------------------------------------------
// Control route.
// ---------------------------------------------------------------------------

test("control pauses and resumes the shared runtime state", async () => {
  const { routes, dispose, read } = await mount();

  const paused = await call(routes.get(CONTROL), "POST", { action: "pause" });
  assert.equal(paused.status, 200);
  assert.equal(paused.json.ok, true);
  assert.equal(paused.json.action, "pause");
  assert.equal(paused.json.runtime.paused, true);
  assert.equal(typeof paused.json.runtime.pausedAt, "string");
  assert.equal((await read()).runtime.paused, true);

  const resumed = await call(routes.get(CONTROL), "POST", { action: "resume" });
  assert.equal(resumed.json.runtime.paused, false);
  assert.equal(resumed.json.runtime.pausedAt, null);
  assert.equal((await read()).runtime.paused, false);
  await dispose();
});

test("control retry-now skips a specific wait and re-sends immediately", async () => {
  const { routes, fire, read, readWaiting, dispose } = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 });
  await call(routes.get(RESET), "POST", { confirm: true });

  const before = await read();
  const pending = fire(failurePayload());
  const waiting = await readWaiting();
  assert.equal(waiting.waits.length, 1, "the scheduled wait is visible before it completes");
  assert.equal(waiting.waits[0].delayMs, 5_000);
  const waitId = waiting.waits[0].id;

  const response = await call(routes.get(CONTROL), "POST", { action: "retry-now", waitId });
  assert.equal(response.status, 200);
  assert.equal(response.json.affected, 1);
  assert.equal(response.json.action, "retry-now");
  assert.equal(response.json.waits.length, 1, "the response snapshots the wait state before the promise settles");
  assert.deepEqual(await pending, { kind: "retry" }, "a skipped wait claims the retry");

  const after = await read();
  assert.equal(after.stats.skipped - before.stats.skipped, 1);
  assert.equal(after.stats.performed - before.stats.performed, 1);
  assert.equal(after.runtime.waitsSkipped - before.runtime.waitsSkipped, 1);
  assert.equal(after.waits.length, 0);
  await dispose();
});

test("control cancel-waits gives the failure back to the loop", async () => {
  const { routes, fire, read, readWaiting, dispose } = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 });
  await call(routes.get(RESET), "POST", { confirm: true });

  const before = await read();
  const pending = fire(failurePayload());
  const waiting = await readWaiting();
  assert.equal(waiting.waits.length, 1);

  const response = await call(routes.get(CONTROL), "POST", { action: "cancel-waits" });
  assert.equal(response.status, 200);
  assert.equal(response.json.affected, 1);
  assert.equal(await pending, undefined, "a cancelled wait hands the failure back");

  const after = await read();
  assert.equal(after.stats.cancelled - before.stats.cancelled, 1);
  assert.equal(after.stats.performed - before.stats.performed, 0);
  assert.equal(after.runtime.waitsCancelled - before.runtime.waitsCancelled, 1);
  assert.equal(after.waits.length, 0);
  await dispose();
});

test("control with a foreign waitId affects nothing", async () => {
  const { routes, fire, readWaiting, dispose } = await mount({ initialDelayMs: 5_000, maxDelayMs: 5_000 });
  const pending = fire(failurePayload());
  await readWaiting();

  const skipped = await call(routes.get(CONTROL), "POST", { action: "retry-now", waitId: "not-a-wait" });
  assert.equal(skipped.status, 200);
  assert.equal(skipped.json.affected, 0);
  const cancelled = await call(routes.get(CONTROL), "POST", { action: "cancel-waits" });
  assert.equal(cancelled.json.affected, 1, "a later broadcast still reaches the live wait");
  assert.equal(await pending, undefined);
  await dispose();
});

test("control rejects unknown actions, bad wait ids, and non-POST methods", async () => {
  const { routes, dispose } = await mount();
  const route = routes.get(CONTROL);

  const unknown = await call(route, "POST", { action: "explode" });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.code, "unknown-action");
  assert.match(unknown.json.message, new RegExp(CONTROL_ACTIONS.join(", ")));

  const badId = await call(route, "POST", { action: "retry-now", waitId: 42 });
  assert.equal(badId.status, 400);
  assert.equal(badId.json.code, "invalid-value");

  const wrongMethod = await call(route, "GET");
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.allow, "POST");
  await dispose();
});

// ---------------------------------------------------------------------------
// Simulate route.
// ---------------------------------------------------------------------------

test("simulate renders a decision without touching the counters", async () => {
  const { routes, read, dispose } = await mount();
  await call(routes.get(RESET), "POST", { confirm: true });
  const before = await read();

  const retry = await call(routes.get(SIMULATE), "POST", { code: "TRANSPORT", provider: "sim" });
  assert.equal(retry.status, 200);
  assert.equal(retry.json.ok, true);
  assert.equal(retry.json.decision.action, "retry");
  assert.equal(retry.json.decision.code, "TRANSPORT");
  assert.equal(retry.json.decision.attempt, 1);
  assert.equal(retry.json.decision.scope, "code");
  assert.equal(retry.json.decision.newIdentity, true);
  assert.equal(typeof retry.json.decision.delayMs, "number");

  const permanent = await call(routes.get(SIMULATE), "POST", { code: "AUTH" });
  assert.equal(permanent.json.decision.action, "decline");
  assert.equal(permanent.json.decision.reason, "permanent");

  const evidence = await call(routes.get(SIMULATE), "POST", {
    code: "PI_AI_ERROR",
    message: "upstream_stream_interrupted",
  });
  assert.equal(evidence.json.decision.action, "retry");
  assert.equal(evidence.json.decision.evidence, "transient-message");

  const after = await read();
  assert.equal(after.stats.scheduled, before.stats.scheduled, "simulate schedules nothing");
  assert.equal(after.stats.declined, before.stats.declined, "simulate declines nothing");
  assert.deepEqual(after.stats.recent, [], "simulate leaves no activity row");
  assert.deepEqual(after.stats.declines, []);
  await dispose();
});

test("simulate honours the mounted policy and pause state", async () => {
  const { routes, dispose } = await mount({ retryWithoutProviderPolicy: false, retryCodes: [] });

  // No provider policy is supplied, and the mount requires one.
  const missing = await call(routes.get(SIMULATE), "POST", { code: "TRANSPORT", providerPolicy: false });
  assert.equal(missing.json.decision.action, "decline");
  assert.equal(missing.json.decision.reason, "no-provider-policy");

  // An empty allow-list refuses a clean code but still accepts message evidence.
  const empty = await call(routes.get(SIMULATE), "POST", { code: "TRANSPORT" });
  assert.equal(empty.json.decision.reason, "unknown-code");
  const evidence = await call(routes.get(SIMULATE), "POST", { code: "TRANSPORT", message: "connection reset" });
  assert.equal(evidence.json.decision.action, "retry");

  await call(routes.get(CONTROL), "POST", { action: "pause" });
  const paused = await call(routes.get(SIMULATE), "POST", { code: "TRANSPORT", message: "connection reset" });
  assert.equal(paused.json.decision.reason, "paused");
  assert.equal(paused.json.decision.paused, true);
  await call(routes.get(CONTROL), "POST", { action: "resume" });
  await dispose();
});

test("simulate validates each field and never throws", async () => {
  const { routes, dispose } = await mount();
  const route = routes.get(SIMULATE);

  for (const body of [
    {},
    { code: "" },
    { code: "   " },
    { code: 42 },
    { code: "TRANSPORT", message: 42 },
    { code: "TRANSPORT", provider: 42 },
    { code: "TRANSPORT", status: 99 },
    { code: "TRANSPORT", status: 600 },
    { code: "TRANSPORT", status: "abc" },
    { code: "TRANSPORT", providerRetryAfterMs: -1 },
    { code: "TRANSPORT", providerPolicy: "no" },
  ]) {
    const response = await call(route, "POST", body);
    assert.equal(response.status, 400, `${JSON.stringify(body)} must be rejected`);
    assert.equal(response.json.code, "invalid-value");
  }
  assert.equal((await call(route, "GET")).status, 405);
  await dispose();
});

// ---------------------------------------------------------------------------
// Diagnostics route.
// ---------------------------------------------------------------------------

test("diagnostics reports environment and snapshot without secrets", async () => {
  const { routes, dispose } = await mount({}, {
    services: {
      configEditor: {
        documentPath: "/tmp/cordis.patch.yml",
        entries: () => [{ options: { id: "unlimited-retry" } }],
        edit: async () => {},
      },
    },
  });

  const response = await call(routes.get(DIAGNOSTICS), "GET");
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(typeof response.json.generatedAt, "string");
  assert.ok(!Number.isNaN(Date.parse(response.json.generatedAt)));

  const environment = response.json.environment;
  for (const key of ["node", "platform", "arch", "pid", "dshVersion", "installDir"]) {
    assert.ok(Object.hasOwn(environment, key), `environment.${key} must be present`);
  }
  assert.equal(environment.node, process.version);
  assert.equal(environment.platform, process.platform);
  assert.equal(environment.arch, process.arch);
  assert.equal(environment.pid, process.pid);
  assert.ok(environment.dshVersion === null || typeof environment.dshVersion === "string");
  assert.equal(environment.configDocument, "/tmp/cordis.patch.yml");
  // Nothing secret may be projected into this document.
  for (const key of Object.keys(environment)) {
    assert.doesNotMatch(key, /key|token|secret|credential|password/i);
  }

  assert.equal(response.json.snapshot.schemaVersion, 3);

  const head = await call(routes.get(DIAGNOSTICS), "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.text, "");

  assert.equal((await call(routes.get(DIAGNOSTICS), "POST")).status, 405);
  await dispose();
});

// ---------------------------------------------------------------------------
// Config persistence.
// ---------------------------------------------------------------------------

test("config writes prefer the official Loader entry, and refuse without one", async () => {
  const writes = [];
  const decoy = { options: { id: "unlimited-retry", name: "decoy-row" } };
  const entry = { options: { id: "unlimited-retry", name: "dsh-unlimited-retry" } };
  const editing = await mount({}, {
    services: {
      configEditor: {
        entries: () => [decoy],
        edit: async (target, change) => writes.push({ target, next: change({}, {}) }),
      },
    },
  });
  const written = await call(editing.routes.get(CONFIG), "POST", { maxRetryTimePerTurnMs: 5_000 });
  assert.equal(written.status, 200);
  assert.equal(written.json.ok, true);
  assert.equal(written.json.applied.maxRetryTimePerTurnMs, 5_000);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].target, editing.ctx.fiber.entry, "the mounting fiber's entry is the official row");
  assert.notEqual(writes[0].target, decoy);
  await editing.dispose();

  // No matching fiber entry and no matching editor row: the route must answer
  // 409 with an actionable message instead of writing somewhere arbitrary.
  const orphan = await mount({}, {
    fiber: { entry: { options: { id: "another-row" } } },
    services: {
      configEditor: { entries: () => [{ options: { id: "other" } }], edit: async () => {} },
    },
  });
  const refused = await call(orphan.routes.get(CONFIG), "POST", { autoRetry: false });
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, "not-addressable");
  await orphan.dispose();
});

test("retryCodes: [] survives the write path and a fresh mount", async () => {
  let written;
  const { routes, dispose } = await mount({}, {
    services: {
      configEditor: {
        entries: () => [{ options: { id: "unlimited-retry" } }],
        edit: async (_entry, change) => {
          written = change({}, {});
        },
      },
    },
  });

  const response = await call(routes.get(CONFIG), "POST", { retryCodes: [] });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.applied.retryCodes, []);
  assert.deepEqual(written.retryCodes, [], "the empty allow-list must reach the config file verbatim");
  await dispose();

  // A fresh mount with the written config must not fall back to the defaults.
  const remounted = await mount({ retryCodes: [] });
  const snapshot = await remounted.read();
  assert.deepEqual(snapshot.config.retryCodes, []);
  assert.equal(snapshot.capabilities.retriesEveryCode, true, "no exclusions are configured");

  const clean = await remounted.fire(failurePayload({ code: "TRANSPORT" }), async () => undefined);
  assert.equal(clean, undefined, "an empty allow-list must refuse a clean code");
  const evidence = await remounted.fire(
    failurePayload({ code: "TRANSPORT", message: "connection reset" }),
    async () => undefined,
  );
  assert.deepEqual(evidence, { kind: "retry" }, "message evidence still retries");
  await remounted.dispose();
});

test("markerFile must be absolute, in the patch and at mount", async () => {
  const { routes, dispose } = await mount({}, {
    services: {
      configEditor: {
        entries: () => [{ options: { id: "unlimited-retry" } }],
        edit: async () => {},
      },
    },
  });

  const relative = await call(routes.get(CONFIG), "POST", { markerFile: "relative-probe.json" });
  assert.equal(relative.status, 400, "a relative path would write into the process cwd");
  assert.equal(relative.json.code, "invalid-value");
  assert.match(relative.json.message, /absolute/);

  const traversal = await call(routes.get(CONFIG), "POST", { markerFile: "../escape.json" });
  assert.equal(traversal.status, 400);

  const absolute = await call(routes.get(CONFIG), "POST", { markerFile: "/tmp/unlimited-retry-probe.json" });
  assert.equal(absolute.status, 200);
  assert.equal(absolute.json.applied.markerFile, "/tmp/unlimited-retry-probe.json");
  assert.equal((await call(routes.get(CONFIG), "POST", { markerFile: null })).status, 200);
  await dispose();

  // The mount path is forgiving but must warn and ignore the bad value.
  const mounted = await mount({ markerFile: "relative-probe.json", log: true });
  const snapshot = await mounted.read();
  assert.equal(snapshot.config.markerFile, null, "a relative marker path must not reach writeFile");
  assert.ok(
    mounted.warnings.some((line) => /markerFile must be an absolute path/.test(line)),
    "the ignored value must be reported at mount",
  );
  await mounted.dispose();
});

test("retryAllCodes is current and terminalCodes is the only retired key", async () => {
  const current = fakeContext();
  plugin.apply(current.ctx, { retryAllCodes: true, log: true });
  assert.equal(
    current.warnings.some((line) => /retryAllCodes/.test(line)),
    false,
    "a current key must never be reported as retired",
  );
  await current.dispose();

  const retired = fakeContext();
  plugin.apply(retired.ctx, { terminalCodes: ["AUTH"], log: true });
  assert.ok(
    retired.warnings.some((line) => /terminalCodes was renamed to excludeCodes/.test(line)),
    "a stale patch must be told which key moved",
  );
  await retired.dispose();
});

// ---------------------------------------------------------------------------
// Declines: every limit the panel can show.
// ---------------------------------------------------------------------------

/** Newest decline rows added since `before` (the ring is newest-first). */
function freshDeclines(before, after) {
  return after.slice(0, Math.max(0, after.length - before.length));
}

test("an exhausted maxAttempts is recorded as a decline", async () => {
  const { routes, fire, read, dispose } = await mount({ maxAttempts: 1 });
  await call(routes.get(RESET), "POST", { confirm: true });
  const before = await read();

  assert.deepEqual(await fire(failurePayload()), { kind: "retry" });
  assert.equal(await fire(failurePayload()), undefined);

  const after = await read();
  assert.equal(after.stats.declined - before.stats.declined, 1);
  assert.deepEqual(after.stats.declinesByReason, [{ reason: "attempt-limit", count: 1 }]);
  const declined = freshDeclines(before.stats.declines, after.stats.declines);
  assert.equal(declined.length, 1);
  assert.equal(declined[0].reason, "attempt-limit");
  assert.equal(declined[0].code, "TRANSPORT");
  assert.equal(declined[0].provider, "provider");
  assert.equal(declined[0].turn, 1);
  assert.equal(declined[0].step, 1);
  assert.equal(declined[0].sessionId, "v5-session");
  assert.match(declined[0].detail, /attempt limit 1/);
  await dispose();
});

test("an exhausted turn retry ceiling is recorded as a decline", async () => {
  const { routes, fire, read, dispose } = await mount({ maxRetriesPerTurn: 1 });
  await call(routes.get(RESET), "POST", { confirm: true });
  const before = await read();

  assert.deepEqual(await fire(failurePayload({ step: 1 })), { kind: "retry" });
  assert.equal(await fire(failurePayload({ step: 2 })), undefined);

  const after = await read();
  const declined = freshDeclines(before.stats.declines, after.stats.declines);
  assert.equal(declined.length, 1);
  assert.equal(declined[0].reason, "turn-limit");
  assert.equal(declined[0].step, 2);
  assert.deepEqual(after.stats.declinesByReason, [{ reason: "turn-limit", count: 1 }]);
  await dispose();
});

test("an exhausted turn wait budget is recorded as a decline", async () => {
  const { routes, fire, read, dispose } = await mount({
    maxRetryTimePerTurnMs: 60,
    initialDelayMs: 40,
    maxDelayMs: 40,
  });
  await call(routes.get(RESET), "POST", { confirm: true });

  const first = await fire(failurePayload({ step: 1 }));
  assert.deepEqual(first, { kind: "retry" });
  assert.equal((await read()).stats.lastDelayMs, 40);

  // 20ms remain, so this wait is clamped to 20ms rather than declined.
  assert.deepEqual(await fire(failurePayload({ step: 2 })), { kind: "retry" });
  assert.equal((await read()).stats.lastDelayMs, 20);

  // The budget is now spent: the third failure goes back to the loop.
  assert.equal(await fire(failurePayload({ step: 3 })), undefined);

  const after = await read();
  assert.deepEqual(after.stats.declinesByReason, [{ reason: "time-limit", count: 1 }]);
  assert.match(after.stats.declines[0].detail, /wait budget 60ms/);
  await dispose();
});

test("an already-aborted turn is recorded as aborted, not as a retry", async () => {
  const { routes, fire, read, dispose } = await mount();
  await call(routes.get(RESET), "POST", { confirm: true });

  const controller = new AbortController();
  controller.abort();
  assert.equal(await fire(failurePayload({ signal: controller.signal })), undefined);

  const after = await read();
  assert.deepEqual(after.stats.declinesByReason, [{ reason: "aborted", count: 1 }]);
  assert.equal(after.stats.scheduled, 0);
  await dispose();
});

test("every decline reason the panel can render is a documented one", async () => {
  const { routes, fire, read, dispose } = await mount({ retryCodes: [] });
  await call(routes.get(RESET), "POST", { confirm: true });

  await fire(failurePayload({ code: "SOMETHING_NEW" }));
  await fire(failurePayload({ code: "AUTH" }));
  await fire(failurePayload({ code: "ABORTED", message: "cancelled" }));
  await fire(failurePayload({ code: "TRANSPORT", message: "connection reset" }), async () => undefined);

  const after = await read();
  for (const row of after.stats.declines) {
    assert.ok(DECLINE_REASONS.includes(row.reason), `${row.reason} must be documented`);
  }
  assert.ok(after.stats.declines.length >= 3);
  assert.equal(after.stats.declined, after.stats.declines.length);
  await dispose();
});

// ---------------------------------------------------------------------------
// Provider policies.
// ---------------------------------------------------------------------------

test("provider policies are aggregated with their observation count", async () => {
  const { routes, fire, read, dispose } = await mount();
  const policy = {
    mode: "always",
    maxRetries: 7,
    retryableCodes: ["TRANSPORT"],
    initialDelayMs: 10,
    maxDelayMs: 100,
    jitterRatio: 0.1,
  };
  const betaPolicy = { mode: "normal", maxRetries: 2, retryableCodes: [] };

  await fire(failurePayload({ provider: "zz-beta", retryPolicy: betaPolicy }), async () => undefined);
  await fire(failurePayload({ provider: "zz-alpha", retryPolicy: policy }), async () => undefined);
  await fire(failurePayload({ provider: "zz-alpha", retryPolicy: policy }), async () => undefined);
  assert.deepEqual(
    await fire(failurePayload({ provider: "zz-gamma" }), async () => undefined),
    { kind: "retry" },
    "no published policy is not an error",
  );

  const snapshot = await read();
  const providers = snapshot.ladder.providers.filter((row) => row.provider.startsWith("zz-"));
  assert.deepEqual(providers.map((row) => row.provider), ["zz-alpha", "zz-beta"], "sorted by provider");
  const alpha = providers[0];
  assert.equal(alpha.mode, "always");
  assert.equal(alpha.maxRetries, 7);
  assert.deepEqual(alpha.retryableCodes, ["TRANSPORT"]);
  assert.equal(alpha.initialDelayMs, 10);
  assert.equal(alpha.maxDelayMs, 100);
  assert.equal(alpha.jitterRatio, 0.1);
  assert.equal(alpha.observations, 2);
  assert.equal(typeof alpha.seenAt, "string");
  assert.equal(providers[1].mode, "normal");
  assert.equal(providers[1].observations, 1);
  assert.equal(providers.some((row) => row.provider === "zz-gamma"), false, "a missing policy is not recorded as one");
  await dispose();
});

test("the counters name the last retry and aggregate by code and provider", async () => {
  const { routes, fire, read, dispose } = await mount();
  await call(routes.get(RESET), "POST", { confirm: true });
  const before = await read();

  await fire(failurePayload({ code: "RATE_LIMIT", provider: "counter-a" }), async () => undefined);
  await fire(failurePayload({ code: "RATE_LIMIT", provider: "counter-a" }), async () => undefined);
  await fire(failurePayload({ code: "SERVER", provider: "counter-b" }), async () => undefined);

  const after = await read();
  assert.equal(after.stats.scheduled - before.stats.scheduled, 3);
  assert.equal(after.stats.performed - before.stats.performed, 3);
  assert.equal(after.stats.lastCode, "SERVER");
  assert.equal(after.stats.lastProvider, "counter-b");
  assert.equal(after.stats.lastAttempt, 1, "attempts are per step");
  assert.equal(typeof after.stats.lastRetryAt, "string");
  assert.ok(Number.isFinite(after.stats.lastDelayMs));
  const byCode = Object.fromEntries(after.stats.byCode.map((row) => [row.code, row.count]));
  assert.equal(byCode.RATE_LIMIT, 2);
  assert.equal(byCode.SERVER, 1);
  const byProvider = Object.fromEntries(after.stats.byProvider.map((row) => [row.provider, row.count]));
  assert.equal(byProvider["counter-a"], 2);
  assert.equal(byProvider["counter-b"], 1);
  assert.equal(after.stats.recent.length >= 3, true);
  assert.deepEqual(after.stats.recent.slice(0, 3).map((row) => row.outcome), ["completed", "completed", "completed"]);
  await dispose();
});

// ---------------------------------------------------------------------------
// Snapshot v2 shape.
// ---------------------------------------------------------------------------

test("snapshot v2 carries every documented field with the documented types", async () => {
  const { routes, fire, read, readWaiting, dispose } = await mount(
    { retryCodes: [], recordSessionEvents: true, initialDelayMs: 5_000, maxDelayMs: 5_000 },
    {
      services: {
        configEditor: {
          documentPath: "/tmp/cordis.patch.yml",
          entries: () => [{ options: { id: "unlimited-retry" } }],
          edit: async () => {},
        },
        // A registry that refuses registration still mounts the plugin; the
        // failure is projected so the panel can explain the missing events.
        sessionProjections: {
          register: () => Promise.reject(new Error("projection boom")),
        },
      },
    },
  );

  const body = await read();
  assert.deepEqual(
    Object.keys(body).sort(),
    ["capabilities", "codes", "config", "ladder", "plugin", "runtime", "schemaVersion", "session", "sessions", "stats", "waits"],
  );
  assert.equal(body.schemaVersion, 3);

  assert.deepEqual(
    Object.keys(body.plugin).sort(),
    ["mountedAt", "mounts", "name", "pid", "uptimeMs", "version"],
  );
  assert.equal(body.plugin.name, "unlimited-retry");
  assert.equal(body.plugin.version, PLUGIN_VERSION);
  assert.equal(body.plugin.pid, process.pid);
  assert.ok(!Number.isNaN(Date.parse(body.plugin.mountedAt)));
  assert.ok(Number.isFinite(body.plugin.uptimeMs) && body.plugin.uptimeMs >= 0);

  // Every config key is projected, including the v5 time budget and the retired
  // marker field (null means "not configured").
  assert.deepEqual(Object.keys(body.config).sort(), [...KNOWN_KEYS].sort());
  assert.deepEqual(body.config.retryCodes, [], "the mounted empty allow-list is what the panel sees");
  assert.equal(body.config.maxRetryTimePerTurnMs, null);

  assert.deepEqual(Object.keys(body.runtime).sort(), ["paused", "pausedAt", "waitsCancelled", "waitsSkipped"]);
  assert.equal(typeof body.runtime.paused, "boolean");

  assert.deepEqual(
    Object.keys(body.capabilities).sort(),
    [
      "canWriteConfig", "control", "diagnostics", "recordSessionEvents", "retriesEveryCode",
      "sessionProjection", "sessionProjectionError", "simulate", "unlimited",
    ],
  );
  assert.equal(body.capabilities.unlimited, true);
  assert.equal(body.capabilities.canWriteConfig, true);
  assert.equal(body.capabilities.recordSessionEvents, false, "a failed registration writes no durable events");
  assert.equal(body.capabilities.sessionProjection, "unavailable");
  assert.match(String(body.capabilities.sessionProjectionError), /projection boom/);
  assert.equal(body.capabilities.diagnostics, true);
  assert.equal(body.capabilities.simulate, true);
  assert.equal(body.capabilities.control, true);

  assert.deepEqual(Object.keys(body.ladder).sort(), ["local", "providers"]);
  assert.equal(body.ladder.local.length, LADDER_ROWS);
  assert.deepEqual(body.ladder.local.map((row) => row.attempt), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const row of body.ladder.local) {
    assert.equal(typeof row.delayMs, "number");
    assert.equal(typeof row.clamped, "boolean");
    assert.ok(row.delayMs >= 1 && row.delayMs <= 60_000);
  }
  assert.equal(body.ladder.local.at(-1).clamped, true, "the last named row is at the ceiling");

  assert.deepEqual(
    Object.keys(body.codes).sort(),
    ["alwaysTerminal", "declineReasons", "defaultRetry", "harnessRetryable", "known", "recommendedExclude"],
  );
  assert.deepEqual(body.codes.harnessRetryable, [...HARNESS_RETRYABLE_CODES]);
  assert.deepEqual(body.codes.defaultRetry, [...DEFAULT_RETRY_CODES]);
  assert.deepEqual(body.codes.alwaysTerminal, ["ABORTED"]);
  assert.deepEqual(body.codes.declineReasons, [...DECLINE_REASONS]);
  assert.ok(body.codes.known.includes("INVALID_TOOL_ARGUMENTS"));
  assert.equal(body.codes.known.length, KNOWN_FAILURE_CODES.length);
  assert.ok(body.codes.recommendedExclude.includes("AUTH"));
  assert.deepEqual(body.codes.recommendedExclude, [...RECOMMENDED_EXCLUDE]);

  // Stats: every documented counter and ring is present.
  for (const key of [
    "scheduled", "performed", "skipped", "cancelled", "declined",
    "activeWaits", "sessionsRetrying", "lastRetryAt", "lastCode", "lastProvider",
    "lastDelayMs", "lastAttempt", "byCode", "byProvider", "declinesByReason", "recent", "declines",
  ]) {
    assert.ok(Object.hasOwn(body.stats, key), `stats.${key} must be present`);
  }
  for (const key of ["scheduled", "performed", "skipped", "cancelled", "declined", "activeWaits", "sessionsRetrying", "lastAttempt"]) {
    assert.equal(typeof body.stats[key], "number", `stats.${key} must be a number`);
  }
  for (const key of ["byCode", "byProvider", "declinesByReason", "recent", "declines"]) {
    assert.ok(Array.isArray(body.stats[key]), `stats.${key} must be an array`);
  }
  assert.deepEqual(body.waits, []);

  // A live wait is projected with its remaining budget and its chain identity.
  // `retryCodes` is empty here, so the retry must come from message evidence.
  const pending = fire(failurePayload({ message: "connection reset" }), async () => undefined);
  const live = await readWaiting();
  assert.equal(live.waits.length, 1);
  const wait = live.waits[0];
  assert.deepEqual(
    Object.keys(wait).sort(),
    ["attempt", "code", "delayMs", "id", "provider", "remainingMs", "retryId", "sessionId", "startedAt", "step", "turn"],
  );
  assert.equal(wait.sessionId, "v5-session");
  assert.equal(wait.attempt, 1);
  assert.equal(wait.code, "TRANSPORT");
  assert.equal(wait.provider, "provider");
  assert.equal(wait.turn, 1);
  assert.equal(wait.step, 1);
  assert.equal(typeof wait.retryId, "string");
  assert.ok(Number.isFinite(wait.remainingMs) && wait.remainingMs >= 0);
  await call(routes.get(CONTROL), "POST", { action: "cancel-waits" });
  assert.equal(await pending, undefined);
  await dispose();
});

test("reset clears the counters and declines but keeps the pause state", async () => {
  const { routes, fire, read, dispose } = await mount();
  await fire(failurePayload({ code: "SOMETHING_NEW" }));
  await fire(failurePayload(), async () => undefined);
  await call(routes.get(CONTROL), "POST", { action: "pause" });

  const before = await read();
  assert.ok(before.stats.scheduled >= 1);
  assert.ok(before.stats.declined >= 1);
  assert.equal(before.runtime.paused, true);

  const refused = await call(routes.get(RESET), "POST", {});
  assert.equal(refused.status, 400);
  assert.equal(refused.json.code, "confirmation-required");

  const cleared = await call(routes.get(RESET), "POST", { confirm: true });
  assert.equal(cleared.status, 200);
  for (const key of ["scheduled", "performed", "skipped", "cancelled", "declined"]) {
    assert.equal(cleared.json.stats[key], 0, `reset must zero stats.${key}`);
  }
  assert.deepEqual(cleared.json.stats.declines, []);
  assert.deepEqual(cleared.json.stats.declinesByReason, []);

  const after = await read();
  assert.equal(after.runtime.paused, true, "a counter reset must not resume the policy");
  assert.equal(after.runtime.pausedAt, before.runtime.pausedAt);
  assert.deepEqual(after.stats.recent, []);
  assert.deepEqual(after.stats.declines, []);
  await call(routes.get(CONTROL), "POST", { action: "resume" });
  await dispose();
});

test("every route refuses the wrong method", async () => {
  const { routes, dispose } = await mount();
  const expectations = [
    [STATS, "POST", "GET, HEAD"],
    [CONFIG, "GET", "POST"],
    [RESET, "GET", "POST"],
    [CONTROL, "GET", "POST"],
    [SIMULATE, "GET", "POST"],
    [DIAGNOSTICS, "POST", "GET, HEAD"],
  ];
  for (const [path, method, allow] of expectations) {
    const response = await call(routes.get(path), method);
    assert.equal(response.status, 405, `${method} ${path}`);
    assert.equal(response.headers.allow, allow, `${method} ${path}`);
  }
  await dispose();
});

// ---------------------------------------------------------------------------
// v6: per-session summary, recovery, delay histogram, and /retry command.
// ---------------------------------------------------------------------------

/** Call a route with an explicit request URL (query strings). */
async function callUrl(route, url, method = "GET", body) {
  assert.ok(route, "the route must be registered");
  const response = capture();
  const headers = body === undefined ? {} : { "content-type": "application/json" };
  const request = fakeRequest(method, headers, body === undefined ? undefined : JSON.stringify(body));
  request.url = url;
  await route.handler(request, response.res);
  const text = response.text();
  return { status: response.status, headers: response.headers, text, json: text === "" ? undefined : JSON.parse(text) };
}

test("stats?sessionId returns the session's chain and budget", async () => {
  const fake = await mount({ initialDelayMs: 1000, maxDelayMs: 1000 });
  const session = {
    id: "v6-session",
    appended: [],
    append(type, data) {
      this.appended.push({ type, data });
      fake.listeners.get("session/event")?.(this, { type, data });
      return { seq: this.appended.length };
    },
  };
  const payload = failurePayload({ sessionId: "v6-session" });
  payload.agent = { session };
  const pending = fake.fire(payload);
  const snapshot = await fake.readWaiting(1);
  assert.equal(snapshot.sessions.some((row) => row.id === "v6-session"), true);
  assert.equal(snapshot.stats.delayBuckets.some((bucket) => bucket.count > 0), true);

  const detail = await callUrl(fake.routes.get(STATS), "/unlimited-retry/stats?sessionId=v6-session");
  assert.equal(detail.status, 200);
  assert.equal(detail.json.session.id, "v6-session");
  assert.equal(detail.json.session.scheduled >= 1, true);
  assert.equal(detail.json.session.chain.provider, "provider");
  assert.equal(typeof detail.json.session.budget.remainingTurnRetries, "number");
  assert.equal(detail.json.session.waits.length, 1);
  assert.equal((await pending).kind, "retry");

  const invalid = await callUrl(fake.routes.get(STATS), "/unlimited-retry/stats?sessionId=");
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.code, "invalid-session-id");
  await fake.dispose();
});

test("an assistant message after a retry is counted as recovery", async () => {
  const fake = await mount({ initialDelayMs: 1, maxDelayMs: 1 });
  const session = {
    id: "v6-recovered",
    appended: [],
    append(type, data) {
      this.appended.push({ type, data });
      fake.listeners.get("session/event")?.(this, { type, data });
      return { seq: this.appended.length };
    },
  };
  const payload = failurePayload({ sessionId: "v6-recovered" });
  payload.agent = { session };
  assert.equal((await fake.fire(payload)).kind, "retry");
  await until(async () => {
    const snapshot = await fake.read();
    return snapshot.waits.length === 0;
  }, "the wait to settle");
  session.append("assistant/message", { turn: 1, step: 1, message: { role: "assistant", content: [] } });
  const detail = await callUrl(fake.routes.get(STATS), "/unlimited-retry/stats?sessionId=v6-recovered");
  assert.equal(detail.json.session.recovered, 1);
  assert.equal(detail.json.stats.recovered >= 1, true);
  assert.equal(detail.json.session.recent[0].outcome, "recovered");
  await fake.dispose();
});

test("/retry registers a command with a hint and reuses the control surface", async () => {
  const commands = [];
  const fake = await mount({}, {
    services: {
      commands: {
        register(definition) {
          commands.push(definition);
          return () => {};
        },
      },
    },
  });
  assert.equal(commands.length, 1);
  const command = commands[0];
  assert.equal(command.name, "retry");
  assert.match(command.description, /Retry status/);
  assert.match(command.input.hint, /policy/);

  const result = await command.handler({
    agent: { session: { id: "v6-command" } },
    rawInput: "status",
    signal: new AbortController().signal,
  });
  assert.equal(result.kind, "success");
  assert.match(result.text, /Retry:/);
  assert.match(result.text, /Budget:/);

  const invalid = await command.handler({
    agent: { session: { id: "v6-command" } },
    rawInput: "nope",
    signal: new AbortController().signal,
  });
  assert.equal(invalid.kind, "error");
  assert.match(invalid.text, /Usage:/);
  await fake.dispose();
});
