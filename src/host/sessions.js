/**
 * Per-session retry activity.
 *
 * The global counters answer "is this plugin healthy?"; the session map answers
 * "what is happening in *this* conversation?". The Web panel's session strip and
 * session-panel section read this view, so it stays bounded: at most
 * {@link SESSION_LIMIT} sessions and a small ring per session, evicted least
 * recently used first.
 */
const SESSIONS_KEY = Symbol.for("dsh-unlimited-retry/sessions");

/** Sessions retained in one process. */
export const SESSION_LIMIT = 240;
/** Retry rows retained per session. */
export const SESSION_RECENT_LIMIT = 24;
/** Declines retained per session. */
export const SESSION_DECLINE_LIMIT = 12;

const EMPTY_CHAIN = Object.freeze({
  attempt: 0,
  retryId: null,
  turn: null,
  step: null,
  provider: null,
  turnAttempts: 0,
  turnWaitedMs: 0,
});

function createEntry(id) {
  return {
    id,
    createdAt: new Date().toISOString(),
    lastAt: null,
    scheduled: 0,
    performed: 0,
    skipped: 0,
    cancelled: 0,
    declined: 0,
    recovered: 0,
    lastCode: null,
    lastProvider: null,
    lastDelayMs: null,
    lastAttempt: 0,
    chain: { ...EMPTY_CHAIN },
    recent: [],
    declines: [],
  };
}

/**
 * The per-session store shared by every mount in this process.
 * @returns `{ map: Map<string, Entry> }`.
 */
export function sharedSessions() {
  const existing = globalThis[SESSIONS_KEY];
  if (existing !== undefined && existing.map instanceof Map) return existing;
  const created = { map: new Map() };
  Object.defineProperty(globalThis, SESSIONS_KEY, { value: created, enumerable: false, configurable: true });
  return created;
}

/** Move one entry to the MRU end, creating it when needed. */
function touch(store, id) {
  if (typeof id !== "string" || id.length === 0) return undefined;
  let entry = store.map.get(id);
  if (entry === undefined) {
    entry = createEntry(id);
    store.map.set(id, entry);
  } else {
    store.map.delete(id);
    store.map.set(id, entry);
  }
  while (store.map.size > SESSION_LIMIT) {
    const oldest = store.map.keys().next().value;
    if (oldest === undefined) break;
    store.map.delete(oldest);
  }
  return entry;
}

/** The empty view for a session this process has never retried. */
export function blankSession(id) {
  return createEntry(id);
}

/**
 * Record one scheduled attempt.
 * @param store - the shared session store.
 * @param id - session id.
 * @param event - the row shown in the activity table.
 * @param chain - the chain state after the attempt.
 */
export function recordScheduled(store, id, event, chain) {
  const entry = touch(store, id);
  if (entry === undefined) return;
  entry.scheduled += 1;
  entry.lastAt = event.at;
  entry.lastCode = event.code;
  entry.lastProvider = event.provider;
  entry.lastDelayMs = event.delayMs;
  entry.lastAttempt = event.attempt;
  entry.chain = {
    ...chain,
    attempt: event.attempt,
    ...(typeof event.retryId === "string" ? { retryId: event.retryId } : {}),
  };
  entry.recent.unshift({ ...event });
  if (entry.recent.length > SESSION_RECENT_LIMIT) entry.recent.length = SESSION_RECENT_LIMIT;
}

/**
 * Record how one scheduled wait ended.
 * @param store - the shared session store.
 * @param id - session id.
 * @param waitId - the wait row id.
 * @param outcome - `completed`, `skipped`, `cancelled`, or `aborted`.
 */
export function recordOutcome(store, id, waitId, outcome) {
  const entry = store.map.get(id);
  if (entry === undefined) return;
  const row = entry.recent.find((candidate) => candidate.id === waitId);
  if (row !== undefined) row.outcome = outcome;
  if (outcome === "completed") entry.performed += 1;
  else if (outcome === "skipped") {
    entry.performed += 1;
    entry.skipped += 1;
  } else entry.cancelled += 1;
  entry.lastAt = new Date().toISOString();
}

/**
 * Record one decline.
 * @param store - the shared session store.
 * @param id - session id.
 * @param row - the decline row.
 */
export function recordDecline(store, id, row) {
  const entry = touch(store, id);
  if (entry === undefined) return;
  entry.declined += 1;
  entry.lastAt = row.at;
  entry.lastCode = row.code;
  entry.lastProvider = row.provider;
  entry.declines.unshift({ ...row });
  if (entry.declines.length > SESSION_DECLINE_LIMIT) entry.declines.length = SESSION_DECLINE_LIMIT;
}

/**
 * Record a successful assistant message that closed a retried turn/step.
 * @param store - the shared session store.
 * @param id - session id.
 * @param turn - the turn the message belongs to.
 * @param step - the step the message belongs to.
 * @returns true when this chain had an attempt and was counted.
 */
