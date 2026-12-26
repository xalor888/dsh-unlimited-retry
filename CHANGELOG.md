# Changelog

All notable changes to `dsh-unlimited-retry`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
semantic versioning.

## [6.2.0] — 2026-12-26

Host adaptation to the DeepSeek Harness 0.4 line, plus one design system for every
surface. The snapshot (`schemaVersion: 3`), the projection state version (5), and
all 15 config keys are unchanged.

**Final release; the repository is archived and no longer maintained.** DeepSeek
Harness 0.4 now ships a built-in per-provider retry policy (Settings → Models →
provider → Retry policy) with an `always` mode that retries every failed request
until success or cancellation.

### Added

- **DSH 0.4 support.** `engines.dsh` is now
  `>=0.3.0-0 <0.4.0-0 || >=0.4.0-alpha.2 <0.5.0-0`. The suite runs against a real
  0.4.0-alpha.2 host; earlier 0.4 prereleases are not claimed.
- **Pause / resume in the Session-panel section.** The section header carries the
  live state and the same process-wide control the composer card offers.

### Changed

- **The request-failure event.** DSH 0.3.0-rc.4 renamed `agent/request-error` to
  `agent/request-finish`, which now fires for successful requests as well, with the
  provider under `config` and the failure under `reason`. The plugin registers
  both names and acts only on a payload that carries a failure, so earlier 0.3
  hosts keep working and a success is never re-sent.
- **One rounded design system.** The composer card, the Session-panel section, and
  the Settings page share a radius scale, card surfaces, and inset progress
  tracks. The Settings header is a card with the plugin mark; tables sit in a
  bordered, rounded container; the Sessions tab is a list beside the detail pane on
  wide screens and stacks below 680px.
- **The composer card reads as a status card.** A tinted state dot, the attempt
  line as a chip, the countdown in its own tile, and a 6px inset progress bar.
- **The radius scale is the host's.** Corners come from `--dsw-radius-*` and the
  Settings cards from the host's settings-card fill and stroke, so a retheme
  moves the plugin with it. Inset tiles use the host's interactive fill, which
  stays visible in light mode where every background layer is the same white.

### Fixed

- A control request the host refused was announced to screen readers only; the
  composer card now shows it.
- The composer card's progress bar was decorative; it now reports its value.
- The Session-panel section showed three counters in a two-column grid when
  nothing was waiting; the waiting counter is always present.
- **Activity tables collapsed at the Settings width.** Eight columns in a ~500px
  column broke codes and providers into one-letter lines. Below 640px of table
  width each row becomes a wrapping line of labelled values (a container query,
  so it follows the panel, not the window).
- **A not-retried row squeezed its code.** A long reason took the whole row and
  left `AUTH` one letter per line, in the Sessions tab and in the Session-panel
  section. The code now keeps its width and the reason wraps.

## [6.1.1] — 2026-12-19

Copy pass over the 6.1.0 panel, following the rule that an interface shows what
the user can do instead of explaining itself.

### Changed

- Field hints are one consequence each, not a sentence of rationale:
  "Off hands failures to the agent loop", "Empty means no limit; resets each
  step", "All but cancellations and exclusions", "These go back to the loop".
- The duplicated session summary beside the tag row is gone; the tags already say
  it.
- Card hints that restated their card are removed (waits, reference ladder,
  declines-by-reason, support bundle, simulator).
- "Retry is off. Failures go straight back to the agent loop." became "Failures go
  straight to the agent loop." — the disabled pill already says retry is off.

## [6.1.0] — 2026-12-19

UI revision of the 6.0.0 cockpit, after using it in a real session. No host or
config change: the retry engine, the snapshot shape (v3), the projection state
version (5), and all 15 keys are identical to 6.0.0.

### Changed

- **The banner is two rows, not six columns.** State, wait identity and countdown
  on one line; the three budgets as one text line; a 2px progress bar along the
  bottom edge. `Retry now` and `Pause` no longer squeeze into vertical text at
  564px.
- **Budgets lost their mini bars.** An unlimited dimension reads **No limit** and
  draws nothing; the two bounded ones keep a 3px bar under their value.
- **The Session-panel section leads with four counters** (`retried`, `recovered`,
  `not retried`, `waiting`) instead of tags plus a summary sentence. The wait list
  only renders when something is waiting; the chain line only when a chain exists.
- **Display is a setting.** *Policy → Display* toggles the composer banner and the
  Session-panel section per browser (`localStorage`), and the banner's **×** hides
  itself. Neither touches the host config or another browser.
- **Settings pages stopped explaining themselves.** Duplicated page headings and
  the descriptive hints above cards are gone; the tab label names the page. The
  hints that remain are one short line about a consequence the user would
  otherwise get wrong.
