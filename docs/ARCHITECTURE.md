# Architecture

How `dsh-unlimited-retry` 5.0.0 is put together: which module owns what, how one
failed model request becomes a decision, how the retry chain stays readable in the
session log, and what the panel is allowed to see.

Audience: someone changing the plugin, reviewing it, or debugging a decision.
For installation and configuration, read the [README](../README.md).

## 1. Position in the DSH runtime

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
| `index.js` | Cordis lifecycle: config normalization, mount reporting, projection registration, `agent/request-error` listener, wait tracking, route mounting, settings-page declaration, teardown | every `src/host/*` module |
| `src/host/constants.js` | Version (read from `package.json`), route paths, limits, code vocabulary, defaults, decline reasons, retired keys | `node:fs` |
| `src/host/classify.js` | `statusOf`, `classifyFailureDetail` (verdict + evidence), `classifyFailure` (verdict only) | constants |
| `src/host/config.js` | `Config` schema (schemastery, when resolvable), `normalize`, `configPayload`, `validateConfigPatch`, `importFromProfile` | constants, `node:path` |
| `src/host/backoff.js` | `localDelay`, `newRetryId`, `fuseSignals`, `cancellableWait`, `normalizeFailure`, `delayFor` | none |
| `src/host/stats.js` | Process-wide counters, provider-policy memory, bounded rings, `resetStats` | none |
| `src/host/policy.js` | Pure `planRetry` decision engine; `canonicalCode` | constants, classify, backoff |
| `src/host/http.js` | `sendJson`, `sendError`, `sendMethodNotAllowed`, `readJsonBody` (16 KiB, JSON-only) | constants |
| `client.js` | Browser bundle: four-tab Settings panel, polling feed, config draft, controls, simulator, diagnostics | `react`, `@deepseek-ai/dsh-client-store` |

Rules the split preserves:

- **`policy.js` has no I/O and no Cordis dependency.** The loop and the panel's
  simulator therefore share exactly one implementation of the decision.
- **`backoff.js` and `stats.js` do not import `index.js`**, which keeps them
  directly unit-testable.
- **`index.js` owns every side effect**: session appends, waits, routes, teardown.

## 3. Decision data flow

```mermaid
sequenceDiagram
    autonumber
    participant Loop as dsh-agent-loop
    participant Other as deeper recovery layers
    participant Plugin as unlimited-retry
    participant Policy as planRetry (pure)
    participant Wait as cancellableWait
    participant Session as session.append

    Loop->>Other: agent/request-error(payload, next)
    Other-->>Loop: undefined | { kind: "retry" }
    Note over Plugin: registered last = innermost
    Loop->>Plugin: payload, next
    Plugin->>Other: next()
    Other-->>Plugin: downstream answer
    alt downstream already retried
        Plugin-->>Loop: downstream
    else nobody recovered
        Plugin->>Plugin: validate payload, abort, ABORTED, excludes
        Plugin->>Session: read chain (projection handle or fallback map)
        Plugin->>Policy: cfg, failure, turn, step, provider, retryPolicy, chain
        Policy-->>Plugin: { action: "retry", attempt, delayMs } | { action: "decline", reason }
        alt decline
            Plugin->>Plugin: record decline (code, reason, detail)
            Plugin-->>Loop: downstream
        else retry
            Plugin->>Session: append llm/retry (before the wait)
            Plugin->>Wait: cancellableWait(delayMs, [turn signal, lifetime])
            Note over Wait: completed / skipped (retry now) / cancelled / aborted
            Wait-->>Plugin: outcome
            Plugin->>Session: append llm/retry-started (only if re-sending)
            Plugin-->>Loop: { kind: "retry" }
        end
    end
```

### Waits

`cancellableWait` returns a promise that never rejects, plus `skip()` and
`cancel()`. Its settlement is explicit (`completed`, `skipped`, `cancelled`,
`aborted`) so the caller records what happened instead of inferring it from an
abort flag. Every wait fuses the turn signal with the plugin-lifetime signal
(`AbortSignal.any` when available, a controller fallback otherwise) and removes
its listeners when it settles.

The panel keeps one row per active wait: session, attempt, code, provider, delay,
remaining milliseconds, and the opaque `waitId` used by `retry-now`.

## 4. State machine

### 4.1 Retry chain state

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
    Empty --> Empty: failure declined\n(no state change)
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
  `llm/retry` records. `stateVersion: 4`; the registry recomputes a cached cell
  written by an older version instead of trusting it.

### 4.2 Wait state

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

### 4.3 Runtime controls

```text
paused=false ──pause──▶ paused=true      (new retries decline with "paused")
paused=true  ──resume─▶ paused=false
```

Pause is process-wide and survives a config-write reload (it lives in the shared
stats object). It does not cancel in-flight waits; `cancel-waits` does that.

## 5. Decision order

`planRetry` is pure and deterministic given `(cfg, failure, coordinates, chain,
retryPolicy, paused, random)`. Before it runs, `index.js` applies three guards:
the downstream answer wins; a null payload field is rejected rather than
dereferenced; and an already-aborted turn/plugin declines with `aborted`.

Then, first match wins:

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

Plus one decline that only `index.js` can produce: `unreadable-chain`, when the
registered projection exists but `stateOf(session)` throws. The plugin does not
fall back in that case — a broken projection is not proof that a durable write
would be wrong, and the safe answer is to leave the failure to the loop.

`unprovable-chain` remains in the reason vocabulary for older/other hosts but is
not emitted by 5.0.0: a loop that omits turn/step/provider now retries from the
in-process ladder and simply writes no events.

### 5.1 Classification (`classifyFailureDetail`)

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
number, so a gateway id such as `81001` or a token count is never read as a status.
When `classifyTransientFailures` is off, the classification is `unknown` with
evidence `disabled`, and the scope check decides.

