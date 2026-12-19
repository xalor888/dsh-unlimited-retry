# Changelog

All notable changes to `dsh-unlimited-retry`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
semantic versioning.

## [5.0.0] — 2026-12-19

Targets DeepSeek Harness **0.3.0** (`>=0.3.0-0 <0.4.0-0`, last verified against
`0.3.0-rc.4`), Node.js `^24.22.3 || >=26.13.1`, and the React 19 client runtime.

### Breaking

- **DSH `0.2.x` is no longer supported.** `engines.dsh` moves from
  `>=0.2.3-0 <0.3.0-0` to `>=0.3.0-0 <0.4.0-0`; the host's compatibility preflight
  refuses to load this version on 0.2.x. `dsh-unlimited-retry@4.0.1` remains the
  release for 0.2.3.
- **`engines.node`** moves from `>=20` to `^24.22.3 || >=26.13.1`, matching the
  runtime DSH 0.3.0 itself requires.
- **The default retry scope grows by one code**: `retryCodes` now defaults to the
  six codes DSH 0.3.0's own default policy retries, adding
  `INVALID_TOOL_ARGUMENTS` (`MALFORMED_RESPONSE` now means a stream/protocol
  violation only).
- **`retryCodes: []` changed meaning.** It used to be indistinguishable from "not
  configured" and silently fell back to the five default codes. It now means *no
  code-only retries*: only message evidence, a retryable status, or
  `retryAllCodes` can start a retry.
- **`markerFile` accepts absolute paths only.** A relative value is ignored at
  mount with a warning and rejected by the panel (`400`); 4.x wrote it relative to
  the process working directory.
- **The snapshot schema is now v2** (`schemaVersion: 2`). Anything that read
  `/unlimited-retry/stats` must adapt: capability flags, the observed ladder, the
  code vocabulary, active waits, and split counters are new fields.
- **The panel is four tabs**, not one scrolling page: Overview, Policy, Activity,
  Diagnostics.
- **The projection state version is 4** (was 3). The registry recomputes the
  chain from the session log when it reads an older cell.
- **New endpoints appear in the HTTP surface**: `/control`, `/simulate`,
  `/diagnostics`. All routes still declare `auth: "required"`.
- **`maxRetryTimePerTurnMs` is a new config key**; a profile override that restates
  this plugin's `config` block must add it or keep the 4.x defaults.

### Added

- **A structured decision engine** (`src/host/policy.js`): `planRetry` returns
  either a retry plan (`attempt`, `delayMs`, `code`, `verdict`, `evidence`,
  `newIdentity`, `timeClamped`) or a decline with a machine-readable reason.
  It has no I/O and no Cordis dependency, so the loop and the panel's simulator
  share exactly one policy.
- **Failure classification with evidence** (`src/host/classify.js`):
  `classifyFailureDetail` reports the verdict *and* what produced it
  (`transient-code`, `transient-message`, `permanent-message`, `permanent-code`,
  `status`, `none`). Transient wording now covers `upstream_stream_interrupted`,
  `stream interrupted/closed/reset/aborted`, `connection reset/refused/closed`,
  `socket hang up`, `other side closed`, `premature close`, and `5xx` spellings.
- **The 0.3.0 failure-code vocabulary**: six default retryable codes, the two
  transient choices not retried by default (`STREAM_CLOSED`,
  `MALFORMED_RESPONSE`), and the full known-code list offered as suggestions in
  the panel.
- **`maxRetryTimePerTurnMs`**: an opt-in wall-clock waiting budget inside one turn.
  The budget counts the delays this plugin schedules, truncates a delay that would
  cross it, and declines with `time-limit` once it is spent.
- **Process-wide controls**: `pause`, `resume`, `retry-now` (per wait or all
  waits), and `cancel-waits`, exposed on `/unlimited-retry/control` and in the
  panel. Pause stops new retries and leaves in-flight waits counting down.
- **Policy simulator** on `/unlimited-retry/simulate`: run one synthetic failure
  (`code`, `message`, `provider`, `status`, `providerRetryAfterMs`,
  `providerPolicy`) through the real decision engine without touching counters,
  waits, or pause state.
- **Diagnostics export** on `/unlimited-retry/diagnostics`: environment (Node,
  platform, arch, PID, DSH version, install directory, config-document path) plus
  the complete snapshot, copyable and downloadable from the panel.
- **Snapshot v2**: `plugin` metadata, normalized `config`, `runtime` control state,
  `capabilities` (`unlimited`, `retriesEveryCode`, `canWriteConfig`,
  `recordSessionEvents`, `sessionProjection`, `sessionProjectionError`,
  `diagnostics`, `simulate`, `control`), the observed `ladder` (local rows plus
  every provider `retryPolicy` seen), the `codes` vocabulary, split `stats`, and
  `waits` with remaining time.
- **Split counters**: `scheduled`, `performed`, `skipped`, `cancelled`, and
  `declined` are separate numbers, so a cancelled wait is no longer reported as a
  performed retry.
