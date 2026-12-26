# dsh-unlimited-retry

**English** · [简体中文](README.zh.md)

[![CI](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-unlimited-retry.svg)](https://www.npmjs.com/package/dsh-unlimited-retry)
[![license](https://img.shields.io/github/license/xalor888/dsh-unlimited-retry.svg)](LICENSE)
[![node](https://img.shields.io/node/v/dsh-unlimited-retry.svg)](package.json)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.3.0--0%20%3C0.4.0--0%20%7C%7C%20%3E%3D0.4.0--alpha.2%20%3C0.5.0--0-8a2be2.svg)](#compatibility)

> **Archived — no longer maintained.** DeepSeek Harness 0.4 ships a built-in
> per-provider Retry policy (Settings → Models → provider → Retry policy), with
> an `always` mode that retries every failed request until it succeeds or the
> turn is stopped. This repository is read-only for reference; 6.2.0 is the
> final release.

Budgeted, session-aware model-request retry for the DeepSeek Harness 0.3 / 0.4
agent loop, with an **in-session retry cockpit** and a five-tab diagnostics panel.

A long unattended run should not die because one request hit a transient network
error. This plugin is the **innermost** recovery layer on the host's
request-failure event (`agent/request-finish` on 0.3.0-rc.4 and later,
`agent/request-error` before it): it only ever sees failures that no other layer
handled, and it keeps those retrying with exponential backoff, a delay ceiling,
and a visible budget.

The same package supports both the DSH Web UI and the official desktop client
(Electron). 6.0.0 added the part that was missing: you no longer have to leave the
conversation and open Settings to see what is retrying, how much budget is left,
or to stop it. The retry banner sits above the input, the Session panel carries a
Retry section, and the Settings page is now a five-tab cockpit.

> **Retry is not an unlimited budget.** 6.2.0 sets no per-step attempt limit by
> default, but it keeps a per-turn retry ceiling (`maxRetriesPerTurn`, 40 by
> default) and offers a per-turn waiting budget (`maxRetryTimePerTurnMs`). A fault
> that survives every step of a turn stops there. Retrying cannot make a broken
> credential, an exhausted quota, or a malformed request succeed — it only buys
> time for the failures that can clear. Every surface shows the budget it is
> spending instead of implying that retries are free.

![The Overview tab (sample data): live state, budgeted waits, the 60-minute sparkline, and the delay distribution](assets/screenshot-1.png)

<sub>Figures show sample data. The layout, copy, and controls are the plugin's
own.</sub>

## Compatibility

| Requirement | 6.2.0 |
|---|---|
| **DeepSeek Harness** | `>=0.3.0-0 <0.4.0-0 \|\| >=0.4.0-alpha.2 <0.5.0-0` (`engines.dsh`) — **last verified against 0.4.0-alpha.2 and 0.3.0-rc.4** |
| **Node.js** | `^24.22.3 \|\| >=26.13.1` (`engines.node`) |
| **Client runtime** | React 19 — the 0.3 / 0.4 Web/desktop client runtime |
| **Surfaces** | DSH Web UI (`dsh web`) and the official desktop client |
| **Session format** | v4 (0.3.0's `session-format-v3-to-v4` read-time validation) |
| **DSH 0.2.x** | **Not supported by 6.x** — stay on `dsh-unlimited-retry@4.0.1` |
| **Host services used** | `webServer` (optional), `settings` (optional), `configEditor` (panel writes), `sessionProjections` + `sessionData` (durable retry events), `commands` (optional `/retry`) |

The `-0` lower bound is deliberate: the host matches `engines.dsh` with
`includePrerelease: true`, and only a boundary carrying a prerelease tag admits a
prerelease runtime such as `0.3.0-rc.4`. A plain `>=0.3.0` would silently exclude
every 0.3.0 prerelease. For the same reason the README badge spells the range
with the `-0` boundary rather than `>=0.3`. The 0.4 line starts at
`0.4.0-alpha.2`: that is the first 0.4 build this suite ran against, so earlier
0.4 prereleases are not claimed.

DSH does **not** enforce `engines.node` at boot; it enforces `engines.dsh` and
the `dsh-*` peer ranges through its compatibility preflight. `engines.node` is
therefore an honest declaration for package managers and CI, not a startup gate.

### Upgrading from 6.1.x

`6.2.0` adapts the plugin to the 0.4 host line and restyles every surface. The
snapshot (`schemaVersion: 3`), the projection version, and all 15 keys are
unchanged, so upgrading is a host restart and a page reload.

- **Host event.** DSH 0.3.0-rc.4 renamed `agent/request-error` to
  `agent/request-finish`, which now also fires for successful requests. The
  plugin listens to both names and only acts on a payload that carries a
  failure, so a success is never re-sent.
- **Host range.** `engines.dsh` is now
  `>=0.3.0-0 <0.4.0-0 || >=0.4.0-alpha.2 <0.5.0-0`. A 0.3 profile keeps working
  without a patch edit.
- **Surfaces.** The composer card, the Session-panel section, and the Settings
  page share one rounded design system; the Sessions tab is a list beside a
  detail pane on wide screens.
- **Fixed.** A refused control request is now visible on the composer card
  instead of being announced to screen readers only, the card's progress bar
  reports its value, and the Session-panel section can pause or resume retries.

### Upgrading from 5.x

**6.0.0 is a breaking release for snapshot readers and for the panel's
information architecture. It is not a breaking configuration release: all 15
config keys, their defaults, and their file format are unchanged.**

| Area | 5.0.0 | 6.0.0 |
|---|---|---|
| Snapshot | `schemaVersion: 2` | `schemaVersion: 3` — adds `sessions`, `session`, `stats.recovered`, `stats.delayBuckets`; existing fields unchanged |
| Projection `stateVersion` | 4 | 5 (nullable chain identity fields; recomputed from the session log on first read) |
| Panel | Four tabs on one Settings page | **Five tabs** plus two in-session surfaces |
| Sessions | One "sessions retrying" number | **Sessions tab** with list and per-session detail |
| Session view | — | `/unlimited-retry/stats?sessionId=…` |
| Policy simulator | Diagnostics | **Policy** (it tests a policy, so it lives with one) |
| `/retry` command | — | New: status, pause, resume, retry-now, cancel-waits, policy |
| Counters | `scheduled`, `performed`, `skipped`, `cancelled`, `declined` | Adds `recovered` |
| Diagnostics | JSON export | **Support bundle** copy + environment + capabilities + raw JSON |
| Config keys | 15 | **15, unchanged** — no patch edit required |
| DSH range | `>=0.3.0-0 <0.4.0-0` | Unchanged |

Upgrade commands:

```bash
# 1) Move the plugin to 6.2.0 (Web profile). The host may stay on the 0.3 line
#    or move to 0.4.0-alpha.2 or later.
dsh plugin --profile web add dsh-unlimited-retry@6.2.0

# 2) Restart the host, then hard-reload the browser (Cmd+Shift+R / Ctrl+F5).
```

On the **official desktop client**, use **Plugins → Add plugin** and enter
`dsh-unlimited-retry@6.2.0` — see [Where to install it](#where-to-install-it)
for why the CLI cannot manage the desktop profile.

If you installed from this repository, update the checkout instead and re-link:

```bash
git -C /path/to/dsh-unlimited-retry pull
dsh plugin --profile web add link:/path/to/dsh-unlimited-retry
```

Coming from **4.x**? 5.0.0 already moved the plugin to the 0.3.0 host line and
changed several defaults; follow the 4.x → 5.0.0 table in
[CHANGELOG.md](CHANGELOG.md) first, then apply the 6.0.0 upgrade
above. 6.0.0 adds no configuration keys, so a 5.x patch layer keeps working
as-is.

**If you maintain your own patch layer that restates this plugin's `config`**, it
still replaces the **whole** block at load time. No new keys were added in 6.0.0,
so there is nothing to add — just re-check `retryCodes` and the three budget keys
while you are there.

**If you read the HTTP snapshot**, accept `schemaVersion: 3`. Version 3 is
additive: every version-2 field keeps its name and meaning. Add handling for
`sessions[]`, `session`, `stats.recovered`, and `stats.delayBuckets` when you want
the new data; a reader that ignores unknown fields keeps working.

**If a v5 client bundle is still cached**, it keeps rendering against a 6.0.0
host: it reads only the fields it knows, and version 3 did not rename or remove
any of them. It simply will not show the Sessions tab, the in-session surfaces, or
the new counters. Hard-reload to get the v6 client; the footer version tells you
which bundle the page loaded.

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

## What 6.0 adds

- 🧭 **A session cockpit.** A retry banner above the input and a Retry section in
  the Session panel show the current attempt, the remaining delay, and the three
  budgets for *this conversation* — with **Retry now**, **Pause**, and
  **Resume** in reach.
- 🗂️ **Five tabs**: Overview, Sessions, Policy, Activity, Diagnostics. Sessions is
  new and replaces guessing a session id from a wait row.
- 🔍 **Truthful state.** Reachability and run state are separate facts: a green
  `Live` pill can no longer hide `Disabled`, `Paused`, or a stale snapshot.
- 📊 **Budgets are first class.** Per-step attempts, per-turn retries, and per-turn
  waiting time each get a meter; `null` renders as **No limit**, never as zero.
- ✅ **`recovered`** counts the requests a retry actually brought back, process-wide
  and per session.
- 📈 **`delayBuckets`** turns scheduled delays into an eight-bucket histogram.
- 🎛️ **Policy presets** — Safe, Balanced, Unlimited — that only touch budget and
  delay keys, plus **JSON import/export** for sharing one policy.
- ⌨️ **`/retry`** in the composer: status, pause, resume, retry-now, cancel-waits,
  and policy edits without leaving the conversation.
- 📦 **A support bundle** with the environment, capabilities, counters, and recent
  decisions, with local paths redacted.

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

Three independent dimensions bound the work, and each is visible in the cockpit:

| Setting | Default | What it counts |
|---|---|---|
| `maxAttempts` | `null` | Retries inside one **step**; `null` means no per-step limit |
| `maxRetriesPerTurn` | `40` | Retries scheduled anywhere in one **turn**, across all its steps |
| `maxRetryTimePerTurnMs` | `null` | Milliseconds this plugin spends **waiting** inside one turn |

The step ladder restarts every step, so `maxRetriesPerTurn` is what stops a fault
that survives each step. The time budget is opt-in and answers a different
question — "how long may one turn keep waiting?" — with a wall-clock number
instead of a count. A delay that would cross the remaining budget is truncated to
it; once nothing remains the failure is declined with `time-limit`.

The turn budget survives step boundaries and resets at `turn/start` and
`turn/end`. The session view exposes `remainingAttempts`, `remainingTurnRetries`,
and `remainingTurnWaitMs` so the UI never has to re-derive them.

### Session cockpit

- A **banner above the composer**: one line with the state, the first wait
  (`code · provider · attempt N`) and the remaining delay; a second line with the
  three budget readings; and the controls **Retry now**, **Pause/Resume**, and
  **×** to hide the banner. A 2px bar along the bottom edge is the wait progress.
- A **Retry section in the Session panel**: four counters (`retried`,
  `recovered`, `not retried`, `waiting`), three budget rows, up to four waits with
  their own **Retry now**, the chain line, the last six retries, and the last three
  declines.
- Both surfaces read the same `?sessionId=` snapshot and share **one poll loop per
  session**. The banner appears on the first wait and disappears when nothing is
  waiting.
- Both are optional per browser: **Policy → Display** turns the banner and the
  Session-panel section off, and the banner's **×** does the same without opening
  Settings. The choice lives in `localStorage`, not in the host config.

### Controls

| Control | Where | Effect |
|---|---|---|
| Pause / Resume | Header, Overview, input banner, `/retry` | Stops **new** retries process-wide; waits already counting down keep going |
| Retry now | Overview, Sessions detail, input banner, Session panel, `/retry` | Releases one wait (or every wait, from `/retry`) immediately |
| Cancel waits | `/retry`, `POST /unlimited-retry/control` | Hands the failure back to the loop instead of retrying |
| Apply / Discard | Policy | Apply writes the profile patch layer and the host half reloads; Discard restores the host's values |
| Reset counters | Activity | Clears process counters **and** per-session activity behind a confirmation |

Pause state and counters live on the process, not on a session: a pause stops
every session this process is running, and counters survive a config-write reload
because they hang off `globalThis`. Per-session pause is **not** supported.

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

- 🧪 **Policy simulator** (Policy tab): feed one synthetic failure — code,
  message, provider, status, provider retry-after — through the same decision
  engine the loop uses, and read back the action, verdict, reason, attempt, delay,
  and evidence. It uses the **saved** policy and never touches counters or waits.
- 📦 **Support bundle** (Diagnostics tab): one JSON document with the plugin
  identity, client feed status, capabilities, projection status, policy, counters,
  recent retries, and recent declines. Local paths are redacted in the bundle;
  the raw diagnostics payload keeps them.
- 🪜 **Observed ladder**: this plugin's own delay rows plus every provider
  `retryPolicy` seen in this process (mode, `maxRetries`, retryable codes, delays).
- 🧾 **Decline ledger**: every failure left to the loop, with a reason code the
  panel translates, plus filters by code, provider, outcome, and time window.
- 🧮 **Split counters**: `scheduled`, `performed`, `skipped`, `cancelled`,
  `declined`, and `recovered` are separate numbers, so a cancelled wait is never
  reported as a performed retry.

## The session cockpit

### Where it appears

![Inside a conversation (sample data): the retry banner above the input and the Retry section in the Session panel](assets/screenshot-3.png)

| Surface | Slot | What it shows |
|---|---|---|
| Banner above the input | `conversation.input.dock` | State, first wait, budget readings, remaining time, Retry now, Pause/Resume, hide |
| Session panel section | `conversation.session.panel.section` | Counters, summary, budgets, waits, chain, recent retries, declines |
| Settings page | `settings.section` (`Retry`) | The five-tab cockpit described below |

The banner is the fast path: it sits where you are about to type, so seeing the
countdown never requires opening a panel. The Session panel section is the detail
path: it is collapsed with the panel, and it is the only **in-session** surface
that carries the per-session history. The Settings page remains the place for
policy work, the global view, and support output.

### The banner above the input

With one wait in flight it reads, in two lines and one progress bar:

```text
● Retrying   TRANSPORT · deepseek · attempt 3   +1 more                            8 s   [Retry now] [Pause] [×]
Step No limit · Turn 7/40 · Wait 12 s/15 min
▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁
```

- The dot is the run state: active, or paused.
- `code · provider · attempt N` names the first wait; `+N more` says other waits
  exist. The banner always controls the first one.
- `Step`, `Turn`, and `Wait` are the three budgets, on one text line so the banner
  stays two rows. An unbounded dimension reads **No limit**.
- The 2px bar along the bottom edge is the current wait's progress; the number on
  the right is the remaining delay, recomputed every second from `startedAt` and
  `delayMs`, so a dropped poll does not freeze the countdown.
- **Retry now** releases the first wait; **Pause** stops new retries
  process-wide. **×** hides the banner in this browser.

### The Retry section in the Session panel

The section starts with tags — `↻` scheduled, `✓` performed, `⏳` waiting, `×`
declined, each with its count — and a summary line, then:

1. **Budget** — the same three meters as the banner.
2. **Waits in flight** — up to four rows: attempt, code, provider, remaining time,
   progress, and **Retry now**.
3. **Chain** — `attempt · turn · step`, plus how many retries this turn has spent.
4. **Recent retries** — up to six rows with attempt, code · provider, delay, and
   the outcome (`re-sent`, `skipped`, `cancelled`, `recovered`).
5. **Not retried** — up to three declines with their translated reason.

The framework hides the whole section, title included, when the body renders
nothing. That is why an idle conversation costs no vertical space.

### When the surfaces are visible

| Situation | Banner | Session panel section |
|---|---|---|
| No session (welcome page) | not rendered | not rendered |
| Session open, retry enabled, no wait | **hidden** | **hidden** until this session has activity |
| A wait is counting down | visible within one poll (≤1.5 s) | visible |
| Paused, no wait in flight | visible with **Resume** only when this plugin has seen the session | visible with **Resume**, even for a session with no retry activity |
| Session panel closed, or the window is too narrow for a docked panel | unaffected | hidden until the panel is opened |
| Host stale or unreachable | last snapshot stays; controls disabled | last snapshot stays; controls disabled |

Two details matter in practice. The banner belongs to a **conversation**, so a
freshly created empty session shows nothing until its first retry; the Settings
page is the fallback when you are not sure a conversation is the right one. And
the Session panel is **docked by default but can be hidden** on narrow windows;
the section cannot appear while the panel itself is closed.

### Budgets in the cockpit

Every surface renders `null` as **No limit**. A meter is a share of a configured
ceiling, not a guess:

- **Step** — attempts used in the current step against `maxAttempts`; the step
  ladder restarts every step, so this meter resetting is normal.
- **Turn** — retries scheduled in this turn against `maxRetriesPerTurn`.
- **Wait** — milliseconds scheduled waiting in this turn against
  `maxRetryTimePerTurnMs`.

The values come from the host's session view (`budget`), which computes the
remaining amount from the chain state; the client does not re-derive it from
counters.

### One feed per session

The banner and the Session panel section for the same session share a single
ref-counted `?sessionId=` feed. Opening both surfaces polls once, not twice. The
feed polls every 1.5 s, backs off to 15 s while the host is failing, pauses while
the browser tab is hidden, and refreshes immediately when the tab becomes visible
again. Up to 48 session feeds are retained; when a new feed is needed, an idle one
is evicted first.

## The panel

The Settings section is one page with five tabs. It polls the global snapshot every
1.2 s, keeps unsaved policy edits across polls, and writes policy through the
profile patch layer.

### Overview

- **Header** — two pills: reachability (`Live`, `Stale`, `Unreachable`,
  `Connecting`) and run state (`Retrying`, `Paused`, `Disabled`, `Idle`, or
  `Unknown` when the host cannot be reached). Refresh and Pause/Resume sit on the
  right; an unsaved-changes pill appears when the policy draft is dirty. There is
  deliberately no single "enabled" pill: `Disabled` is the run state when
  `autoRetry` is off, so "the host answers" and "retry is on" never hide each
  other.
- **Active policy** — one line with the per-turn retry limit, the per-turn wait
  budget, and the per-step limit, plus a shortcut to Policy.
- **Now** — one row per wait: session, attempt, code, provider, remaining time,
  progress, and **Retry now**. Empty states distinguish "no wait" from "paused".
- **KPIs** — **Recovered**, **Performed** (with skipped/cancelled underneath),
  **Waiting**, **Not retried**.
- **Charts** — retries in the last 60 minutes (12 five-minute buckets), the delay
  distribution (eight buckets from `0–1 s` to `60 s+`), and declines by reason.
- **Recent retries** — the newest five, with a link to Activity.
- **Recent sessions** — the newest five sessions; clicking one opens the Sessions
  tab with that session selected.
- **Reference** — a collapsed block with the plugin's 1–8 ladder (truncated at
  `maxAttempts`, `capped` marked once, the attempt currently in flight
  highlighted), the provider policies observed in this process, and the current
  exclusions.

### Sessions

![The Sessions tab (sample data): pick a session, then read its budget, chain, waits, and history](assets/screenshot-2.png)

A two-pane view:

- **Left** — every session this process has retried or declined, newest activity
  first, with sessions that have a wait in flight sorted first. Each row shows
  scheduled/recovered/declined counts, last code, last provider, and when. The
  search box matches a session id, a code, or a provider. The list is bounded:
  at most 240 sessions are retained, and the tab lists the 30 most recent.
- **Right** — the selected session's detail, polled from
  `?sessionId=…` every 1.5 s:
  - tags and a `scheduled · recovered · declined` summary,
  - **Budget** meters for per-step attempts, per-turn retries, and per-turn wait,
  - **Chain** (`attempt`, `turn`, `step`, retries this turn),
  - **Waits in flight** with **Retry now**,
  - **Recent retries** (up to eight) with delay and outcome,
  - **Not retried** (up to five) with the translated reason.

An unknown session id is not an error: the host returns a blank, `known: false`
view, and the tab falls back to the first listed session. The list, the chain,
and the counters live in memory in the host process, so a restart clears them and
**Reset counters** clears them on demand.

### Policy

The tab opens with a save bar that states what Apply will do — read-only
composition, stale host, invalid delay order, relative marker path, unsaved
field count, or clean — then persists the draft only on **Apply**. Unsaved edits
are marked on the tab and survive polls; **Discard** restores the host's values.

- **Start from a preset** — **Safe** (8 per step, 20 per turn, 15 min wait),
  **Balanced** (no per-step limit, 40 per turn, no wait limit), **Unlimited** (no
  attempt, turn, or time limit), or **Custom**. A preset only edits the six
  budget/delay keys in the draft; it never changes the retry scope or the advanced
  switches. Each card shows the diff from the current draft.
- **Basics** — retry enabled, per-step attempt limit, first delay, delay ceiling,
  jitter.
- **What gets retried** — retry codes as removable chips (removing the last one is
  a real setting, not a reset), `retryAllCodes`, always-terminal codes with an
  *Add* field, *Use recommended set*, and *Clear all*.
- **Budgets** — per-step attempt limit, per-turn retry limit, per-turn wait budget.
- **Advanced** — retry without a provider policy, classify by failure message,
  record session events, write the plugin log, marker file.
- **Policy JSON** — **Export JSON** downloads all 15 fields; **Import JSON**
  validates a pasted object (known keys only, ranges checked, `$schema` ignored)
  and edits the draft. Import never saves; Apply does.
- **Try this policy** — the simulator described above.

Numeric fields: delays and the wait budget are entered in **seconds** and show the
exact millisecond value beside the field; counts are plain numbers; jitter is a
percentage. An empty nullable field means "no limit", never zero.

### Activity

- **Filters** — time window (all, 5 min, 1 hour), code, provider, outcome, and a
  free-text search over code/provider/message/session; the filter state survives a
  reload.
- **Not retried, by reason** — the decline reasons as bars, so "why is nothing
  being retried?" has an answer before scrolling.
- **Recent retries** — newest first; expand a row for the turn/step, session, and
  exact time.
- **Not retried** — every decline with its code, provider, and translated reason;
  expand a row for the decision detail, the truncated original message, the
  session, and the turn/step. *Retry this code* adds that code to the policy draft
  (it refuses when `retryAllCodes` is on, when the code is already in the set, or
  when it is excluded/always-terminal).
- **Counters** — the counter summary (scheduled, performed, recovered, declined)
  and **Reset counters**, behind a confirmation. Reset clears global counters and
  per-session activity; the pause state is kept.

### Diagnostics

- **Support summary** — plugin version, PID, uptime, snapshot schema, feed state,
  last poll error, and the session projection status, plus **Copy support bundle**
  and **Reload**. The bundle redacts local paths (`installDir`, `configDocument`,
  `markerFile`, `cwd`) into `<redacted>`.
- **Capabilities** — `Unbounded attempts`, `Retries every code`,
  `Can write config`, `Records session events`, `Session projection`,
  `Diagnostics endpoint`, `Simulator`, and `Pause and retry-now`, each on/off/unknown.
- **Environment** — Node, platform, arch, PID, the Harness version when
  `DSH_INSTALL_DIR` is visible, the install directory, the config document, and
  when the payload was generated. Paths show as **redacted** in this table; the
  raw JSON below keeps them.
- **Raw diagnostics JSON** — collapsed by default, with reload, copy, and download
  actions.

`Retries every code` is reported by the host as "no exclusions configured"
(`excludeCodes` empty); it is not the same as `retryAllCodes`. The Policy tab is
the authoritative answer about scope.

### Header and footer

The footer shows the loaded plugin version, the host PID, and the last retry. If it
reports an older version than the package, the browser is running a cached client
bundle — hard-reload.

## The `/retry` command

`/retry` is a **human command**, not an agent tool: pausing, resuming, or loosening
a budget changes what the harness will spend, so the model is never given it. The
command and the panel read the same host state and call the same control/write
functions, so a pause or a retry-now is the same action from either place.

It is registered only when the composition has a `commands` service. If another
plugin already owns `/retry`, this plugin logs a warning and keeps every other
feature.

| Command | Effect |
|---|---|
| `/retry` or `/retry status` | Status block: disabled/paused/active, waits in flight, this session's counters, the three budgets, the last retry, the chain, the policy summary, and how many other sessions are waiting |
| `/retry pause` | Pause **new** retries process-wide; waits already counting down keep going |
| `/retry resume` | Resume new retries |
| `/retry retry-now` | Release every wait now; the requests re-send immediately |
| `/retry cancel-waits` | Cancel every wait; the failures go back to the agent loop |
| `/retry policy` | Print the current policy and the first rungs of the ladder |
| `/retry policy <key>=<value> …` | Validate and write a policy patch through `configEditor`; the host reloads the plugin and the change applies process-wide |

`policy` accepts 14 keys — every config key except `markerFile`, which stays a
panel/config-document decision so an absolute host path never lands in a command
record.

| Value kind | Keys | Grammar |
|---|---|---|
| Boolean | `autoRetry`, `retryWithoutProviderPolicy`, `classifyTransientFailures`, `retryAllCodes`, `recordSessionEvents`, `log` | `true`/`false`, `yes`/`no`, `on`/`off`, `1`/`0` |
| Count or null | `maxAttempts`, `maxRetriesPerTurn`, `maxRetryTimePerTurnMs` | Integer `1`–`86400000`; `none`, `null`, or `0` means no limit |
| Milliseconds | `initialDelayMs`, `maxDelayMs` | Integer `1`–`86400000` |
| Ratio | `jitterRatio` | `0`–`1` |
| Code list | `retryCodes`, `excludeCodes` | Comma-separated; spaces after commas are allowed; an empty value clears the list |

```bash
# Raise the single-delay ceiling to 30 seconds.
/retry policy maxDelayMs=30000

# Retry two codes and drop the rest. The space after the comma is fine.
/retry policy retryCodes=SERVER, TIMEOUT

# Remove the per-step limit and give the turn a 15-minute waiting budget.
/retry policy maxAttempts=none maxRetryTimePerTurnMs=900000

# Retry nothing by code (message evidence still applies).
/retry policy retryCodes=
```

Notes:

- Every verb except `policy` takes no arguments; an extra word is a readable
  error, not a silent no-op.
- A bad key or value returns the parser's message plus the usage line; nothing is
  written.
- `policy` writes through the config editor. A composition without one returns a
  readable error; edit `cordis.patch.yml` instead.
- Writing the policy reloads the host half. In the short reload window the command
  itself may be unavailable; it is back as soon as the plugin remounts.
- The command's result is plain text. Its menu description is bilingual because
  DSH does not localize command descriptions; panel copy is localized normally.
- `status` distinguishes `active` from `paused`; it does not currently report
  `autoRetry: false`. The panel's run pill shows `Disabled`, and
  `/retry policy` prints `enabled: no`.

## Install

### From npm (recommended)

```bash
dsh plugin --profile web add dsh-unlimited-retry@6.2.0
```

Omit `@6.2.0` to take the latest release.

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

Then open **Settings → Retry**. Inside a conversation, the retry banner appears
above the input once that session has a wait in flight.

### Where to install it

This repository maintains one product line (`main`). The same package supports
both surfaces.

| Surface | Install |
|---|---|
| **DSH Web UI** | Open **Plugins**, click **Add plugin**, enter `dsh-unlimited-retry@6.2.0` — or run `dsh plugin --profile web add dsh-unlimited-retry@6.2.0` |
| **Official desktop client (Electron)** | Open **Plugins**, click **Add plugin**, enter `dsh-unlimited-retry@6.2.0` |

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
{"plugin":"unlimited-retry","version":"6.2.0","mountedAt":"…","pid":4242,"config":{…}}
```

Here `401` means the route exists and is protected — the host half mounted. `404`
means the route was never registered: the host half did not mount.

**Client half** — in the browser's devtools, the page requests
`/plugins/??dsh-unlimited-retry/client.js&rev=…`; a `200` there means the browser
half is being served. The footer shows the loaded version, which is the fastest
way to spot a stale bundle.

**Session half** — send a message in a conversation, force a retry (or wait for a
transient failure), and watch for the banner above the input within 1.5 s. The
Session panel's **Retry** section appears with the same numbers. `/retry` in the
composer prints the status block.

Host half present but client half missing is usually a cache problem: hard-reload.

### Troubleshooting

**The panel does not appear.**

1. Open **Settings** and look for the **Retry** row. If it is missing, the client
   half did not mount — hard-reload the page, restart the host, and confirm the
   plugin is installed in the profile the running app uses (`web` for `dsh web`,
   `desktop` for the desktop app).
2. Confirm the bundle answers with `200` (above). A `404` means the client half is
   not in the profile that serves this page.
3. Open **Plugins** and find the bundle's row; its presence proves the bundle is
   installed, even when the Settings section is missing.

**The host half is not mounted.**

1. `dsh --profile web --dump-config | grep -A3 unlimited-retry` must show the
   loader row and its `config`.
2. Set `markerFile` to an absolute path and restart; a missing file means the host
   half never ran. (A relative path is ignored with a warning by design.)
3. Read the host log: with `log: true` the plugin writes
   `[unlimited-retry] …` lines on mount, on every scheduled retry, and on every
   decline. A silent log plus no marker file means the row is not being mounted.

**The panel shows stale numbers, or an old version, after an update.**

The client bundle is cacheable. Hard-reload (`Ctrl+F5`, `Cmd+Shift+R`), and if the
version in the footer still disagrees with the package, restart the host — a
panel that reports `v5.x` beside a `6.0.0` host is a stale client bundle, not a
second install.

**The retry banner never appears.**

1. The banner belongs to a conversation: on the welcome page there is no session
   and no banner.
2. It renders only while something is waiting, or while retries are paused for a
   session this plugin has seen. A healthy idle session shows nothing.
3. If the Session panel has no Retry section either, the session has no retry
   activity yet — send a request that fails transiently and check **Overview →
   Now**.
4. On a narrow window the Session panel may be hidden; the banner does not depend
   on it, but the section does.

**`/retry` is not in the slash menu.**

The composition has no `commands` service, or another plugin already registered
`retry`. The host log carries
`could not register /retry (…); Usage: /retry …` in the second case. Every other
feature keeps working.

**The policy is read-only.**

`capabilities.canWriteConfig` is `false`. Two causes: the composition has no
`configEditor` service, or the row is not uniquely addressable (a layer above
overrides it, or the id is not `unlimited-retry`). Both are reported by the panel;
edit `cordis.patch.yml` in that case.

**I want to know why one failure was not retried.**

Open **Policy → Try this policy** and replay it, or read **Activity → Not
retried**, which lists the code, the reason, and the original message. Every
decline is recorded; nothing is silent.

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

## Configuration

Edit the `config` block of the `unlimited-retry` row, or use the panel or
`/retry policy`. An override anywhere above the bundle patch replaces the
**whole** `config`, so a layer that overrides this row must restate every field it
wants to keep.

The plugin exports a `Config` schema when `@deepseek-ai/schemastery` resolves, so
the Loader validates its fields and compositions can introspect them. The shipped
panel declares its own settings page (`settings.configure({ auto: false })`), so no
generated form competes with it.

| Field | Type | Default | Purpose |
|---|---|---|---|
| `autoRetry` | boolean | `true` | Turn off to leave every failure to the loop |
| `maxAttempts` | number \| null | `null` | Cap per step; `null` means no limit |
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
logs one warning naming the replacement. Every other unknown key is ignored at
mount and rejected by the write paths.

A cleared delay or jitter field falls back to its default rather than being read
as zero: `Number(null)` is `0`, which for a delay is a busy loop and for jitter is
no jitter at all. A cleared `maxAttempts` / `maxRetriesPerTurn` /
`maxRetryTimePerTurnMs` means "no ceiling" for that dimension.

### Units

The config document, the HTTP API, and `/retry policy` all speak **milliseconds**
and plain counts. The panel is friendlier: it accepts **seconds** for
`initialDelayMs`, `maxDelayMs`, and `maxRetryTimePerTurnMs`, and shows the exact
millisecond value next to the field. Jitter is edited as a percentage and stored
as `0`–`1`. The session view and all charts always report seconds or an exact
count, never a raw millisecond total.

### Scope and `retryCodes: []`

`retryCodes` is an allow-list, not a filter over everything else. A failure is
retried when the classification is not `stop`, it is not excluded, and any of
these holds:

1. the classification found transient evidence in the code or message;
2. its code is in `retryCodes`;
3. `retryAllCodes` is on.

`retryCodes: []` therefore means "no code-only retries": only message evidence, a
retryable HTTP status, or `retryAllCodes` can start one. This is a real setting,
not an omission, and the panel's chip editor can reach it by removing the last
chip.

`excludeCodes` wins over all three. A cancellation (`ABORTED`) wins over
`excludeCodes`; it is not configurable.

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

### Budget tradeoffs

The three budgets answer different questions; pick the one that matches the risk
you care about, and do not leave all three `null` by accident.

| If you fear… | Bound it with | Cost |
|---|---|---|
| One step stuck forever | `maxAttempts` | A step that could clear on attempt 9 is abandoned at 8 |
| A fault that survives every step | `maxRetriesPerTurn` | A long turn is cut even if each step is making progress |
| A turn waiting for hours | `maxRetryTimePerTurnMs` | A wait that would cross the budget is truncated; once it is spent, later waits decline |
| One provider parking the run | `maxDelayMs` | A legitimate long `Retry-After` is clamped |

With all three null the plugin logs a warning at mount, because the only remaining
bound is `maxDelayMs` per wait. `retryAllCodes: true` widens the scope at the same
time; pair it with `excludeCodes`.

Two costs are easy to forget: every retry appends a runtime-context message, so a
very long chain consumes the context window; and a retry is a **new model
request**, which is real spend even when it eventually succeeds.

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
declined as `unreadable-chain` rather than retried with a guessed identity. A loop
that stops reporting `turn`/`step`/`provider` also retries from the in-process
ladder and writes no events — it does not decline.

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
- the projection state schema is versioned (**5** in this release). A version bump
  makes the registry recompute the state from the session log instead of trusting
  a cached cell;
- sessions already damaged by 3.1.0 stay damaged; 6.0.0 prevents new damage.
  Repairing an existing file means rewriting its `llm/retry` records — back the
  file up first.

The per-session cockpit reads a **separate, in-process** view. It is not a second
projection and it never writes to the session: `sessions.js` keeps counters and
rings for the UI, and the projection remains the only durable state.

## HTTP endpoints

All six routes are exact paths, declare `auth: "required"`, and answer JSON only
(`cache-control: no-store`, `x-content-type-options: nosniff`). DSH's WebServer
admits the request through its own authorization hook before the handler runs, so
an unauthenticated browser request gets `401` and an untrusted origin is refused by
that same hook; the handler performs no admission check of its own.

| Route | Method | Purpose |
|---|---|---|
| `/unlimited-retry/stats` | `GET`, `HEAD` | Snapshot v3 — the read model the panel renders; optional `?sessionId=…` |
| `/unlimited-retry/config` | `POST` | Validate a patch, persist it through `configEditor` |
| `/unlimited-retry/reset` | `POST` | Clear counters and session activity (`{"confirm": true}` required; pause state is kept) |
| `/unlimited-retry/control` | `POST` | `{"action": "pause" \| "resume" \| "retry-now" \| "cancel-waits", "waitId"?: "…"}` |
| `/unlimited-retry/simulate` | `POST` | `{"code", "message"?, "provider"?, "status"?, "providerRetryAfterMs"?, "providerPolicy"?}` → the decision |
| `/unlimited-retry/diagnostics` | `GET`, `HEAD` | `{generatedAt, environment, snapshot}` |

`?sessionId=…` selects the per-session view. The id must be 1–200 characters with
no control characters (`400` otherwise). An **unknown** id is not an error: the
response carries a blank, `known: false` summary with the current budget, so a
cockpit mounting on a fresh session does not fail. The query only ever returns
retry metadata this plugin already holds — counters, chain coordinates, wait rows,
and its own truncated decline messages. It never returns transcript content or
model output.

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

# One session's retry view.
curl -s 'http://127.0.0.1:3080/unlimited-retry/stats?sessionId=01J…' | head -c 400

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
- **Session queries are retry-only.** `?sessionId=` reads the plugin's own bounded
  session map, not the session store or the transcript; an id is validated before
  use and an unknown id returns a blank view rather than a 404.
- **`markerFile` is absolute-only**, opt-in, and diagnostic. A relative path is
  ignored at mount with a warning and rejected by the panel with `400`, because a
  relative path resolves against whatever directory the host happens to run in.
  It writes one JSON line at mount; it is not a log sink and it never changes
  retry behaviour. `/retry policy` cannot set it.
- **Diagnostics carry no credentials.** The payload holds versions, the platform,
  PID, the DSH install directory, the config-document path, the snapshot, and the
  capability flags. The plugin config has no secret fields; provider keys are not
  read by this plugin at all. The **support bundle** redacts local paths; the raw
  diagnostics payload does not.
- **Bounded memory.** 240 sessions, 24 retry rows and 12 declines per session, 60
  rows per global ring, a 512-entry fallback ladder, and 16 KiB request bodies.
  Nothing here grows with the number of turns.
- **Pause is process-wide.** The cockpit can stop new retries for every session,
  not just the one in front of you. That is the actual blast radius of the
  `/control` action and of `/retry pause`; per-session pause is not implemented.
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
  events require a proven chain, and why the plugin writes no events rather than
  guessing an attempt number.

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

The suite has **239 tests across nine files**. It covers the decision engine (every
reason code, evidence order, limits, `retryCodes: []`, retired keys, absolute
`markerFile`), snapshot v3 (shape, sessions, budget, `recovered`, `delayBuckets`),
every route (methods, admission, body limits, validation, reset confirmation,
control, simulate, diagnostics, `?sessionId` validation), the `/retry` parser and
renderer (every verb, key grammar, whitespace, errors), the panel bundle
(registration, i18n key closure, five tabs, rendering states, unique DOM ids per
mount), the two in-session surfaces (banner, section, their null cases, shared
feed), the package shape (manifest, engines, patch completeness, icon, license),
and integration against a real Harness — projection registration, chain identity,
Session format v4 validation, and cancellation.

The integration tests mount a real DSH, so they **skip** without one. Point them
at an install to run them:

```bash
DSH_INSTALL_DIR="$HOME/.local/lib/node_modules/@deepseek-ai/dsh" npm test
```

The value may point at the `@deepseek-ai/dsh` package or at its `node_modules`;
the suite accepts either.

CI runs the suite on **Node 24 and 26**, then a separate job installs
**DSH 0.4.0-alpha.2** and runs the projection and route integration suites against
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
index.js                     # lifecycle, projection, listener, routes, command, teardown
src/host/constants.js        # version, paths, limits, codes, defaults, reasons
src/host/classify.js         # statusOf + classifyFailure (verdict + evidence)
src/host/config.js           # Config schema, normalize, configPayload, patch validation
src/host/backoff.js          # delays, retry identity, cancellable waits, signals
src/host/stats.js            # process-wide counters, provider policies, delay buckets, rings
src/host/sessions.js         # per-session counters, summaries, budgets, recovery boundary
src/host/policy.js           # pure planRetry decision engine
src/host/http.js             # JSON responses, method guards, bounded body reader
src/host/command.js          # /retry parser, status/policy renderers
client.js                    # browser bundle (five-tab cockpit + in-session surfaces)
```

The decision engine has no I/O and no Cordis dependency, which is what lets the
panel's simulator share it with the loop — and the `/retry` parser be tested
without a Harness. See
[docs/ARCHITECTURE.md](https://github.com/xalor888/dsh-unlimited-retry/blob/main/docs/ARCHITECTURE.md) for the module responsibilities, the
data flow, the state machines, the snapshot v3 schema, the command grammar, the
slot tree, and the test strategy.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for 6.0.0 and the 5.0.0 / 4.x history.

## Releasing

Publishing is tag-driven; nothing publishes from a branch, and no npm credential
is stored anywhere. The workflow authenticates with **trusted publishing**: npm
verifies a short-lived OIDC token that GitHub issues to the job, matched against
the repository and workflow file registered on the package.

```bash
# 1. bump package.json — the only place; the plugin reads its version from it
npm version major --no-git-tag-version   # 6.0.0
# 2. land it, then tag the merged commit
git tag v6.0.0 && git push origin v6.0.0
```

The `Release` workflow refuses a tag that disagrees with `package.json`, tests the
tree, packs, publishes with npm provenance, creates the GitHub release with the
tarball attached, and re-installs the published version from the registry to prove
that copy mounts.

## License

MIT — see [LICENSE](LICENSE).