## 6. Session events and the v4 constraint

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
- Appends are wrapped: a rejected append never blocks the retry itself.

### 6.1 Projection status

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
projection never instantiates it, and every symptom above appears as
`service-absent`/`unavailable` while retries keep working.

### 6.2 Fallback ladder

When durable events cannot be written, the plugin keeps a bounded map
(`FALLBACK_LIMIT = 512`) keyed by session id, updated on each scheduled retry and
reset by a `session/event` listener on the same step/turn boundaries. Reads
re-insert the entry so eviction is LRU rather than FIFO. This path exists to keep
the feature working when the host API drifts; it never coexists with the
projection path for the same decision.

## 7. Snapshot v2

`GET /unlimited-retry/stats` returns this object. Fields are stable within 5.x;
new fields may be added.

```jsonc
{
  "schemaVersion": 2,
  "plugin": { "name": "unlimited-retry", "version": "5.0.0", "pid": 4242,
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
    "scheduled": 0, "performed": 0, "skipped": 0, "cancelled": 0, "declined": 0,
    "activeWaits": 0, "sessionsRetrying": 0,
    "lastRetryAt": null, "lastCode": null, "lastProvider": null,
    "lastDelayMs": null, "lastAttempt": 0,
    "byCode": [{ "code": "TRANSPORT", "count": 2 }],
    "byProvider": [{ "provider": "deepseek", "count": 2 }],
    "declinesByReason": [{ "reason": "permanent", "count": 1 }],
    "terminalSeen": [{ "code": "AUTH", "count": 1 }],
    "recent": [{ "at": "…", "attempt": 1, "code": "TRANSPORT", "provider": "deepseek",
                 "sessionId": "…", "turn": 1, "step": 1, "delayMs": 1000,
                 "outcome": "completed" }],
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
  the underlying stats object keeps the same bound.
- `stats.recent.outcome` is the wait outcome, so a cancelled wait appears as
  `cancelled` instead of being counted as performed.
- Counters live on `globalThis` (`Symbol.for("dsh-unlimited-retry/stats")`), so a
  config-write reload does not reset what the operator is looking at.

## 8. HTTP surface

| Route | Methods | Body | Success |
|---|---|---|---|
| `/unlimited-retry/stats` | `GET`, `HEAD` | — | `200` snapshot v2 |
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
- Routes are mounted through `ctx.inject(["webServer"], …)`; without a Web server
  the plugin simply has no routes and retries normally.

### 8.1 Config write path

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

## 9. Security invariants

- **No plugin-side authorization.** All admission is the host's; routes never trust
  the client.
- **No HTML sink.** The client renders with `React.createElement` only — no JSX, no
  `dangerouslySetInnerHTML`, no `eval`. Failure messages are plain text and are
  truncated to 300 characters before they enter the stats ring.
- **Bounded memory.** `recent`/`declines` are 60-entry rings, the fallback ladder is
  512 entries, config code lists are length-checked, and request bodies are capped.
- **No secrets.** The plugin never reads provider credentials. Diagnostics exposes
  versions, platform, PID, install/document paths, the snapshot, and capability
  flags — nothing that authenticates anything.
- **Opt-in filesystem writes.** `markerFile` is the only file the plugin writes:
  absolute paths only, one JSON line, mount time only, failures swallowed.
- **Failure never escapes into the loop.** The listener destructures with `typeof`
  checks, wraps session appends, and catches logging errors, because this listener
  sits in a waterfall the loop awaits without a catch of its own. A thrown
  `TypeError` here would replace the provider's real failure.

## 10. Test strategy

| File | Scope | Needs a Harness? |
|---|---|---|
| `test/host.test.mjs` | decision path through a fake Cordis context: every decline reason, evidence order, limits, `retryCodes: []`, retired keys, absolute `markerFile`, counters, all six routes | no |
| `test/client.test.mjs` | panel registration, i18n closure (every `t()` key in both dictionaries), four tabs, empty/error/read-only states, unique DOM ids across two mounts, feed start/stop/restart | no |
| `test/bundle.test.mjs` | manifest, `engines`, published file set, patch completeness, icon, license, README badge/engines agreement | no |
| `test/projection.test.mjs` | the real `sessionData` + `sessionProjections` registry, chain identity, Session-format-v4 validation, cancellation during a wait | yes |
| `test/v5-routes.test.mjs` | the 5.0 route surface against a real composition where available | yes |

Design points worth keeping when adding tests:

- **Doubles must mirror the host's service graph.** 0.3.0's projection registry
  injects `sessionData`; a double that mounts only the projection silently becomes
  `service-absent`, and the test then proves the fallback path instead of the
  durable one.
- **Session doubles need `readonlyView()`** because the registry's deprecated
  registry-level `stateOf` reads through it.
- **Assert observable behaviour** (what the listener returns, what was appended,
  how long it waited) rather than internal function names.
- **Use fake timers or a 1 ms delay ceiling** for timing assertions; never sleep on
  wall-clock delays in the suite.
- **A log that opens is not proof** — v4 validation runs on read, so the integration
  suite restores the session through the real format catalog.

Local commands:

```bash
npm ci
npm test
npm run test:coverage
DSH_INSTALL_DIR="$HOME/.local/lib/node_modules/@deepseek-ai/dsh" npm test
```

CI: Node 24 and 26 run the unit suite; a separate job installs
`@deepseek-ai/dsh@0.3.0-rc.4` and runs the integration suites; a packaging job
packs the tarball, asserts the published file set, installs it into a clean
project, mounts the installed host half, and proves that `TRANSPORT` retries while
`ABORTED` does not.