- **Switches match the host**: 36×20, business accent when on.
- **Preset cards state a count** ("6 settings change") instead of a paragraph of
  per-field diffs; the full diff is still in the draft summary below.
- **`/retry status` reports `disabled`**, and `/retry policy` rejects a
  `maxDelayMs` below `initialDelayMs` before writing.

### Fixed

- A session whose only state was a paused process grew a Session-panel section
  with nothing in it. It now appears only for a session this plugin has retried.

## [6.0.0] — 2026-12-19

Targets the same DeepSeek Harness line as 5.0.0 (`>=0.3.0-0 <0.4.0-0`, last
verified against `0.3.0-rc.4`), Node.js `^24.22.3 || >=26.13.1`, and the React 19
client runtime.

This release is about **where** retry state is shown and **whether the numbers
are truthful**, not about changing what gets retried. The decision engine,
failure codes, durable-event ordering, and all 15 config keys are unchanged, so a
5.x configuration needs no edit.

### Breaking

- **The snapshot schema is now v3** (`schemaVersion: 3`). The change is additive
  — every version-2 field keeps its name and meaning — but the version number
  moved because readers should know the document grew. New fields: `sessions[]`
  (bounded per-session summaries), `session` (the selected session, or `null`),
  `stats.recovered`, and `stats.delayBuckets`.
- **The projection state version is 5** (was 4). The registry recomputes the
  chain from the session log when it reads a cell written by an older version.
- **The panel was rebuilt** into five tabs plus two in-session surfaces. The
  simulator moved from Diagnostics to Policy, and the Diagnostics tab now leads
  with a support bundle. A cached 5.x client keeps rendering against a 6.0.0 host
  (it only reads fields it knows), but it will not show the Sessions tab, the
  session cockpit, or the new counters until the page is hard-reloaded.

### Added

- **A session cockpit.** Two new client surfaces read one per-session view:
  `conversation.input.dock` (a retry banner above the input) and
  `conversation.session.panel.section` (a Retry section in the Session panel).
  The banner names the state, the first wait, the other waits, the three budget
  meters, the remaining delay, and the controls (**Retry now**, **Pause/Resume**).
  The section carries the session's counters, budgets, waits, chain, recent
  retries, and declines. Both return `null` when there is nothing to say, so an
  idle conversation gains no vertical space.
- **A per-session store** (`src/host/sessions.js`): bounded at 240 sessions, 24
  retry rows and 12 declines per session, with LRU eviction, per-session
  counters (`scheduled`, `performed`, `skipped`, `cancelled`, `declined`,
  `recovered`), last-retry facts, chain state, and a computed `budget`
  (`remainingAttempts`, `remainingTurnRetries`, `remainingTurnWaitMs`).
- **`GET /unlimited-retry/stats?sessionId=…`**: the per-session view. The id is
  validated (1–200 characters, no control characters); an unknown id returns a
  blank, `known: false` summary instead of an error. The response carries only
  retry metadata this plugin already holds — never transcript content.
- **A Sessions tab**: a searchable, active-first list plus a detail pane with
  budget meters, chain coordinates, waits (with **Retry now**), recent retries,
  and declines, polled from `?sessionId=` every 1.5 s.
- **Five tabs**: Overview, Sessions, Policy, Activity, Diagnostics. Tab choice
  and Activity filters persist in the browser.
- **Truthful state**: reachability (`Live`, `Stale`, `Unreachable`,
  `Connecting`) and run state (`Retrying`, `Paused`, `Disabled`, `Idle`,
  `Unknown`) are separate pills. A green `Live` can no longer hide a disabled
  policy, a pause, or an old snapshot; a stale snapshot stays on screen with its
  controls disabled.
- **Budgets as first-class UI**: per-step attempts, per-turn retries, and per-turn
  waiting time each get a meter in the banner, the Session panel, and the Sessions
  detail; Overview summarizes the same three numbers in its active-policy strip.
  `null` renders as **No limit**, never as zero or a full bar.
- **`recovered`**, process-wide and per session: incremented when a successful
  assistant message closes a step in which this plugin had retried, and shown in
  Overview, Sessions, Activity, and the support bundle.
- **`delayBuckets`**: a fixed eight-bucket histogram of scheduled delays (`0–1 s`
  through `60 s+`), rendered as Overview's delay distribution.
- **Policy presets**: Safe (8 per step, 20 per turn, 15 min wait), Balanced (no
  per-step limit, 40 per turn, no wait limit), Unlimited (no attempt, turn, or
  time limit), plus Custom. A preset only edits the six budget/delay keys in the
  draft and shows the diff; it never changes the retry scope or advanced
  switches.
