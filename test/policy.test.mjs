/**
 * Pure decision-engine tests for `planRetry`.
 *
 * The engine is deliberately free of I/O and of Cordis, so the whole decision
 * matrix can be driven directly: every test below builds a normalized config, a
 * failure, and the chain state that reaches the engine, then asserts the exact
 * plan or decline. Anything the host listener does around the plan (events,
 * waits, counters) is covered by `host.test.mjs` and `v5-routes.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULTS,
  DEFAULT_RETRY_CODES,
  HARNESS_RETRYABLE_CODES,
  DECLINE_REASONS,
} from "../src/host/constants.js";
import { normalize } from "../src/host/config.js";
import { canonicalCode, planRetry } from "../src/host/policy.js";
import { classifyFailureDetail, statusOf } from "../src/host/classify.js";
import { localDelay } from "../src/host/backoff.js";

/** The empty chain the projection starts from. */
const EMPTY_CHAIN = Object.freeze({
  attempt: 0,
  retryId: undefined,
  turn: undefined,
  step: undefined,
  provider: undefined,
  turnAttempts: 0,
  turnWaitedMs: 0,
});

/** A normalized config (the shape `planRetry` expects: Sets, not arrays). */
function config(overrides = {}) {
  return normalize(overrides);
}

/**
 * Run one decision.
 *
 * `retryPolicy` and `failure` are passed even when deliberately absent, so a
 * test can pin the "the adapter published nothing" branch.
 */
function decide(overrides = {}) {
  return planRetry({
    cfg: overrides.cfg ?? config(),
    failure: Object.hasOwn(overrides, "failure") ? overrides.failure : { code: "TRANSPORT", message: "boom" },
    turn: overrides.turn ?? 1,
    step: overrides.step ?? 1,
    provider: overrides.provider ?? "provider",
    retryPolicy: Object.hasOwn(overrides, "retryPolicy")
      ? overrides.retryPolicy
      : { mode: "normal", retryableCodes: [] },
    chain: overrides.chain ?? EMPTY_CHAIN,
    paused: overrides.paused ?? false,
    random: overrides.random ?? (() => 0.5),
  });
}

/** Assert one outcome is a decline with the given reason. */
function assertDecline(outcome, reason) {
  assert.equal(outcome.action, "decline", `expected a decline, got ${JSON.stringify(outcome)}`);
  assert.equal(outcome.reason, reason);
  assert.equal(typeof outcome.code, "string");
  assert.equal(typeof outcome.detail, "string");
  assert.ok(outcome.detail.length > 0, "a decline must explain itself");
  assert.ok(DECLINE_REASONS.includes(outcome.reason), `${outcome.reason} must be a documented reason`);
}

// ---------------------------------------------------------------------------
// Defaults and code scope.
// ---------------------------------------------------------------------------

test("the documented defaults describe an unbounded, evidence-aware policy", () => {
  assert.equal(DEFAULTS.autoRetry, true);
  assert.equal(DEFAULTS.maxAttempts, null);
  assert.equal(DEFAULTS.maxRetriesPerTurn, 40);
  assert.equal(DEFAULTS.maxRetryTimePerTurnMs, null);
  assert.equal(DEFAULTS.retryAllCodes, false);
  assert.equal(DEFAULTS.markerFile, null);
  assert.deepEqual([...DEFAULT_RETRY_CODES], [...HARNESS_RETRYABLE_CODES]);
  assert.equal(DEFAULT_RETRY_CODES.length, 6);
  assert.deepEqual([...normalize({}).retryCodes].sort(), [...DEFAULT_RETRY_CODES].sort());
});

test("every default retry code is retried as a plain code match", () => {
  for (const code of DEFAULT_RETRY_CODES) {
    const outcome = decide({ failure: { code, message: "boom" } });
    assert.equal(outcome.action, "retry", `${code} must retry by default`);
    assert.equal(outcome.code, code);
    assert.equal(outcome.attempt, 1);
    assert.equal(outcome.newIdentity, true);
    // Most codes retry because they are in the allow-list. A code whose own
    // spelling is a transient marker (RATE_LIMIT, TIMEOUT) is message evidence
    // instead, which is a stronger reason and therefore the reported one.
    assert.ok(["code", "evidence"].includes(outcome.scope));
    if (outcome.scope === "code") {
      assert.equal(outcome.evidence, "none");
      assert.equal(outcome.verdict, "unknown");
    } else {
      assert.equal(outcome.evidence, "transient-message");
      assert.equal(outcome.verdict, "retry");
    }
  }
  // A code with no transient spelling is the plain code-scope case.
  const plain = decide({ failure: { code: "TRANSPORT", message: "boom" } });
  assert.equal(plain.scope, "code");
  assert.equal(plain.evidence, "none");
});

