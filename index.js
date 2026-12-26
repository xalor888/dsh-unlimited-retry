/**
 * dsh-unlimited-retry — host half.
 *
 * Why this exists
 * ---------------
 * `@deepseek-ai/dsh-llm-retry` is only the *executor* of model-request retries:
 * the budget lives on each provider adapter's `retryPolicy`. Its default
 * `mode: "normal"` stops after `maxRetries` (5 in the shipped composition) and
 * then delegates, so the step fails, the turn closes with an error, and a long
 * unattended run dies on a transient network blip. `mode: "always"` exists and
 * has its own delay ceiling, but it is per provider: it retries every failure of
 * that route, cannot judge an unfamiliar code across providers, and holds no
 * turn-wide budget.
 *
 * This plugin registers the INNERMOST listener on `agent/request-error`. That
 * event is a waterfall and Cordis runs listeners outermost-first, so the
 * last-registered listener is the deepest one: every other recovery (the
 * provider policy executor, context-overflow compaction, image offload, any
 * other retry plugin) gets the first word, and only a failure that nobody
 * recovered reaches this plugin. With the stock 5-retry provider policy the
 * effective ladder is:
 *
 *   attempts 1..5  -> provider retryPolicy (unchanged)
 *   attempt  6..∞  -> this plugin, bounded exponential backoff with a ceiling
 *
 * Configuration, classification, the decision engine, timing, and stats live in
 * `src/host/`; this file owns the Cordis lifecycle: the projection that proves a
 * retry chain, the listener, the optional Web routes, and teardown.
 *
 * Durable-event ordering
 * ----------------------
 * Each scheduled retry appends `llm/retry` BEFORE its cancellable wait and
 * `llm/retry-started` after it, matching `dsh-llm-retry`. The log therefore
 * always shows a wait that actually happened, and a retry abandoned by an abort
 * leaves a `llm/retry` record with no matching `llm/retry-started`.
 *
 * The chain belongs to one `(turn, step, provider)`: every new chain mints a
 * fresh `retryId` and starts at attempt 1, and only the chain that owns the
 * coordinates may continue it. No event is written unless the registered session
 * projection proves the chain: a guessed attempt number can make the stored
 * Session permanently unreadable.
 */
import { join } from "node:path";
import {
  ALWAYS_TERMINAL_CODES,
  CONFIG_PATH,
  CONTROL_ACTIONS,
  CONTROL_PATH,
  DECLINE_REASONS,
  DEFAULT_RETRY_CODES,
  DIAGNOSTICS_PATH,
  HARNESS_RETRYABLE_CODES,
  KNOWN_FAILURE_CODES,
  LADDER_ROWS,
  POLICY_KEY,
  PLUGIN_VERSION,
  RECENT_LIMIT,
  RECOMMENDED_EXCLUDE,
  RESET_PATH,
  RETIRED_KEYS,
  SIMULATE_PATH,
  STATS_PATH,
  name,
} from "./src/host/constants.js";
import { classifyFailure, classifyFailureDetail, statusOf } from "./src/host/classify.js";
import { Config, configPayload, importFromProfile, normalize, validateConfigPatch } from "./src/host/config.js";
import { cancellableWait, fuseSignals, localDelay, newRetryId, normalizeFailure } from "./src/host/backoff.js";
import {
  DELAY_BUCKET_LABELS,
  bump,
  bumpDelayBucket,
  pairs,
  rememberProviderPolicy,
  resetStats,
  sharedStats,
  trim,
} from "./src/host/stats.js";
import { canonicalCode, planRetry } from "./src/host/policy.js";
import { readJsonBody, sendError, sendJson, sendMethodNotAllowed } from "./src/host/http.js";
import { runRetryCommand, USAGE as RETRY_USAGE } from "./src/host/command.js";
import {
  listOf,
  recordDecline,
  recordBoundary,
  recordOutcome,
  recordRecovered,
  recordScheduled,
  resetSessions,
  sharedSessions,
  summaryOf,
} from "./src/host/sessions.js";

export { name, Config, classifyFailure, statusOf };

/**
 * Projection state schema for the one retry chain this plugin may own.
 *
 * The registry validates a replayed cell with `stateSchema.parse`, so this must
 * be a real zod schema. The Session format validates one chain per
 * `(turn, step, provider, policyKey)` and requires one stable retryId inside it,
 * so the state carries the coordinates that own the current identity.
 */
const CHAIN_SCHEMA = await (async () => {
  const module = await importFromProfile("zod");
  const z = module?.z ?? module?.default?.z ?? module?.default;
  if (typeof z?.object !== "function") return undefined;
  return z.object({
    attempt: z.number().int().nonnegative().default(0),
    retryId: z.string().nullable().default(null),
    turn: z.number().int().nonnegative().nullable().default(null),
    step: z.number().int().nonnegative().nullable().default(null),
    provider: z.string().nullable().default(null),
    // Retries already spent inside the current turn, across all its steps.
    turnAttempts: z.number().int().nonnegative().default(0),
    // Milliseconds this plugin has scheduled waiting inside the current turn.
    turnWaitedMs: z.number().int().nonnegative().default(0),
  });
})();

const CHAIN_KEY = "unlimitedRetryChain";
const STEP_RESETS = new Set(["step/start", "assistant/message"]);
const TURN_RESETS = new Set(["turn/start", "turn/end"]);
const CHAIN_RESETS = new Set([...STEP_RESETS, ...TURN_RESETS]);
// Pure JSON. The projection cache serializes this cell; `undefined` would make
// a stored state unreadable for the whole session.
const EMPTY_CHAIN = Object.freeze({
  attempt: 0,
  retryId: null,
  turn: null,
  step: null,
  provider: null,
  turnAttempts: 0,
  turnWaitedMs: 0,
});

