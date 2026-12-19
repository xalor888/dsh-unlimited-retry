/**
 * Constants shared by the host half of dsh-unlimited-retry.
 *
 * The failure-code vocabulary mirrors DSH 0.3.0's `@deepseek-ai/dsh-llm` error
 * table. Keeping it in one place makes a host upgrade a one-file diff instead
 * of a hunt through the retry path.
 */
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

/** Cordis function-plugin name; also the Loader row id used by the patch. */
export const name = "unlimited-retry";

/** Read from package.json so the panel can never advertise a stale version. */
export const PLUGIN_VERSION = manifest.version;

export const STATS_PATH = "/unlimited-retry/stats";
export const CONFIG_PATH = "/unlimited-retry/config";
export const RESET_PATH = "/unlimited-retry/reset";
export const CONTROL_PATH = "/unlimited-retry/control";
export const SIMULATE_PATH = "/unlimited-retry/simulate";
export const DIAGNOSTICS_PATH = "/unlimited-retry/diagnostics";

/** Distinct policyKey namespace: never collides with a provider budget. */
export const POLICY_KEY = "unlimited-retry";

/** Bounded request bodies: these endpoints carry scalars and short code lists. */
export const MAX_BODY_BYTES = 16 * 1024;

/** Newest-first ring size for the panel's activity tables. */
export const RECENT_LIMIT = 60;

/** Named ladder rows the panel renders; later attempts clamp at maxDelayMs. */
export const LADDER_ROWS = 8;

/**
 * Codes that are terminal no matter how the plugin is configured.
 *
 * A cancellation is not a fault: `dsh-llm` reports `ABORTED` whenever the
 * request signal is aborted, so retrying it would resurrect work the user just
 * stopped. The guard runs before configured exclusions, and clearing that list
 * cannot re-enable it.
 */
export const ALWAYS_TERMINAL_CODES = Object.freeze(["ABORTED"]);

/** Fast membership test for {@link ALWAYS_TERMINAL_CODES}. */
export const ALWAYS_TERMINAL = new Set(ALWAYS_TERMINAL_CODES);

/**
 * The failure codes DSH 0.3.0's own default retry policy retries.
 *
 * Copied from `@deepseek-ai/dsh-llm`'s `DEFAULT_RETRYABLE_CODES`
 * (`packages/llm/llm/src/retry-policy.ts`). This list is the Harness's explicit
 * judgement about which failures are worth re-sending; the plugin defaults to
 * exactly that set, then broadens it only when the failure text carries
 * evidence that a retry can clear.
 */
export const HARNESS_RETRYABLE_CODES = Object.freeze([
  "EMPTY_RESPONSE",
  "INVALID_TOOL_ARGUMENTS",
  "RATE_LIMIT",
  "SERVER",
  "TIMEOUT",
  "TRANSPORT",
]);

/** Default allow-list; see {@link HARNESS_RETRYABLE_CODES}. */
export const DEFAULT_RETRY_CODES = HARNESS_RETRYABLE_CODES;

/**
 * Codes that are transient even though they are not in the default set.
 *
 * `STREAM_CLOSED` and `MALFORMED_RESPONSE` are offered by the Harness as retry
 * choices but are not retried by its default normal policy. A closed stream or
 * a protocol violation is exactly the class of upstream glitch this plugin is
 * meant to survive, so code-level evidence is enough here.
 */
export const TRANSIENT_CODE = new Set(["STREAM_CLOSED", "MALFORMED_RESPONSE"]);

/**
 * Every failure code the built-in providers and the LLM runtime raise in DSH
 * 0.3.0, plus common HTTP status spellings.
 *
 * These come from `packages/llm/llm/src/error.ts`; the panel offers them as
 * suggestions instead of asking an operator to spell a constant from memory.
 * Providers still surface their own codes, so the input stays free text.
 */
export const KNOWN_FAILURE_CODES = Object.freeze([
  "ABORTED",
  "ACCOUNT_QUOTA",
  "ACCOUNT_SIGN_IN_REQUIRED",
  "ACCOUNT_TOKEN_INVALID",
  "AUTH",
  "CLIENT_UPGRADE_REQUIRED",
  "CONTENT_REFUSED",
  "CONTEXT_WINDOW_EXCEEDED",
  "CONTEXT_OVERFLOW",
  "CONTEXT_LENGTH",
  "DISCOVERY_FAILED",
  "DISCOVERY_UNSUPPORTED",
  "DUPLICATE_ADAPTER",
  "DUPLICATE_DIRECTORY",
  "DUPLICATE_DISCOVERY",
  "EMPTY_RESPONSE",
  "FILES_API",
  "HTTP_429",
  "HTTP_500",
  "HTTP_502",
  "HTTP_503",
  "HTTP_504",
  "IMAGE_OFFLOAD_REQUIRED",
  "INVALID_ADAPTER",
  "INVALID_CATALOG",
  "INVALID_CONFIG",
  "INVALID_CREDENTIAL",
  "INVALID_DIRECTORY",
  "INVALID_DISCOVERY",
  "INVALID_MODEL_CONTEXT",
  "INVALID_MODEL_INFO",
  "INVALID_MODEL_MAX_TOKENS",
  "INVALID_MODEL_REASONING",
  "INVALID_PREPARED_CALL",
  "INVALID_REPLAY_STATE",
  "INVALID_REQUEST",
  "INVALID_RESPONSE",
  "INVALID_TOOL_ARGUMENTS",
  "MALFORMED_RESPONSE",
  "MISSING_CREDENTIAL",
  "MODEL_SWITCH_COMPACTION_FAILED",
  "MODEL_UNSUPPORTED",
  "NO_ADAPTER",
  "NO_CREDENTIAL_STORE",
  "NO_DISCOVERY",
  "PI_AI_ERROR",
  "QUOTA",
  "RATE_LIMIT",
  "REGISTRATION_DISPOSED",
  "REQUEST_EXTENSION",
  "REQUEST_HEADERS",
  "SERVER",
  "STREAM_CLOSED",
  "TIMEOUT",
  "TRANSPORT",
  "UNKNOWN",
  "UNKNOWN_MODEL",
  "UNSTORABLE_PROVIDER_ID",
  "UNSUPPORTED_CONTENT",
  "UNSUPPORTED_OPTION",
  "UNSUPPORTED_REASONING_EFFORT",
]);