test("a code outside the default set is declined with unknown-code", () => {
  const outcome = decide({ failure: { code: "PI_AI_ERROR", message: "boom" } });
  assertDecline(outcome, "unknown-code");
  assert.equal(outcome.code, "PI_AI_ERROR");
  assert.match(outcome.detail, /not in the retry set/);
  assert.match(outcome.detail, /retryCodes: .*TRANSPORT/);
});

test("retryAllCodes admits any code the harness does not make terminal", () => {
  const cfg = config({ retryAllCodes: true });
  for (const code of ["PI_AI_ERROR", "VENDOR_ERROR", "SOMETHING_NEW"]) {
    const outcome = decide({ cfg, failure: { code, message: "boom" } });
    assert.equal(outcome.action, "retry", `${code} must retry under retryAllCodes`);
    assert.equal(outcome.scope, "all");
  }
  // An explicit exclusion still wins over "retry everything".
  assertDecline(decide({ cfg: config({ retryAllCodes: true, excludeCodes: ["SOMETHING_NEW"] }), failure: { code: "SOMETHING_NEW", message: "boom" } }), "excluded");
});

test("retryCodes: [] means code-only retries are off, not that the default returns", () => {
  const cfg = config({ retryCodes: [] });
  assert.equal(cfg.retryCodes.size, 0, "an explicit empty list must stay empty");
  assert.equal(cfg.retryCodesConfigured, true);

  assertDecline(decide({ cfg, failure: { code: "TRANSPORT", message: "boom" } }), "unknown-code");

  // Message evidence is independent of the code list: this is the documented
  // way to keep surviving real transient failures with an empty allow-list.
  const retried = decide({ cfg, failure: { code: "TRANSPORT", message: "upstream_stream_interrupted" } });
  assert.equal(retried.action, "retry");
  assert.equal(retried.scope, "evidence");
  assert.equal(retried.evidence, "transient-message");
});

test("retryCodes membership is canonical, like every other code comparison", () => {
  const cfg = config({ retryCodes: [" transport ", "rate_limit"] });
  assert.equal(decide({ cfg, failure: { code: "TRANSPORT", message: "boom" } }).action, "retry");
  assert.equal(decide({ cfg, failure: { code: "RATE_LIMIT", message: "boom" } }).action, "retry");
  assertDecline(decide({ cfg, failure: { code: "SERVER", message: "boom" } }), "unknown-code");
});

// ---------------------------------------------------------------------------
// Message evidence.
// ---------------------------------------------------------------------------

test("the observed transient messages retry an unlisted, namespaced code", () => {
  const cases = [
    { code: "PI_AI_ERROR", message: "upstream_stream_interrupted" },
    { code: "PI_AI_ERROR", message: "UPSTREAM STREAM INTERRUPTED" },
    { code: "PI_AI_ERROR", message: "Open Design: [code=tier_limit_exceeded] membership concurrency limit exceeded: 11/10" },
    { code: "PI_AI_ERROR", message: "connection reset by peer" },
    { code: "PI_AI_ERROR", message: "stream closed before completion" },
    { code: "PI_AI_ERROR", message: "HTTP 502 bad gateway" },
    { code: "InferHub.ModelArts.81001.429", message: "CodeArts: Too Many Requests (InferHub.ModelArts.81001.429)" },
  ];
  for (const failure of cases) {
    const outcome = decide({ failure });
    assert.equal(outcome.action, "retry", `${failure.message} must retry`);
    assert.equal(outcome.scope, "evidence");
    assert.equal(outcome.evidence, "transient-message");
    assert.equal(outcome.verdict, "retry");
  }
});

