/**
 * Process-wide counters and runtime controls.
 *
 * Counters live on `globalThis` so a panel-driven config write (which reloads
 * the plugin) does not reset the numbers the operator is looking at. A process
 * restart is the only reset; the panel can also clear them explicitly.
 */
const STATS_KEY = Symbol.for("dsh-unlimited-retry/stats");

function createStats() {
  return {
    mountedAt: new Date().toISOString(),
    mounts: 0,
    /** Waits scheduled, whether or not they completed. */
    scheduled: 0,
    /** Waits that completed or were skipped and re-sent the request. */
    performed: 0,
    /** Waits skipped by the operator to retry immediately. */
    skipped: 0,
    /** Waits cancelled locally without a retry. */
    cancelled: 0,
    /** Failures left to the loop, for any reason. */
    declined: 0,
    lastRetryAt: null,
    lastCode: null,
    lastProvider: null,
    lastDelayMs: null,
    lastAttempt: 0,
    byCode: Object.create(null),
    byProvider: Object.create(null),
    declinesByReason: Object.create(null),
    terminalSeen: Object.create(null),
    delayBuckets: Object.create(null),
    providerPolicies: Object.create(null),
    recent: [],
    declines: [],
    /** Ephemeral controls; not persisted through a config write. */
    runtime: {
      paused: false,
      pausedAt: null,
      waitsSkipped: 0,
      waitsCancelled: 0,
    },
  };
}

/**
 * Fill fields a previous plugin version did not have.
 *
 * A config write reloads the plugin inside the same process, so an upgrade from
 * 4.x can find a stats object created by the old shape. Keeping the counters
 * while adding the new fields makes that reload a continuation rather than a
 * crash on `stats.providerPolicies[provider]`.
 * @param stats - the shared stats object.
 * @returns the same object, complete.
 */
/** Stable buckets for the delay histogram shown by the panel. */
export const DELAY_BUCKET_LABELS = Object.freeze([
  "0–1 s", "1–2 s", "2–4 s", "4–8 s", "8–16 s", "16–32 s", "32–60 s", "60 s+",
]);

/** Which histogram bucket one delay belongs to. */
export function delayBucket(delayMs) {
  if (!Number.isFinite(delayMs) || delayMs < 1000) return DELAY_BUCKET_LABELS[0];
  if (delayMs < 2000) return DELAY_BUCKET_LABELS[1];
  if (delayMs < 4000) return DELAY_BUCKET_LABELS[2];
  if (delayMs < 8000) return DELAY_BUCKET_LABELS[3];
  if (delayMs < 16000) return DELAY_BUCKET_LABELS[4];
  if (delayMs < 32000) return DELAY_BUCKET_LABELS[5];
  if (delayMs < 60000) return DELAY_BUCKET_LABELS[6];
  return DELAY_BUCKET_LABELS[7];
}

/** Count one scheduled delay in its bucket. */
export function bumpDelayBucket(stats, delayMs) {
  const bucket = delayBucket(delayMs);
  stats.delayBuckets[bucket] = (stats.delayBuckets[bucket] ?? 0) + 1;
}

function migrate(stats) {
  if (typeof stats.scheduled !== "number") stats.scheduled = Number(stats.totalRetries) || 0;
  if (typeof stats.performed !== "number") stats.performed = Number(stats.totalRetries) || 0;
  if (typeof stats.skipped !== "number") stats.skipped = 0;
  if (typeof stats.cancelled !== "number") stats.cancelled = 0;
  if (typeof stats.declined !== "number") stats.declined = 0;
  if (typeof stats.recovered !== "number") stats.recovered = 0;
  if (stats.providerPolicies === undefined) stats.providerPolicies = Object.create(null);
  if (stats.declinesByReason === undefined) stats.declinesByReason = Object.create(null);
  if (stats.delayBuckets === undefined) stats.delayBuckets = Object.create(null);
  if (!Array.isArray(stats.recent)) stats.recent = [];
  if (!Array.isArray(stats.declines)) stats.declines = [];
  if (stats.runtime === undefined) stats.runtime = { paused: false, pausedAt: null, waitsSkipped: 0, waitsCancelled: 0 };
  if (typeof stats.runtime.waitsSkipped !== "number") stats.runtime.waitsSkipped = 0;
  if (typeof stats.runtime.waitsCancelled !== "number") stats.runtime.waitsCancelled = 0;
  if (typeof stats.runtime.paused !== "boolean") stats.runtime.paused = false;
  return stats;
}

/**
 * The counters shared by every mount in this process.
 * @returns the shared stats object.
 */
export function sharedStats() {
  const existing = globalThis[STATS_KEY];
  if (existing !== undefined) return migrate(existing);
  const created = createStats();
  Object.defineProperty(globalThis, STATS_KEY, { value: created, enumerable: false, configurable: true });
  return created;
}

/**
 * Clear counters while keeping runtime control state and mount history.
 * @param stats - the shared stats object.
 */
export function resetStats(stats) {
  stats.scheduled = 0;
  stats.performed = 0;
  stats.skipped = 0;
  stats.cancelled = 0;
  stats.declined = 0;
  stats.recovered = 0;
  stats.lastRetryAt = null;
  stats.lastCode = null;
  stats.lastProvider = null;
  stats.lastDelayMs = null;
  stats.lastAttempt = 0;
  stats.byCode = Object.create(null);
  stats.byProvider = Object.create(null);
  stats.declinesByReason = Object.create(null);
  stats.terminalSeen = Object.create(null);
  stats.delayBuckets = Object.create(null);
  stats.recent = [];
  stats.declines = [];
}

export function bump(bucket, key) {
  bucket[key] = (bucket[key] ?? 0) + 1;
}

export function pairs(map) {
  return Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * Remember the provider's own policy so the panel can show the real ladder
 * (provider attempts first, then this plugin) instead of a hard-coded 1..5.
 * @param stats - the shared stats object.
 * @param provider - provider route name.
 * @param retryPolicy - the resolved policy from `agent/request-error`, if any.
 */
export function rememberProviderPolicy(stats, provider, retryPolicy) {
  if (typeof provider !== "string" || provider.length === 0) return;
  if (retryPolicy === null || typeof retryPolicy !== "object") return;
  const previous = stats.providerPolicies[provider];
  stats.providerPolicies[provider] = {
    provider,
    mode: retryPolicy.mode === "always" ? "always" : "normal",
    maxRetries: Number.isFinite(retryPolicy.maxRetries) ? retryPolicy.maxRetries : null,
    retryableCodes: Array.isArray(retryPolicy.retryableCodes) ? [...retryPolicy.retryableCodes] : [],
    initialDelayMs: Number.isFinite(retryPolicy.initialDelayMs) ? retryPolicy.initialDelayMs : null,
    maxDelayMs: Number.isFinite(retryPolicy.maxDelayMs) ? retryPolicy.maxDelayMs : null,
    jitterRatio: Number.isFinite(retryPolicy.jitterRatio) ? retryPolicy.jitterRatio : null,
    seenAt: new Date().toISOString(),
    observations: (previous?.observations ?? 0) + 1,
  };
}

/**
 * Keep the newest-first ring bounded.
 * @param list - the ring array.
 * @param limit - maximum entries.
 */
export function trim(list, limit) {
  if (list.length > limit) list.length = limit;
}
