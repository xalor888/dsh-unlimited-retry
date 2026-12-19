/**
 * Timing primitives: backoff, identities, cancellation, and failure
 * serialization. Nothing in this module touches Cordis or the Session, which
 * keeps it directly unit-testable.
 */

/**
 * Exponential backoff with jitter, clamped to `maxDelayMs`.
 * @param cfg - normalized settings.
 * @param attempt - 1-based retry number inside the current step.
 * @param random - uniform [0, 1) source.
 * @returns the delay in whole milliseconds.
 */
export function localDelay(cfg, attempt, random) {
  const exponent = Math.min(Math.max(0, attempt - 1), 30);
  const exponential = Math.min(cfg.initialDelayMs * 2 ** exponent, cfg.maxDelayMs);
  const jitter = 1 - cfg.jitterRatio + 2 * cfg.jitterRatio * random();
  return Math.min(Math.max(1, Math.round(exponential * jitter)), cfg.maxDelayMs);
}

/** One opaque retry-chain identity per step. */
export function newRetryId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (typeof uuid === "string" && uuid.length > 0) return uuid;
  return `retry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Fuse the turn signal with the plugin's lifetime signal.
 * @param signals - candidate signals; nullish entries are skipped.
 * @returns the fused signal and a release callback.
 */
export function fuseSignals(signals) {
  const present = signals.filter((signal) => signal instanceof AbortSignal);
  if (present.length === 0) return { signal: new AbortController().signal, release: () => {} };
  if (present.length === 1) return { signal: present[0], release: () => {} };
  if (typeof AbortSignal.any === "function") return { signal: AbortSignal.any(present), release: () => {} };
  const controller = new AbortController();
  const onAbort = () => {
    controller.abort(present.find((signal) => signal.aborted)?.reason);
  };
  for (const signal of present) signal.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    release: () => {
      for (const signal of present) signal.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * A wait that can complete on its own, be skipped (retry immediately), be
 * cancelled locally (give the failure back to the loop), or be aborted by a
 * turn/plugin signal.
 *
 * The returned promise never rejects; the outcome is explicit so the caller can
 * record exactly what happened instead of inferring it from an abort flag.
 * @param delayMs - wait duration.
 * @param signals - signals whose abort cancels the wait.
 * @returns `{ promise, skip, cancel }`; promise resolves `{ outcome, elapsedMs }`.
 */
export function cancellableWait(delayMs, signals) {
  const startedAt = Date.now();
  const cleanups = [];
  let settled = false;
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  const finish = (outcome) => {
    if (settled) return;
    settled = true;
    for (const cleanup of cleanups) cleanup();
    resolve({ outcome, elapsedMs: Date.now() - startedAt });
  };

  if (signals.some((signal) => signal?.aborted)) {
    finish("aborted");
    return { promise, skip: () => {}, cancel: () => {} };
  }

  const timer = setTimeout(() => finish("completed"), delayMs);
  cleanups.push(() => clearTimeout(timer));
  for (const signal of signals) {
    if (!(signal instanceof AbortSignal)) continue;
    const onAbort = () => finish("aborted");
    signal.addEventListener("abort", onAbort, { once: true });
    cleanups.push(() => signal.removeEventListener("abort", onAbort));
  }
  return {
    promise,
    skip: () => finish("skipped"),
    cancel: () => finish("cancelled"),
  };
}

/** Plain JSON failure facts: the session log rejects branded or exotic values. */
export function normalizeFailure(failure) {
  const data = {
    message: typeof failure?.message === "string" ? failure.message : String(failure ?? "model request failed"),
    code: typeof failure?.code === "string" && failure.code.length > 0 ? failure.code : "UNKNOWN",
  };
  if (Number.isFinite(failure?.status)) data.status = Number(failure.status);
  if (Number.isFinite(failure?.providerRetryAfterMs)) data.providerRetryAfterMs = Number(failure.providerRetryAfterMs);
  return data;
}

/**
 * The delay a failure asks for, clamped by the configured ceiling.
 * @param cfg - normalized settings.
 * @param failure - the failure the loop reported.
 * @param attempt - 1-based retry number.
 * @param random - uniform [0, 1) source.
 * @returns the delay in whole milliseconds.
 */
export function delayFor(cfg, failure, attempt, random) {
  const local = localDelay(cfg, attempt, random);
  const retryAfter = failure?.providerRetryAfterMs;
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(Math.max(1, Math.round(retryAfter)), cfg.maxDelayMs);
  }
  return local;
}