test("the observed permanent messages stay terminal", () => {
  const cases = [
    { code: "InferHub.ModelArts.81001.400", message: "CodeArts: Invalid Argument (InferHub.ModelArts.81001.400)" },
    { code: "vendor.400", message: "maximum context length is 128000 tokens" },
    { code: "VENDOR", message: "the requested model is unsupported" },
    { code: "VENDOR", message: "insufficient quota for this account" },
    { code: "VENDOR", message: "content refused by safety policy" },
  ];
  for (const failure of cases) {
    const outcome = decide({ failure });
    assertDecline(outcome, "permanent");
    assert.equal(outcome.classification.verdict, "stop");
    assert.equal(outcome.classification.evidence, "permanent-message");
  }
});

test("a permanent message overrides a retryable code", () => {
  // TRANSPORT is in the default set, but this failure says the request itself
  // is unsupported: re-sending the same bytes cannot clear it.
  const outcome = decide({ failure: { code: "TRANSPORT", message: "unsupported request shape" } });
  assertDecline(outcome, "permanent");
});

test("transient evidence outranks permanent wording, as the engine documents", () => {
  // A gateway can wrap a recoverable condition in a 4xx; wrongly declining that
  // strands the turn, while a wrongly retried permanent failure is bounded by
  // the turn ceiling.
  const outcome = decide({
    failure: { code: "AUTH", message: "upstream stream interrupted while re-authenticating" },
  });
  assert.equal(outcome.action, "retry");
  assert.equal(outcome.evidence, "transient-message");
});

test("the harness's extra transient codes count as evidence even when unlisted", () => {
  for (const code of ["STREAM_CLOSED", "MALFORMED_RESPONSE"]) {
    const outcome = decide({ failure: { code, message: "boom" } });
    assert.equal(outcome.action, "retry", `${code} is a retry choice in DSH`);
    assert.equal(outcome.evidence, "transient-code");
    assert.equal(outcome.scope, "evidence");
  }
  // ...and the code verdict outranks the word "malformed" in the message.
  const malformed = decide({ failure: { code: "MALFORMED_RESPONSE", message: "malformed response body" } });
  assert.equal(malformed.action, "retry");
  assert.equal(malformed.evidence, "transient-code");
});

test("classifyTransientFailures:false restores literal-only scope", () => {
  const cfg = config({ classifyTransientFailures: false });
  assertDecline(decide({ cfg, failure: { code: "PI_AI_ERROR", message: "connection reset" } }), "unknown-code");
  // A listed code still retries, and a permanent message no longer vetoes it.
  assert.equal(decide({ cfg, failure: { code: "TRANSPORT", message: "Invalid Argument" } }).action, "retry");
  assert.equal(decide({ cfg, failure: { code: "PI_AI_ERROR", message: "connection reset" } }).classification.evidence, "disabled");
});

// ---------------------------------------------------------------------------
// Status evidence.
// ---------------------------------------------------------------------------

test("status evidence follows the 4xx/5xx rule", () => {
  for (const status of [408, 409, 425, 429, 500, 502, 503, 504]) {
    const outcome = decide({ failure: { code: "VENDOR", message: "", status } });
    assert.equal(outcome.action, "retry", `status ${status} must retry`);
    assert.equal(outcome.evidence, "status");
  }
  for (const status of [400, 401, 403, 404, 413, 422]) {
    assertDecline(decide({ failure: { code: "VENDOR", message: "", status } }), "permanent");
  }
});

test("a status embedded in the message or the code is read, long numbers are not", () => {
  assert.equal(statusOf("Request failed with HTTP 503"), 503);
  assert.equal(statusOf("", "InferHub.ModelArts.81001.429"), 429);
  // 81001 must never be read as a status, and neither must a token count.
  assert.equal(statusOf("81001 tokens"), undefined);
  assert.equal(statusOf(""), undefined);
  assert.equal(classifyFailureDetail({ code: "VENDOR", message: "HTTP 429 throttled" }).evidence, "status");
});

// ---------------------------------------------------------------------------
// Terminal guards.
// ---------------------------------------------------------------------------