- **Policy JSON import/export**: export all 15 fields, or paste an object to
  validate it into the draft. Import checks known keys, types, ranges, code
  lists, the delay order, and absolute marker paths, and lists every problem
  before it edits anything.
- **The `/retry` command** (`src/host/command.js`): `status`, `pause`, `resume`,
  `retry-now`, `cancel-waits`, and `policy [<key>=<value> …]`. The parser is pure
  and never throws; `policy` writes through the same config editor the panel
  uses, accepts 14 keys (all but `markerFile`), and tolerates spaces after commas
  in code lists. Registration is optional: without a `commands` service, or when
  another plugin owns `/retry`, only the command is lost.
- **A support bundle** on Diagnostics: plugin identity, client feed status,
  capabilities, projection status, policy, split counters, recent retries, recent
  declines, and the raw diagnostics payload, with local paths redacted. Raw JSON
  remains available for copy/download.
- **Settings nav icon** drawn inline (no extra asset).

### Fixed

- **The ladder's "current" rung** now highlights the attempt actually in flight
  (or the last one) instead of the first row; rows are truncated to
  `maxAttempts`, and the `capped` tag is emitted once.
- **"Live" no longer hides the truth.** Disabled, paused, and stale states have
  their own copy, and controls are disabled while the host is unreachable or
  stale. A paused process also explains itself when no wait is in flight.
- **The save race is closed.** After Apply, the submitted body becomes the
  baseline for six seconds, so the pre-reload polls cannot revive "unsaved"; the
  draft survives polls across tabs, and focus returns to the save status.
- **The mobile wait row** splits identity and action onto separate lines, so a
  narrow pane keeps **Retry now** reachable instead of clipping it.
- **The dock and the Session-panel section stay hidden when idle**, including the
  "no session" and "nothing waiting, not paused" cases, instead of rendering an
  empty shell.
- **Poll lifecycle is ref-counted**: a stopped feed can start again when the
  operator returns to the page, while disposal stays permanent; the settings page
  and both session surfaces on one session share a single loop.
- **Reset counters** now clears per-session activity as well as the global rings;
  the pause state is still kept.

### Changed

- Panel terminology is consistent and less absolute: **Waiting**, **Recovered**,
  **Not retried** (instead of "declined"), **No limit** (instead of a number that
  looks like one). Chinese labels are `总览 / 会话 / 策略 / 记录 / 诊断`, matching
  the tab ids.
- Overview is ordered by what an operator needs first: active policy, waits,
  KPIs, charts, recent retries, recent sessions, then the collapsed reference
  ladder.
- The simulator now lives in Policy, uses the **saved** policy (not the draft),
  and can prefill the latest decline.
- Activity gains a time-window filter, an outcome filter, and decline bars by
  reason, in addition to code/provider/search.
- Diagnostics is reorganized around a copyable support summary; capabilities are
  tags, environment is a table, and the raw JSON is collapsed by default.
- `/stats` keeps its exact path and methods; the session view is a query
  parameter, not a new route. All six routes still declare `auth: "required"`,
  accept JSON writes only, and cap bodies at 16 KiB.
- The DSH range, Node range, config keys, defaults, decision order, event
  ordering, and `policyKey` namespace are unchanged from 5.0.0.

### Tests

- The suite now has **239 tests across nine files**. New coverage:
  `test/command.test.mjs` (every verb, key grammar, whitespace in code lists,
  unknown keys/values, no-editor and write-failure branches, no-throw parser),
  `test/v6-host.test.mjs` (snapshot v3, `sessions`, `session`,
  `?sessionId` validation, `recovered`, `delayBuckets`, `stateVersion: 5`), and
  `test/client-v6-behavior.test.mjs` (per-session feed ref-counting, banner and
  section rendering plus their null cases, five-tab state matrix, import/export,
  support bundle redaction, control requests gated by capabilities).
- Existing suites were extended for five tabs, the new snapshot fields, the
  projection state version, and the extra counter.
- CI still runs Node 24 and 26, mounts a real DSH `0.3.0-rc.4` for the projection
  and route suites, and verifies the packed tarball.

### Docs

- `README.md` / `README.zh.md` rewritten: 6.0.0 compatibility and migration, the
  session cockpit and its visibility rules, the five-tab panel guide, `/retry`
  with a policy-key table and copyable examples, units, presets, budget
  tradeoffs, the v3 snapshot changes, and troubleshooting for the new surfaces.
- `docs/ARCHITECTURE.md` rewritten for the new modules, the session data flow,
  the snapshot v3 schema, the command grammar, the slot tree, and the test
  strategy.
- Screenshots now cover Overview, Sessions, and the in-session cockpit.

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

[6.0.0]: https://github.com/xalor888/dsh-unlimited-retry/compare/v5.0.0...v6.0.0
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
