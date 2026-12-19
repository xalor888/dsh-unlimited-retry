/**
 * The `/retry` slash command.
 *
 * A command, not an agent tool: pausing, resuming, or loosening a retry budget
 * changes what the harness will spend, so it stays a human action. DSH's own
 * rule is "one operation, two callers" — the command and the Web panel call the
 * same control functions, and the model never sees either.
 *
 * The parser is a pure function over the raw input so the syntax can be tested
 * without a Harness, and every failure is a readable `{ kind: "error" }` result
 * rather than a thrown error.
 */

export const USAGE = "Usage: /retry [status|pause|resume|retry-now|cancel-waits|policy [<key>=<value> ...]]";

/** Verbs accepted as the first word. */
export const VERBS = Object.freeze([
  "status",
  "pause",
  "resume",
  "retry-now",
  "cancel-waits",
  "policy",
]);

/** Config keys `policy` may write, with their value grammar. */
export const POLICY_KEYS = Object.freeze({
  autoRetry: "boolean",
  maxAttempts: "nullable-count",
  initialDelayMs: "count",
  maxDelayMs: "count",
  jitterRatio: "ratio",
  retryWithoutProviderPolicy: "boolean",
  classifyTransientFailures: "boolean",
  retryAllCodes: "boolean",
  maxRetriesPerTurn: "nullable-count",
  maxRetryTimePerTurnMs: "nullable-count",
  recordSessionEvents: "boolean",
  log: "boolean",
  retryCodes: "codes",
  excludeCodes: "codes",
});

function parseBoolean(raw) {
  const text = raw.trim().toLowerCase();
  if (["true", "yes", "on", "1"].includes(text)) return true;
  if (["false", "no", "off", "0"].includes(text)) return false;
  return undefined;
}

function parseCount(raw, { nullable }) {
  const text = raw.trim().toLowerCase();
  if (nullable && (text === "none" || text === "null" || text === "0")) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 1 || value > 86_400_000) return undefined;
  return Math.trunc(value);
}

function parseRatio(raw) {
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 0 || value > 1) return undefined;
  return value;
}

function parseCodes(raw) {
  const codes = raw.split(",").map((code) => code.trim()).filter((code) => code.length > 0);
  if (codes.length === 0) return [];
  for (const code of codes) {
    if (code.length > 120) return undefined;
  }
  return codes;
}

/**
 * Parse one `key=value` policy assignment.
 * @param assignment - the raw token.
 * @returns `{ key, value }` or an error string.
 */
export function parsePolicyAssignment(assignment) {
  const at = assignment.indexOf("=");
  if (at <= 0) return { error: `expected <key>=<value>, got "${assignment}"` };
  const key = assignment.slice(0, at).trim();
  const raw = assignment.slice(at + 1);
  const kind = POLICY_KEYS[key];
  if (kind === undefined) {
    return { error: `unknown policy key "${key}"; try ${Object.keys(POLICY_KEYS).join(", ")}` };
  }
  let value;
  if (kind === "boolean") value = parseBoolean(raw);
  else if (kind === "count") value = parseCount(raw, { nullable: false });
  else if (kind === "nullable-count") value = parseCount(raw, { nullable: true });
  else if (kind === "ratio") value = parseRatio(raw);
  else value = parseCodes(raw);
  if (value === undefined) return { error: `invalid value for ${key}: "${raw}"` };
  return { key, value };
}

/**
 * Parse the whole command line.
 * @param rawInput - everything after `/retry`.
 * @returns `{ verb, assignments }` or `{ error }`.
 */
export function parseCommand(rawInput) {
  const parts = String(rawInput ?? "").trim().split(/\s+/u).filter((part) => part.length > 0);
  const verb = (parts.shift() ?? "status").toLowerCase();
  if (!VERBS.includes(verb)) return { error: `unknown subcommand "${verb}". ${USAGE}` };
  if (verb !== "policy" && parts.length > 0) return { error: `${verb} takes no arguments. ${USAGE}` };
  if (verb !== "policy") return { verb, assignments: [] };
  // A code list may contain spaces after its commas (`retryCodes=SERVER, TIMEOUT`).
  // Join a token without `=` onto the previous assignment instead of treating
  // it as an unknown key.
  const assignments = [];
  for (const part of parts) {
    if (part.includes("=") || assignments.length === 0) assignments.push(part);
    else assignments[assignments.length - 1] += ` ${part}`;
  }
  const patch = {};
  for (const assignment of assignments) {
    const parsed = parsePolicyAssignment(assignment);
    if (parsed.error !== undefined) return { error: `${parsed.error}. ${USAGE}` };
    patch[parsed.key] = parsed.value;
  }
  return { verb, assignments: [], patch };
}

