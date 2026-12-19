# Architecture

How `dsh-unlimited-retry` 6.0.0 is put together: which module owns what, how one
failed model request becomes a decision, how the session cockpit gets its data,
how the retry chain stays readable in the session log, and what the panel is
allowed to see.

Audience: someone changing the plugin, reviewing it, or debugging a decision.
For installation and configuration, read the [README](../README.md).

- [1. Position in the DSH runtime](#1-position-in-the-dsh-runtime)
- [2. Module map](#2-module-map)
- [3. Runtime surfaces and the slot tree](#3-runtime-surfaces-and-the-slot-tree)
- [4. Decision data flow](#4-decision-data-flow)
- [5. Session data flow](#5-session-data-flow)
- [6. State machines](#6-state-machines)
- [7. Decision order](#7-decision-order)
- [8. Classification](#8-classification)
- [9. Durable events and the v4 constraint](#9-durable-events-and-the-v4-constraint)
- [10. Snapshot v3](#10-snapshot-v3)
- [11. The `/retry` command](#11-the-retry-command)
- [12. HTTP surface](#12-http-surface)
- [13. Client architecture](#13-client-architecture)
- [14. Security invariants](#14-security-invariants)
- [15. Test strategy](#15-test-strategy)

## 1. Position in the DSH runtime

The plugin participates in four runtime contracts, and only the first one decides
whether a request is retried:

```text
dsh-agent-loop (step loop)
  │  the assistant stream ends with kind "error" | "aborted"
  ▼
agent/request-error  ── waterfall, listeners run outermost-first ──▶
  │
  ├─ other recovery layers (compaction, image offload, provider retry executor)
  │     each may answer { kind: "retry" } and stop the waterfall
  ▼
unlimited-retry  (registered last, therefore innermost)
  │  decides: retry (and waits) or decline (return the downstream answer)
  ▼
{ kind: "retry" }  ──▶ the step loop re-sends the model request
undefined          ──▶ the loop throws the failure; the turn ends in error
```

Three more contracts are **observational or human-facing** and cannot change a
retry decision:

```text
session/event ──▶ per-session counters, recovered, chain boundaries
commands      ──▶ /retry (a human command, never exposed to the model)
webServer     ──▶ /unlimited-retry/* (the panel's read model and controls)
```

The plugin is the **last** listener on purpose. Everything that knows more about a
specific failure — the provider's own `retryPolicy` executor, context-overflow
compaction, image offload — gets the first word. This plugin only spends a budget
on failures nobody else claimed.

DSH's `dsh-llm-retry` is an *executor*: the budget is per provider adapter. It
cannot judge an unfamiliar code across routes and holds no turn-wide budget. That
gap is the reason this plugin exists.

## 2. Module map

| Module | Responsibility | Depends on |
|---|---|---|
| `index.js` | Cordis lifecycle: config normalization, mount reporting, projection registration, `agent/request-error` listener, wait tracking, session-event listener, route mounting, `/retry` registration, settings-page declaration, teardown | every `src/host/*` module |
| `src/host/constants.js` | Version (read from `package.json`), route paths, limits, code vocabulary, defaults, decline reasons, retired keys, bucket labels | `node:fs` |
| `src/host/classify.js` | `statusOf`, `classifyFailureDetail` (verdict + evidence), `classifyFailure` (verdict only) | constants |
| `src/host/config.js` | `Config` schema (schemastery, when resolvable), `normalize`, `configPayload`, `validateConfigPatch`, `importFromProfile` | constants, `node:path` |
| `src/host/backoff.js` | `localDelay`, `newRetryId`, `fuseSignals`, `cancellableWait`, `normalizeFailure`, `delayFor` | none |
| `src/host/stats.js` | Process-wide counters, provider-policy memory, delay buckets, bounded rings, `resetStats`, `migrate` | none |
| `src/host/sessions.js` | Per-session store: counters, chain mirror, summaries, budgets, recovery boundary, reset, LRU eviction | none |
| `src/host/policy.js` | Pure `planRetry` decision engine; `canonicalCode` | constants, classify, backoff |
| `src/host/http.js` | `sendJson`, `sendError`, `sendMethodNotAllowed`, `readJsonBody` (16 KiB, JSON-only) | constants |
| `src/host/command.js` | `/retry` parser (`parseCommand`, `parsePolicyAssignment`), result runner (`runRetryCommand`), status/policy renderers | none |
| `client.js` | Browser bundle: five-tab Settings cockpit, two in-session surfaces, polling feeds, config draft, controls, simulator, diagnostics | `react`, `@deepseek-ai/dsh-client-store` |

Rules the split preserves:

- **`policy.js` and `command.js` have no I/O and no Cordis dependency.** The loop
  and the panel's simulator therefore share one decision engine, while the
  `/retry` parser and renderers stay testable without a Harness.
- **`backoff.js`, `stats.js`, and `sessions.js` do not import `index.js`**, which
  keeps them directly unit-testable.
- **`index.js` owns every side effect**: session appends, waits, routes, command
  registration, teardown.
- **`sessions.js` is display state, not a second projection.** It is never written
  to the session and never replaces the projection that proves a durable chain.

## 3. Runtime surfaces and the slot tree

The client half registers exactly four slots. Each is inside
`ctx.slots.inject(name, () => ctx.slots.register(...))`; `settings.section.icon`
shares the `settings.section` id so it replaces the host's default glyph instead
of adding a row.

```text
settings.section                       id=unlimited-retry  order=35  label="Retry"
└─ RetryPanel                          global feed, five tabs, policy draft

settings.section.icon                  id=unlimited-retry  order=35
└─ RetryIcon                           inline SVG, no asset

conversation.input.dock                id=unlimited-retry  order=60  label="Retrying"
└─ RetryInputDock                      banner above the composer
   inject: sessionFace(sessionId)      → { hooks: { sessionFeed }, feed }

conversation.session.panel.section     id=unlimited-retry  order=200 label="Retry"
└─ RetrySessionSection                 detail section in the Session panel
   inject: sessionFace(sessionId)      → { hooks: { sessionFeed }, feed }
```

Visibility rules the components enforce:

| Surface | Returns `null` when | Why |
|---|---|---|
| `RetryInputDock` | no `session` in the snapshot | no conversation to describe |
| `RetryInputDock` | no wait and not (paused and `session.known`) | an idle banner is noise |
| `RetrySessionSection` | no `session` | no conversation |
| `RetrySessionSection` | not known and no active wait | the Session panel hides the title with an empty body (a paused process is shown in Settings, not in every session) |

The host side registers one command and six routes:

```text
commands.register({ name: "retry", input: { hint: "[status|pause|resume|retry-now|cancel-waits|policy …]" } })
webServer.register({ kind: "exact", path: "/unlimited-retry/stats",        auth: "required" })
webServer.register({ kind: "exact", path: "/unlimited-retry/config",       auth: "required" })
webServer.register({ kind: "exact", path: "/unlimited-retry/reset",        auth: "required" })
webServer.register({ kind: "exact", path: "/unlimited-retry/control",      auth: "required" })
webServer.register({ kind: "exact", path: "/unlimited-retry/simulate",     auth: "required" })
webServer.register({ kind: "exact", path: "/unlimited-retry/diagnostics",  auth: "required" })
```

Every registration is optional and isolated: no `commands` service means no
`/retry`; no `webServer` means no routes; neither affects retry behaviour.

## 4. Decision data flow

```mermaid
sequenceDiagram
    autonumber
    participant Loop as dsh-agent-loop
    participant Other as deeper recovery layers
    participant Plugin as unlimited-retry
    participant Policy as planRetry (pure)
    participant Wait as cancellableWait
    participant Session as session.append
    participant Store as sessions.js + stats.js

    Loop->>Other: agent/request-error(payload, next)
    Other-->>Loop: undefined | { kind: "retry" }
    Note over Plugin: registered last = innermost
    Loop->>Plugin: payload, next
    Plugin->>Other: next()
    Other-->>Plugin: downstream answer
    alt downstream already retried
        Plugin-->>Loop: downstream
    else nobody recovered
        Plugin->>Plugin: validate payload, aborted guard
        Plugin->>Plugin: rememberProviderPolicy
        Plugin->>Session: read chain (projection handle or fallback map)
        Plugin->>Policy: cfg, failure, turn, step, provider, retryPolicy, chain
        Policy-->>Plugin: { action: "retry", attempt, delayMs } | { action: "decline", reason }
        alt decline
            Plugin->>Store: decline row, reason bucket, terminal seen
            Plugin-->>Loop: downstream
        else retry
            Plugin->>Session: append llm/retry (before the wait)
            Plugin->>Store: recordScheduled (+ delay bucket)
            Plugin->>Wait: cancellableWait(delayMs, [turn signal, lifetime])
            Note over Wait: completed / skipped (retry now) / cancelled / aborted
            Wait-->>Plugin: outcome
            Plugin->>Store: recordOutcome
            Plugin->>Session: append llm/retry-started (only if re-sending)
            Plugin-->>Loop: { kind: "retry" }
        end
    end
```

Three guards run before the engine, in `index.js`:

1. the downstream answer wins (call `next()` first, respect `{ kind: "retry" }`);
2. a null `agent`/`failure` payload is rejected rather than dereferenced — this
   listener sits in a waterfall the loop awaits without its own catch, so a
   `TypeError` here would replace the provider's real failure;
3. an already-aborted turn or plugin declines with `aborted`.

The listener is wrapped: a thrown bug is logged and the failure is handed back to
the loop.

### Waits

`cancellableWait` returns a promise that never rejects, plus `skip()` and
`cancel()`. Its settlement is explicit (`completed`, `skipped`, `cancelled`,
`aborted`) so the caller records what happened instead of inferring it from an
abort flag. Every wait fuses the turn signal with the plugin-lifetime signal
(`AbortSignal.any` when available, a controller fallback otherwise) and removes
its listeners when it settles.

`index.js` keeps one `waits` map keyed by an opaque `waitId`; the snapshot exposes
session, attempt, code, provider, turn, step, `retryId`, `startedAt`, `delayMs`,
and a computed `remainingMs`. The panel uses the `waitId` for `retry-now` and the
`sessionId` for per-session filtering.

## 5. Session data flow

The session cockpit adds a second, **non-durable** read model. It is populated by
the same listener that makes decisions and by a `session/event` listener that only
observes.

```text
agent/request-error ──▶ recordScheduled / recordOutcome / recordDecline
                              │
                              ▼
                    sessions.js: Map<sessionId, Entry>       (max 240, LRU)
                    stats.js: process counters + rings       (global)
                              │
        ┌─────────────────────┴─────────────────────┐
        │                                           │
        ▼                                           ▼
GET /unlimited-retry/stats[?sessionId]       /retry status
  listOf() / summaryOf()                       renderStatus(summary, …)
        │
        ▼
client per-session feed (1.5 s)
  ├─ conversation.input.dock
  └─ conversation.session.panel.section
```

`session/event` adds two facts the decision path cannot see:

- **recovered**: when an `assistant/message` arrives for a turn/step in which this
  plugin had an attempt, `recordRecovered` increments the per-session and global
  counters. That is the only signal that the retried request actually succeeded.
  It also clears the chain's attempt/retryId/step/provider while keeping the turn
  budget.
- **boundaries**: `turn/start` and `turn/end` reset the chain entirely;
  `step/start` and `assistant/message` clear the identity but keep
  `turnAttempts`/`turnWaitedMs`.

The event listener also resets the fallback chain map on the same boundaries.
It does not write to the session and does not change counters on a boundary: it is
observation only.

### The session entry

```text
{
  id, createdAt, lastAt,
  scheduled, performed, skipped, cancelled, declined, recovered,
  lastCode, lastProvider, lastDelayMs, lastAttempt,
  chain: { attempt, retryId, turn, step, provider, turnAttempts, turnWaitedMs },
  recent:  Ring<24> { at, id, attempt, code, provider, turn, step, delayMs, outcome, retryId },
  declines: Ring<12> { at, code, provider, reason, detail, message, turn, step, sessionId }
}
```

`summaryOf(store, id, cfg, waits)` adds the current waits and a computed budget:

```text
budget = {
  maxAttempts, maxRetriesPerTurn, maxRetryTimePerTurnMs,
  remainingAttempts:      maxAttempts      === null ? null : max(0, maxAttempts - chain.attempt),
  remainingTurnRetries:   maxRetriesPerTurn === null ? null : max(0, maxRetriesPerTurn - chain.turnAttempts),
  remainingTurnWaitMs:    maxRetryTimePerTurnMs === null ? null : max(0, maxRetryTimePerTurnMs - chain.turnWaitedMs)
}
```

The host computes it so the three surfaces cannot disagree about "how much is
left". `null` is preserved end to end and rendered as **No limit**.

`listOf` returns only the light fields (no `waits`/`recent`/`declines`), newest
activity first, capped at 30 rows for the Overview/Sessions list. A session is
listed once it has a scheduled retry, a decline, or an active wait.

## 6. State machines

### 6.1 Retry chain state

The chain is the plugin's projected state for one session. It is stored in a
session projection (durable) or an in-process map (fallback), never in both.

```text
state = { attempt, retryId, turn, step, provider, turnAttempts, turnWaitedMs }
```

```mermaid
stateDiagram-v2
    [*] --> Empty
    Empty --> Chain: failure retried<br/>(new retryId, attempt 1)
    Chain --> Chain: same (turn, step, provider)<br/>attempt += 1, turnAttempts += 1,<br/>turnWaitedMs += delayMs
    Chain --> StepReset: step/start or assistant/message
    StepReset --> Chain: next failure<br/>(attempt 1, retryId cleared,<br/>turnAttempts and turnWaitedMs kept)
    Chain --> Empty: turn/start or turn/end
    StepReset --> Empty: turn/start or turn/end
    Empty --> Empty: failure declined<br/>(no state change)
```

Key invariants:

- A **new chain** mints a new `retryId` and starts at attempt 1. Only the chain
  that owns the exact `(turn, step, provider)` coordinates may continue an
  identity; a provider switch starts a new chain.
- Step resets clear `attempt`, `retryId`, `step`, and `provider`, but **keep**
  `turnAttempts` and `turnWaitedMs` — that is how the per-turn budget survives
  step boundaries.
- Turn resets clear everything.
- On a replay from the session log, the projection recomputes the chain from
  `llm/retry` records. `stateVersion: 5`; the registry recomputes a cached cell
  written by an older version instead of trusting it.

### 6.2 Wait state

```text
waiting ──completed──▶ performed (request re-sent)
   │
   ├──skipped────────▶ performed + skipped (retry now)
   ├──cancelled──────▶ cancelled (failure handed back)
   └──aborted────────▶ cancelled (turn or plugin stopped)
```

Only `performed` writes `llm/retry-started`. `cancelled` and `aborted` leave the
`llm/retry` record without a partner, which is the truthful representation of a
wait that happened but did not re-send.

### 6.3 Runtime controls

```text
paused=false ──pause──▶ paused=true      (new retries decline with "paused")
paused=true  ──resume─▶ paused=false
```

Pause is process-wide and survives a config-write reload (it lives in the shared
stats object). It does not cancel in-flight waits; `cancel-waits` does that.

### 6.4 Session display state

```text
(no entry) ──scheduled/decline──▶ Known { counters, chain, rings }
Known ──assistant/message for a retried step──▶ Known { recovered += 1, identity cleared }
Known ──turn boundary──▶ Known { chain cleared, counters kept }
Known ──LRU pressure──▶ evicted (only at 240 sessions)
Known ──reset──▶ (no entry)
```

`known: false` is a real state: `?sessionId=` on an unknown id returns a blank
entry with the current budget, so a cockpit can mount on a session that has not
retried yet without an error.

### 6.5 Client feed state

```text
loading ──2xx──▶ ready ──poll fails──▶ error (keeps last data) ──2xx──▶ ready
```

`consecutiveFailures` distinguishes "never reached the host" from "reached it once
and then lost it". The UI maps this to `Connecting`, `Live`, `Stale`, or
`Unreachable`, and disables controls unless it is `Live`.

## 7. Decision order

`planRetry` is pure and deterministic given `(cfg, failure, coordinates, chain,
retryPolicy, paused, random)`. First match wins:

| # | Condition | Result | `reason` |
|---|---|---|---|
| 1 | `autoRetry === false` | decline | `disabled` |
| 2 | paused | decline | `paused` |
| 3 | `retryWithoutProviderPolicy === false` and no `retryPolicy` | decline | `no-provider-policy` |
| 4 | code is always-terminal (`ABORTED`) | decline | `cancelled` |
| 5 | code in `excludeCodes` | decline | `excluded` |
| 6 | classification verdict `stop` | decline | `permanent` |
| 7 | code not retryable by evidence/all/code scope | decline | `unknown-code` |
| 8 | `attempt > maxAttempts` | decline | `attempt-limit` |
| 9 | `turnAttempts >= maxRetriesPerTurn` | decline | `turn-limit` |
| 10 | remaining turn wait budget `< 1 ms` | decline | `time-limit` |
| 11 | otherwise | retry | — |

Plus declines that only `index.js` can produce:

- `aborted` — the turn or plugin signal was already aborted when the failure
  arrived;
- `unreadable-chain` — a registered projection exists but `stateOf(session)`
  throws. The plugin does not fall back in that case: a broken projection is not
  proof that a durable write would be wrong, and the safe answer is to leave the
  failure to the loop.

`unprovable-chain` remains in the reason vocabulary for older/other hosts but is
not emitted by 6.0.0: a loop that omits turn/step/provider now retries from the
in-process ladder and simply writes no events.

The scope step deserves a note: `classification.verdict === "retry"` admits a
failure on **evidence** even when its code is not in `retryCodes`; otherwise
`retryAllCodes`, then membership in `retryCodes`, then `unknown-code`.

## 8. Classification

`classifyFailureDetail` reports the verdict *and* what produced it:

| # | Evidence | Verdict |
|---|---|---|
| 1 | code in `STREAM_CLOSED`, `MALFORMED_RESPONSE` | retry (`transient-code`) |
| 2 | transient wording in message or code | retry (`transient-message`) |
| 3 | permanent wording in message or code | stop (`permanent-message`) |
| 4 | code in the permanent-code set | stop (`permanent-code`) |
| 5 | status 408/409/425/429, or 5xx | retry (`status`) |
| 6 | any other 4xx | stop (`status`) |
| 7 | nothing | unknown (`none`) → declined unless scope admits it |

`statusOf` only accepts 400–599 and only when the digits are not part of a longer
number, so a gateway id such as `81001` or a token count is never read as a
status. When `classifyTransientFailures` is off, the classification is `unknown`
with evidence `disabled`, and the scope check decides.

## 9. Durable events and the v4 constraint

Two event types are appended, in this order:

```jsonc
// before the wait
{ "retryId": "…", "turn": 1, "step": 1, "provider": "deepseek",
  "mode": "always", "policyKey": "unlimited-retry", "retry": 1,
  "delayMs": 1200, "failure": { "message": "…", "code": "TRANSPORT" } }

// after the wait, only when the request is actually re-sent
{ "retryId": "…", "turn": 1, "step": 1, "retry": 1 }
```

DSH validates these when the session is **read** (Session format v4, the
`session-format-v3-to-v4` relationship checks): one `retryId` per
`(turn, step, provider, policyKey)` chain, attempts starting at 1 and increasing
by one, and `llm/retry-started` sharing its coordinates with the `llm/retry` it
completes. A violation does not fail the write; it makes the log unreadable later.

Consequences the code enforces:

- `recordSessionEvents` is only honoured when a projection is **registered** and
  the loop reported usable coordinates (`recordEvents = durable &&
  coordinatesValid`).
- `normalizeFailure` keeps plain JSON only (`message`, `code`, optional `status`,
  optional `providerRetryAfterMs`); branded values would be rejected by the log.
- Appends are wrapped: a rejected append never blocks the retry itself, and a
  `llm/retry-started` is never written when its `llm/retry` was not.

### 9.1 Projection status

`capabilities.sessionProjection` is a small enum, surfaced in Diagnostics:

| Value | Meaning |
|---|---|
| `registered` | The projection is live; durable events are written |
| `pending` | Registration is in flight |
| `disabled-by-config` | `recordSessionEvents: false` |
| `no-zod-schema` | `zod` could not be resolved from the profile |
| `service-absent` | The composition has no `sessionProjections` service |
| `no-handle` | Registration resolved without a reader |
| `unavailable` | Registration rejected (commonly: no `sessionData` provider) |
| `register-failed` | Registration threw synchronously |

In 0.3.0 the projection registry itself requires a `sessionData` provider mounted
**before** it (`dsh-session-data-persisted`). A composition that mounts only the
projection never instantiates it, and the missing provider shows up as
`service-absent`/`unavailable` while retries keep working.

### 9.2 Fallback ladder

When durable events cannot be written, the plugin keeps a bounded map
(`FALLBACK_LIMIT = 512`) keyed by session id, updated on each scheduled retry and
reset by the `session/event` listener on the same step/turn boundaries. Reads
re-insert the entry so eviction is LRU rather than FIFO. This path exists to keep
the feature working when the host API drifts; it never coexists with the
projection path for the same decision.

## 10. Snapshot v3

`GET /unlimited-retry/stats` returns this object. Fields are stable within 6.x;
new fields may be added.

```jsonc
{
  "schemaVersion": 3,

  // Light session rows, newest activity first, at most 30, no rings.
  "sessions": [{
    "id": "01J…", "known": true, "activeWaits": 1,
    "createdAt": "…", "lastAt": "…",
    "scheduled": 9, "performed": 8, "skipped": 1, "cancelled": 0,
    "declined": 4, "recovered": 6,
    "lastCode": "TRANSPORT", "lastProvider": "deepseek",
    "lastDelayMs": 4000, "lastAttempt": 3,
    "chain": { "attempt": 3, "retryId": "…", "turn": 7, "step": 2,
               "provider": "deepseek", "turnAttempts": 5, "turnWaitedMs": 14000 },
    "budget": { "maxAttempts": null, "maxRetriesPerTurn": 40,
                "maxRetryTimePerTurnMs": null,
                "remainingAttempts": null, "remainingTurnRetries": 35,
                "remainingTurnWaitMs": null }
  }],

  // The selected session, or null when no `?sessionId=` was given.
  "session": {
    "id": "01J…", "known": true, "activeWaits": 1,
    "waits": [ { "id": "w…", "sessionId": "01J…", "attempt": 3, "code": "TRANSPORT",
                 "provider": "deepseek", "turn": 7, "step": 2, "retryId": "r…",
                 "startedAt": "…", "delayMs": 4000, "remainingMs": 2496 } ],
    "createdAt": "…", "lastAt": "…",
    "scheduled": 9, "performed": 8, "skipped": 1, "cancelled": 0,
    "declined": 4, "recovered": 6,
    "lastCode": "TRANSPORT", "lastProvider": "deepseek",
    "lastDelayMs": 4000, "lastAttempt": 3,
    "chain": { "attempt": 3, "retryId": "…", "turn": 7, "step": 2,
               "provider": "deepseek", "turnAttempts": 5, "turnWaitedMs": 14000 },
    "budget": { "…": "same shape as a list row" },
    "recent": [ { "at": "…", "id": "w…", "attempt": 3, "code": "TRANSPORT",
                  "provider": "deepseek", "sessionId": "01J…", "turn": 7, "step": 2,
                  "delayMs": 4000, "outcome": "recovered", "retryId": "r…" } ],
    "declines": [ { "at": "…", "code": "AUTH", "provider": "deepseek",
                    "reason": "permanent", "detail": "…", "message": "…",
                    "turn": 7, "step": 2, "sessionId": "01J…" } ]
  },

  "plugin": { "name": "unlimited-retry", "version": "6.0.0", "pid": 4242,
              "mountedAt": "…", "uptimeMs": 123456, "mounts": 1 },

  "config": { "autoRetry": true, "maxAttempts": null, "initialDelayMs": 1000,
              "maxDelayMs": 60000, "jitterRatio": 0.2,
              "retryWithoutProviderPolicy": true, "classifyTransientFailures": true,
              "retryCodes": ["EMPTY_RESPONSE", "INVALID_TOOL_ARGUMENTS", "RATE_LIMIT",
                             "SERVER", "TIMEOUT", "TRANSPORT"],
              "retryAllCodes": false, "maxRetriesPerTurn": 40,
              "maxRetryTimePerTurnMs": null, "excludeCodes": [],
              "recordSessionEvents": true, "log": true, "markerFile": null },

  "runtime": { "paused": false, "pausedAt": null,
               "waitsSkipped": 0, "waitsCancelled": 0 },

  "capabilities": { "unlimited": true, "retriesEveryCode": true,
                    "canWriteConfig": true, "recordSessionEvents": true,
                    "sessionProjection": "registered", "sessionProjectionError": null,
                    "diagnostics": true, "simulate": true, "control": true },

  "ladder": {
    "local": [{ "attempt": 1, "delayMs": 1000, "clamped": false }],
    "providers": [{ "provider": "deepseek", "mode": "normal", "maxRetries": 5,
                    "retryableCodes": ["…"], "initialDelayMs": 500,
                    "maxDelayMs": 8000, "jitterRatio": 0.1,
                    "seenAt": "…", "observations": 3 }]
  },

  "codes": { "known": ["…"], "harnessRetryable": ["…"],
             "alwaysTerminal": ["ABORTED"], "recommendedExclude": ["…"],
             "defaultRetry": ["…"], "declineReasons": ["…"] },

  "stats": {
    "scheduled": 0, "performed": 0, "skipped": 0, "cancelled": 0,
    "declined": 0, "recovered": 0,
    "activeWaits": 0, "sessionsRetrying": 0,
    "lastRetryAt": null, "lastCode": null, "lastProvider": null,
    "lastDelayMs": null, "lastAttempt": 0,
    "byCode": [{ "code": "TRANSPORT", "count": 2 }],
    "byProvider": [{ "provider": "deepseek", "count": 2 }],
    "declinesByReason": [{ "reason": "permanent", "count": 1 }],
    "delayBuckets": [{ "label": "0–1 s", "count": 3 }],
    "terminalSeen": [{ "code": "AUTH", "count": 1 }],
    "recent": [{ "at": "…", "id": "w…", "attempt": 1, "code": "TRANSPORT",
                 "provider": "deepseek", "sessionId": "…", "turn": 1, "step": 1,
                 "delayMs": 1000, "outcome": "completed" }],
    "declines": [{ "at": "…", "code": "AUTH", "provider": "deepseek",
                   "reason": "permanent", "detail": "…", "message": "…",
                   "turn": 1, "step": 1, "sessionId": "…" }]
  },

  "waits": [{ "id": "…", "sessionId": "…", "attempt": 1, "code": "TRANSPORT",
              "provider": "deepseek", "turn": 1, "step": 1, "retryId": "…",
              "startedAt": "…", "delayMs": 1000, "remainingMs": 640 }]
}
```

Notes:

- `ladder.local` is 8 nominal rows computed at the jitter midpoint; `clamped` marks
  a row whose un-jittered delay reached `maxDelayMs`.
- `ladder.providers` reflects what the adapters published in **this process**; an
  empty list is honest, not a bug.
- `recent` and `declines` are newest-first rings bounded by `RECENT_LIMIT` (60);
  the per-session rings are bounded at 24 and 12.
- `stats.delayBuckets` always carries the same eight labels: `0–1 s`, `1–2 s`,
  `2–4 s`, `4–8 s`, `8–16 s`, `16–32 s`, `32–60 s`, `60 s+`.
- `stats.recovered` and `session.recovered` count an assistant message that closed
  a retried step, not a provider acknowledgment; a recovered turn can still fail
  later for an unrelated reason.
- `capabilities.retriesEveryCode` is `excludeCodes.size === 0` (no configured
  exclusions). It is **not** `retryAllCodes`; the Policy tab and the decision
  order remain the authoritative description of scope.
- `capabilities.unlimited` is `maxAttempts === null`, not "all three budgets are
  null".
- `session.budget` is computed from `chain` and the current config, so it changes
  immediately after a config write even before the chain advances.
- Counters live on `globalThis` (`Symbol.for("dsh-unlimited-retry/stats")`) and
  session entries on `Symbol.for("dsh-unlimited-retry/sessions")`, so a
  config-write reload does not reset what the operator is looking at.

## 11. The `/retry` command

`src/host/command.js` is split into a pure parser, pure renderers, and an async
runner. The runner is given dependencies by `index.js`, so it reuses the exact
functions the panel's routes use.

### 11.1 Grammar

```text
/retry
/retry status
/retry pause | resume | retry-now | cancel-waits
/retry policy
/retry policy <key>=<value> [<key>=<value> …]
```

- The first word is the verb; an empty input defaults to `status`.
- Only `policy` accepts arguments. `status pause` is an error, not a silent
  status.
- `policy` tokens without `=` are appended to the previous assignment, so
  `retryCodes=SERVER, TIMEOUT` parses as one value. This is deliberate: a code
  list reads naturally with a space after the comma.
- `policy` with no assignments renders the current policy; with assignments it
  validates and writes them.

`POLICY_KEYS` (14; `markerFile` is excluded on purpose):

| Kind | Keys | Parse |
|---|---|---|
| boolean | `autoRetry`, `retryWithoutProviderPolicy`, `classifyTransientFailures`, `retryAllCodes`, `recordSessionEvents`, `log` | `true` / `yes` / `on` / `1`, or `false` / `no` / `off` / `0` |
| `nullable-count` | `maxAttempts`, `maxRetriesPerTurn`, `maxRetryTimePerTurnMs` | `none` / `null` / `0` → `null`; otherwise an integer 1–86 400 000 |
| `count` | `initialDelayMs`, `maxDelayMs` | integer 1–86 400 000 |
| `ratio` | `jitterRatio` | number 0–1 |
| `codes` | `retryCodes`, `excludeCodes` | comma-separated, trimmed, each ≤120 chars; empty → `[]` |

The parser returns `{ verb, patch }` or `{ error }`; `runRetryCommand` returns
`{ kind: "success" | "error", text }`. Nothing throws, so a bad verb or a missing
config editor is a readable line in the transcript.

### 11.2 Execution and results

| Verb | What it calls | Result text |
|---|---|---|
| `status` | `summaryOfSession`, `runtime`, `activeWaits`, `config`, `ladder`, `listSessions` | Paused/active, waits, session counters, budget, last retry, chain, policy summary, other waiting sessions, "more" line |
| `pause` / `resume` | `applyControl` | Process-wide confirmation; notes that in-flight waits keep running |
| `retry-now` / `cancel-waits` | `applyControl` with **no** `waitId` | `affected` count, or "No retry is waiting right now." |
| `policy` (read) | `renderPolicy(config, ladder)` | Enabled, delays, attempts, per-turn limits, codes, exclusions, `retryAllCodes`, classification, first six ladder rungs |
| `policy` (write) | `validateConfigPatch` + `writeConfig` | The key/value pairs written, plus "the host reloaded the plugin" |

The command text is English; the menu description is bilingual because DSH does
not localize command descriptions. The command does not opt out of the host's
default input recording, so `policy` arguments can appear in the command run;
`markerFile` is not accepted precisely so a host path never enters that record.

### 11.3 Registration

`index.js` registers inside `ctx.inject(["commands"], …)` and wraps the effect in
a `try/catch`:

- no `commands` service → no command, everything else works;
- another plugin owns `retry` → the registration throws, the plugin logs the usage
  line, and keeps the panel and retry path intact.

## 12. HTTP surface

| Route | Methods | Body | Success |
|---|---|---|---|
| `/unlimited-retry/stats` | `GET`, `HEAD` | — | `200` snapshot v3 (optionally scoped by `?sessionId=`) |
| `/unlimited-retry/config` | `POST` | JSON patch | `200 {ok, applied}` |
| `/unlimited-retry/reset` | `POST` | `{confirm:true}` | `200 {ok, stats}` |
| `/unlimited-retry/control` | `POST` | `{action, waitId?}` | `200 {ok, action, affected, runtime, waits}` |
| `/unlimited-retry/simulate` | `POST` | failure fields | `200 {ok, decision}` |
| `/unlimited-retry/diagnostics` | `GET`, `HEAD` | — | `200 {ok, generatedAt, environment, snapshot}` |

Shared contract:

- `kind: "exact"`, `auth: "required"` — the WebServer admits the request through
  its authorization hook before the handler; the handler has no admission logic.
- Responses are JSON with `cache-control: no-store` and
  `x-content-type-options: nosniff`; `HEAD` sends headers without a body.
- Writes require `content-type: application/json` (`415`), bodies are capped at
  16 KiB (`413`), and the body must be a JSON object (`400`).
- Method mismatch is `405` with an `Allow` header.
- `409` means "this composition cannot persist here": no `configEditor`, or no
  unique Loader row with id `unlimited-retry`.
- Every handler is wrapped so a serialization failure becomes a JSON `500` rather
  than a dropped socket.

### 12.1 `?sessionId=`

- 1–200 characters, no control characters; empty, too long, or containing
  `\u0000`–`\u001f` is `400 invalid-session-id`.
- An unknown id is `200` with a blank `known: false` summary and the current
  budget; it is **not** a `404`.
- The handler reads only the plugin's own session map and wait map. It never opens
  the session store, never reads transcript events, and never resolves a session
  object.

### 12.2 Config write path

1. `readJsonBody` enforces JSON + 16 KiB + object.
2. `validateConfigPatch` rejects unknown keys, type/range-checks every field,
   de-duplicates code lists (1–120 characters each), enforces
   `maxDelayMs >= initialDelayMs` when both are present, accepts
   `resetToRecommendedExcludes: true` as an explicit preset action, and requires
   `markerFile` to be `null`, `""`, or an absolute path.
3. `configEntry` finds the unique Loader row (`ctx.fiber.entry`, else
   `editor.entries()`), refusing when it is not addressable.
4. `configEditor.edit(entry, current => ({...current, ...patch}))` persists and
   hot-reloads the host half; a failure is reported as `500` and nothing changes.

The panel sends the **complete** 15-field body, so Apply restates every key; the
`/retry` command sends only the keys it parsed. Both run through the same
validator.

### 12.3 Reset and control

- `reset` clears `stats` **and** `sessions`; pause state, mount count, and the
  provider-policy memory are kept.
- `control` accepts `pause`, `resume`, `retry-now`, `cancel-waits`; an optional
  `waitId` narrows the last two to one wait. The response re-reads the runtime and
  waits so the caller does not need a second poll.

## 13. Client architecture

### 13.1 Bundle shape

`client.js` is a CommonJS-shaped factory inside
`window.__ModuleLoader__.load({ id, factory })`:

- exports exactly `NS`, `apply`, `inject`;
- `inject = ["slots", "locale"]`;
- requires only `react` and `@deepseek-ai/dsh-client-store`;
- no JSX, no build step, no CSS file: `React.createElement` throughout and a
  `<style>` element rendered by each surface, using `--dsw-*` tokens only;
- SSR-safe: every `window`/`document`/`navigator` access is guarded, so the panel
  can be rendered by `react-dom/server` in tests and in a non-browser shell.

`apply(ctx)`:

1. registers both dictionaries (`ctx.locale.register(NS, { en, zh })`);
2. creates the global `RetryFeed` and a bounded `Map` of per-session feeds;
3. registers the four slots;
4. disposes every feed when the plugin context is torn down.

### 13.2 Feeds and polling

`RetryFeed` wraps `createSnapshotStore` and owns one poll loop:

| Property | Global page | Per-session |
|---|---|---|
| Endpoint | `/unlimited-retry/stats` | `/unlimited-retry/stats?sessionId=…` |
| Interval | 1.2 s | 1.5 s |
| Backoff on failure | `interval × 2^(failures-1)`, capped at 15 s | same |
| Hidden tab | polling paused; immediate refresh on visibility | same |
| Start/stop | ref-counted; `stop()` pauses, `dispose()` is permanent | same |
| Bound | one feed | up to 48 feeds; an idle one is evicted first when a new feed is needed |

The settings page, the Sessions detail, the input dock, and the Session-panel
section all consume the same store shape:

```text
{ status: "loading" | "ready" | "error", data, error, errorCode,
  fetchedAt, lastSuccessAt, consecutiveFailures }
```

`connectionState` maps it to `connecting` / `live` / `stale` / `unreachable`.
`stale` means the last poll failed but a previous payload exists; the UI keeps the
last snapshot and disables every control that writes.

### 13.3 Draft and save

`RetryPanel` keeps a `useDraft(serverConfig)` state machine:

- `base` is what the host last reported; `draft` is what the operator edits;
- a poll that arrives while `draft !== base` moves `base` but keeps `draft`, so an
  edit survives a poll;
- Apply posts the complete 15-field body, then `commit(body)` makes that body the
  baseline and holds it as authoritative for `SAVE_HOLD_MS` (6 s), ignoring stale
  pre-reload snapshots;
- a timer after the hold window adopts the host's latest config even if it still
  differs, so the draft cannot stay out of sync forever;
- `discard()` restores `base`; `dirty` is a canonical-key comparison, not a
  reference check.

Tab choice and Activity filters persist in `localStorage`
(`dsh.unlimitedRetry.tab`, `dsh.unlimitedRetry.activity`); policy drafts do not,
because they are not saved state.

### 13.4 Tabs and shared components

| Tab | Main blocks |
|---|---|
| Overview | header, active-policy strip, Now (waits), 4 KPIs, 3 inline-SVG charts, recent retries, recent sessions, collapsible reference ladder |
| Sessions | searchable list + selected-session detail (budget meters, chain, waits, recent, declines) |
| Policy | save bar, presets, Basics, Scope, Budgets, Advanced, Policy JSON, simulator |
| Activity | filter bar, decline reasons, recent retries, declines, counters + reset modal |
| Diagnostics | support summary, capabilities, environment, raw JSON |

Charts are hand-drawn SVG (`Sparkline`, `Histogram`, `DeclineReasonBars`), not a
chart library: no extra dependency, no layout thrash, and the marks use theme
tokens. Every list has an explicit empty state; every async block has loading and
error states; every control that writes is disabled unless
`capabilities.*` allows it **and** the feed is live.

### 13.5 Accessibility

- Tabs are a real `tablist`: roving `tabIndex`, Arrow/Home/End keys, exactly one
  `aria-selected`, and `aria-controls` only for the mounted panel.
- One polite live region per surface announces pause/resume, retry-now, save
  outcome, and connection changes; it is visually hidden with `.duSrOnly`.
- The reset and import dialogs are a self-drawn modal with a focus trap, `Esc`,
  labelled title/description, and focus return.
- Budget and wait progress use `role="progressbar"` with `aria-valuetext`; an
  unbounded meter omits `aria-valuenow` instead of claiming 0 or 100.
- Wait rows always put identity and action on separate lines; at
  `max-width: 680px` the action line may wrap, so **Retry now** is never clipped
  on a phone.

## 14. Security invariants

- **No plugin-side authorization.** All admission is the host's; routes never
  trust the client.
- **No HTML sink.** The client renders with `React.createElement` only — no JSX, no
  `dangerouslySetInnerHTML`, no `eval`. Failure messages are plain text and are
  truncated to 300 characters before they enter the stats ring.
- **Session queries are retry-only.** `?sessionId=` reads a bounded in-process map
  and validates the id; it never opens the session store or returns transcript
  content.
- **Bounded memory.** `recent`/`declines` are 60-entry rings, per-session rings are
  24/12, the session map is 240 entries, the fallback ladder is 512, the session
  feed map is 48, and request bodies are capped at 16 KiB.
- **No secrets.** The plugin never reads provider credentials. Diagnostics exposes
  versions, platform, PID, install/document paths, the snapshot, and capability
  flags. The support bundle redacts local paths; the raw payload is explicit about
  not doing so.
- **Opt-in filesystem writes.** `markerFile` is the only file the plugin writes:
  absolute paths only, one JSON line, mount time only, failures swallowed.
- **Command surface is human-only.** `/retry` is a command, not an agent tool, and
  it cannot set `markerFile`; changing spend stays a human action.
- **Failure never escapes into the loop.** The listener destructures with `typeof`
  checks, wraps session appends, and catches logging errors, because this listener
  sits in a waterfall the loop awaits without a catch of its own.

## 15. Test strategy

| File | Scope | Needs a Harness? |
|---|---|---|
| `test/host.test.mjs` | decision path through a fake Cordis context: every decline reason, evidence order, limits, `retryCodes: []`, retired keys, absolute `markerFile`, counters, all six routes, `?sessionId=` validation | no |
| `test/policy.test.mjs` | the pure decision engine and classifier: order, scopes, limits, delays, evidence | no |
| `test/command.test.mjs` | `/retry` parser and runner: every verb, key grammar, whitespace, unknown key/value, no-editor and write-failure branches, no-throw guarantee | no |
| `test/client.test.mjs` | panel registration, i18n closure in both dictionaries, five-tab matrix, empty/error/read-only states, unique DOM ids across two mounts, theme-token contract | no |
| `test/client-v6-behavior.test.mjs` | per-session feed ref-counting and lifecycle, banner/section rendering and null cases, v3 snapshot tables, control requests gated by capabilities, import/export, support-bundle redaction | no |
| `test/v6-host.test.mjs` | snapshot v3, `sessions`, `session`, `recovered`, `delayBuckets`, `stateVersion: 5`, the assistant-message recovery boundary | no |
| `test/bundle.test.mjs` | manifest, `engines`, published file set, patch completeness, icon, license, README badges/images, locale metadata | no |
| `test/projection.test.mjs` | the real `sessionData` + `sessionProjections` registry, chain identity, Session-format-v4 validation, cancellation during a wait | yes |
| `test/v5-routes.test.mjs` | the six-route contract against a real composition where available | yes |

239 tests in total, run by `node --test test/*.test.mjs`.

Design points worth keeping when adding tests:

- **Doubles must mirror the host's service graph.** 0.3.0's projection registry
  injects `sessionData`; a double that mounts only the projection silently becomes
  `service-absent`, and the test then proves the fallback path instead of the
  durable one.
- **Session doubles need `readonlyView()`** because the registry's deprecated
  registry-level `stateOf` reads through it.
- **Assert observable behaviour** (what the listener returns, what was appended,
  how long it waited) rather than internal function names.
- **Fake timers and a 1 ms delay ceiling** for timing assertions; never sleep on
  wall-clock delays in the suite.
- **A log that opens is not proof** — v4 validation runs on read, so the
  integration suite restores the session through the real format catalog.
- **Render the panel with `react-dom/server`** and assert copy/ids/ARIA on the
  markup; worth keeping because it catches a missing dictionary key or a duplicate
  id without a browser.
- **A v3 snapshot fixture** should carry `sessions`, `session`, `recovered`, and
  `delayBuckets` so the null and empty branches are exercised alongside the happy
  path.

Local commands:

```bash
npm ci
npm test
npm run test:coverage
DSH_INSTALL_DIR="$HOME/.local/lib/node_modules/@deepseek-ai/dsh" npm test
```

CI: Node 24 and 26 run the unit suite; a separate job installs
`@deepseek-ai/dsh@0.3.0-rc.4` and runs the projection and route integration
suites; a packaging job packs the tarball, asserts the published file set,
installs it into a clean project, mounts the installed host half, and proves that
`TRANSPORT` retries while `ABORTED` does not.
