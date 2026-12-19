/**
 * Configuration schema, normalization, and patch validation.
 *
 * The Loader row's `config` is the only source of truth. Normalization is
 * deliberately forgiving — a malformed field falls back to its default instead
 * of preventing the plugin from mounting — while the panel's write path is
 * strict, so a typo is rejected with a message instead of silently persisted.
 */
import { isAbsolute } from "node:path";
import {
  DEFAULTS,
  DEFAULT_RETRY_CODES,
  KNOWN_KEYS,
  RECOMMENDED_EXCLUDE,
  RETIRED_KEYS,
} from "./constants.js";

/**
 * Resolve one package from the profile first, then from the plain specifier.
 *
 * A `link:`-installed bundle resolves modules from its real workspace path,
 * which has a different ancestor chain than the profile, so the bare specifier
 * can fail for a package the Harness definitely ships. Anchoring on
 * `DSH_PROFILE_DIR` makes both installation shapes work.
 * @param specifier - the package to resolve.
 * @returns the imported namespace, or undefined when it cannot be resolved.
 */
export async function importFromProfile(specifier) {
  try {
    return await import(specifier);
  } catch {
    /* fall through to the Host's copies */
  }
  const anchors = [
    process.env.DSH_INSTALL_DIR,
    process.env.DSH_PROFILE_DIR,
    process.env.DSH_HOME === undefined ? undefined : `${process.env.DSH_HOME}/profiles/${process.env.DSH_PROFILE ?? "web"}`,
  ].filter((anchor) => typeof anchor === "string" && anchor.length > 0);
  for (const anchor of anchors) {
    try {
      const { createRequire } = await import("node:module");
      const { join } = await import("node:path");
      const resolved = createRequire(join(anchor, "noop.js")).resolve(specifier);
      return await import(`file://${resolved.split("\\").join("/").replace(/^([^/])/, "/$1")}`);
    } catch {
      /* try the next anchor */
    }
  }
  return undefined;
}

/**
 * Build the panel-editable schema.
 *
 * `@deepseek-ai/schemastery` always ships with the Harness, but whether a bare
 * specifier resolves depends on where this bundle actually lives. Both shapes
 * are supported, and neither is required — without the module the plugin still
 * mounts with its own `normalize()` clamps and simply has no advertised schema.
 * @returns the Config constructor, or undefined when the module is unavailable.
 */
async function loadConfigSchema() {
  const module = await importFromProfile("@deepseek-ai/schemastery");
  const schemastery = typeof module?.default?.object === "function" ? module.default : undefined;
  if (schemastery === undefined) return undefined;
  const ms = (value) => schemastery.number().min(value);
  const nullableString = schemastery.union([schemastery.string(), schemastery.const(null)]);
  const nullableCount = schemastery.union([ms(1), schemastery.const(null)]);
  return schemastery.object({
    autoRetry: schemastery.boolean().default(true).description("Retry a model request that no earlier recovery layer handled."),
    maxAttempts: nullableCount.description("Cap the retries this plugin performs per step. Empty or null means no limit."),
    initialDelayMs: ms(1).default(1000).description("First backoff delay in milliseconds."),
    maxDelayMs: ms(1).default(60000).description("Ceiling for any single backoff delay, in milliseconds."),
    jitterRatio: schemastery.number().min(0).max(1).default(0.2).description("Randomization applied to each delay, as a fraction of the nominal value."),
    retryWithoutProviderPolicy: schemastery.boolean().default(true).description("Retry even when the serving adapter published no retryPolicy."),
    classifyTransientFailures: schemastery.boolean().default(true).description("Judge an unfamiliar code by what its message says instead of declining it outright."),
    retryCodes: schemastery.array(schemastery.string()).default([...DEFAULT_RETRY_CODES]).description("Failure codes this plugin retries. An empty list means only message evidence can retry a failure."),
    retryAllCodes: schemastery.boolean().default(false).description("Retry every code that is not always-terminal and not excluded."),
    maxRetriesPerTurn: nullableCount.default(DEFAULTS.maxRetriesPerTurn).description("Hard ceiling on retries inside one turn. Empty or null means no turn ceiling."),
    maxRetryTimePerTurnMs: nullableCount.default(null).description("Wall-clock wait budget inside one turn. Empty or null means no time ceiling."),
    excludeCodes: schemastery.array(schemastery.string()).default([]).description("Failure codes that stay terminal even when listed in retryCodes."),
    recordSessionEvents: schemastery.boolean().default(true).description("Append llm/retry and llm/retry-started session events."),
    log: schemastery.boolean().default(true).description("Write retry decisions to the Harness log."),
    markerFile: nullableString.description("Optional absolute path for a one-line JSON mount probe."),
  });
}

/** The schema export is optional; absence only removes the advertised form. */
export const Config = await loadConfigSchema();