function durationText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

/**
 * Render one session's retry status as plain text.
 * @param options - session summary, runtime flags, and the current wait rows.
 * @returns the multi-line status block.
 */
export function renderStatus({ summary, runtime, waits, cfg, listSessions }) {
  const lines = [];
  const paused = runtime?.paused === true;
  const disabled = cfg !== null && cfg !== undefined && cfg.autoRetry === false;
  lines.push(`Retry: ${disabled ? "disabled" : paused ? "paused" : "active"}${paused ? " (applies to every session in this process)" : ""}`);
  const active = Array.isArray(summary?.waits) ? summary.waits : [];
  if (active.length > 0) {
    lines.push(`Waiting now: ${active.length}`);
    for (const wait of active.slice(0, 5)) {
      lines.push(`  #${wait.attempt} ${wait.code} via ${wait.provider} — ${durationText(wait.remainingMs)} left`);
    }
  } else {
    lines.push("Waiting now: none");
  }
  const budget = summary?.budget;
  const budgetKnown = budget !== null && typeof budget === "object"
    && "maxAttempts" in budget && "maxRetriesPerTurn" in budget && "maxRetryTimePerTurnMs" in budget;
  const attemptText = budgetKnown
    ? (budget.maxAttempts == null ? "no per-step limit" : `${budget.remainingAttempts ?? "—"} left of ${budget.maxAttempts}`)
    : "unavailable";
  const turnText = budgetKnown
    ? (budget.maxRetriesPerTurn == null ? "no turn ceiling" : `${budget.remainingTurnRetries ?? "—"} left of ${budget.maxRetriesPerTurn}`)
    : "unavailable";
  const timeText = budgetKnown
    ? (budget.maxRetryTimePerTurnMs == null
      ? "no wait budget"
      : `${durationText(budget.remainingTurnWaitMs)} left of ${durationText(budget.maxRetryTimePerTurnMs)}`)
    : "unavailable";
  lines.push(`This session: ${summary?.scheduled ?? 0} scheduled, ${summary?.performed ?? 0} performed, ${summary?.declined ?? 0} declined`);
  lines.push(`Budget: ${attemptText} · ${turnText} · ${timeText}`);
  if (typeof summary?.lastCode === "string") {
    lines.push(`Last: #${summary.lastAttempt} ${summary.lastCode} via ${summary.lastProvider} (${durationText(summary.lastDelayMs)} backoff)`);
  }
  if (typeof summary?.chain?.turn === "number") {
    lines.push(`Chain: turn ${summary.chain.turn}, step ${summary.chain.step ?? "—"}, ${summary.chain.turnAttempts ?? 0} retry(ies) this turn`);
  }
  if (cfg !== undefined && cfg !== null) {
    lines.push(`Policy: ${cfg.initialDelayMs ?? "—"}ms → ${cfg.maxDelayMs ?? "—"}ms, `
      + `jitter ${Math.round((cfg.jitterRatio ?? 0) * 100)}%, ${cfg.retryCodes?.size ?? 0} code(s) + evidence`);
  }
  const others = (listSessions ?? []).filter((row) => row.activeWaits > 0).length;
  if (others > 0) lines.push(`Other sessions waiting: ${others}`);
  lines.push("More: /retry pause | resume | retry-now | cancel-waits | policy <key>=<value>");
  return lines.join("\n");
}

/**
 * Render the current policy as plain text.
 * @param cfg - the normalized config.
 * @param ladder - the local ladder rows.
 * @returns the multi-line policy block.
 */
