/**
 * `/retry` slash command — parser and renderer, without a Harness.
 *
 * `src/host/command.js` is deliberately split into a pure parser and a renderer
 * over injected state, so the whole human surface can be tested here: no
 * Cordis context, no session, no live waits. The command is the second caller of
 * the same control functions the Web panel uses ("one operation, two callers"),
 * so these tests also pin down that it never reaches into plugin internals.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  POLICY_KEYS,
  USAGE,
  VERBS,
  parseCommand,
  parsePolicyAssignment,
  renderPolicy,
  renderStatus,
  runRetryCommand,
} from "../src/host/command.js";

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

test("an empty command line is status", () => {
  for (const raw of ["", "   ", "\t\n", undefined, null]) {
    assert.deepEqual(parseCommand(raw), { verb: "status", assignments: [] }, `input ${JSON.stringify(raw)}`);
  }
  assert.deepEqual(parseCommand("status"), { verb: "status", assignments: [] });
});

test("every documented verb parses, case-insensitively, and rejects extra words", () => {
  assert.deepEqual(VERBS, ["status", "pause", "resume", "retry-now", "cancel-waits", "policy"]);
  for (const verb of ["status", "pause", "resume", "retry-now", "cancel-waits"]) {
    assert.deepEqual(parseCommand(verb), { verb, assignments: [] }, verb);
    assert.deepEqual(parseCommand(`  ${verb.toUpperCase()}  `), { verb, assignments: [] }, verb);

    const extra = parseCommand(`${verb} now`);
    assert.equal(extra.verb, undefined, `${verb} must not silently ignore an argument`);
    assert.match(extra.error, new RegExp(`^${verb} takes no arguments`));
    assert.ok(extra.error.endsWith(USAGE), "a parser error carries the usage line");
  }
});

test("an unknown subcommand is a readable error, not a throw", () => {
  const result = parseCommand("explode");
  assert.equal(result.verb, undefined);
  assert.match(result.error, /unknown subcommand "explode"/);
  assert.ok(result.error.includes(USAGE));
});

test("policy with no assignment lists the policy instead of writing it", () => {
  assert.deepEqual(parseCommand("policy"), { verb: "policy", assignments: [], patch: {} });
  assert.deepEqual(parseCommand("  POLICY  "), { verb: "policy", assignments: [], patch: {} });
});

test("policy assignments cover every documented value grammar", () => {
  assert.deepEqual(
    parseCommand("policy autoRetry=false maxAttempts=none initialDelayMs=1500 maxDelayMs=30000").patch,
    { autoRetry: false, maxAttempts: null, initialDelayMs: 1500, maxDelayMs: 30000 },
  );
  assert.deepEqual(
    parseCommand("policy jitterRatio=0.35 maxRetriesPerTurn=12 maxRetryTimePerTurnMs=90000 recordSessionEvents=off").patch,
    { jitterRatio: 0.35, maxRetriesPerTurn: 12, maxRetryTimePerTurnMs: 90000, recordSessionEvents: false },
  );
  // Booleans accept the spellings an operator actually types.
  for (const [raw, expected] of [
    ["true", true], ["yes", true], ["on", true], ["1", true],
    ["false", false], ["no", false], ["off", false], ["0", false],
  ]) {
    assert.deepEqual(parseCommand(`policy log=${raw}`).patch, { log: expected }, raw);
  }
  // Empty, null and 0 all clear a nullable count.
  for (const raw of ["none", "null", "0"]) {
    assert.deepEqual(parseCommand(`policy maxAttempts=${raw}`).patch, { maxAttempts: null }, raw);
  }
  // A count is truncated, never rounded into an impossible value.
  assert.deepEqual(parseCommand("policy maxAttempts=4.9").patch, { maxAttempts: 4 });
  assert.deepEqual(parseCommand("policy retryCodes=").patch, { retryCodes: [] });
});

test("a code list may be written with spaces after its commas", () => {
  // `retryCodes=SERVER, TIMEOUT` must be one assignment, not "SERVER," plus an
  // unknown key "TIMEOUT".
  assert.deepEqual(
    parseCommand("policy retryCodes=SERVER, TIMEOUT, RATE_LIMIT").patch,
    { retryCodes: ["SERVER", "TIMEOUT", "RATE_LIMIT"] },
  );
  // The same rule keeps a spaced assignment attached to its key.
  assert.deepEqual(
    parseCommand("policy autoRetry=false retryCodes=TRANSPORT, TIMEOUT excludeCodes=AUTH").patch,
    { autoRetry: false, retryCodes: ["TRANSPORT", "TIMEOUT"], excludeCodes: ["AUTH"] },
  );
  // Leading/trailing separators produce no empty codes.
  assert.deepEqual(parseCommand("policy retryCodes=,SERVER,,TIMEOUT,").patch, { retryCodes: ["SERVER", "TIMEOUT"] });
});

test("every malformed policy assignment is a readable error", () => {
  const cases = [
    ["policy maxAttempts=abc", /invalid value for maxAttempts/],
    ["policy maxAttempts=-1", /invalid value for maxAttempts/],
    ["policy initialDelayMs=90000000", /invalid value for initialDelayMs/],
    ["policy jitterRatio=1.5", /invalid value for jitterRatio/],
    ["policy jitterRatio=-0.1", /invalid value for jitterRatio/],
    ["policy retryCodes=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", /invalid value for retryCodes/],
    ["policy markerFile=/tmp/x", /unknown policy key "markerFile"/],
    ["policy nope=1", /unknown policy key "nope"/],
    ["policy =1", /expected <key>=<value>/],
    ["policy autoRetry", /expected <key>=<value>/],
  ];
  for (const [raw, pattern] of cases) {
    const result = parseCommand(raw);
    assert.equal(result.verb, undefined, raw);
    assert.match(result.error, pattern, raw);
    assert.ok(result.error.includes(USAGE), `${raw} must carry the usage line`);
  }
  // A bad assignment fails the whole command: no partial write is ever returned.
  const partial = parseCommand("policy maxAttempts=5 nope=1");
  assert.equal(partial.patch, undefined);
  assert.match(partial.error, /unknown policy key "nope"/);
});

test("parsePolicyAssignment is the tested unit behind `policy`", () => {
  assert.deepEqual(parsePolicyAssignment("maxDelayMs=1000"), { key: "maxDelayMs", value: 1000 });
  assert.deepEqual(parsePolicyAssignment("retryAllCodes=yes"), { key: "retryAllCodes", value: true });
  assert.deepEqual(parsePolicyAssignment("retryCodes=A,B"), { key: "retryCodes", value: ["A", "B"] });
  assert.match(parsePolicyAssignment("maxDelayMs").error, /expected <key>=<value>/);
  assert.match(parsePolicyAssignment("=4").error, /expected <key>=<value>/);
  assert.match(parsePolicyAssignment("unknown=4").error, /unknown policy key "unknown"/);
  assert.match(parsePolicyAssignment("maxDelayMs=0").error, /invalid value for maxDelayMs/);
  // The assignment spelling is what the usage line advertises.
  assert.match(USAGE, /policy \[<key>=<value> \.\.\.\]/);
});

test("policy keys are exactly the writable config surface", () => {
  // `markerFile` is a mount probe, not an operator knob; everything else the
  // panel can write must be reachable from the command too.
  assert.deepEqual(Object.keys(POLICY_KEYS).sort(), [
    "autoRetry", "classifyTransientFailures", "excludeCodes", "initialDelayMs", "jitterRatio",
    "log", "maxAttempts", "maxDelayMs", "maxRetriesPerTurn", "maxRetryTimePerTurnMs",
    "recordSessionEvents", "retryAllCodes", "retryCodes", "retryWithoutProviderPolicy",
  ]);
  assert.equal(Object.keys(POLICY_KEYS).length, 14);
  assert.equal(POLICY_KEYS.markerFile, undefined);
});

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

/** A normalized config set like `index.js` keeps in memory. */
function fakeConfig(overrides = {}) {
  return {
    autoRetry: true,
    maxAttempts: null,
    initialDelayMs: 1000,
    maxDelayMs: 60000,
    jitterRatio: 0.2,
    retryWithoutProviderPolicy: true,
    classifyTransientFailures: true,
    retryCodes: new Set(["RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT"]),
    retryAllCodes: false,
    maxRetriesPerTurn: 40,
    maxRetryTimePerTurnMs: 120000,
    excludeCodes: new Set(["AUTH"]),
    recordSessionEvents: true,
    log: true,
    markerFile: null,
    ...overrides,
  };
}

