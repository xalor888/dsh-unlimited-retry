/**
 * Failure classification.
 *
 * A code is the strongest signal when it is one of the provider-neutral codes
 * DSH defines, but real gateways namespace their errors (`InferHub.ModelArts.81001.400`),
 * so the failure text is read as evidence too. The order is deliberate: a
 * transient-code verdict is checked before permanent wording because a provider
 * may wrap a recoverable condition in a message that also says "invalid".
 */
import { RECOMMENDED_EXCLUDE, TRANSIENT_CODE } from "./constants.js";

/** Status tokens the failure text may carry, in the shapes providers use. */
const STATUS_TOKEN = /(?:^|[^0-9])([1-5][0-9]{2})(?:[^0-9]|$)/g;

/**
 * Conditions a retry can actually clear, recognised from the failure text.
 *
 * Transient markers are checked before permanent ones. A gateway may wrap a
 * recoverable condition in a 4xx (the observed
 * `tier_limit_exceeded ... concurrency limit exceeded` failure arrived as a
 * generic upstream error), and wrongly declining such a failure is worse than
 * wrongly retrying it because the turn ceiling bounds the latter.
 */
const TRANSIENT_SIGNAL = new RegExp([
  String.raw`rate.?limit`,
  String.raw`too many requests`,
  String.raw`concurren\w* (?:limit|exceeded)`,
  String.raw`\bbusy\b`,
  String.raw`overloaded`,
  String.raw`try again`,
  String.raw`retry later`,
  String.raw`please retry`,
  String.raw`temporarily`,
  String.raw`unavailable`,
  String.raw`capacity`,
  String.raw`queue is full`,
  String.raw`\btimed? ?out\b`,
  String.raw`timeout`,
  String.raw`deadline exceeded`,
  String.raw`stream[ _-]?(?:interrupted|closed|reset|aborted|ended)`,
  String.raw`upstream[ _-]?(?:stream[ _-]?)?interrupt\w*`,
  String.raw`\binterrupted\b`,
  String.raw`connection (?:reset|refused|closed|error|aborted)`,
  String.raw`\bECONN[A-Z]+\b|\bEAI_AGAIN\b|\bEPIPE\b|\bENOTFOUND\b|\bETIMEDOUT\b`,
  String.raw`socket hang up`,
  String.raw`other side closed`,
  String.raw`premature close`,
  String.raw`stream ended (?:before|without)`,
  String.raw`\b5(?:0[0-9]|2[0-9]|29)\b`,
  String.raw`internal server error`,
  String.raw`bad gateway`,
  String.raw`gateway time-?out`,
  String.raw`service unavailable`,
].join("|"), "i");

/**
 * Conditions a retry cannot clear: the same bytes produce the same rejection.
 *
 * `invalid argument` is here because that is what a malformed request reports,
 * and re-sending an identical malformed request is the definition of a pointless
 * retry. The observed `CodeArts: Invalid Argument (...)` failure is one of these.
 */
const PERMANENT_SIGNAL = new RegExp([
  String.raw`invalid argument`,
  String.raw`invalid.?request`,
  String.raw`invalid.?param`,
  String.raw`invalid.?api.?key`,
  String.raw`invalid.?credential`,
  String.raw`malformed request`,
  String.raw`unsupported`,
  String.raw`not supported`,
  String.raw`unrecognized`,
  String.raw`param\w*.?(?:error|invalid)`,
  String.raw`\bno_?adapter\b`,
  String.raw`context.?(?:window|length|overflow)`,
  String.raw`maximum context`,
  String.raw`too long`,
  String.raw`payload too large`,
  String.raw`length limit exceeded`,
  String.raw`billing`,
  String.raw`insufficient (?:balance|quota|funds)`,
  String.raw`quota`,
  String.raw`unauthorized`,
  String.raw`unauthenticated`,
  String.raw`forbidden`,
  String.raw`authentication`,
  String.raw`content.?refus`,
  String.raw`safety (?:policy|filter)`,
  String.raw`model.?not.?found`,
  String.raw`unknown model`,
  String.raw`client.?upgrade`,
  String.raw`^\s*40[0-9]\b`,
].join("|"), "i");