export function recordRecovered(store, id, turn, step) {
  const entry = store.map.get(id);
  if (entry === undefined) return false;
  const chain = entry.chain;
  if (!(chain.attempt > 0) || chain.turn !== turn || chain.step !== step) return false;
  entry.recovered += 1;
  entry.lastAt = new Date().toISOString();
  const row = entry.recent.find((candidate) => candidate.turn === turn
    && candidate.step === step
    && (candidate.outcome === "waiting" || candidate.outcome === "retried" || candidate.outcome === "completed"));
  if (row !== undefined) row.outcome = "recovered";
  entry.chain = { ...chain, attempt: 0, retryId: null, step: null, provider: null };
  return true;
}

/**
 * Fold one session boundary into the session's chain view.
 * @param store - the shared session store.
 * @param id - session id.
 * @param type - the Session event type.
 */
export function recordBoundary(store, id, type) {
  const entry = store.map.get(id);
  if (entry === undefined) return;
  if (type === "turn/start" || type === "turn/end") {
    entry.chain = { ...EMPTY_CHAIN };
    return;
  }
  if (type === "step/start" || type === "assistant/message") {
    entry.chain = { ...entry.chain, attempt: 0, retryId: null, step: null, provider: null };
  }
}

/** Clear all per-session activity (the global reset action). */
export function resetSessions(store) {
  store.map.clear();
}

function budgetOf(cfg, chain) {
  return {
    maxAttempts: cfg.maxAttempts,
    maxRetriesPerTurn: cfg.maxRetriesPerTurn,
    maxRetryTimePerTurnMs: cfg.maxRetryTimePerTurnMs,
    remainingAttempts: cfg.maxAttempts === null
      ? null
      : Math.max(0, cfg.maxAttempts - (chain.attempt ?? 0)),
    remainingTurnRetries: cfg.maxRetriesPerTurn === null
      ? null
      : Math.max(0, cfg.maxRetriesPerTurn - (chain.turnAttempts ?? 0)),
    remainingTurnWaitMs: cfg.maxRetryTimePerTurnMs === null
      ? null
      : Math.max(0, cfg.maxRetryTimePerTurnMs - (chain.turnWaitedMs ?? 0)),
  };
}

/**
 * One session's view, including waits currently in flight.
 * @param store - the shared session store.
 * @param id - session id.
 * @param cfg - normalized settings.
 * @param waits - current wait rows (`snapshot.waits`).
 * @param now - current epoch milliseconds.
 * @returns the session summary.
 */
export function summaryOf(store, id, cfg, waits, now = Date.now()) {
  const known = typeof id === "string" ? store.map.get(id) : undefined;
  const entry = known ?? blankSession(typeof id === "string" ? id : "");
  const active = Array.isArray(waits)
    ? waits.filter((wait) => wait.sessionId === id)
    : [];
  return {
    id: entry.id,
    known: known !== undefined,
    activeWaits: active.length,
    waits: active.map((wait) => ({
      ...wait,
      remainingMs: typeof wait.remainingMs === "number"
        ? Math.max(0, wait.remainingMs)
        : Math.max(0, Date.parse(wait.startedAt) + wait.delayMs - now),
    })),
    createdAt: entry.createdAt,
    lastAt: entry.lastAt,
    scheduled: entry.scheduled,
    performed: entry.performed,
    skipped: entry.skipped,
    cancelled: entry.cancelled,
    declined: entry.declined,
    recovered: entry.recovered,
    lastCode: entry.lastCode,
    lastProvider: entry.lastProvider,
    lastDelayMs: entry.lastDelayMs,
    lastAttempt: entry.lastAttempt,
    chain: entry.chain,
    budget: budgetOf(cfg, entry.chain),
    recent: entry.recent.slice(0, SESSION_RECENT_LIMIT),
    declines: entry.declines.slice(0, SESSION_DECLINE_LIMIT),
  };
}

/**
 * Bounded list of sessions with activity, newest first.
 * @param store - the shared session store.
 * @param cfg - normalized settings.
 * @param waits - current wait rows.
 * @param limit - maximum entries.
 * @returns summaries, one per session.
 */
export function listOf(store, cfg, waits, limit = 30, now = Date.now()) {
  const ids = [...store.map.keys()].reverse();
  const out = [];
  for (const id of ids) {
    if (out.length >= limit) break;
    const summary = summaryOf(store, id, cfg, waits, now);
    if (summary.scheduled === 0 && summary.declined === 0 && summary.activeWaits === 0) continue;
    // The overview polls this list; rows stay light and a session panel fetches
    // its full detail with `?sessionId=`.
    out.push({
      id: summary.id,
      known: summary.known,
      activeWaits: summary.activeWaits,
      createdAt: summary.createdAt,
      lastAt: summary.lastAt,
      scheduled: summary.scheduled,
      performed: summary.performed,
      skipped: summary.skipped,
      cancelled: summary.cancelled,
      declined: summary.declined,
      recovered: summary.recovered,
      lastCode: summary.lastCode,
      lastProvider: summary.lastProvider,
      lastDelayMs: summary.lastDelayMs,
      lastAttempt: summary.lastAttempt,
      chain: summary.chain,
      budget: summary.budget,
    });
  }
  return out;
}