- **A decline ledger**: every failure left to the loop is recorded with its code,
  provider, reason, detail, truncated message, turn, step, and session. The panel
  translates all reason codes — including `time-limit`, `no-provider-policy`,
  `unreadable-chain`, and `aborted` — with filters by code and provider and a
  *Retry this code* shortcut.
- **Provider-policy awareness**: the `retryPolicy` carried by
  `agent/request-error` is remembered per provider (mode, `maxRetries`,
  `retryableCodes`, delays, last seen, observation count) and shown in the panel,
  so the ladder reflects the policies actually in force instead of a hard-coded
  1–5.
- **Host modules**: the monolithic `index.js` was split into
  `src/host/{constants,classify,config,backoff,stats,policy,http}.js`, leaving
  `index.js` with lifecycle, projection, listener, routes, and teardown. The
  package now ships `src/` and `CHANGELOG.md`.
- **`CHANGELOG.md`** and **`docs/ARCHITECTURE.md`**.
- **Locale metadata** updated to describe the policy-aware behaviour in both
  languages.

### Fixed

- `retryAllCodes` was listed as a retired key while being a current one, so every
  mount logged a false "removed in 2.0.0" warning.
- `retryCodes: []` silently reverted to the default five codes, making the panel's
  most restrictive setting unreachable.
- The panel's poll could stop permanently: `stop()` was used for both unmount and
  disposal and latched a `disposed` flag that `start()` never cleared. `stop()` now
  only clears the timer, `start()` resets the flag, and `dispose()` is the only
  permanent stop.
- `markerFile` was accepted as any string; a relative path was written relative to
  the process working directory. It is now absolute-only, validated in both the
  mount path and the config write path.
- A wait cancelled during its delay was still counted as performed and listed in
  "recent retries".
- Reaching the per-step attempt limit or the per-turn ceiling produced no decline
  record; both now record `attempt-limit` / `turn-limit`, and the time budget adds
  `time-limit`.
- The fallback ladder could evict an active session because `Map.set` does not
  refresh insertion order; a read now re-inserts, making it LRU rather than FIFO.
- The panel could adopt a stale config after a save (the first polls still carried
  the pre-reload values). The submitted body is held as the baseline for a short
  window.
- Panel DOM ids collided when the section mounted twice; every id is now prefixed
  with `React.useId()`.
- Missing i18n keys (the `retryCodes` aria-label and several decline reasons,
  including `unprovable-chain`) rendered raw identifiers in Chinese.
- The host half stopped writing durable events and declined with
  `unprovable-chain` when the loop omitted turn/step/provider. It now retries from
  an in-process ladder and writes no events, which keeps the feature alive without
  guessing an identity.

### Changed

- `agent/request-error` handling still calls `next()` first and respects a
  downstream `retry`; the plugin remains the innermost listener.
- Durable event ordering is unchanged and deliberate: `llm/retry` before the
  cancellable wait, `llm/retry-started` after it, `mode: "always"`, `policyKey:
  "unlimited-retry"`.
- Chain identity is `(turn, step, provider)`, still minting one `retryId` per chain
  and starting every new chain at attempt 1.
- Config writes are stricter: unknown keys are rejected, numeric fields are
  range-checked, `maxDelayMs >= initialDelayMs` is enforced when both are present,
  and `resetToRecommendedExcludes` is an explicit action rather than a magic value.
- Request bodies are capped at 16 KiB (was 8 KiB); `content-type:
  application/json` is still required, responses stay `no-store` + `nosniff`.
- The panel's reads, writes, and controls go through the six named routes, and the
  page keeps unsaved edits across polls.
- `retryCodes` is normalized to an upper-case, de-duplicated set at both mount and
  write time.

### Tests

- New coverage for the decision matrix (every decline reason, evidence order,
  `retryCodes: []`, `retryAllCodes`, exclusions, attempt/turn/time limits), the
  snapshot v2 shape and capabilities, all six routes (methods, body limits,
  validation, reset confirmation, control actions, simulate isolation, diagnostics
  redaction surface), retired-key silence, absolute `markerFile` validation,
  version/engines/Node/React declarations, and the published file set.
- Panel tests cover registration, i18n key closure in both dictionaries, the four
  tabs, empty/error/read-only states, unique DOM ids across two mounts, and the
  feed's start/stop/restart lifecycle.
- Integration tests now mount `dsh-session-data-persisted` **before**
  `dsh-session-projection` (0.3.0 makes `sessionData` a hard dependency) and add
  `readonlyView()` to the session double, so projection, chain-identity, and
  Session-format-v4 assertions run against the real registry again.
- CI runs the suite on Node 24 and 26, plus an integration job that installs
  DSH `0.3.0-rc.4` and runs the projection and route suites against it.

### Docs