export function renderPolicy(cfg, ladder) {
  const lines = [];
  lines.push(`Retry policy (process-wide):`);
  lines.push(`  enabled: ${cfg.autoRetry ? "yes" : "no"}`);
  lines.push(`  delays: ${cfg.initialDelayMs ?? "—"}ms → ${cfg.maxDelayMs ?? "—"}ms, jitter ${Math.round((cfg.jitterRatio ?? 0) * 100)}%`);
  lines.push(`  attempts: ${cfg.maxAttempts == null ? "no per-step limit" : cfg.maxAttempts}`);
  lines.push(`  per turn: ${cfg.maxRetriesPerTurn == null ? "no retry ceiling" : `${cfg.maxRetriesPerTurn} retries`}, `
    + `${cfg.maxRetryTimePerTurnMs == null ? "no wait budget" : `${durationText(cfg.maxRetryTimePerTurnMs)} wait budget`}`);
  lines.push(`  retry codes: ${[...(cfg.retryCodes ?? [])].join(", ") || "none (message evidence only)"}`);
  lines.push(`  always terminal: ${[...(cfg.excludeCodes ?? [])].join(", ") || "none"}`);
  lines.push(`  retry everything: ${cfg.retryAllCodes ? "yes" : "no"}`);
  lines.push(`  classify by message: ${cfg.classifyTransientFailures ? "yes" : "no"}`);
  if (Array.isArray(ladder) && ladder.length > 0) {
    lines.push(`  ladder: ${ladder.slice(0, 6).map((rung) => `${rung.attempt}=${durationText(rung.delayMs)}`).join(", ")}…`);
  }
  lines.push("Set one with: /retry policy maxDelayMs=30000");
  return lines.join("\n");
}

/**
 * Run one `/retry` invocation.
 *
 * Every branch returns a `CommandResult`; nothing throws, so a bad verb or a
 * missing config editor is a readable error line in the transcript.
 * @param rawInput - everything after `/retry`.
 * @param deps - the plugin's live state and the operations the panel also uses.
 * @returns a command result.
 */
export async function runRetryCommand(rawInput, deps) {
  const parsed = parseCommand(rawInput);
  if (parsed.error !== undefined) return { kind: "error", text: parsed.error };

  if (parsed.verb === "status") {
    const summary = deps.summaryOfSession();
    return {
      kind: "success",
      text: renderStatus({
        summary,
        runtime: deps.runtime(),
        waits: deps.activeWaits(),
        cfg: deps.config(),
        listSessions: deps.listSessions(),
      }),
    };
  }

  if (parsed.verb === "pause" || parsed.verb === "resume") {
    const result = deps.control(parsed.verb);
    if (!result.ok) return { kind: "error", text: result.message };
    return {
      kind: "success",
      text: parsed.verb === "pause"
        ? "Retry waits paused for every session in this process. Waits already counting down keep running."
        : "Retry waits resumed for every session in this process.",
    };
  }

  if (parsed.verb === "retry-now" || parsed.verb === "cancel-waits") {
    const result = deps.control(parsed.verb);
    if (!result.ok) return { kind: "error", text: result.message };
    const affected = result.affected ?? 0;
    if (parsed.verb === "retry-now") {
      return {
        kind: "success",
        text: affected === 0
          ? "No retry is waiting right now."
          : `Released ${affected} wait${affected === 1 ? "" : "s"}; the request retries now.`,
      };
    }
    return {
      kind: "success",
      text: affected === 0
        ? "No retry is waiting right now."
        : `Cancelled ${affected} wait${affected === 1 ? "" : "s"}; the failure goes back to the agent loop.`,
    };
  }

  // policy
  const patch = parsed.patch ?? {};
  if (Object.keys(patch).length === 0) {
    return { kind: "success", text: renderPolicy(deps.config(), deps.ladder()) };
  }
  if (patch.initialDelayMs !== undefined || patch.maxDelayMs !== undefined) {
    const current = deps.config() ?? {};
    const initial = patch.initialDelayMs ?? current.initialDelayMs;
    const max = patch.maxDelayMs ?? current.maxDelayMs;
    if (Number.isFinite(initial) && Number.isFinite(max) && max < initial) {
      return { kind: "error", text: `maxDelayMs must be greater than or equal to initialDelayMs (got ${max} < ${initial})` };
    }
  }
  const written = await deps.writePolicy(patch);
  if (!written.ok) return { kind: "error", text: written.message };
  const changed = Object.entries(patch)
    .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(",") : String(value)}`)
    .join(", ");
  return {
    kind: "success",
    text: `Retry policy updated (${changed}). The host reloaded the plugin; this applies to every session.`,
  };
}