test("a cancellation is terminal under the most permissive configuration", () => {
  const cfg = config({ retryAllCodes: true, excludeCodes: [], retryCodes: [] });
  for (const code of ["ABORTED", "aborted", " Aborted ", "\taborted\n"]) {
    assertDecline(decide({ cfg, failure: { code, message: "cancelled by the user" } }), "cancelled");
  }
  // The guard is an exact match, not a prefix test.
  assert.equal(decide({ cfg, failure: { code: "ABORT_WATCHDOG_EXPIRED", message: "boom" } }).action, "retry");
});

test("excludeCodes beats the retry set and message evidence", () => {
  const cfg = config({ excludeCodes: ["transport", "  AUTH  "] });
  assertDecline(decide({ cfg, failure: { code: "TRANSPORT", message: "connection reset" } }), "excluded");
  assertDecline(decide({ cfg, failure: { code: "auth", message: "boom" } }), "excluded");
});

test("permanent codes are terminal even outside excludeCodes", () => {
  for (const code of ["AUTH", "QUOTA", "UNKNOWN_MODEL", "CONTEXT_WINDOW_EXCEEDED", "CONTENT_REFUSED"]) {
    assertDecline(decide({ failure: { code, message: "boom" } }), "permanent");
  }
});

test("disabled and paused both stop before any code is examined", () => {
  assertDecline(decide({ cfg: config({ autoRetry: false }), failure: { code: "ABORTED", message: "boom" }, paused: true }), "disabled");
  assertDecline(decide({ paused: true, failure: { code: "ABORTED", message: "boom" } }), "paused");
  assertDecline(decide({ cfg: config({ retryAllCodes: true, retryCodes: [] }), paused: true, failure: { code: "PI_AI_ERROR", message: "connection reset" } }), "paused");
});

test("a missing provider policy is declined only when the plugin is told to require it", () => {
  const strict = config({ retryWithoutProviderPolicy: false });
  assertDecline(decide({ cfg: strict, retryPolicy: undefined, failure: { code: "TRANSPORT", message: "boom" } }), "no-provider-policy");
  // The default tolerates an adapter that published no policy at all.
  assert.equal(decide({ retryPolicy: undefined, failure: { code: "TRANSPORT", message: "boom" } }).action, "retry");
  // A published policy admits the failure even in strict mode.
  assert.equal(
    decide({
      cfg: strict,
      retryPolicy: { mode: "normal", retryableCodes: ["TRANSPORT"] },
      failure: { code: "TRANSPORT", message: "boom" },
    }).action,
    "retry",
  );
});

// ---------------------------------------------------------------------------
// Budgets: per step, per turn, per turn-clock.
// ---------------------------------------------------------------------------

test("maxAttempts is per step and restarts with a new step", () => {
  const cfg = config({ maxAttempts: 2 });
  const sameStep = { attempt: 1, retryId: "chain", turn: 1, step: 1, provider: "provider", turnAttempts: 1, turnWaitedMs: 0 };
  const next = decide({ cfg, chain: sameStep });
  assert.equal(next.action, "retry");
  assert.equal(next.attempt, 2);
  assert.equal(next.newIdentity, false, "the same step continues its chain");

  const exhausted = { ...sameStep, attempt: 2 };
  assertDecline(decide({ cfg, chain: exhausted }), "attempt-limit");

  // A new step is a new request series: the ladder restarts at 1.
  const otherStep = decide({ cfg, step: 2, chain: { ...exhausted, step: 1 } });
  assert.equal(otherStep.action, "retry");
  assert.equal(otherStep.attempt, 1);
  assert.equal(otherStep.newIdentity, true);

  // A provider change inside one step is also a new chain.
  const otherProvider = decide({ cfg, provider: "other", chain: { ...exhausted, attempt: 5 } });
  assert.equal(otherProvider.attempt, 1);
  assert.equal(otherProvider.newIdentity, true);
});

test("maxRetriesPerTurn bounds the whole turn across steps", () => {
  const cfg = config({ maxRetriesPerTurn: 3 });
  const spent = { attempt: 1, retryId: "chain", turn: 1, step: 1, provider: "provider", turnAttempts: 3, turnWaitedMs: 0 };
  // A new step would normally restart the ladder, but the turn budget is global.
  assertDecline(decide({ cfg, step: 2, chain: spent }), "turn-limit");
  // A new turn starts a fresh budget.
  assert.equal(decide({ cfg, turn: 2, step: 1, chain: spent }).action, "retry");
  // The ceiling can be lifted explicitly (0 normalizes to "no ceiling").
  assert.equal(config({ maxRetriesPerTurn: 0 }).maxRetriesPerTurn, null);
  assert.equal(decide({ cfg: config({ maxRetriesPerTurn: 0 }), step: 2, chain: { ...spent, turnAttempts: 9999 } }).action, "retry");
});

