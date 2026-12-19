/**
 * The pure retry decision engine.
 *
 * `planRetry` has no I/O and no Cordis dependency: given the failure, the
 * chain's current state, and the normalized config it returns either a concrete
 * retry plan or a decline with a machine-readable reason. The plugin's listener
 * then executes the plan; the panel's simulator renders it. Both paths therefore
 * share exactly one policy.
 */
import { ALWAYS_TERMINAL } from "./constants.js";
import { classifyFailureDetail } from "./classify.js";
import { delayFor } from "./backoff.js";

/** Canonical failure code, uppercase and trimmed. */
export function canonicalCode(value) {
  return typeof value === "string" && value.length > 0 ? value.trim().toUpperCase() : "UNKNOWN";
}

/**
 * Decide one failure.
 * @param options - failure, coordinates, chain state, and normalized config.
 * @returns `{ action: "retry", ... }` or `{ action: "decline", reason, detail, code }`.
 */
export function planRetry(options) {
  const {
    cfg,
    failure,
    turn,
    step,
    provider,
    retryPolicy,
    chain,
    paused = false,
    random = Math.random,
  } = options;
  const code = canonicalCode(failure?.code);

  if (!cfg.autoRetry) {
    return { action: "decline", code, reason: "disabled", detail: "autoRetry is off" };
  }
  if (paused) {
    return { action: "decline", code, reason: "paused", detail: "retries are paused for this process" };
  }
  if (!cfg.retryWithoutProviderPolicy && retryPolicy === undefined) {
    return { action: "decline", code, reason: "no-provider-policy", detail: "the adapter published no retryPolicy" };
  }
  if (ALWAYS_TERMINAL.has(code)) {
    return { action: "decline", code, reason: "cancelled", detail: "a cancellation is not a fault" };
  }
  if (cfg.excludeCodes.has(code)) {
    return { action: "decline", code, reason: "excluded", detail: "listed in excludeCodes" };
  }

  const classification = cfg.classifyTransientFailures
    ? classifyFailureDetail(failure)
    : { verdict: "unknown", evidence: "disabled", code };
  if (classification.verdict === "stop") {
    return {
      action: "decline",
      code,
      reason: "permanent",
      detail: "the failure itself says a retry cannot clear it",
      classification,
    };
  }

  // Scope. A code outside the allow-list is the Harness's own signal that
  // re-sending will not help, or an adapter code nobody classified. Message
  // evidence (or the explicit transient-code set) can still admit it.
  let scope;
  if (classification.verdict === "retry") scope = "evidence";
  else if (cfg.retryAllCodes) scope = "all";
  else if (cfg.retryCodes.has(code)) scope = "code";
  else {
    return {
      action: "decline",
      code,
      reason: "unknown-code",
      detail: `code is not in the retry set and its message carries no transient evidence`
        + ` (retryCodes: ${[...cfg.retryCodes].join(", ") || "none"})`,
      classification,
    };
  }

  const sameChain = chain?.attempt > 0
    && chain.turn === turn && chain.step === step && chain.provider === provider;
  const sameTurn = chain?.turn !== undefined && chain.turn === turn;
  const attempt = sameChain ? chain.attempt + 1 : 1;
  if (cfg.maxAttempts !== null && attempt > cfg.maxAttempts) {
    return {
      action: "decline",
      code,
      reason: "attempt-limit",
      detail: `attempt limit ${cfg.maxAttempts} reached for this step`,
      classification,
    };
  }

  const spentThisTurn = sameTurn ? (chain.turnAttempts ?? 0) : 0;
  if (cfg.maxRetriesPerTurn !== null && spentThisTurn >= cfg.maxRetriesPerTurn) {
    return {
      action: "decline",
      code,
      reason: "turn-limit",
      detail: `turn retry ceiling ${cfg.maxRetriesPerTurn} reached`,
      classification,
    };
  }

  let delayMs = delayFor(cfg, failure, attempt, random);
  let timeClamped = false;
  if (cfg.maxRetryTimePerTurnMs !== null) {
    const waited = sameTurn ? (chain.turnWaitedMs ?? 0) : 0;
    const remaining = cfg.maxRetryTimePerTurnMs - waited;
    if (remaining < 1) {
      return {
        action: "decline",
        code,
        reason: "time-limit",
        detail: `turn wait budget ${cfg.maxRetryTimePerTurnMs}ms exhausted`,
        classification,
      };
    }
    if (delayMs > remaining) {
      delayMs = remaining;
      timeClamped = true;
    }
  }

  return {
    action: "retry",
    code,
    attempt,
    delayMs,
    newIdentity: !sameChain,
    scope,
    classification,
    timeClamped,
    verdict: classification.verdict,
    evidence: classification.evidence,
  };
}