function finite(value, fallback) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nonEmptyString(value) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Canonical form of a failure code, used for every membership test.
 * @param value - the raw `failure.code`.
 * @returns the canonical uppercase, trimmed code, or undefined when absent.
 */
function canonicalCode(value) {
  const raw = nonEmptyString(value);
  return raw === undefined ? undefined : raw.trim().toUpperCase();
}

/** Build the canonical set from configured codes. */
function canonicalCodeSet(codes) {
  const set = new Set();
  for (const code of codes) {
    const canonical = canonicalCode(code);
    if (canonical !== undefined && canonical.length > 0) set.add(canonical);
  }
  return set;
}

/**
 * Clamp raw config into the values the retry path uses.
 * @param raw - the Loader row's `config`, possibly incomplete or stale.
 * @returns normalized settings plus ignored-key warnings.
 */
export function normalize(raw) {
  const source = raw !== null && typeof raw === "object" ? raw : {};
  const warnings = [];
  const requestedInitial = Math.max(1, Math.round(finite(source.initialDelayMs, DEFAULTS.initialDelayMs)));
  const maxDelayMs = Math.max(1, Math.round(finite(source.maxDelayMs, DEFAULTS.maxDelayMs)));
  // `maxDelayMs` is a CEILING, so it wins a conflict. Raising it to fit an
  // oversized `initialDelayMs` would silently override the one setting an
  // operator uses to bound the whole plugin.
  const initialDelayMs = Math.min(requestedInitial, maxDelayMs);
  const jitterRatio = Math.min(1, Math.max(0, finite(source.jitterRatio, DEFAULTS.jitterRatio)));

  const rawAttempts = source.maxAttempts;
  const parsedAttempts = rawAttempts === null || rawAttempts === undefined
    ? null
    : Math.trunc(finite(rawAttempts, 0));
  const maxAttempts = parsedAttempts === null || parsedAttempts < 1 ? null : parsedAttempts;

  const rawTurnLimit = source.maxRetriesPerTurn;
  const parsedTurnLimit = rawTurnLimit === null || rawTurnLimit === undefined
    ? DEFAULTS.maxRetriesPerTurn
    : Math.trunc(finite(rawTurnLimit, 0));
  const maxRetriesPerTurn = parsedTurnLimit < 1 ? null : parsedTurnLimit;

  const rawTimeLimit = source.maxRetryTimePerTurnMs;
  const parsedTimeLimit = rawTimeLimit === null || rawTimeLimit === undefined
    ? null
    : Math.trunc(finite(rawTimeLimit, 0));
  const maxRetryTimePerTurnMs = parsedTimeLimit === null || parsedTimeLimit < 1 ? null : parsedTimeLimit;

  // An absent list takes the Harness default; an explicitly empty list means
  // "no code-only retries". Treating `[]` as absent made the panel's most
  // restrictive setting unreachable.
  const hasRetryCodes = Array.isArray(source.retryCodes);
  const retryCodes = hasRetryCodes
    ? canonicalCodeSet(source.retryCodes)
    : canonicalCodeSet(DEFAULT_RETRY_CODES);

  const legacyExcludes = Array.isArray(source.terminalCodes) ? source.terminalCodes : [];
  const excludeCodes = canonicalCodeSet([
    ...legacyExcludes,
    ...(Array.isArray(source.excludeCodes) ? source.excludeCodes : []),
  ]);

  const retired = Object.keys(RETIRED_KEYS).filter((key) => Object.hasOwn(source, key));

  let markerFile = nonEmptyString(source.markerFile) ?? null;
  if (markerFile !== null && !isAbsolute(markerFile)) {
    warnings.push("markerFile must be an absolute path; the relative value was ignored");
    markerFile = null;
  }

  return {
    autoRetry: source.autoRetry !== false,
    maxAttempts,
    initialDelayMs,
    maxDelayMs,
    jitterRatio,
    retryWithoutProviderPolicy: source.retryWithoutProviderPolicy !== false,
    classifyTransientFailures: source.classifyTransientFailures !== false,
    retryAllCodes: source.retryAllCodes === true,
    retryCodes,
    retryCodesConfigured: hasRetryCodes,
    maxRetriesPerTurn,
    maxRetryTimePerTurnMs,
    excludeCodes,
    recordSessionEvents: source.recordSessionEvents !== false,
    log: source.log !== false,
    markerFile,
    retired,
    warnings,
  };
}

/**
 * Serialize the subset of settings that a config write persists.
 * @param cfg - a normalized config.
 * @returns plain JSON config fields, without the derived set.
 */