test("maxRetryTimePerTurnMs is a wall-clock wait budget with clamping", () => {
  const cfg = config({ maxRetryTimePerTurnMs: 100, initialDelayMs: 40, maxDelayMs: 40, jitterRatio: 0 });
  const waiting = { attempt: 1, retryId: "chain", turn: 1, step: 1, provider: "provider", turnAttempts: 1, turnWaitedMs: 0 };

  // The nominal delay fits: it is used unchanged.
  const first = decide({ cfg, chain: waiting });
  assert.equal(first.action, "retry");
  assert.equal(first.delayMs, 40);
  assert.equal(first.timeClamped, false);

  // Only 30ms remain: the delay is clamped to the remaining budget.
  const clamped = decide({ cfg, step: 2, chain: { ...waiting, turnWaitedMs: 70 } });
  assert.equal(clamped.action, "retry");
  assert.equal(clamped.delayMs, 30, "a retry may not outlive the turn budget");
  assert.equal(clamped.timeClamped, true);

  // The budget is spent: the failure goes back to the loop.
  assertDecline(decide({ cfg, step: 3, chain: { ...waiting, turnWaitedMs: 100 } }), "time-limit");

  // A new turn resets the clock.
  assert.equal(decide({ cfg, turn: 2, chain: { ...waiting, turnWaitedMs: 100 } }).action, "retry");
  // No ceiling by default.
  assert.equal(config({}).maxRetryTimePerTurnMs, null);
  assert.equal(decide({ cfg: config({ initialDelayMs: 10, maxDelayMs: 10, jitterRatio: 0 }), chain: { ...waiting, turnWaitedMs: 1e9 } }).action, "retry");
});

test("budget checks run in the documented order: attempt, turn, then time", () => {
  const cfg = config({ maxAttempts: 1, maxRetriesPerTurn: 1, maxRetryTimePerTurnMs: 1, initialDelayMs: 1, maxDelayMs: 1 });
  const chain = { attempt: 1, retryId: "chain", turn: 1, step: 1, provider: "provider", turnAttempts: 1, turnWaitedMs: 1 };
  assertDecline(decide({ cfg, chain }), "attempt-limit");
  // Falling past attempt: still turn-limited before the clock is consulted.
  assertDecline(decide({ cfg: config({ maxRetriesPerTurn: 1 }), chain }), "turn-limit");
});

// ---------------------------------------------------------------------------
// Delays and identity.
// ---------------------------------------------------------------------------

test("retry delays are exponential, jittered, and clamped by maxDelayMs", () => {
  const cfg = config({ initialDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0 });
  const chain = (attempt) => ({ attempt, retryId: "chain", turn: 1, step: 1, provider: "provider", turnAttempts: attempt, turnWaitedMs: 0 });
  assert.equal(decide({ cfg, chain: chain(0) }).delayMs, 100);
  assert.equal(decide({ cfg, chain: chain(1) }).delayMs, 200);
  assert.equal(decide({ cfg, chain: chain(2) }).delayMs, 400);
  assert.equal(decide({ cfg, chain: chain(5) }).delayMs, 1000, "the ceiling wins");
  // Jitter at both ends of its band, with the ceiling still authoritative.
  assert.equal(decide({ cfg: config({ initialDelayMs: 100, maxDelayMs: 10_000, jitterRatio: 0.2 }), random: () => 0 }).delayMs, 80);
  assert.equal(decide({ cfg: config({ initialDelayMs: 100, maxDelayMs: 10_000, jitterRatio: 0.2 }), random: () => 0.5 }).delayMs, 100);
  assert.equal(decide({ cfg: config({ initialDelayMs: 100, maxDelayMs: 10_000, jitterRatio: 0.2 }), random: () => 0.999999 }).delayMs, 120);
  // localDelay never leaves the configured bounds, even for absurd attempts.
  for (const attempt of [1, 10, 31, 1e6, -5]) {
    const delay = localDelay(config({ initialDelayMs: 50, maxDelayMs: 25 }), attempt, () => 0.5);
    assert.ok(Number.isFinite(delay) && delay >= 1 && delay <= 25, `attempt ${attempt} produced ${delay}`);
  }
});

