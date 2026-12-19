# dsh-unlimited-retry

**English** · [简体中文](README.zh.md)

[![CI](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-unlimited-retry.svg)](https://www.npmjs.com/package/dsh-unlimited-retry)
[![license](https://img.shields.io/github/license/xalor888/dsh-unlimited-retry.svg)](LICENSE)
[![node](https://img.shields.io/node/v/dsh-unlimited-retry.svg)](package.json)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.3.0--0%20%3C0.4.0--0-8a2be2.svg)](#compatibility)

Unbounded, policy-aware model-request retry for the DeepSeek Harness 0.3 agent
loop, with a live diagnostics panel.

A long unattended run should not die because one request hit a transient network
error. This plugin is the **innermost** recovery layer on `agent/request-error`:
it only ever sees failures that no other layer handled, and it keeps those
retrying with exponential backoff, a delay ceiling, and a visible budget.

Standard DSH bundle plugin, one-command install. **The same package supports both
the DSH Web UI and the official desktop client (Electron).**

> **Retry is not an unlimited budget.** 5.0.0 sets no per-step attempt limit by
> default, but it keeps a per-turn retry ceiling (`maxRetriesPerTurn`, 40 by
> default) and offers a per-turn waiting budget (`maxRetryTimePerTurnMs`). A fault
> that survives every step of a turn stops there. Retrying cannot make a broken
> credential, an exhausted quota, or a malformed request succeed — it only buys
> time for the failures that can clear.

![The Overview tab: live status, counters, waits in flight, and the effective retry ladder](assets/screenshot-1.png)

<sub>Figures show sample data. The layout, copy, and controls are the plugin's
own.</sub>

## Compatibility

| Requirement | 5.0.0 |
|---|---|
| **DeepSeek Harness** | `>=0.3.0-0 <0.4.0-0` (`engines.dsh`) — **last verified against 0.3.0-rc.4** |
| **Node.js** | `^24.22.3 \|\| >=26.13.1` (`engines.node`) |
| **Client runtime** | React 19 — the 0.3.0 Web/desktop client runtime |
| **Surfaces** | DSH Web UI (`dsh web`) and the official desktop client |
| **Session format** | v4 (0.3.0's `session-format-v3-to-v4` read-time validation) |
| **DSH 0.2.x** | **Not supported by 5.0.0** — stay on `dsh-unlimited-retry@4.0.1` |
| **Host services used** | `webServer` (optional), `settings` (optional), `configEditor` (panel writes), `sessionProjections` + `sessionData` (durable retry events) |

The `-0` lower bound is deliberate: the host matches `engines.dsh` with
`includePrerelease: true`, and only a boundary carrying a prerelease tag admits a
prerelease runtime such as `0.3.0-rc.4`. A plain `>=0.3.0` would silently exclude
every 0.3.0 prerelease. For the same reason the README badge spells the range
with the `-0` boundary rather than `>=0.3`.

DSH does **not** enforce `engines.node` at boot; it enforces `engines.dsh` and
the `dsh-*` peer ranges through its compatibility preflight. `engines.node` is
therefore an honest declaration for package managers and CI, not a startup gate.

### Upgrading from 4.x

**5.0.0 is a breaking release in three ways**: the supported DSH line moved from
0.2.x to 0.3.x, the default retry scope grew by one code, and the panel and its
HTTP surface were rebuilt.

| Area | 4.x | 5.0.0 |
|---|---|---|
| `engines.dsh` | `>=0.2.3-0 <0.3.0-0` | `>=0.3.0-0 <0.4.0-0` |
| `engines.node` | `>=20` | `^24.22.3 \|\| >=26.13.1` |
| Default `retryCodes` | 5 codes | **6 codes**, adding `INVALID_TOOL_ARGUMENTS` |
| `maxRetryTimePerTurnMs` | — | New: per-turn wall-clock waiting budget (`null` = no ceiling) |
| `retryCodes: []` | Silently fell back to the default 5 | **Means "no code-only retries"**; message evidence still applies |
| `markerFile` | Any string (a relative path was accepted and written) | **Absolute paths only**; a relative value is ignored at mount and rejected by the panel |
| `retryAllCodes` | Reported as removed on every mount | Current key; no warning |
| Panel | One scrolling page | **Four tabs**: Overview, Policy, Activity, Diagnostics |
| Snapshot | `schemaVersion: 1` | `schemaVersion: 2` (readers of v1 must adapt) |
| Endpoints | `stats`, `config`, `reset` | Adds `control`, `simulate`, `diagnostics` |
| Request body cap | 8 KiB | 16 KiB, still JSON-only |
| Projection `stateVersion` | 3 | 4 (recomputed from the session log on first read) |
| Counters | One "performed" number that included cancelled waits | Split into `scheduled`, `performed`, `skipped`, `cancelled`, `declined` |
| Declines | Not recorded for limits | Every decline is recorded with a machine-readable reason, including `time-limit` |

Upgrade commands:

```bash
# 1) Upgrade the host itself — 5.0.0 needs the 0.3.0 agent loop.
npm install -g @deepseek-ai/dsh@0.3.0-rc.4

# 2) Move the plugin to 5.0.0 (Web profile).
dsh plugin --profile web add dsh-unlimited-retry@5.0.0

# 3) Restart the host, then hard-reload the browser (Cmd+Shift+R / Ctrl+F5).
```

On the **official desktop client**, use **Plugins → Add plugin** and enter
`dsh-unlimited-retry@5.0.0` — see [Where to install it](#where-to-install-it) for
why the CLI cannot manage the desktop profile.

If you installed from this repository, update the checkout instead and re-link:

```bash
git -C /path/to/dsh-unlimited-retry pull
dsh plugin --profile web add link:/path/to/dsh-unlimited-retry
```

If a profile patch layer of yours restates this plugin's `config`, it replaces the
**whole** block: add `maxRetryTimePerTurnMs: null` (or a value) and re-check
`retryCodes` there, otherwise your override keeps the 4.x defaults.

## Where it sits in the retry ladder

DSH ships `@deepseek-ai/dsh-llm-retry`, but it only *executes* retries — the
budget lives on each provider adapter's `retryPolicy`. Its default
`mode: "normal"` stops after `maxRetries` (5 in the shipped composition) and then
delegates, so the step fails, the turn closes with an error, and the run ends.
`mode: "always"` retries every failure of one provider route under its own delay
ceiling, but it is still per provider: it cannot judge an unfamiliar code across
routes and holds no turn-wide budget.

`agent/request-error` is a waterfall and Cordis runs listeners outermost-first,
so the **last-registered listener is the deepest**. This plugin registers there.
Every other recovery gets the first word, and only a failure that nobody
recovered reaches this plugin:

| Attempt | Handled by | Behaviour |
| --- | --- | --- |
| 1 – N | the provider's `retryPolicy` | Its own budget, codes, and delays |
| N+1 – ∞ | **this plugin** | Exponential backoff with jitter, capped at `maxDelayMs`, bounded per turn |

`N` is whatever the serving adapter published — 5 in the stock composition, and
the panel shows the value it actually observed rather than assuming one. Other
layers registering on the same event sit ahead of this one too: context-overflow
compaction, image offload (`dsh-compaction-image-offload`), and any other retry
plugin.

## Features

### Retry policy

- 🔁 **No per-step attempt limit by default** for failures the policy accepts —
  offset by a hard per-turn ceiling so a permanent fault cannot hold a turn open
- ⏱️ **Exponential backoff with jitter**: starts at `initialDelayMs`, doubles,
  capped at `maxDelayMs`, with per-delay randomization so synchronized retry
  storms cannot form
- 🧱 **The ceiling is a hard constraint**: `maxDelayMs` wins any conflict; ask for
  a 10 ms first delay and you get 10 ms, never a silently raised one
- ⏲️ **Optional per-turn waiting budget** (`maxRetryTimePerTurnMs`): the sum of
  the delays this plugin schedules inside one turn is capped, and a delay that
  would cross the budget is truncated to what remains
- 🎯 **Provider delays are honoured but clamped**: `providerRetryAfterMs` is
  respected and capped by `maxDelayMs`, so one provider cannot park the run
  indefinitely
- 🧭 **Per-step ladders**: a ladder belongs to one `(turn, step, provider)` chain,
  so a new step starts again at attempt 1 instead of resuming at the ceiling
- 🔌 **Provider-policy aware**: works with a `retryPolicy` the adapter published,
  with none at all (`retryWithoutProviderPolicy`), and shows each provider's
  observed policy in the panel
- 🛑 **A cancellation is never retried**: `ABORTED` is terminal at any
  configuration (see below)

### Failure evidence

The failure *code* is the strongest signal, but not the only one. When the code
is unfamiliar — a gateway namespacing its own errors, for example
`InferHub.ModelArts.81001.400` — the plugin reads the message and the status
code, in this order:

1. a code DSH itself calls transient (`STREAM_CLOSED`, `MALFORMED_RESPONSE`);
2. transient wording (`rate limit`, `concurrency limit exceeded`, `timeout`,
   `upstream_stream_interrupted`, `stream interrupted`, `connection reset`,
   `socket hang up`, `5xx` …);
3. permanent wording (`invalid argument`, `unsupported`, `quota`, `unauthorized`,
   `context length`, `payload too large` …);
4. permanent codes (`AUTH`, `QUOTA`, `CONTEXT_WINDOW_EXCEEDED`, `NO_ADAPTER`, …);
5. the HTTP status: `408`, `409`, `425`, `429` and any `5xx` retry, every other
   `4xx` is terminal;
6. nothing recognisable → *unknown*, which is **not** retried unless its code is
   in the retry set or `retryAllCodes` is on.

Transient evidence is checked **before** permanent evidence on purpose. A gateway
can wrap a recoverable condition in a 4xx (an observed
`tier_limit_exceeded … concurrency limit exceeded` failure arrived as a generic
upstream error), and wrongly declining a transient failure strands a working turn,
while wrongly retrying a permanent one is bounded by the turn ceiling.

Every refusal is shown in the panel with its code, its reason, and its original
message. Turn the message reading off with `classifyTransientFailures: false` to
judge by code and status only.

### Failure codes

`retryCodes` defaults to exactly the six codes DSH 0.3.0's own default retry
policy re-sends:

```text
EMPTY_RESPONSE
INVALID_TOOL_ARGUMENTS
RATE_LIMIT
SERVER
TIMEOUT
TRANSPORT
```

`INVALID_TOOL_ARGUMENTS` is new in 0.3.0 (`MALFORMED_RESPONSE` now means a
provider stream/protocol violation). It is safe to retry: the attempt fails
before any tool runs, so re-sending re-samples the model instead of repeating a
completed tool call.

Setting `retryCodes: []` is meaningful, not an omission: no failure is retried
because of its code alone, and only message evidence, a retryable status, or
`retryAllCodes` can start a retry.

### Per-turn budgets

Two independent ceilings bound one turn, on top of `maxAttempts` (per step):

| Setting | Default | What it counts |
|---|---|---|
| `maxRetriesPerTurn` | `40` | Retries scheduled anywhere in one turn, across all its steps |
| `maxRetryTimePerTurnMs` | `null` | Milliseconds this plugin spends **waiting** inside one turn (the sum of its scheduled delays) |

The step ladder restarts every step, so `maxRetriesPerTurn` is what stops a fault
that survives each step. The time budget is opt-in and answers a different
question — "how long may one turn keep waiting?" — with a wall-clock number
instead of a count. A delay that would cross the remaining budget is truncated to
it; once nothing remains the failure is declined with `time-limit`.

The turn budget survives step boundaries and resets at `turn/start` and
`turn/end`.

### Controls

| Control | Where | Effect |
|---|---|---|
| Pause / Resume | Overview | Stops **new** retries process-wide; waits already counting down keep going |
| Retry now | Overview, per wait | Releases one wait immediately; the request re-sends without waiting out the delay |
| Cancel waits | `POST /unlimited-retry/control` | Hands the failure back to the loop instead of retrying |
| Apply / Discard | Policy | Writes the profile patch layer; the host half reloads with the new settings |

Pause state and counters live on the process, not on a session: a pause stops
every session this process is running, and counters survive a config-write reload
because they hang off `globalThis`.

### Durable session events

Each scheduled retry appends two events, in the same order as `dsh-llm-retry`:

1. `llm/retry` — **before** the wait, so the log shows a wait that really happened;
2. `llm/retry-started` — **after** the wait, when the request is actually re-sent.

A retry abandoned by an abort or a plugin unload therefore leaves a `llm/retry`
record with no matching `llm/retry-started`, which is exactly what happened.
`mode` is recorded as `always` and `policyKey` is the fixed namespace
`unlimited-retry`, which cannot collide with a provider budget.

Events are written **only** when a registered session projection proves the chain
(see [Session-log safety](#session-log-safety-one-chain-one-identity)).

### Diagnostics

- 🧪 **Policy simulator**: feed one synthetic failure — code, message, provider,
  status, provider retry-after — through the same decision engine the loop uses,
  and read back the action, reason, attempt, delay, verdict, and evidence. It
  never touches counters or waits.
- 📤 **Diagnostics export**: one JSON document with the environment, the full
  snapshot, the projection status, and the capability flags — copyable and
  downloadable from the panel.
- 🪜 **Observed ladder**: this plugin's own delay rows plus every provider
  `retryPolicy` seen in this process (mode, `maxRetries`, retryable codes, delays).
- 🧾 **Decline ledger**: every failure left to the loop, with a reason code the
  panel translates, plus filters by code and provider.
- 🧮 **Split counters**: `scheduled`, `performed`, `skipped`, `cancelled`,
  `declined` are separate numbers, so a cancelled wait is never reported as a
  performed retry.

## Install

### From npm (recommended)

```bash
dsh plugin --profile web add dsh-unlimited-retry
```

### From this repository

```bash
dsh plugin --profile web add github:xalor888/dsh-unlimited-retry
```

> ⚠️ The npm name and the `github:` spec resolve to the same package name —
> **don't mix them**; installing both leaves conflicting entries. If you installed
> via `github:`, run `dsh plugin --profile web remove dsh-unlimited-retry` first.

### Local development

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-unlimited-retry
```

Then open **Settings → Retry**.

### Where to install it

This repository maintains one product line (`main`). The same package supports
both surfaces.

| Surface | Install |
|---|---|
| **DSH Web UI** | Open **Plugins**, click **Add plugin**, enter `dsh-unlimited-retry` — or run `dsh plugin --profile web add dsh-unlimited-retry` |
| **Official desktop client (Electron)** | Open **Plugins**, click **Add plugin**, enter `dsh-unlimited-retry` |

The dialog accepts npm packages, Git repositories, and local directories, so the
same box also takes `github:xalor888/dsh-unlimited-retry` or a `link:` path.

#### Why the desktop must not use `dsh plugin --profile desktop`

The desktop client reads a profile named `desktop`, which is reserved for the
Electron application — the CLI refuses to touch it on purpose:

```text
error: profile "desktop" is managed exclusively by the Electron application
```

A `--profile web` install therefore lands in the `web` profile while the desktop
window reads `desktop`, so nothing appears. The UI path is scoped to whichever
profile the running app actually owns, which is why it is the one to use.

> Why the desktop works: the desktop profile *is* the Web template (`base` +
> `web-app`), and Electron loads the local Web UI URL. The `dsh.client` panel is
> therefore loaded by `client-modules` there too — no separate client build.
>
> The `dsh web` command line uses its own `web` profile: restart the host after an
> update, then hard-reload the browser (`Ctrl+F5`, or `Cmd+Shift+R` on macOS) to
> bypass the cache.

### Verifying a mount

Check the host half and the client half separately.

**Host half** — the plugin mounts, and the routes answer:

```bash
# 401 without the browser session is correct: the routes require auth.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3080/unlimited-retry/stats
```

Set `markerFile` to an absolute path and the host writes one JSON line on mount —
the cheapest proof that the host half ran, independent of the panel:

```json
{"plugin":"unlimited-retry","version":"5.0.0","mountedAt":"…","pid":4242,"config":{…}}
```

Here `401` means the route exists and is protected — the host half mounted. `404`
means the route was never registered: the host half did not mount.

**Client half** — in the browser's devtools, the page requests
`/plugins/??dsh-unlimited-retry/client.js&rev=…`; a `200` there means the browser
half is being served. The panel's footer shows the loaded version, which is the
fastest way to spot a stale bundle.

Host half present but client half missing is usually a cache problem: hard-reload.

### Troubleshooting

**The panel does not appear.**

1. Open **Settings** and look for the **Retry** row. If it is missing, the client
   half did not mount — hard-reload the page, restart the host, and confirm the
   plugin is installed in the profile the running app uses (`web` for `dsh web`,
   `desktop` for the desktop app).
2. Confirm the bundle answers with `200` (above). A `404` means the client half is
   not in the profile that serves this page.
3. Open **Plugins** and find the bundle's row: the same panel is reachable from
   its detail view, and its presence proves the client half loaded.

**The host half is not mounted.**

1. `dsh --profile web --dump-config | grep -A3 unlimited-retry` must show the
   loader row and its `config`.
2. Set `markerFile` to an absolute path and restart; a missing file means the host
   half never ran. (A relative path is ignored with a warning by design.)
3. Read the host log: with `log: true` the plugin writes
   `[unlimited-retry] …` lines on mount, on every scheduled retry, and on every
   decline. A silent log plus no marker file means the row is not being mounted.

**The panel shows stale numbers or an old version after an update.**

The client bundle is cacheable. Hard-reload (`Ctrl+F5`, `Cmd+Shift+R`), and if the
version in the footer still disagrees with the package, restart the host — a
panel that reports `v4.x` beside a `5.0.0` host is a stale client bundle, not a
second install.

**Durable retry events are missing, but retries work.**

`capabilities.recordSessionEvents` is `false` and
`capabilities.sessionProjection` names a failure. In 0.3.0 the
`sessionProjections` registry requires a **`sessionData` provider mounted before
it** (`dsh-session-data-persisted`); a composition that mounts the projection
alone never instantiates it. The shipped `web`/`desktop` profiles already order
this correctly — a hand-made profile or a test double must mount
`dsh-session-data-persisted` first. Retries themselves do not depend on the
projection: the plugin falls back to an in-process ladder and writes no durable
events rather than guessing an attempt number.

**The policy is read-only.**

`capabilities.canWriteConfig` is `false`. Two causes: the composition has no
`configEditor` service, or the row is not uniquely addressable (a layer above
overrides it, or the id is not `unlimited-retry`). Both are reported by the panel;
edit `cordis.patch.yml` in that case.

**I want to know why one failure was not retried.**

Open **Diagnostics → Policy simulator** and replay it, or read
**Activity → Left to the loop**, which lists the code, the reason, and the
original message. Every decline is recorded; nothing is silent.

## The panel

The panel is one Settings section with four tabs. It polls the snapshot, keeps
unsaved edits across polls, and writes policy changes back through the profile
patch layer.

### Overview

- Status pill — `Live`, `Connecting`, `Paused`, or `Unreachable`.
- Refresh, Pause/Resume.
- Stat cards — `Scheduled`, `Performed`, `Waits in flight`, `Sessions retrying`,
  plus uptime and mount count.
- **Waits in flight** — one row per held request: session, attempt, code,
  provider, remaining time, and a **Retry now** button.
- **Effective retry ladder** — this plugin's own rows for attempts 1–8 with a
  `capped` marker once the delay ceiling applies, then one card per provider
  policy observed in this process (`mode`, max retries, codes, when last seen).
- **Breakdown** — retries by failure code and by provider.
- The always-terminal line (a cancellation is never retried) and the current
  exclusions, so a policy that looks narrower than expected explains itself.

### Policy

Three groups plus Apply/Discard:

- **Basics** — enable retry, attempt limit, first delay, delay ceiling, jitter.
- **What gets retried** — retry codes as removable chips (removing the last one is
  a real setting, not a reset), `retryAllCodes`, always-terminal codes with an
  *Add* field and a *Use recommended set* action, retries per turn, and the
  per-turn time budget.
- **Advanced** — record session events, write the plugin log, marker file.

![The Policy tab: retry scope, per-turn budgets, and the always-terminal list](assets/screenshot-2.png)

An empty numeric field means "no limit", never zero. Unsaved edits are marked and
survive the poll; Apply writes the patch and the host reloads.

### Activity

- **Recent retries** — newest first: when, attempt, code, provider, delay, and the
  outcome (`retried`, `skipped`, `cancelled`).
- **Left to the loop** — every declined failure with a translated reason, the
  original message, filters by code and provider, and a *Retry this code* shortcut
  that adds the code to the policy draft.
- **Counters** — reset behind an explicit confirmation; pause state is not reset.

### Diagnostics

- **Policy simulator** — the failure form and the decision it produces.
- **Session projection** — whether durable events are being written, and why not.
- **Capabilities** — a read-only table of what this deployment can do
  (`canWriteConfig`, `recordSessionEvents`, `diagnostics`, `simulate`, `control`).
- **Diagnostics JSON** — the raw `/unlimited-retry/diagnostics` payload with copy
  and download actions, plus version, PID, mount time, and snapshot schema.

## Configuration

Edit the `config` block of the `unlimited-retry` row, or use the panel. An
override anywhere above the bundle patch replaces the **whole** `config`, so a
layer that overrides this row must restate every field it wants to keep.

The plugin exports a `Config` schema when `@deepseek-ai/schemastery` resolves, so
the Loader validates its fields and compositions can introspect them. The shipped
panel declares its own settings page (`settings.configure({ auto: false })`), so no
generated form competes with it.

| Field | Type | Default | Purpose |
|---|---|---|---|
| `autoRetry` | boolean | `true` | Turn off to leave every failure to the loop |
| `maxAttempts` | number \| null | `null` | Cap per step; empty/`null` means no limit |
| `initialDelayMs` | number | `1000` | First backoff delay; clamped by the ceiling |
| `maxDelayMs` | number | `60000` | **Single-delay ceiling; wins any conflict** |
| `jitterRatio` | number | `0.2` | Randomization per delay (0–1) |
| `retryWithoutProviderPolicy` | boolean | `true` | Also retry when the adapter published no policy |
| `classifyTransientFailures` | boolean | `true` | Judge an unfamiliar code by its message/status |
| `retryCodes` | string[] | the six 0.3.0 codes | Codes that may retry; `[]` = no code-only retries |
| `retryAllCodes` | boolean | `false` | Retry every code that is not a cancellation or exclusion |
| `maxRetriesPerTurn` | number \| null | `40` | Hard stop across all steps of one turn |
| `maxRetryTimePerTurnMs` | number \| null | `null` | Waiting budget inside one turn |
| `excludeCodes` | string[] | `[]` | Always-terminal codes; wins over `retryCodes` |
| `recordSessionEvents` | boolean | `true` | Append `llm/retry` / `llm/retry-started` |
| `log` | boolean | `true` | Write retry decisions to the host log |
| `markerFile` | string \| null | `null` | Optional **absolute** path for a mount probe |

Retired keys: `terminalCodes` is still read as an alias for `excludeCodes` and
logs one warning naming the replacement. Every other unknown key is ignored.
`retryAllCodes` is a current key — 4.x warned about it incorrectly.

A cleared delay or jitter field falls back to its default rather than being read
as zero: `Number(null)` is `0`, which for a delay is a busy loop and for jitter is
no jitter at all. A cleared `maxAttempts` / `maxRetriesPerTurn` /
`maxRetryTimePerTurnMs` means "no ceiling" for that dimension.

### Recommended always-terminal set

The panel's *Use recommended set* fills `excludeCodes` with the codes where a
retry re-sends a request that fails identically:

```text
AUTH, BILLING, ACCOUNT_SIGN_IN_REQUIRED, ACCOUNT_TOKEN_INVALID,
CLIENT_UPGRADE_REQUIRED, CONTENT_REFUSED, CONTEXT_WINDOW_EXCEEDED,
CONTEXT_OVERFLOW, CONTEXT_LENGTH, DISCOVERY_FAILED, DISCOVERY_UNSUPPORTED,
INVALID_CREDENTIAL, INVALID_REQUEST, INVALID_RESPONSE, MISSING_CREDENTIAL,
MODEL_NOT_FOUND, MODEL_UNSUPPORTED, NO_ADAPTER, NO_CREDENTIAL_STORE,
NO_DISCOVERY, QUOTA, ACCOUNT_QUOTA, UNKNOWN_MODEL, UNSUPPORTED_CONTENT,
UNSUPPORTED_OPTION, UNSUPPORTED_REASONING_EFFORT
```

It is a preset, not a default: `excludeCodes` starts empty, and the list above is
what the plugin's own classifier would decline anyway.

> `IMAGE_OFFLOAD_REQUIRED` is **deliberately absent**: `dsh-compaction-image-offload`
> recovers it by shrinking the request and registers ahead of this plugin. If it
> declines, retrying is the correct next move because the retry path re-prepares
> the request.

## How a failure is judged

`planRetry` is a pure function: the loop and the simulator share exactly one
policy. For one failure it applies these rules in order, and the first match wins:

1. `autoRetry` off → `disabled`;
2. paused → `paused`;
3. `retryWithoutProviderPolicy: false` and the adapter published no policy →
   `no-provider-policy`;
4. the code is `ABORTED` → `cancelled` (never retried, at any configuration);
5. the code is in `excludeCodes` → `excluded`;
6. permanent evidence → `permanent`;
7. the code is not in `retryCodes`, `retryAllCodes` is off, and the message
   carries no transient evidence → `unknown-code`;
8. the per-step attempt limit is reached → `attempt-limit`;
9. the per-turn retry ceiling is reached → `turn-limit`;
10. the per-turn waiting budget is exhausted → `time-limit`;
11. otherwise → retry, with a delay, an attempt number, and an identity.

Before any of that, the plugin calls the rest of the waterfall (`next()`), and
respects a downstream `retry` without doing anything of its own. Two projection
cases stay distinct: if **no** projection is registered, retries continue without
durable events; if a registered projection throws while reading, the failure is
declined as `unreadable-chain` rather than retried with a guessed identity.

### `ABORTED`: the one unconditional terminal code

A cancellation is not a fault — the turn was stopped, or the process is shutting
down. `dsh-llm` produces an `aborted` finish when `signal.aborted || code ===
"ABORTED"`, so an `ABORTED` failure can arrive while the loop's own signal is
still live.

Retrying it would re-run work you just cancelled, so the guard runs **before**
`excludeCodes` and clearing that list does not re-enable it. Code matching is
case-insensitive and whitespace-trimmed on both sides, so `Aborted`, `ABORTED`,
and ` aborted ` are the same code.

## Session-log safety: one chain, one identity

The Harness stores retry chains by `(turn, step, provider, policyKey)` and
validates them when a session is **read** (Session format v4). The rules:

- one `retryId` per chain;
- attempt numbers start at 1 and increase by one;
- `llm/retry-started` carries the same coordinates and attempt as its `llm/retry`.

A plugin that carries one identity across steps does not fail at write time — it
writes a log that is only rejected the next time the session is opened, which is
worse than a crash. So:

- every new step or provider starts a new chain at attempt 1 with a fresh
  `retryId`; only the exact chain that owns the coordinates continues its identity;
- the turn budget survives step boundaries, so `maxRetriesPerTurn` still counts
  across steps;
- a retry event is written **only** when a registered session projection proves
  the chain. Without one, retries still run but no `llm/retry` events are written,
  and the panel reports `recordSessionEvents: false`. The plugin never guesses an
  attempt number: guessing is what corrupts a log;
- the projection state schema is versioned (4 in this release). A version bump
  makes the registry recompute the state from the session log instead of trusting
  a cached cell;
- sessions already damaged by 3.1.0 stay damaged; 5.0.0 prevents new damage.
  Repairing an existing file means rewriting its `llm/retry` records — back the
  file up first.

## HTTP endpoints

All six routes are exact paths, declare `auth: "required"`, and answer JSON only
(`cache-control: no-store`, `x-content-type-options: nosniff`). DSH's WebServer
admits the request through its own authorization hook before the handler runs, so
an unauthenticated browser request gets `401` and an untrusted origin is refused by
that same hook; the handler performs no admission check of its own.

| Route | Method | Purpose |
|---|---|---|
| `/unlimited-retry/stats` | `GET`, `HEAD` | Snapshot v2 — the read model the panel renders |
| `/unlimited-retry/config` | `POST` | Validate a patch, persist it through `configEditor` |
| `/unlimited-retry/reset` | `POST` | Clear counters (`{"confirm": true}` required; pause state is kept) |
| `/unlimited-retry/control` | `POST` | `{"action": "pause" \| "resume" \| "retry-now" \| "cancel-waits", "waitId"?: "…"}` |
| `/unlimited-retry/simulate` | `POST` | `{"code", "message"?, "provider"?, "status"?, "providerRetryAfterMs"?, "providerPolicy"?}` → the decision |
| `/unlimited-retry/diagnostics` | `GET`, `HEAD` | `{generatedAt, environment, snapshot}` |

Write requests must be `application/json` (`415` otherwise) and are capped at
16 KiB (`413`). A malformed body is `400`, an unknown control action is `400`, a
missing `configEditor` or a non-addressable row is `409`, and a failing editor is
`500`. `simulate` never mutates counters, waits, or pause state.

These routes are a convenience for the panel. **The retry behaviour never depends
on them**: a headless / ACP / SDK composition mounts the policy with no Web server
at all.

```bash
# These routes require the host's browser session, so a bare shell gets 401.
# The panel sends exactly these request shapes.
curl -s http://127.0.0.1:3080/unlimited-retry/stats | head -c 400

# Pause new retries, then resume.
curl -s -X POST -H 'content-type: application/json' \
  -d '{"action":"pause"}' http://127.0.0.1:3080/unlimited-retry/control

# Ask the policy about a hypothetical failure.
curl -s -X POST -H 'content-type: application/json' \
  -d '{"code":"RATE_LIMIT","message":"tier_limit_exceeded"}' \
  http://127.0.0.1:3080/unlimited-retry/simulate
```

## Security and limits

- **Admission is the host's.** Every route declares `auth: "required"`; the plugin
  re-implements no authorization. Anything that can reach these routes can pause
  retries or rewrite this plugin's config — it already has the profile.
- **JSON-only writes.** `content-type: application/json` is required, which a
  cross-site HTML form cannot produce, and bodies are capped at 16 KiB.
- **No HTML, no injection.** The panel is `React.createElement` only: no JSX, no
  `dangerouslySetInnerHTML`, no `eval`. Diagnostics and messages are rendered as
  text (`<pre>` for JSON), and the host slices stored failure messages to 300
  characters.
- **`markerFile` is absolute-only**, opt-in, and diagnostic. A relative path is
  ignored at mount with a warning and rejected by the panel with `400`, because a
  relative path resolves against whatever directory the host happens to run in.
  It writes one JSON line at mount; it is not a log sink and it never changes
  retry behaviour.
- **Diagnostics carry no credentials.** The payload holds versions, the platform,
  PID, the DSH install directory, the config-document path, the snapshot, and the
  capability flags. The plugin config has no secret fields; provider keys are not
  read by this plugin at all.
- **The cost of "no ceiling".** With `maxAttempts`, `maxRetriesPerTurn`, and
  `maxRetryTimePerTurnMs` all `null`, a failure the policy accepts can keep a turn
  alive until it clears. `maxDelayMs` bounds **each wait**, not the number of
  waits. The plugin logs a warning at mount when no ceiling is configured, and the
  panel shows `No limit` instead of inventing a cap.
- **`retryAllCodes: true` is a real risk.** Every code that is not a cancellation
  or an exclusion becomes retryable, including adapter codes nobody classified
  (`PI_AI_ERROR` covers both transient and permanent states). That is the
  behaviour 3.0.0 removed; enable it deliberately, and pair it with
  `excludeCodes`.
- **Retries accumulate context.** DSH appends a runtime-context message per retry,
  so a very long retry chain consumes the context window. The per-turn ceiling is
  the practical guard; `maxRetryTimePerTurnMs` bounds the waiting side of the same
  problem.
- **Session format v4 is a hard read-time constraint.** A retry chain that breaks
  the rules above makes the stored session unreadable later. This is why durable
  events require a proven chain, and why the projection falls back rather than
  guessing.

## What this plugin does not touch: tool calls and MCP calls

A retry here **re-issues the model request only.** It never re-runs a tool.

That is structural, not a promise: `agent/request-error` is emitted by
`dsh-agent-loop` at exactly one place — when the assistant **stream** finished
with `kind === "error"` or `"aborted"` — and tool execution happens after a
message has been produced. A tool that throws never becomes a `request-error`; it
becomes a `tool/result` error and is thrown by the loop.

Retrying `INVALID_TOOL_ARGUMENTS` does not violate this: the attempt fails while
parsing the model's tool call, before any tool runs, so re-sending re-samples the
model instead of replaying a side effect.

So if a turn appears to loop while calling the same tool, the loop belongs to the
model or to the tool, not to this plugin:

- a **model** that keeps choosing a failing tool is what `dsh-repeat-tool-reminder`
  exists for;
- an **MCP server** that returns errors will keep returning them until it is fixed;
- this plugin only decides whether to re-send the *request*, and only for failures
  that can plausibly recover.

## Development and tests

```bash
npm ci
npm test                    # node --test test/*.test.mjs
npm run test:coverage       # the same suite with Node's coverage report
```

The suite covers the decision engine (every reason code, evidence order, limits,
`retryCodes: []`, retired keys, absolute `markerFile`), snapshot v2 (shape,
capabilities, ladder, codes), every route (methods, admission, body limits,
validation, reset confirmation, control, simulate, diagnostics), the panel bundle
(registration, i18n key closure, rendering states, unique DOM ids per mount), the
package shape (manifest, engines, patch completeness, icon, license), and
integration against a real Harness — projection registration, chain identity,
Session format v4 validation, and cancellation.

The integration tests mount a real DSH, so they **skip** without one. Point them
at an install to run them:

```bash
DSH_INSTALL_DIR="$HOME/.local/lib/node_modules/@deepseek-ai/dsh" npm test
```

The value may point at the `@deepseek-ai/dsh` package or at its `node_modules`;
the suite accepts either.

CI runs the suite on **Node 24 and 26**, then a separate job installs
**DSH 0.3.0-rc.4** and runs the projection and route integration suites against
it, and finally packs the tarball, asserts the published file set, installs it
into a clean project, mounts the installed host half, and checks that a transient
failure retries while a cancellation does not.

```bash
# What CI does, locally.
node --check index.js
for file in src/host/*.js; do node --check "$file"; done
npm test
```

## Architecture

```text
index.js                     # lifecycle, projection, listener, routes, teardown
src/host/constants.js        # version, paths, limits, codes, defaults, reasons
src/host/classify.js         # statusOf + classifyFailure (verdict + evidence)
src/host/config.js           # Config schema, normalize, configPayload, patch validation
src/host/backoff.js          # delays, retry identity, cancellable waits, signals
src/host/stats.js            # process-wide counters, provider policies, rings
src/host/policy.js           # pure planRetry decision engine
src/host/http.js             # JSON responses, method guards, bounded body reader
client.js                    # the browser bundle (four-tab panel)
```

The decision engine has no I/O and no Cordis dependency, which is what lets the
panel's simulator share it with the loop. See
[docs/ARCHITECTURE.md](https://github.com/xalor888/dsh-unlimited-retry/blob/main/docs/ARCHITECTURE.md) for the module responsibilities, the
decision order, the state machine, the request sequence, the snapshot schema, and
the test strategy.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for 5.0.0 and the 4.x history.

## Releasing

Publishing is tag-driven; nothing publishes from a branch, and no npm credential
is stored anywhere. The workflow authenticates with **trusted publishing**: npm
verifies a short-lived OIDC token that GitHub issues to the job, matched against
the repository and workflow file registered on the package.

```bash
# 1. bump package.json — the only place; the plugin reads its version from it
npm version patch --no-git-tag-version   # or minor / major
# 2. land it, then tag the merged commit
git tag v5.0.0 && git push origin v5.0.0
```

The `Release` workflow refuses a tag that disagrees with `package.json`, tests the
tree, packs, publishes with npm provenance, creates the GitHub release with the
tarball attached, and re-installs the published version from the registry to prove
that copy mounts.

## License

MIT — see [LICENSE](LICENSE).