function fakeSummary(overrides = {}) {
  return {
    scheduled: 9,
    performed: 8,
    declined: 2,
    waits: [],
    budget: {
      maxAttempts: null,
      remainingAttempts: null,
      maxRetriesPerTurn: 40,
      remainingTurnRetries: 37,
      maxRetryTimePerTurnMs: 120000,
      remainingTurnWaitMs: 90000,
    },
    chain: { turn: 2, step: 3, turnAttempts: 4 },
    ...overrides,
  };
}

test("status renders the runtime, waits, budgets, chain and policy", () => {
  const text = renderStatus({
    summary: fakeSummary({
      waits: [
        { attempt: 2, code: "TRANSPORT", provider: "deepseek", remainingMs: 3500 },
        { attempt: 1, code: "TIMEOUT", provider: "siliconflow", remainingMs: 0 },
      ],
      lastCode: "TRANSPORT",
      lastAttempt: 2,
      lastProvider: "deepseek",
      lastDelayMs: 2000,
    }),
    runtime: { paused: false },
    waits: [],
    cfg: fakeConfig(),
    listSessions: [{ activeWaits: 1 }, { activeWaits: 0 }],
  });

  assert.match(text, /^Retry: active/);
  assert.match(text, /Waiting now: 2/);
  assert.match(text, /#2 TRANSPORT via deepseek — 3\.5 s left/);
  assert.match(text, /#1 TIMEOUT via siliconflow — 0 ms left/);
  assert.match(text, /This session: 9 scheduled, 8 performed, 2 declined/);
  assert.match(text, /Budget: no per-step limit · 37 left of 40 · 1\.5 min left of 2\.0 min/);
  assert.match(text, /Last: #2 TRANSPORT via deepseek \(2\.0 s backoff\)/);
  assert.match(text, /Chain: turn 2, step 3, 4 retry\(ies\) this turn/);
  assert.match(text, /Policy: 1000ms → 60000ms, jitter 20%, 4 code\(s\) \+ evidence/);
  assert.match(text, /Other sessions waiting: 1/);
  assert.match(text, /More: \/retry pause \| resume \| retry-now \| cancel-waits \| policy/);
});

test("status says paused and names the scope", () => {
  const text = renderStatus({ summary: fakeSummary(), runtime: { paused: true }, waits: [], cfg: fakeConfig() });
  assert.match(text, /^Retry: paused \(applies to every session in this process\)/);
  assert.match(text, /Waiting now: none/);
});

test("status survives a session with no chain, no waits and no cfg", () => {
  // `summaryOf` always supplies a budget object; a blank one still has to read
  // as "unbounded", never as a zero or a thrown TypeError.
  const text = renderStatus({
    summary: {
      waits: [],
      budget: {
        maxAttempts: null,
        remainingAttempts: null,
        maxRetriesPerTurn: null,
        remainingTurnRetries: null,
        maxRetryTimePerTurnMs: null,
        remainingTurnWaitMs: null,
      },
    },
    runtime: undefined,
    waits: [],
  });
  assert.match(text, /Retry: active/);
  assert.match(text, /This session: 0 scheduled, 0 performed, 0 declined/);
  assert.match(text, /Budget: no per-step limit · no turn ceiling · no wait budget/);
  assert.doesNotMatch(text, /Chain:/);
  assert.doesNotMatch(text, /Policy:/);

  // Even a summary without a budget must not throw: the command is a chat
  // surface, and one missing field cannot be allowed to kill the turn.
  assert.equal(typeof renderStatus({ summary: {}, runtime: {}, waits: [] }), "string");
});

test("status never prints undefined when the budget is missing or partial", () => {
  // `summaryOf` supplies a full budget today, but the renderer is a public pure
  // function: a host upgrade or a hand-built summary must degrade to readable
  // copy, never to "undefined left of undefined" in the transcript.
  const partials = [
    undefined,
    null,
    {},
    { maxAttempts: null },
    { maxAttempts: null, maxRetriesPerTurn: 4 },
    { maxAttempts: 3, remainingAttempts: 2 },
  ];
  for (const budget of partials) {
    const text = renderStatus({
      summary: { waits: [], budget },
      runtime: {},
      waits: [],
    });
    assert.doesNotMatch(text, /undefined|NaN/, `budget ${JSON.stringify(budget)} leaked a missing value`);
    assert.match(text, /Budget: unavailable · unavailable · unavailable/, JSON.stringify(budget));
  }

  // Explicit nulls still mean "no limit", even when sibling counters are absent.
  const unbounded = renderStatus({
    summary: {
      waits: [],
      budget: {
        maxAttempts: null,
        maxRetriesPerTurn: null,
        maxRetryTimePerTurnMs: null,
      },
    },
    runtime: {},
    waits: [],
  });
  assert.match(unbounded, /Budget: no per-step limit · no turn ceiling · no wait budget/);
  assert.doesNotMatch(unbounded, /unavailable|undefined/);
});

test("policy renders the whole writable surface", () => {
  const text = renderPolicy(fakeConfig(), [
    { attempt: 1, delayMs: 1000 },
    { attempt: 2, delayMs: 2000 },
  ]);
  assert.match(text, /^Retry policy \(process-wide\):/);
  assert.match(text, /enabled: yes/);
  assert.match(text, /delays: 1000ms → 60000ms, jitter 20%/);
  assert.match(text, /attempts: no per-step limit/);
  assert.match(text, /per turn: 40 retries, 2\.0 min wait budget/);
  assert.match(text, /retry codes: RATE_LIMIT, SERVER, TIMEOUT, TRANSPORT/);
  assert.match(text, /always terminal: AUTH/);
  assert.match(text, /retry everything: no/);
  assert.match(text, /classify by message: yes/);
  assert.match(text, /ladder: 1=1\.0 s, 2=2\.0 s…/);
  assert.match(text, /Set one with: \/retry policy maxDelayMs=30000/);
});

test("policy renders the empty and unbounded extremes", () => {
  const text = renderPolicy(fakeConfig({
    autoRetry: false,
    retryCodes: new Set(),
    excludeCodes: new Set(),
    maxAttempts: 4,
    maxRetriesPerTurn: null,
    maxRetryTimePerTurnMs: null,
    retryAllCodes: true,
    classifyTransientFailures: false,
  }), []);
  assert.match(text, /enabled: no/);
  assert.match(text, /attempts: 4/);
  assert.match(text, /per turn: no retry ceiling, no wait budget/);
  assert.match(text, /retry codes: none \(message evidence only\)/);
  assert.match(text, /always terminal: none/);
  assert.match(text, /retry everything: yes/);
  assert.match(text, /classify by message: no/);
  assert.doesNotMatch(text, /ladder:/);
});

// ---------------------------------------------------------------------------
// runRetryCommand — the deps are the only side effects
// ---------------------------------------------------------------------------

/** A fake deps object that records every call the command makes. */
function fakeDeps(overrides = {}) {
  const calls = { control: [], writePolicy: [], listSessions: 0, activeWaits: 0 };
  const deps = {
    summaryOfSession: () => fakeSummary(),
    runtime: () => ({ paused: false }),
    activeWaits: () => {
      calls.activeWaits += 1;
      return [];
    },
    config: () => fakeConfig(),
    ladder: () => [{ attempt: 1, delayMs: 1000 }],
    listSessions: () => {
      calls.listSessions += 1;
      return [];
    },
    control: (action) => {
      calls.control.push(action);
      return { ok: true, affected: 0 };
    },
    writePolicy: async (patch) => {
      calls.writePolicy.push(patch);
      return { ok: true };
    },
    ...overrides,
  };
  return { deps, calls };
}

test("runRetryCommand status reads the live deps and returns one success line block", async () => {
  const { deps, calls } = fakeDeps();
  const result = await runRetryCommand("", deps);
  assert.equal(result.kind, "success");
  assert.match(result.text, /^Retry: active/);
  assert.equal(calls.activeWaits, 1);
  assert.equal(calls.listSessions, 1);
  assert.deepEqual(calls.control, []);
  assert.deepEqual(calls.writePolicy, []);
});

test("pause and resume call the shared control surface", async () => {
  for (const [verb, expected] of [
    ["pause", /paused for every session/],
    ["resume", /resumed for every session/],
  ]) {
    const { deps, calls } = fakeDeps();
    const result = await runRetryCommand(verb, deps);
    assert.equal(result.kind, "success", verb);
    assert.match(result.text, expected);
    assert.deepEqual(calls.control, [verb]);
  }
});

test("a refused control request is an error result, not a throw", async () => {
  const { deps } = fakeDeps({ control: () => ({ ok: false, message: "runtime is read-only" }) });
  for (const verb of ["pause", "resume", "retry-now", "cancel-waits"]) {
    const result = await runRetryCommand(verb, deps);
    assert.equal(result.kind, "error", verb);
    assert.equal(result.text, "runtime is read-only");
  }
});

test("retry-now and cancel-waits report how many waits they touched", async () => {
  const many = fakeDeps({ control: () => ({ ok: true, affected: 3 }) });
  assert.equal((await runRetryCommand("retry-now", many.deps)).text, "Released 3 waits; the request retries now.");
  assert.equal((await runRetryCommand("cancel-waits", many.deps)).text, "Cancelled 3 waits; the failure goes back to the agent loop.");

  const one = fakeDeps({ control: () => ({ ok: true, affected: 1 }) });
  assert.match((await runRetryCommand("retry-now", one.deps)).text, /^Released 1 wait;/);
  assert.match((await runRetryCommand("cancel-waits", one.deps)).text, /^Cancelled 1 wait;/);

  const none = fakeDeps();
  assert.equal((await runRetryCommand("retry-now", none.deps)).text, "No retry is waiting right now.");
  assert.equal((await runRetryCommand("cancel-waits", none.deps)).text, "No retry is waiting right now.");
});

test("policy without assignments renders the policy and writes nothing", async () => {
  const { deps, calls } = fakeDeps();
  const result = await runRetryCommand("policy", deps);
  assert.equal(result.kind, "success");
  assert.match(result.text, /Retry policy \(process-wide\)/);
  assert.match(result.text, /retry codes: RATE_LIMIT/);
  assert.deepEqual(calls.writePolicy, []);
});

test("policy assignments write exactly the parsed patch", async () => {
  const { deps, calls } = fakeDeps();
  const result = await runRetryCommand("policy maxDelayMs=30000 retryCodes=SERVER, TIMEOUT", deps);
  assert.equal(result.kind, "success");
  assert.deepEqual(calls.writePolicy, [{ maxDelayMs: 30000, retryCodes: ["SERVER", "TIMEOUT"] }]);
  assert.match(result.text, /Retry policy updated \(maxDelayMs=30000, retryCodes=SERVER,TIMEOUT\)/);
  assert.match(result.text, /applies to every session/);

  const cleared = fakeDeps();
  await runRetryCommand("policy maxAttempts=none autoRetry=off", cleared.deps);
  assert.deepEqual(cleared.calls.writePolicy, [{ maxAttempts: null, autoRetry: false }]);
});

test("a failed policy write is reported with the host's message", async () => {
  const { deps } = fakeDeps({ writePolicy: async () => ({ ok: false, message: "configEditor is not available" }) });
  const result = await runRetryCommand("policy maxDelayMs=1000", deps);
  assert.equal(result.kind, "error");
  assert.equal(result.text, "configEditor is not available");
});

test("an unknown subcommand returns the usage error instead of throwing", async () => {
  const { deps, calls } = fakeDeps();
  const result = await runRetryCommand("nope", deps);
  assert.equal(result.kind, "error");
  assert.match(result.text, /unknown subcommand "nope"/);
  assert.ok(result.text.includes(USAGE));
  assert.deepEqual(calls.control, []);
  assert.deepEqual(calls.writePolicy, []);
});

test("the command never bypasses the injected operations", async () => {
  // Every branch must go through deps.control/writePolicy: the panel keeps its
  // own path to the same host functions, and neither may mutate stats directly.
  const { deps, calls } = fakeDeps();
  await runRetryCommand("pause", deps);
  await runRetryCommand("resume", deps);
  await runRetryCommand("retry-now", deps);
  await runRetryCommand("cancel-waits", deps);
  await runRetryCommand("policy maxAttempts=3", deps);
  assert.deepEqual(calls.control, ["pause", "resume", "retry-now", "cancel-waits"]);
  assert.deepEqual(calls.writePolicy, [{ maxAttempts: 3 }]);
});