/** One opaque wait identity; used by the panel's per-wait controls. */
function newWaitId() {
  return newRetryId();
}

/**
 * Mount the retry policy, its counters, and the optional Web panel endpoints.
 * @param ctx - the plugin context.
 * @param config - the Loader row's `config`, validated by `Config` when present.
 */
export function apply(ctx, config) {
  const cfg = normalize(config);
  const stats = sharedStats();
  const sessionStore = sharedSessions();
  stats.mounts += 1;

  const lifetime = new AbortController();
  const active = new Set();
  const waits = new Map();
  const mountedAt = Date.now();

  function log(level, text) {
    if (!cfg.log) return;
    try {
      const sink = ctx.logger?.[level] ?? ctx.logger?.info;
      sink?.call(ctx.logger, `[unlimited-retry] ${text}`);
    } catch {
      /* logging is advisory */
    }
  }

  function safeGet(service) {
    try {
      return typeof ctx.get === "function" ? ctx.get(service) : ctx[service];
    } catch {
      return undefined;
    }
  }

  function track(operation) {
    const tracked = operation.finally(() => active.delete(tracked));
    active.add(tracked);
    return tracked;
  }

  // ---------------------------------------------------------------------
  // Mount-time reporting: an unbounded budget must never be a surprise.
  // ---------------------------------------------------------------------
  for (const key of cfg.retired) log("warn", RETIRED_KEYS[key]);
  for (const warning of cfg.warnings) log("warn", warning);
  if (cfg.autoRetry) {
    const noCeiling = cfg.maxAttempts === null
      && cfg.maxRetriesPerTurn === null
      && cfg.maxRetryTimePerTurnMs === null;
    if (noCeiling) {
      log(
        "warn",
        `no attempt, turn, or time ceiling is configured: a fault accepted by the policy can keep a turn alive `
          + `until it clears. maxDelayMs=${cfg.maxDelayMs}ms bounds each wait, not the number of waits`,
      );
    } else {
      log(
        "info",
        `maxAttempts=${cfg.maxAttempts ?? "none"}, maxRetriesPerTurn=${cfg.maxRetriesPerTurn ?? "none"}, `
          + `maxRetryTimePerTurnMs=${cfg.maxRetryTimePerTurnMs ?? "none"}, maxDelayMs=${cfg.maxDelayMs}`,
      );
    }
  } else {
    log("info", "autoRetry is off: failures are left to the loop");
  }

  // ---------------------------------------------------------------------
  // DSH version, for diagnostics only. Read once, lazily.
  // ---------------------------------------------------------------------
  let dshVersionPromise;
  function dshVersion() {
    if (dshVersionPromise === undefined) {
      dshVersionPromise = (async () => {
        const dir = process.env.DSH_INSTALL_DIR;
        if (typeof dir !== "string" || dir.length === 0) return null;
        try {
          const { readFile } = await import("node:fs/promises");
          const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
          return typeof manifest.version === "string" ? manifest.version : null;
        } catch {
          return null;
        }
      })();
    }
    return dshVersionPromise;
  }

  // ---------------------------------------------------------------------
  // Mount probe (diagnostic only, opt-in, absolute path only).
  // ---------------------------------------------------------------------
  if (cfg.markerFile !== null) {
    const markerFile = cfg.markerFile;
    const payload = {
      plugin: name,
      version: PLUGIN_VERSION,
      mountedAt: new Date().toISOString(),
      pid: process.pid,
      config: configPayload(cfg),
    };
    void (async () => {
      try {
        const { writeFile } = await import("node:fs/promises");
        await writeFile(markerFile, `${JSON.stringify(payload)}\n`, "utf8");
      } catch {
        /* the probe never affects retry behaviour */
      }
    })();
  }

  // ---------------------------------------------------------------------
  // Durable records and the retry-chain projection
  // ---------------------------------------------------------------------
  /**
   * Append one durable event, reporting whether it was written.
   *
   * A rejected append must never block the retry itself, but the paired
   * `llm/retry-started` must not be written when its `llm/retry` was not: an
   * unpaired started record is exactly what makes a Session unreadable.
   * @returns true when the Session accepted the event.
   */
  function record(agent, type, data) {
    if (!cfg.recordSessionEvents) return false;
    try {
      agent?.session?.append?.(type, data);
      return true;
    } catch (error) {
      log("warn", `could not append "${type}" to the session (${String(error)})`);
      return false;
    }
  }

  let chainsRegistered = false;
  let projectionStatus = !cfg.recordSessionEvents
    ? "disabled-by-config"
    : CHAIN_SCHEMA === undefined ? "no-zod-schema" : "pending";
  let projectionError;
  let chainHandle;
  let projectionReady = Promise.resolve(false);

  if (cfg.recordSessionEvents && CHAIN_SCHEMA !== undefined) {
    const projectionRegistry = safeGet("sessionProjections");
    if (typeof projectionRegistry?.register !== "function") {
      projectionStatus = "service-absent";
      log("warn", "sessionProjections is not mounted; retries continue without durable retry events");
    } else {
      try {
        const registered = projectionRegistry.register({
          key: CHAIN_KEY,
          stateVersion: 5,
          stateSchema: CHAIN_SCHEMA,
          init: () => EMPTY_CHAIN,
          apply: (state, event) => {
            const type = event?.type;
            if (typeof type !== "string") return state;
            if (TURN_RESETS.has(type)) return EMPTY_CHAIN;
            if (STEP_RESETS.has(type)) {
              // A step boundary ends the chain's identity but keeps the turn budget.
              if (state.attempt === 0 && state.retryId == null
                && state.step == null && state.provider == null) return state;
              return {
                ...state,
                attempt: 0,
                retryId: null,
                step: null,
                provider: null,
              };
            }
            if (type !== "llm/retry") return state;
            if (event.data?.policyKey !== POLICY_KEY) return state;
            const attempt = Number.isSafeInteger(event.data?.retry) && event.data.retry > 0 ? event.data.retry : 0;
            const turn = Number.isSafeInteger(event.data?.turn) && event.data.turn > 0 ? event.data.turn : undefined;
            const step = Number.isSafeInteger(event.data?.step) && event.data.step > 0 ? event.data.step : undefined;
            const provider = typeof event.data?.provider === "string" && event.data.provider.length > 0
              ? event.data.provider
              : undefined;
            const retryId = typeof event.data?.retryId === "string" && event.data.retryId.length > 0
              ? event.data.retryId
              : undefined;
            if (attempt === 0 || turn === undefined || step === undefined
              || provider === undefined || retryId === undefined) return state;
            const sameChain = turn === state.turn && step === state.step && provider === state.provider;
            if (sameChain && attempt === state.attempt && retryId === state.retryId) return state;
            const sameTurn = turn === state.turn;
            const delayMs = Number.isFinite(event.data?.delayMs) && event.data.delayMs > 0
              ? Math.round(event.data.delayMs)
              : 0;
            return {
              attempt,
              retryId,
              turn,
              step,
              provider,
              turnAttempts: (sameTurn ? (state.turnAttempts ?? 0) : 0) + 1,
              turnWaitedMs: (sameTurn ? (state.turnWaitedMs ?? 0) : 0) + delayMs,
            };
          },
        });
        projectionReady = Promise.resolve(registered).then(
          (handle) => {
            if (handle === null || typeof handle !== "object" || typeof handle.stateOf !== "function") {
              projectionStatus = "no-handle";
              projectionError = "registration returned no reader";
              log("warn", "session projection registration returned no reader; retries continue without durable retry events");
              return false;
            }
            chainHandle = handle;
            chainsRegistered = true;
            projectionStatus = "registered";
            return true;
          },
          (error) => {
            projectionStatus = "unavailable";
            projectionError = String(error);
            log("warn", `session projection registration failed (${String(error)}); retries continue without durable retry events`);
            return false;
          },
        );
      } catch (error) {
        projectionStatus = "register-failed";
        projectionError = String(error);
        log("warn", `session projections unavailable (${String(error)}); retries continue without durable retry events`);
      }
    }
  }

  // Fallback ladder store: bounded and used whenever no durable chain is proven.
  const fallbackChains = new Map();
  const FALLBACK_LIMIT = 512;
  let projectionReadFailed = false;
  let coordinateFallbackLogged = false;

  const offSessionEvent = ctx.on("session/event", (session, event) => {
    // A successful assistant message that closed a step this plugin had retried
    // is the only signal that a retry actually recovered the request.
    const sessionId = session?.id ?? "";
    if (event?.type === "assistant/message") {
      const turn = event.data?.turn;
      const step = event.data?.step;
      if (Number.isSafeInteger(turn) && Number.isSafeInteger(step)
        && recordRecovered(sessionStore, sessionId, turn, step)) {
        stats.recovered += 1;
      }
    }
    if (typeof event?.type === "string" && (CHAIN_RESETS.has(event.type))) {
      recordBoundary(sessionStore, sessionId, event.type);
    }
    if (fallbackChains.size === 0) return;
    const type = event?.type;
    if (typeof type !== "string" || !CHAIN_RESETS.has(type)) return;
    const id = session?.id ?? "unidentified-session";
    const current = fallbackChains.get(id);
    if (current === undefined) return;
    fallbackChains.delete(id);
    fallbackChains.set(id, TURN_RESETS.has(type)
      ? EMPTY_CHAIN
      : { ...current, attempt: 0, retryId: undefined, step: undefined, provider: undefined });
  });

  /**
   * Read the chain that owns one session's current request series.
   * @param session - the session that owns the chain.
   * @param durable - whether a registered projection may prove the chain.
   * @returns the chain state, or undefined when a registered fold cannot prove it.
   */
  function chainFor(session, durable) {
    if (durable && chainsRegistered) {
      try {
        const state = chainHandle?.stateOf(session);
        if (state !== null && typeof state === "object") return state;
      } catch (error) {
        if (!projectionReadFailed) {
          projectionReadFailed = true;
          log(
            "warn",
            `cannot read the retry chain from this session (${String(error)}); `
              + `attempts are left to the loop instead of written without a provable identity`,
          );
        }
      }
      return undefined;
    }
    const id = session?.id ?? "unidentified-session";
    const current = fallbackChains.get(id);
    if (current !== undefined) {
      // Refresh insertion order so a long-lived active session is not evicted
      // just because it was created first.
      fallbackChains.delete(id);
      fallbackChains.set(id, current);
      return current;
    }
    return EMPTY_CHAIN;
  }

  /** Record one scheduled attempt in the bounded local map. */
  function rememberChain(session, plan, retryId, turn, step, provider) {
    const id = session?.id ?? "unidentified-session";
    if (fallbackChains.size >= FALLBACK_LIMIT && !fallbackChains.has(id)) {
      const oldest = fallbackChains.keys().next().value;
      if (oldest !== undefined) fallbackChains.delete(oldest);
    }
    const previous = fallbackChains.get(id);
    const sameTurn = previous?.turn !== undefined && turn !== undefined && previous.turn === turn;
    fallbackChains.delete(id);
    fallbackChains.set(id, {
      attempt: plan.attempt,
      retryId,
      turn,
      step,
      provider,
      turnAttempts: (sameTurn ? previous.turnAttempts ?? 0 : 0) + 1,
      turnWaitedMs: (sameTurn ? previous.turnWaitedMs ?? 0 : 0) + plan.delayMs,
    });
  }

  // ---------------------------------------------------------------------
  // Read model served to the panel
  // ---------------------------------------------------------------------
  let ladderCache = { key: null, rows: [] };
  function ladder() {
    const key = `${cfg.initialDelayMs}:${cfg.maxDelayMs}:${cfg.jitterRatio}`;
    if (ladderCache.key === key) return ladderCache.rows;
    const rows = Array.from({ length: LADDER_ROWS }, (_, index) => {
      const attempt = index + 1;
      const nominal = localDelay(cfg, attempt, () => 0.5);
      const unclamped = cfg.initialDelayMs * 2 ** Math.min(attempt - 1, 30);
      return { attempt, delayMs: nominal, clamped: unclamped >= cfg.maxDelayMs };
    });
    ladderCache = { key, rows };
    return rows;
  }

  function activeWaits() {
    const now = Date.now();
    return [...waits.values()].map((wait) => ({
      id: wait.id,
      sessionId: wait.sessionId,
      attempt: wait.attempt,
      code: wait.code,
      provider: wait.provider,
      turn: wait.turn,
      step: wait.step,
      retryId: wait.retryId,
      startedAt: new Date(wait.startedAt).toISOString(),
      delayMs: wait.delayMs,
      remainingMs: Math.max(0, wait.startedAt + wait.delayMs - now),
    }));
  }

  function snapshot(sessionId) {
    const currentWaits = activeWaits();
    const editor = safeGet("configEditor");
    const sessionSessions = listOf(sessionStore, cfg, currentWaits, 30);
    const session = typeof sessionId === "string" && sessionId.length > 0
      ? summaryOf(sessionStore, sessionId, cfg, currentWaits)
      : null;
    return {
      schemaVersion: 3,
      sessions: sessionSessions,
      session,
      plugin: {
        name,
        version: PLUGIN_VERSION,
        pid: process.pid,
        mountedAt: new Date(mountedAt).toISOString(),
        uptimeMs: Date.now() - mountedAt,
        mounts: stats.mounts,
      },
      config: configPayload(cfg),
      runtime: {
        paused: stats.runtime.paused,
        pausedAt: stats.runtime.pausedAt,
        waitsSkipped: stats.runtime.waitsSkipped ?? 0,
        waitsCancelled: stats.runtime.waitsCancelled ?? 0,
      },
      capabilities: {
        unlimited: cfg.maxAttempts === null,
        retriesEveryCode: cfg.excludeCodes.size === 0,
        canWriteConfig: typeof editor?.edit === "function",
        recordSessionEvents: cfg.recordSessionEvents && chainsRegistered,
        sessionProjection: projectionStatus,
        sessionProjectionError: projectionError,
        diagnostics: true,
        simulate: true,
        control: true,
      },
      ladder: {
        local: ladder(),
        providers: Object.values(stats.providerPolicies).sort((a, b) => a.provider.localeCompare(b.provider)),
      },
      codes: {
        known: [...KNOWN_FAILURE_CODES],
        harnessRetryable: [...HARNESS_RETRYABLE_CODES],
        alwaysTerminal: [...ALWAYS_TERMINAL_CODES],
        recommendedExclude: [...RECOMMENDED_EXCLUDE],
        defaultRetry: [...DEFAULT_RETRY_CODES],
        declineReasons: [...DECLINE_REASONS],
      },
      stats: {
        scheduled: stats.scheduled,
        performed: stats.performed,
        skipped: stats.skipped,
        cancelled: stats.cancelled,
        declined: stats.declined,
        recovered: stats.recovered,
        activeWaits: currentWaits.length,
        sessionsRetrying: new Set(currentWaits.map((wait) => wait.sessionId)).size,
        lastRetryAt: stats.lastRetryAt,
        lastCode: stats.lastCode,
        lastProvider: stats.lastProvider,
        lastDelayMs: stats.lastDelayMs,
        lastAttempt: stats.lastAttempt,
        byCode: pairs(stats.byCode).map(([code, count]) => ({ code, count })),
        byProvider: pairs(stats.byProvider).map(([provider, count]) => ({ provider, count })),
        declinesByReason: pairs(stats.declinesByReason).map(([reason, count]) => ({ reason, count })),
        delayBuckets: DELAY_BUCKET_LABELS.map((label) => ({ label, count: stats.delayBuckets[label] ?? 0 })),
        terminalSeen: pairs(stats.terminalSeen).map(([code, count]) => ({ code, count })),
        recent: stats.recent.slice(0, RECENT_LIMIT),
        declines: stats.declines.slice(0, RECENT_LIMIT),
      },
      waits: currentWaits,
    };
  }

  // ---------------------------------------------------------------------
  // Decisions and execution
  // ---------------------------------------------------------------------
  function decline(reason, detail, context = {}) {
    const code = canonicalCode(context.failure?.code);
    stats.declined += 1;
    bump(stats.declinesByReason, reason);
    bump(stats.terminalSeen, code);
    const row = {
      at: new Date().toISOString(),
      code,
      provider: typeof context.provider === "string" ? context.provider : null,
      reason,
      detail,
      message: typeof context.failure?.message === "string" ? context.failure.message.slice(0, 300) : "",
      turn: Number.isSafeInteger(context.turn) ? context.turn : null,
      step: Number.isSafeInteger(context.step) ? context.step : null,
      sessionId: typeof context.session?.id === "string" ? context.session.id : null,
    };
    stats.declines.unshift(row);
    trim(stats.declines, RECENT_LIMIT);
    if (row.sessionId !== null) recordDecline(sessionStore, row.sessionId, row);
    log("info", `failure "${code}" left to the loop: ${reason} — ${detail}`);
  }

  /**
   * Schedule one retry: durable event, wait, then the started event.
   * @returns true when the request should be re-sent.
   */
  async function backoff(agent, plan, turn, step, provider, failure, session, signal, recordEvents, chain) {
    const fused = fuseSignals([signal, lifetime.signal]);
    if (fused.signal.aborted) {
      fused.release();
      return false;
    }
    const route = typeof provider === "string" && provider.length > 0 ? provider : "unknown";
    const sessionId = typeof session?.id === "string" ? session.id : "unidentified-session";

    // Durable BEFORE the wait, so the log shows a wait that really happened.
    let scheduled = false;
    if (recordEvents) {
      scheduled = record(agent, "llm/retry", {
        retryId: plan.retryId,
        turn,
        step,
        provider: route,
        mode: "always",
        policyKey: POLICY_KEY,
        retry: plan.attempt,
        delayMs: plan.delayMs,
        failure: normalizeFailure(failure),
      });
    }

    const waitId = newWaitId();
    const wait = cancellableWait(plan.delayMs, [fused.signal]);
    const startedAt = Date.now();
    const entry = {
      id: waitId,
      at: new Date(startedAt).toISOString(),
      attempt: plan.attempt,
      code: plan.code,
      provider: route,
      sessionId,
      turn,
      step,
      delayMs: plan.delayMs,
      outcome: "waiting",
    };
    waits.set(waitId, {
      id: waitId,
      sessionId,
      attempt: plan.attempt,
      code: plan.code,
      provider: route,
      turn,
      step,
      retryId: plan.retryId,
      startedAt,
      delayMs: plan.delayMs,
      skip: wait.skip,
      cancel: wait.cancel,
    });
    stats.scheduled += 1;
    stats.lastRetryAt = entry.at;
    stats.lastCode = plan.code;
    stats.lastProvider = route;
    stats.lastDelayMs = plan.delayMs;
    stats.lastAttempt = plan.attempt;
    bump(stats.byCode, plan.code);
    bump(stats.byProvider, route);
    stats.recent.unshift(entry);
    trim(stats.recent, RECENT_LIMIT);
    bumpDelayBucket(stats, plan.delayMs);
    const sameTurn = chain?.turn !== undefined && chain.turn === turn;
    recordScheduled(sessionStore, sessionId, { ...entry, retryId: plan.retryId }, {
      turn,
      step,
      provider: route,
      turnAttempts: (sameTurn ? (chain.turnAttempts ?? 0) : 0) + 1,
      turnWaitedMs: (sameTurn ? (chain.turnWaitedMs ?? 0) : 0) + plan.delayMs,
    });

    log(
      "warn",
      `retry #${plan.attempt} provider="${route}" code="${plan.code}" in ${plan.delayMs}ms`
        + (cfg.maxAttempts === null ? " (no attempt limit)" : ` (limit ${cfg.maxAttempts})`)
        + (plan.timeClamped ? " (clamped by the turn time budget)" : ""),
    );

    const result = await wait.promise;
    waits.delete(waitId);
    fused.release();
    entry.outcome = result.outcome;
    recordOutcome(sessionStore, sessionId, waitId, result.outcome);

    if (result.outcome === "completed" || result.outcome === "skipped") {
      stats.performed += 1;
      if (result.outcome === "skipped") stats.skipped += 1;
      if (scheduled) {
        record(agent, "llm/retry-started", {
          retryId: plan.retryId,
          turn,
          step,
          retry: plan.attempt,
        });
      }
      return true;
    }
    stats.cancelled += 1;
    return false;
  }

  /**
   * Normalize the request-failure contracts used by the supported host lines.
   *
   * DSH 0.3.0-rc.4 renamed `agent/request-error` to `agent/request-finish` and
   * moved the provider under `config` and the failure under `reason`. The old
   * event name is still registered below for earlier 0.3 profiles; a successful
   * request on the new event must always pass straight through this plugin.
   */
  function failurePayload(payload) {
    if (payload === null || typeof payload !== "object" || payload.reason === undefined) return payload;
    const reason = payload.reason;
    if ((reason?.kind !== "error" && reason?.kind !== "aborted")
      || reason.failure === null || typeof reason.failure !== "object") return undefined;
    return {
      ...payload,
      provider: payload.config?.provider,
      failure: reason.failure,
    };
  }

  /** Decide whether this layer owns recovery for one failed request. */
  async function recover(payload, next) {
    // Every deeper-in-composition layer gets the first word.
    const downstream = typeof next === "function" ? await next() : undefined;
    if (downstream?.kind === "retry") return downstream;

    const failureEvent = failurePayload(payload);
    if (failureEvent === undefined) return downstream;
    const { agent, turn, step, provider, failure, signal, retryPolicy } = failureEvent;
    // `typeof` rather than a truthiness test: a `null` payload field must be
    // rejected here, not dereferenced below. This listener sits in a waterfall
    // the agent loop awaits without a catch of its own, so throwing here would
    // replace the provider's failure with a TypeError and lose the real error.
    if (typeof agent !== "object" || agent === null) return downstream;
    if (typeof failure !== "object" || failure === null) return downstream;

    const session = agent?.session;
    if (signal?.aborted || lifetime.signal.aborted) {
      decline("aborted", "the turn or plugin was already stopping", { failure, provider, turn, step, session });
      return downstream;
    }

    rememberProviderPolicy(stats, provider, retryPolicy);

    const durableCandidate = cfg.recordSessionEvents && CHAIN_SCHEMA !== undefined;
    const durable = durableCandidate ? await projectionReady : false;
    const coordinatesValid = Number.isSafeInteger(turn) && turn > 0
      && Number.isSafeInteger(step) && step > 0
      && typeof provider === "string" && provider.length > 0;
    // A composition that stops reporting coordinates is still retryable; it just
    // cannot write a durable chain. Falling back keeps the feature alive instead
    // of silently disabling retries on a host API drift.
    const recordEvents = durable && coordinatesValid;
    if (durable && !coordinatesValid && !coordinateFallbackLogged) {
      coordinateFallbackLogged = true;
      log("warn", "the loop did not report turn/step/provider; retries continue without durable session events");
    }

    const chain = chainFor(session, recordEvents);
    if (chain === undefined) {
      decline("unreadable-chain", "the registered retry projection could not answer for this session", {
        failure, provider, turn, step, session,
      });
      return downstream;
    }

    const plan = planRetry({
      cfg,
      failure,
      turn,
      step,
      provider,
      retryPolicy,
      chain,
      paused: stats.runtime.paused,
      random: Math.random,
    });
    if (plan.action !== "retry") {
      decline(plan.reason, plan.detail, { failure, provider, turn, step, session });
      return downstream;
    }

    // One identity per retry chain, so the two durable events pair up. A new
    // chain always mints one; only the chain that owns the coordinates continues
    // with the recorded identity.
    plan.retryId = plan.newIdentity || typeof chain.retryId !== "string" ? newRetryId() : chain.retryId;
    if (!recordEvents) {
      rememberChain(session, plan, plan.retryId, turn, step, provider);
    }

    if (!(await backoff(agent, plan, turn, step, provider, failure, session, signal, recordEvents, chain))) {
      return downstream;
    }
    return { kind: "retry" };
  }

  const onRequestFinish = (payload, next) => {
    if (lifetime.signal.aborted) return Promise.resolve(undefined);
    // A bug in this plugin must not replace the provider's own failure with a
    // TypeError: contain it, log it, and hand the failure back to the loop.
    return track(recover(payload, next).catch((error) => {
      log("error", `retry decision failed: ${String(error)}`);
      return undefined;
    }));
  };
  // rc.4+ emits request-finish for successes and failures; earlier 0.3 hosts
  // emit request-error only for failures. One host never emits both for a call.
  const offError = ctx.on("agent/request-error", onRequestFinish);
  const offFinish = ctx.on("agent/request-finish", onRequestFinish);

  // ---------------------------------------------------------------------
  // Web endpoints (optional: absent webServer leaves retry behaviour intact)
  // ---------------------------------------------------------------------
  function configEntry(editor) {
    try {
      const own = ctx.fiber?.entry;
      if (own?.options?.id === name) return own;
      return editor.entries().find((entry) => entry.options.id === name);
    } catch {
      return undefined;
    }
  }

  async function writeConfig(editor, patch) {
    const entry = configEntry(editor);
    if (entry === undefined) {
      return {
        ok: false,
        status: 409,
        code: "not-addressable",
        message: `no unique Loader row with id "${name}"; configure this plugin through cordis.patch.yml instead`,
      };
    }
    try {
      await editor.edit(entry, (current) => ({ ...current, ...patch }));
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        status: 500,
        code: "write-failed",
        message: String(error?.message ?? error),
      };
    }
  }

  function applyControl(action, waitId) {
    if (action === "pause") {
      stats.runtime.paused = true;
      stats.runtime.pausedAt = new Date().toISOString();
      return { ok: true, affected: 0 };
    }
    if (action === "resume") {
      stats.runtime.paused = false;
      stats.runtime.pausedAt = null;
      return { ok: true, affected: 0 };
    }
    if (action === "retry-now") {
      let affected = 0;
      for (const wait of waits.values()) {
        if (waitId !== undefined && wait.id !== waitId) continue;
        wait.skip();
        affected += 1;
      }
      stats.runtime.waitsSkipped = (stats.runtime.waitsSkipped ?? 0) + affected;
      return { ok: true, affected };
    }
    if (action === "cancel-waits") {
      let affected = 0;
      for (const wait of waits.values()) {
        if (waitId !== undefined && wait.id !== waitId) continue;
        wait.cancel();
        affected += 1;
      }
      stats.runtime.waitsCancelled = (stats.runtime.waitsCancelled ?? 0) + affected;
      return { ok: true, affected };
    }
    return { ok: false, status: 400, code: "unknown-action", message: `unknown control action: ${String(action)}` };
  }

  function simulate(body) {
    if (typeof body.code !== "string" || body.code.trim().length === 0 || body.code.length > 120) {
      return { ok: false, status: 400, code: "invalid-value", message: "code must be a non-empty string of at most 120 characters" };
    }
    if (body.message !== undefined && typeof body.message !== "string") {
      return { ok: false, status: 400, code: "invalid-value", message: "message must be a string" };
    }
    if (body.provider !== undefined && typeof body.provider !== "string") {
      return { ok: false, status: 400, code: "invalid-value", message: "provider must be a string" };
    }
    if (body.status !== undefined && (!Number.isFinite(Number(body.status)) || Number(body.status) < 100 || Number(body.status) > 599)) {
      return { ok: false, status: 400, code: "invalid-value", message: "status must be an HTTP status between 100 and 599" };
    }
    if (body.providerRetryAfterMs !== undefined
      && (!Number.isFinite(Number(body.providerRetryAfterMs)) || Number(body.providerRetryAfterMs) < 0)) {
      return { ok: false, status: 400, code: "invalid-value", message: "providerRetryAfterMs must be a non-negative number" };
    }
    if (body.providerPolicy !== undefined && typeof body.providerPolicy !== "boolean") {
      return { ok: false, status: 400, code: "invalid-value", message: "providerPolicy must be a boolean" };
    }
    const failure = {
      code: body.code.trim(),
      message: typeof body.message === "string" ? body.message : "",
      ...(body.status === undefined ? {} : { status: Number(body.status) }),
      ...(body.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: Number(body.providerRetryAfterMs) }),
    };
    const decision = planRetry({
      cfg,
      failure,
      turn: 1,
      step: 1,
      provider: typeof body.provider === "string" ? body.provider : "simulated",
      retryPolicy: body.providerPolicy === false ? undefined : { mode: "normal", retryableCodes: [] },
      chain: EMPTY_CHAIN,
      paused: stats.runtime.paused,
      random: () => 0.5,
    });
    return {
      ok: true,
      decision: {
        ...decision,
        code: canonicalCode(body.code),
        verdict: decision.classification?.verdict ?? (decision.action === "retry" ? "retry" : "unknown"),
        evidence: decision.classification?.evidence ?? "none",
        status: decision.classification?.status ?? failure.status ?? null,
        paused: stats.runtime.paused,
      },
    };
  }

  function mountRoutes(webCtx) {
    webCtx.effect(() => webCtx.webServer.register({
      kind: "exact",
      path: STATS_PATH,
      auth: "required",
      handler: (req, res) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          sendMethodNotAllowed(res, "GET, HEAD");
          return;
        }
        try {
          const url = new URL(req.url ?? "/", "http://unlimited-retry.local");
          const sessionId = url.searchParams.get("sessionId") ?? undefined;
          if (sessionId !== undefined && (sessionId.length === 0 || sessionId.length > 200 || /[\u0000-\u001f]/.test(sessionId))) {
            sendError(res, 400, "invalid-session-id", "sessionId must be a non-empty string of at most 200 characters");
            return;
          }
          sendJson(res, 200, snapshot(sessionId), { head: req.method === "HEAD" });
        } catch (error) {
          sendError(res, 500, "snapshot-failed", String(error));
        }
      },
    }), "unlimited-retry: stats route");

    webCtx.effect(() => webCtx.webServer.register({
      kind: "exact",
      path: RESET_PATH,
      auth: "required",
      handler: async (req, res) => {
        if (req.method !== "POST") {
          sendMethodNotAllowed(res, "POST");
          return;
        }
        const body = await readJsonBody(req);
        if (!body.ok) {
          sendError(res, body.status, body.code, body.message);
          return;
        }
        if (body.value.confirm !== true) {
          sendError(res, 400, "confirmation-required", 'send {"confirm": true} to clear the counters');
          return;
        }
        resetStats(stats);
        resetSessions(sessionStore);
        sendJson(res, 200, { ok: true, stats: snapshot().stats });
      },
    }), "unlimited-retry: reset route");

    webCtx.effect(() => webCtx.webServer.register({
      kind: "exact",
      path: CONFIG_PATH,
      auth: "required",
      handler: async (req, res) => {
        if (req.method !== "POST") {
          sendMethodNotAllowed(res, "POST");
          return;
        }
        const body = await readJsonBody(req);
        if (!body.ok) {
          sendError(res, body.status, body.code, body.message);
          return;
        }
        const patch = validateConfigPatch(body.value);
        if (!patch.ok) {
          sendError(res, patch.status, patch.code, patch.message);
          return;
        }
        const editor = safeGet("configEditor");
        if (typeof editor?.edit !== "function") {
          sendError(res, 409, "no-config-editor", "this composition has no configEditor service; edit the plugin config in cordis.patch.yml");
          return;
        }
        const written = await writeConfig(editor, patch.value);
        if (!written.ok) {
          sendError(res, written.status, written.code, written.message);
          return;
        }
        sendJson(res, 200, { ok: true, applied: patch.value });
      },
    }), "unlimited-retry: config route");

    webCtx.effect(() => webCtx.webServer.register({
      kind: "exact",
      path: CONTROL_PATH,
      auth: "required",
      handler: async (req, res) => {
        if (req.method !== "POST") {
          sendMethodNotAllowed(res, "POST");
          return;
        }
        const body = await readJsonBody(req);
        if (!body.ok) {
          sendError(res, body.status, body.code, body.message);
          return;
        }
        const action = body.value.action;
        if (!CONTROL_ACTIONS.includes(action)) {
          sendError(res, 400, "unknown-action", `action must be one of: ${CONTROL_ACTIONS.join(", ")}`);
          return;
        }
        const waitId = body.value.waitId;
        if (waitId !== undefined && (typeof waitId !== "string" || waitId.length === 0 || waitId.length > 200)) {
          sendError(res, 400, "invalid-value", "waitId must be a non-empty string");
          return;
        }
        const result = applyControl(action, waitId);
        if (!result.ok) {
          sendError(res, result.status, result.code, result.message);
          return;
        }
        sendJson(res, 200, { ...result, action, runtime: snapshot().runtime, waits: snapshot().waits });
      },
    }), "unlimited-retry: control route");

    webCtx.effect(() => webCtx.webServer.register({
      kind: "exact",
      path: SIMULATE_PATH,
      auth: "required",
      handler: async (req, res) => {
        if (req.method !== "POST") {
          sendMethodNotAllowed(res, "POST");
          return;
        }
        const body = await readJsonBody(req);
        if (!body.ok) {
          sendError(res, body.status, body.code, body.message);
          return;
        }
        const result = simulate(body.value);
        if (!result.ok) {
          sendError(res, result.status, result.code, result.message);
          return;
        }
        sendJson(res, 200, result);
      },
    }), "unlimited-retry: simulate route");

    webCtx.effect(() => webCtx.webServer.register({
      kind: "exact",
      path: DIAGNOSTICS_PATH,
      auth: "required",
      handler: async (req, res) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          sendMethodNotAllowed(res, "GET, HEAD");
          return;
        }
        try {
          const editor = safeGet("configEditor");
          const value = {
            ok: true,
            generatedAt: new Date().toISOString(),
            environment: {
              node: process.version,
              platform: process.platform,
              arch: process.arch,
              pid: process.pid,
              installDir: process.env.DSH_INSTALL_DIR ?? null,
              dshVersion: await dshVersion(),
              configDocument: typeof editor?.documentPath === "string" ? editor.documentPath : null,
            },
            snapshot: snapshot(),
          };
          sendJson(res, 200, value, { head: req.method === "HEAD" });
        } catch (error) {
          sendError(res, 500, "diagnostics-failed", String(error));
        }
      },
    }), "unlimited-retry: diagnostics route");
  }

  // ---------------------------------------------------------------------
  // Human /retry command (optional: absent commands service leaves the panel)
  // ---------------------------------------------------------------------
  const retryCommandHandler = (agent, rawInput) => runRetryCommand(rawInput, {
    summaryOfSession: () => summaryOf(sessionStore, agent?.session?.id ?? "", cfg, activeWaits()),
    runtime: () => stats.runtime,
    activeWaits: () => activeWaits(),
    config: () => cfg,
    ladder: () => ladder(),
    listSessions: () => listOf(sessionStore, cfg, activeWaits(), 30),
    control: (action) => applyControl(action),
    writePolicy: async (patch) => {
      const validated = validateConfigPatch(patch);
      if (!validated.ok) return { ok: false, message: validated.message };
      const editor = safeGet("configEditor");
      if (typeof editor?.edit !== "function") {
        return { ok: false, message: "this composition has no configEditor service; edit cordis.patch.yml instead" };
      }
      const written = await writeConfig(editor, validated.value);
      return written.ok ? { ok: true } : { ok: false, message: written.message };
    },
  });

  if (typeof ctx.inject === "function") {
    try {
      ctx.inject(["commands"], (commandCtx) => {
        commandCtx.effect(() => {
          try {
            return commandCtx.commands.register({
              name: "retry",
              description: "Retry status and policy (重试状态与策略): status | pause | resume | retry-now | cancel-waits | policy",
              input: { hint: "[status|pause|resume|retry-now|cancel-waits|policy [key=value ...]]" },
              handler: ({ agent, rawInput }) => retryCommandHandler(agent, rawInput),
            });
          } catch (error) {
            // Another plugin already owns /retry: keep every other feature.
            log("warn", `could not register /retry (${String(error)}); ${RETRY_USAGE}`);
            return () => {};
          }
        }, "unlimited-retry: /retry command");
      });
    } catch {
      /* no commands service in this composition */
    }
  }

  if (typeof ctx.inject === "function") {
    try {
      ctx.inject(["webServer"], mountRoutes);
    } catch {
      /* no Web server in this composition */
    }
  }

  // The Settings service derives a form page for every active Loader entry.
  // This plugin ships its own panel, so declare that page instead of letting a
  // generated form compete with it.
  if (typeof ctx.inject === "function" && ctx.fiber !== undefined) {
    try {
      ctx.inject(["settings"], (settingsCtx) => {
        settingsCtx.effect(
          () => settingsCtx.settings.configure({ auto: false }, ctx.fiber),
          "unlimited-retry: custom settings page",
        );
      });
    } catch (error) {
      log("warn", `could not declare the custom settings page (${String(error)})`);
    }
  }

  // ---------------------------------------------------------------------
  // Teardown
  // ---------------------------------------------------------------------
  ctx.effect(() => async () => {
    try {
      offError?.();
      offFinish?.();
      offSessionEvent?.();
    } catch {
      /* already disposed */
    }
    lifetime.abort(new Error("unlimited-retry plugin disposed"));
    for (const wait of waits.values()) wait.cancel();
    await Promise.allSettled([...active]);
  }, "unlimited-retry: abort and drain active recovery");
}