test("a provider-requested delay is honoured inside the ceiling", () => {
  const cfg = config({ initialDelayMs: 10, maxDelayMs: 5000, jitterRatio: 0 });
  assert.equal(decide({ cfg, failure: { code: "RATE_LIMIT", message: "boom", providerRetryAfterMs: 1234 } }).delayMs, 1234);
  assert.equal(decide({ cfg, failure: { code: "RATE_LIMIT", message: "boom", providerRetryAfterMs: 1e9 } }).delayMs, 5000);
  // A hostile or absent hint falls back to local backoff.
  for (const providerRetryAfterMs of [-5, 0, Number.NaN, Number.POSITIVE_INFINITY, null]) {
    assert.equal(
      decide({ cfg, failure: { code: "RATE_LIMIT", message: "boom", providerRetryAfterMs } }).delayMs,
      10,
      `providerRetryAfterMs ${providerRetryAfterMs} must not escape the ladder`,
    );
  }
});

test("the plan names its chain and preserves the recorded identity", () => {
  const cfg = config({ initialDelayMs: 1, maxDelayMs: 2 });
  const first = decide({ cfg });
  assert.equal(first.newIdentity, true);
  assert.equal(first.attempt, 1);

  const continuing = decide({
    cfg,
    chain: { attempt: 2, retryId: "recorded", turn: 1, step: 1, provider: "provider", turnAttempts: 2, turnWaitedMs: 0 },
  });
  assert.equal(continuing.newIdentity, false);
  assert.equal(continuing.attempt, 3);
  // `planRetry` never mutates the chain it was given.
  const chain = { attempt: 1, retryId: "abc", turn: 1, step: 1, provider: "provider", turnAttempts: 1, turnWaitedMs: 0 };
  const snapshot = JSON.stringify(chain);
  decide({ cfg, chain });
  assert.equal(JSON.stringify(chain), snapshot);
});

// ---------------------------------------------------------------------------
// Hostile input and code canonicalization.
// ---------------------------------------------------------------------------

test("canonicalCode upper-cases, trims, and defaults unknown input", () => {
  assert.equal(canonicalCode("  transport  "), "TRANSPORT");
  assert.equal(canonicalCode("aBorted"), "ABORTED");
  assert.equal(canonicalCode(""), "UNKNOWN");
  assert.equal(canonicalCode(undefined), "UNKNOWN");
  assert.equal(canonicalCode(42), "UNKNOWN");
  // Whitespace is a present string that trims to empty: the engine keeps the
  // empty canonical form rather than inventing UNKNOWN for it.
  assert.equal(canonicalCode("   "), "");
});

test("a malformed failure never throws out of the decision engine", () => {
  const cfg = config();
  for (const failure of [undefined, null, {}, { code: 42 }, { code: null }, { message: 42 }, "boom", 7]) {
    const outcome = decide({ failure });
    assertDecline(outcome, "unknown-code");
    assert.equal(outcome.code, "UNKNOWN");
  }
  // A decoded numeric code is canonicalized, and can still match a configured set.
  const numeric = decide({ cfg: config({ retryCodes: ["42"] }), failure: { code: 42, message: "boom" } });
  assert.equal(numeric.code, "UNKNOWN", "a non-string code has no canonical spelling");
});

test("every retry plan carries an executable ladder value", () => {
  const outcome = decide({ cfg: config({ initialDelayMs: 1000, maxDelayMs: 60000 }) });
  assert.equal(outcome.action, "retry");
  assert.equal(typeof outcome.attempt, "number");
  assert.equal(typeof outcome.delayMs, "number");
  assert.ok(Number.isFinite(outcome.delayMs) && outcome.delayMs >= 1);
  assert.equal(typeof outcome.code, "string");
  assert.equal(typeof outcome.scope, "string");
  assert.ok(["retry", "stop", "unknown"].includes(outcome.verdict));
  assert.equal(typeof outcome.classification, "object");
});