/**
 * The status a failure reported, if its text carries one.
 *
 * Only four- and five-hundred values count: a message that happens to contain
 * `81001` or a token count must not be read as a status, which is why the search
 * skips the middle of a longer number run.
 * @param texts - texts to scan, most specific first.
 * @returns the status, or undefined when none is present.
 */
export function statusOf(...texts) {
  for (const text of texts) {
    if (typeof text !== "string" || text.length === 0) continue;
    for (const match of text.matchAll(STATUS_TOKEN)) {
      const status = Number(match[1]);
      if (status >= 400 && status <= 599) return status;
    }
  }
  return undefined;
}

/**
 * Decide whether a failure looks recoverable, and say why.
 * @param failure - the failure the loop reported (`{ code, message, status? }`).
 * @returns a verdict plus the evidence that produced it.
 */
export function classifyFailureDetail(failure) {
  const message = typeof failure?.message === "string" ? failure.message : "";
  const code = typeof failure?.code === "string" ? failure.code.trim().toUpperCase() : "";
  const status = statusOf(message, code) ?? (Number.isFinite(failure?.status) ? Number(failure.status) : undefined);

  // A code DSH itself calls retryable outranks wording that sounds permanent:
  // MALFORMED_RESPONSE carries the word "malformed" but is a retry choice.
  if (code !== "" && TRANSIENT_CODE.has(code)) {
    return { verdict: "retry", evidence: "transient-code", code, status };
  }

  // Evidence that the condition clears beats evidence that it will not, because
  // a mis-declined transient failure strands a working turn while a mis-retried
  // permanent one is bounded by the turn ceiling.
  if (TRANSIENT_SIGNAL.test(message) || TRANSIENT_SIGNAL.test(code)) {
    return { verdict: "retry", evidence: "transient-message", code, status };
  }
  if (PERMANENT_SIGNAL.test(message) || PERMANENT_SIGNAL.test(code)) {
    return { verdict: "stop", evidence: "permanent-message", code, status };
  }
  if (code !== "" && PERMANENT_CODES.has(code)) {
    return { verdict: "stop", evidence: "permanent-code", code, status };
  }

  if (status !== undefined) {
    // 408 (request timeout), 409 (conflict), 425 (too early) and 429 (throttled)
    // are the four-hundreds that a retry can clear; every other 4xx is the
    // request's own fault.
    if ([408, 409, 425, 429].includes(status)) return { verdict: "retry", evidence: "status", code, status };
    if (status >= 400 && status < 500) return { verdict: "stop", evidence: "status", code, status };
    return { verdict: "retry", evidence: "status", code, status };
  }
  return { verdict: "unknown", evidence: "none", code, status };
}

/**
 * Backwards-compatible classification: `"retry"`, `"stop"` or `"unknown"`.
 * @param failure - the failure the loop reported.
 * @returns the verdict string.
 */
export function classifyFailure(failure) {
  return classifyFailureDetail(failure).verdict;
}

/**
 * Build the set of codes that are terminal without configuration.
 *
 * This includes the recommended exclusion presets plus the additional
 * provider-neutral permanent codes DSH defines. `PI_AI_ERROR` is deliberately
 * absent: it covers both transient and permanent adapter states, so only its
 * message can decide.
 */
export const PERMANENT_CODES = new Set([
  ...RECOMMENDED_EXCLUDE,
  "DUPLICATE_ADAPTER",
  "DUPLICATE_DIRECTORY",
  "DUPLICATE_DISCOVERY",
  "FILES_API",
  "INVALID_ADAPTER",
  "INVALID_CATALOG",
  "INVALID_CONFIG",
  "INVALID_DIRECTORY",
  "INVALID_DISCOVERY",
  "INVALID_MODEL_CONTEXT",
  "INVALID_MODEL_INFO",
  "INVALID_MODEL_MAX_TOKENS",
  "INVALID_MODEL_REASONING",
  "INVALID_PREPARED_CALL",
  "INVALID_REPLAY_STATE",
  "MODEL_SWITCH_COMPACTION_FAILED",
  "REGISTRATION_DISPOSED",
  "REQUEST_EXTENSION",
  "REQUEST_HEADERS",
  "UNKNOWN",
  "UNSTORABLE_PROVIDER_ID",
]);

export { TRANSIENT_SIGNAL, PERMANENT_SIGNAL };