/**
 * Codes where a retry re-sends a request that fails identically, so an
 * unbounded budget is pure spend. This is the recommended one-click preset for
 * `excludeCodes`, not a default: an operator can opt into a narrower or wider
 * set.
 *
 * `IMAGE_OFFLOAD_REQUIRED` is deliberately absent: `dsh-compaction-image-offload`
 * recovers it by shrinking the request and registers ahead of this plugin. If it
 * declines, retrying is the correct next move because the retry path re-prepares
 * the request.
 */
export const RECOMMENDED_EXCLUDE = Object.freeze([
  "AUTH",
  "BILLING",
  "ACCOUNT_SIGN_IN_REQUIRED",
  "ACCOUNT_TOKEN_INVALID",
  "CLIENT_UPGRADE_REQUIRED",
  "CONTENT_REFUSED",
  "CONTEXT_WINDOW_EXCEEDED",
  "CONTEXT_OVERFLOW",
  "CONTEXT_LENGTH",
  "DISCOVERY_FAILED",
  "DISCOVERY_UNSUPPORTED",
  "INVALID_CREDENTIAL",
  "INVALID_REQUEST",
  "INVALID_RESPONSE",
  "MISSING_CREDENTIAL",
  "MODEL_NOT_FOUND",
  "MODEL_UNSUPPORTED",
  "NO_ADAPTER",
  "NO_CREDENTIAL_STORE",
  "NO_DISCOVERY",
  "QUOTA",
  "ACCOUNT_QUOTA",
  "UNKNOWN_MODEL",
  "UNSUPPORTED_CONTENT",
  "UNSUPPORTED_OPTION",
  "UNSUPPORTED_REASONING_EFFORT",
]);

export const DEFAULTS = Object.freeze({
  autoRetry: true,
  /** `null` means no attempt limit. A positive integer caps this plugin only. */
  maxAttempts: null,
  initialDelayMs: 1000,
  maxDelayMs: 60000,
  jitterRatio: 0.2,
  /** Retry even when the serving adapter published no retryPolicy at all. */
  retryWithoutProviderPolicy: true,
  /** Read the failure text for transient/permanent evidence, not just the code. */
  classifyTransientFailures: true,
  /** Codes this layer will retry; everything else is left to the loop. */
  retryCodes: DEFAULT_RETRY_CODES,
  /** Retry any code that is not always-terminal and not excluded. */
  retryAllCodes: false,
  /** Hard ceiling on retries inside one turn, whatever the codes say. */
  maxRetriesPerTurn: 40,
  /** Wall-clock wait budget inside one turn; null means no time ceiling. */
  maxRetryTimePerTurnMs: null,
  /** Codes that stay terminal even when they are in `retryCodes`. */
  excludeCodes: Object.freeze([]),
  /** Append `llm/retry` + `llm/retry-started` so the chat surface shows the chain. */
  recordSessionEvents: true,
  log: true,
  /** Optional absolute path: one-line JSON mount probe, for diagnostics only. */
  markerFile: null,
});

/** Keys this version accepts in a `config` block. */
export const KNOWN_KEYS = Object.freeze([
  "autoRetry",
  "maxAttempts",
  "initialDelayMs",
  "maxDelayMs",
  "jitterRatio",
  "retryWithoutProviderPolicy",
  "classifyTransientFailures",
  "retryCodes",
  "retryAllCodes",
  "maxRetriesPerTurn",
  "maxRetryTimePerTurnMs",
  "excludeCodes",
  "recordSessionEvents",
  "log",
  "markerFile",
]);

/** Keys retired before 4.0.0, accepted and reported so a stale patch still mounts. */
export const RETIRED_KEYS = Object.freeze({
  terminalCodes: "terminalCodes was renamed to excludeCodes in 2.0.0",
});

/** Why a failure was left to the loop. The panel maps every value to copy. */
export const DECLINE_REASONS = Object.freeze([
  "disabled",
  "paused",
  "cancelled",
  "excluded",
  "permanent",
  "unknown-code",
  "unprovable-chain",
  "unreadable-chain",
  "attempt-limit",
  "turn-limit",
  "time-limit",
  "no-provider-policy",
  "aborted",
]);

/** Control actions accepted by {@link CONTROL_PATH}. */
export const CONTROL_ACTIONS = Object.freeze(["pause", "resume", "retry-now", "cancel-waits"]);