export function configPayload(cfg) {
  return {
    autoRetry: cfg.autoRetry,
    maxAttempts: cfg.maxAttempts,
    initialDelayMs: cfg.initialDelayMs,
    maxDelayMs: cfg.maxDelayMs,
    jitterRatio: cfg.jitterRatio,
    retryWithoutProviderPolicy: cfg.retryWithoutProviderPolicy,
    classifyTransientFailures: cfg.classifyTransientFailures,
    retryCodes: [...cfg.retryCodes],
    retryAllCodes: cfg.retryAllCodes,
    maxRetriesPerTurn: cfg.maxRetriesPerTurn,
    maxRetryTimePerTurnMs: cfg.maxRetryTimePerTurnMs,
    excludeCodes: [...cfg.excludeCodes],
    recordSessionEvents: cfg.recordSessionEvents,
    log: cfg.log,
    markerFile: cfg.markerFile,
  };
}

/**
 * Validate one string-array of failure codes.
 * @param value - the raw request value.
 * @param field - field name used in the error message.
 * @returns `{ ok: true, value }` or an error outcome.
 */
function validateCodes(value, field) {
  if (!Array.isArray(value)) {
    return { ok: false, status: 400, code: "invalid-value", message: `${field} must be an array of strings` };
  }
  const codes = [];
  for (const code of value) {
    if (typeof code !== "string") {
      return { ok: false, status: 400, code: "invalid-value", message: `${field} must contain only strings` };
    }
    const trimmed = code.trim();
    if (trimmed.length === 0 || trimmed.length > 120) {
      return { ok: false, status: 400, code: "invalid-value", message: `each code in ${field} must be 1..120 characters` };
    }
    if (!codes.includes(trimmed)) codes.push(trimmed);
  }
  return { ok: true, value: codes };
}

/**
 * Validate one config patch coming from the panel.
 * @param patch - the parsed request body.
 * @returns either `{ ok: true, value }` or an error outcome.
 */
export function validateConfigPatch(patch) {
  const value = {};
  for (const key of Object.keys(patch)) {
    if (key === "resetToRecommendedExcludes") continue;
    if (!KNOWN_KEYS.includes(key)) {
      return { ok: false, status: 400, code: "unknown-key", message: `unknown config key: ${key}` };
    }
  }
  for (const key of [
    "autoRetry", "retryWithoutProviderPolicy", "classifyTransientFailures",
    "retryAllCodes", "recordSessionEvents", "log",
  ]) {
    if (Object.hasOwn(patch, key)) {
      if (typeof patch[key] !== "boolean") return { ok: false, status: 400, code: "invalid-value", message: `${key} must be a boolean` };
      value[key] = patch[key];
    }
  }
  for (const key of ["initialDelayMs", "maxDelayMs"]) {
    if (Object.hasOwn(patch, key)) {
      const parsed = Number(patch[key]);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 86_400_000) {
        return { ok: false, status: 400, code: "invalid-value", message: `${key} must be a number of milliseconds between 1 and 86400000` };
      }
      value[key] = Math.round(parsed);
    }
  }
  if (Object.hasOwn(patch, "jitterRatio")) {
    const parsed = Number(patch.jitterRatio);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      return { ok: false, status: 400, code: "invalid-value", message: "jitterRatio must be between 0 and 1" };
    }
    value.jitterRatio = parsed;
  }
  for (const key of ["maxAttempts", "maxRetriesPerTurn", "maxRetryTimePerTurnMs"]) {
    if (!Object.hasOwn(patch, key)) continue;
    if (patch[key] === null || patch[key] === 0) {
      value[key] = null;
      continue;
    }
    const parsed = Number(patch[key]);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 86_400_000) {
      return { ok: false, status: 400, code: "invalid-value", message: `${key} must be null or an integer between 1 and 86400000` };
    }
    value[key] = Math.trunc(parsed);
  }
  if (Object.hasOwn(patch, "retryCodes")) {
    const codes = validateCodes(patch.retryCodes, "retryCodes");
    if (!codes.ok) return codes;
    value.retryCodes = codes.value;
  }
  if (patch.resetToRecommendedExcludes === true) {
    value.excludeCodes = [...RECOMMENDED_EXCLUDE];
  } else if (Object.hasOwn(patch, "excludeCodes")) {
    const codes = validateCodes(patch.excludeCodes, "excludeCodes");
    if (!codes.ok) return codes;
    value.excludeCodes = codes.value;
  }
  if (Object.hasOwn(patch, "markerFile")) {
    if (patch.markerFile === null || patch.markerFile === "") value.markerFile = null;
    else if (typeof patch.markerFile !== "string" || patch.markerFile.length > 4096 || !isAbsolute(patch.markerFile)) {
      return { ok: false, status: 400, code: "invalid-value", message: "markerFile must be null or an absolute path" };
    } else value.markerFile = patch.markerFile;
  }
  if (value.initialDelayMs !== undefined && value.maxDelayMs !== undefined && value.maxDelayMs < value.initialDelayMs) {
    return { ok: false, status: 400, code: "invalid-value", message: "maxDelayMs must be greater than or equal to initialDelayMs" };
  }
  if (Object.keys(value).length === 0) {
    return { ok: false, status: 400, code: "bad-request", message: "no recognized config field in the request body" };
  }
  return { ok: true, value };
}