- `README.md` / `README.zh.md` rewritten: compatibility matrix, the 4.x → 5.0
  migration list with commands, the policy-aware ladder, failure evidence,
  per-turn budgets, the four-tab panel guide, configuration reference, decision
  order, all six endpoints, security/limits, development and CI, and a
  troubleshooting section for the panel, the host half, client caches, the
  `sessionData` prerequisite, and the projection status field.
- `docs/ARCHITECTURE.md` added: module responsibilities, state machine, request
  sequence, decision order, snapshot schema, endpoint contracts, and test strategy.
- The DSH badge now states `>=0.3.0-0 <0.4.0-0`, matching `engines.dsh`.

## 4.x

### [4.0.1] — 2026-11-22

- The panel could not write any policy change on DSH 0.2.3: the host returned
  "this composition exposes no browser admission service". DSH 0.2.3 replaced
  `connection.requestRejection` with WebServer-owned admission; the routes now
  declare `auth: "required"` and the handler performs no check, so Apply, the
  recommended preset, and Reset work again — on the Settings page and on the
  bundle's own page in Plugins.

### [4.0.0] — 2026-11-22

**Breaking: DSH >= 0.2.3, and retry chains are written correctly.**

- Fixed issue #1: 3.1.0 reset the attempt count at a step boundary but kept its
  `retryId`, so a second step in the same turn reused an identity the Session
  format reserves for another chain. The stored log then failed to open
  (`must keep one retryId per policy chain`). The chain key is now
  `(turn, step, provider)`.
- A registered session projection must prove the chain before any durable event is
  written; when it cannot, the plugin retries without events instead of guessing an
  attempt number.
- Uses the 0.2.3 retention handle for reads and bumps the projection state version
  to 3.
- Declares its own settings page, so 0.2.3 offers it in Settings and on the bundle
  row in Plugins.
- Sessions already corrupted by 3.1.0 are not repaired by installing 4.0.0; only
  new writes are safe.

## 3.x

### [3.1.0] — 2026-11-15

3.0.0 fixed over-retry by allowing only five codes — and over-corrected: a provider
that namespaces its errors never matches a literal, so that provider stopped being
retried at all.

- An unfamiliar code is now judged by its message: rate/concurrency limits,
  timeouts, connection failures, and 5xx retry; invalid argument, context overflow,
  auth, quota, and other 4xx stay terminal.
- The reported `CodeArts: Invalid Argument` 400 stays terminal — the bytes are
  wrong, so the same bytes get the same 400.
- Every refusal is listed in the panel with its reason and original message, and
  each row offers *Retry this code too*.
- `classifyTransientFailures` turns the message reading off for code-only judging.

### [3.0.0] — 2026-11-14

**Breaking: the retry scope was inverted.** 2.x retried *every* code except a
cancellation, which meant an adapter that could not classify a stream error
(`PI_AI_ERROR`, which also covers its non-retryable states) was retried with no
ceiling.

- Default is now the Harness's own retryable set (`EMPTY_RESPONSE`, `RATE_LIMIT`,
  `SERVER`, `TIMEOUT`, `TRANSPORT`). Anything else — including an unclassified
  code — is left to the loop.
- `retryCodes` and `retryAllCodes` make the scope explicit and reversible;
  `excludeCodes` still wins over both.
- `maxRetriesPerTurn` (default 40) stops a fault that survives every step.

## 2.x

### [2.5.1] — 2026-11-08

- Infrastructure release. The release workflow publishes through npm **trusted
  publishing** (GitHub OIDC) instead of a static token, so no credential is stored
  and the long-lived bypass-2FA token is gone.

### [2.5.0] — 2026-11-08

- The ladder's last row printed the plugin's first delay beside a label naming the
  ceiling.
- "Sessions retrying" dropped to zero while a wait was still running when two
  failures for one session waited at once.
- Install instructions: both surfaces have the plugin manager, so the desktop
  client installs from **Plugins → Add plugin**.

### [2.4.1] — 2026-11-01

- Adapted the projection reader to the 0.2.2 registration shape.

### [2.4.0] — 2026-10-25

- Replaced the icon with a computed vector mark.

### [2.3.2] — 2026-10-25

- Exercised the corrected release verification.

### [2.3.1] — 2026-10-25

- Verified the release workflow publishes with an automation token.

### [2.3.0] — 2026-10-25

- Published the DSH compatibility declaration (`engines.dsh`) and the market icon.

## 1.x

1.x retried every failure with no code scope and no per-turn ceiling. It is
superseded; the 3.0.0 notes explain why the scope was inverted.

[5.0.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v4.0.1...v5.0.0
[4.0.1]: https://github.com/xalor888/dsh-unlimited-retry/compare/v4.0.0...v4.0.1
[4.0.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v3.1.0...v4.0.0
[3.1.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.5.1...v3.0.0
[2.5.1]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.5.0...v2.5.1
[2.5.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.4.1...v2.5.0
[2.4.1]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.4.0...v2.4.1
[2.4.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.3.2...v2.4.0
[2.3.2]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.3.1...v2.3.2
[2.3.1]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v2.2.0...v2.3.0
