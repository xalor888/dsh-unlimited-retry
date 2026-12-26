/**
 * dsh-unlimited-retry browser bundle.
 * Five settings tabs and two session surfaces; polls /unlimited-retry/*.
 * Exports NS, apply, inject.
 */

window.__ModuleLoader__.load({
  id: "dsh-unlimited-retry",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const { createSnapshotStore } = require("@deepseek-ai/dsh-client-store");

    const h = React.createElement;

    const NS = "unlimitedRetry";
    const ENDPOINTS = {
      stats: "/unlimited-retry/stats",
      config: "/unlimited-retry/config",
      reset: "/unlimited-retry/reset",
      control: "/unlimited-retry/control",
      simulate: "/unlimited-retry/simulate",
      diagnostics: "/unlimited-retry/diagnostics",
    };
    const POLL_MS = 1200;
    const SESSION_POLL_MS = 1500;
    const POLL_MAX_MS = 15000;
    // A config write reloads the host half, so the first polls after a save can
    // still carry the old values. The submitted body is held as the baseline for
    // this long, and stale snapshots are ignored while the window is open.
    const SAVE_HOLD_MS = 6000;
    const MAX_SESSION_FEEDS = 48;
    const STORAGE_TAB = "dsh.unlimitedRetry.tab";
    const STORAGE_ACTIVITY = "dsh.unlimitedRetry.activity";
    const STORAGE_DISPLAY = "dsh.unlimitedRetry.display";

    const DEFAULT_RETRY_CODES = [
      "EMPTY_RESPONSE",
      "INVALID_TOOL_ARGUMENTS",
      "RATE_LIMIT",
      "SERVER",
      "TIMEOUT",
      "TRANSPORT",
    ];

    function readDisplayPrefs() {
      try {
        const raw = globalThis.localStorage?.getItem(STORAGE_DISPLAY);
        const saved = raw === null || raw === undefined ? {} : JSON.parse(raw);
        return { dock: saved?.dock !== false, panel: saved?.panel !== false };
      } catch {
        return { dock: true, panel: true };
      }
    }

    const displayStore = createSnapshotStore(readDisplayPrefs());

    function setDisplayPref(key, value) {
      if (key !== "dock" && key !== "panel") return;
      displayStore.update((draft) => { draft[key] = value === true; });
      try {
        globalThis.localStorage?.setItem(STORAGE_DISPLAY, JSON.stringify(displayStore.getSnapshot()));
      } catch {
        // Storage can be unavailable in private windows; the live store still works.
      }
    }

    function useDisplayPrefs() {
      return useStoreSnapshot(displayStore);
    }

    const CONFIG_DEFAULTS = {
      autoRetry: true,
      maxAttempts: null,
      initialDelayMs: 1000,
      maxDelayMs: 60000,
      jitterRatio: 0.2,
      retryWithoutProviderPolicy: true,
      classifyTransientFailures: true,
      retryCodes: DEFAULT_RETRY_CODES,
      retryAllCodes: false,
      maxRetriesPerTurn: 40,
      maxRetryTimePerTurnMs: null,
      excludeCodes: [],
      recordSessionEvents: true,
      log: true,
      markerFile: null,
    };

    const TABS = [
      { id: "overview", labelKey: "tabOverview" },
      { id: "sessions", labelKey: "tabSessions" },
      { id: "policy", labelKey: "tabPolicy" },
      { id: "activity", labelKey: "tabActivity" },
      { id: "diagnostics", labelKey: "tabDiagnostics" },
    ];

    /**
     * Three starting points. They only touch budget/delay keys, so a preset
     * never quietly changes the retry scope or the advanced switches.
     */
    const PRESETS = [
      {
        id: "safe",
        labelKey: "presetSafe",
        hintKey: "presetSafeHint",
        config: {
          maxAttempts: 8,
          maxRetriesPerTurn: 20,
          maxRetryTimePerTurnMs: 900000,
          initialDelayMs: 1000,
          maxDelayMs: 60000,
          jitterRatio: 0.2,
        },
      },
      {
        id: "balanced",
        labelKey: "presetBalanced",
        hintKey: "presetBalancedHint",
        config: {
          maxAttempts: null,
          maxRetriesPerTurn: 40,
          maxRetryTimePerTurnMs: null,
          initialDelayMs: 1000,
          maxDelayMs: 60000,
          jitterRatio: 0.2,
        },
      },
      {
        id: "unlimited",
        labelKey: "presetUnlimited",
        hintKey: "presetUnlimitedHint",
        config: {
          maxAttempts: null,
          maxRetriesPerTurn: null,
          maxRetryTimePerTurnMs: null,
          initialDelayMs: 1000,
          maxDelayMs: 60000,
          jitterRatio: 0.2,
        },
      },
    ];

    const PRESET_KEYS = ["maxAttempts", "maxRetriesPerTurn", "maxRetryTimePerTurnMs", "initialDelayMs", "maxDelayMs", "jitterRatio"];

    // Every reason the host can put on a decline, so no Chinese screen ever
    // shows a raw enum. Unknown reasons still fall back to their own text.
    const REASON_KEYS = {
      disabled: "reasonDisabled",
      paused: "reasonPaused",
      cancelled: "reasonCancelled",
      excluded: "reasonExcluded",
      permanent: "reasonPermanent",
      "unknown-code": "reasonUnknown",
      "unprovable-chain": "reasonUnprovableChain",
      "unreadable-chain": "reasonUnreadableChain",
      "attempt-limit": "reasonAttemptLimit",
      "turn-limit": "reasonTurnLimit",
      "time-limit": "reasonTimeLimit",
      "no-provider-policy": "reasonNoProviderPolicy",
      aborted: "reasonAborted",
      unclassified: "reasonUnclassified",
    };

    const OUTCOME_KEYS = {
      retried: "outcomeRetried",
      performed: "outcomeRetried",
      completed: "outcomeCompleted",
      waiting: "outcomeWaiting",
      recovered: "outcomeRecovered",
      cancelled: "outcomeCancelled",
      skipped: "outcomeSkipped",
      declined: "outcomeDeclined",
      aborted: "outcomeAborted",
    };

    const ACTION_KEYS = {
      retry: "actionRetry",
      decline: "actionDecline",
    };

    const VERDICT_KEYS = {
      retry: "verdictRetry",
      stop: "verdictStop",
      unknown: "verdictUnknown",
    };

    const EVIDENCE_KEYS = {
      "transient-code": "evidenceTransientCode",
      "transient-message": "evidenceTransientMessage",
      "permanent-message": "evidencePermanentMessage",
      "permanent-code": "evidencePermanentCode",
      status: "evidenceStatus",
      none: "evidenceNone",
      disabled: "evidenceDisabled",
    };

    // A decline is actionable only when the policy could actually change the
    // answer; "permanent" and "excluded" are decisions, not oversights.
    const RETRYABLE_DECLINE_REASONS = new Set(["unknown-code", "unclassified"]);

    // Host validation bounds (`src/host/config.js`), mirrored for import checks.
    const LIMITS = {
      delayMs: { min: 1, max: 86400000 },
      count: { min: 1, max: 86400000 },
      jitter: { min: 0, max: 1 },
      codeMax: 200,
    };

    // ---------------------------------------------------------------------
    // Copy — every key exists in both dictionaries (tests check the closure).
    // ---------------------------------------------------------------------
    const en = {
      nav: "Retry",
      sessionSection: "Retry",
      displayTitle: "Display (this browser)",
      displayDock: "Composer banner",
      displayPanel: "Session panel section",
      presetsHint: "A preset only edits the draft.",
      title: "Model request retry",
      tabsLabel: "Panel sections",
      tabOverview: "Overview",
      tabSessions: "Sessions",
      tabPolicy: "Policy",
      tabActivity: "Activity",
      tabDiagnostics: "Diagnostics",

      statusConnecting: "Connecting",
      statusLive: "Live",
      statusStale: "Stale",
      statusUnreachable: "Unreachable",
      backOnline: "Host reachable again.",
      runRetrying: "Retrying",
      runUnknown: "Unknown",
      runIdle: "Idle",
      runPaused: "Paused",
      runDisabled: "Disabled",
      pauseScope: "process-wide",
      updatedNever: "never updated",
      updatedJustNow: "updated just now",
      updatedAgo: "updated {time} ago",
      staleFor: "No successful poll for {time}.",
      staleBody: "Showing the last snapshot. Controls are disabled.",
      refresh: "Refresh",
      refreshing: "Refreshing…",
      working: "Working…",
      pause: "Pause new retries",
      resume: "Resume retries",
      pauseDone: "New retries are paused.",
      resumeDone: "Retries resumed.",
      pausedHint: "New retries are paused; waits still counting down keep running.",
      pausedSince: "Paused since {time} · {n} waits still counting down.",
      controlFailed: "The host did not accept this control request.",
      controlOffline: "The host is not reachable right now.",
      unsaved: "Unsaved changes",
      dismiss: "Dismiss",
      close: "Close",
      loadingBody: "Reading retry state…",
      loadingSlow: "Still waiting for the host.",
      unreachable: "The host did not answer.",
      unreachableStep1: "Check that the unlimited-retry plugin is enabled in this profile.",
      unreachableStep2: "Confirm that this page and the agent run in the same process.",
      unreachableStep3: "Look for a mount or route error in the host log.",
      readOnly: "No config editor here; policy is read-only.",
      noRow: "The plugin row is not addressable, so the policy cannot be written from here.",
      footer: "v{version} · pid {pid}",
      lastAt: "Last retry",
      never: "never",
      uptime: "Uptime",
      mounts: "Mounts",
      ms: "{n} ms",
      seconds: "{n} s",
      minutes: "{n} min",
      hours: "{n} h",
      ago: "{n} ago",
      justNow: "just now",
      unitTimes: "retries",
      unitSeconds: "s",
      unitMs: "ms",
      exactMs: "≈ {ms} ms",
      unlimited: "No limit",
      notAvailable: "—",
      typeBoolean: "a boolean",
      typeInteger: "an integer",
      typeNumber: "a number",
      typeList: "a list",
      typeString: "a string",
      fieldOutOfRange: "Enter a value between {min} and {max}.",
      delayOrderError: "The ceiling must be at least the first delay.",

      nowTitle: "Now",
      nowEmpty: "No request is waiting to retry.",
      nowPausedEmpty: "No wait in flight. New retries are paused.",
      nowHint: "Held until the delay elapses.",
      waitLeft: "{time} left",
      waitDue: "due now",
      waitProgress: "Waited {done} of {total}",
      waitsTitle: "Waits in flight",
      waitsHint: "Resent when the delay ends.",
      waitsEmpty: "No request is waiting to retry right now.",
      colSession: "Session",
      colAttempt: "Attempt",
      colCode: "Code",
      colProvider: "Provider",
      colRemaining: "Remaining",
      colActions: "Action",
      colDelay: "Delay",
      colWhen: "When",
      colOutcome: "Outcome",
      colReason: "Reason",
      colMode: "Mode",
      colMaxRetries: "Max retries",
      colCodes: "Codes",
      colSeen: "Seen",
      retryNow: "Retry now",
      retryNowBusy: "Retrying…",
      retryNowDone: "The wait was released; the request retries now.",

      policySummaryTitle: "Active policy",
      draftPolicy: "Draft policy",
      policyPerTurn: "{n} per turn",
      policyPerTurnUnlimited: "per turn: no limit",
      policyPerTurnWait: "wait {time} per turn",
      policyPerTurnWaitUnlimited: "wait per turn: no limit",
      policyPerStep: "{n} per step",
      policyPerStepUnlimited: "per step: no limit",
      policyManage: "Policy",
      kpiRecovered: "Recovered",
      statScheduled: "Scheduled",
      statPerformed: "Performed",
      statRetried: "Retried",
      statRecovered: "Recovered",
      statDeclined: "Not retried",
      statWaiting: "Waiting",
      kpiPerformed: "Performed",
      kpiWaiting: "Waiting",
      kpiDeclined: "Not retried",
      kpiSecondary: "{skipped} skipped · {cancelled} cancelled",
      chartSparkTitle: "Retries in the last 60 minutes",
      chartSparkHint: "5-minute bars",
      chartSparkEmpty: "No retry in the last 60 minutes.",
      chartSparkSummary: "{n} retries · peak {peak} per 5 min",
      chartDelayTitle: "Delay distribution",
      chartDelayHint: "By wait length",
      chartDelayEmpty: "No delay has been scheduled yet.",
      chartDeclinesTitle: "Not retried, by reason",
      chartDeclinesHint: "By reason",
      chartDeclinesEmpty: "No failure has been declined yet.",
      recentTitle: "Recent retries",
      recentHint: "Newest first.",
      recentEmpty: "No retry has been performed since this process started.",
      recentAll: "All activity",
      sessionsRecentTitle: "Recent sessions",
      sessionsRecentHint: "Sessions this plugin has retried for.",
      sessionsRecentEmpty: "No session has retried yet.",
      sessionsOpen: "Open sessions",
      referenceTitle: "Reference",
      referenceHint: "Only what earlier layers leave.",

      ladderTitle: "Effective retry ladder",
      ladderHint: "Only failures no earlier layer recovered.",
      ladderLocal: "This plugin's ladder",
      ladderLocalEmpty: "The host reported no local ladder steps.",
      ladderProviders: "Provider retry policies",
      ladderProvidersEmpty: "No adapter has published a retry policy in this process yet.",
      ladderAttempt: "Attempt {n}",
      ladderClamped: "capped",
      ladderCap: "up to attempt {n}",
      ladderTerminal: "Terminal",
      ladderTerminalHint: "Excluded codes stop here and fail the turn immediately.",
      ladderTerminalCodes: "Excluded: {codes}",
      ladderCurrentHint: "Highlighted rung = the attempt currently in flight (or the last one).",
      byCode: "By failure code",
      byProvider: "By provider",
      breakdownEmpty: "Nothing has been retried since this process started.",

      sessionsTitle: "Sessions",
      sessionsSearch: "Search sessions",
      sessionsSearchPlaceholder: "Session id, code or provider",
      sessionsEmptyTitle: "No retried session yet",
      sessionsEmptyHint: "No session has retried yet.",
      sessionsNoMatch: "No session matches this search.",
      sessionsCount: "{n} sessions",
      sessionActiveCount: "{n} waiting",
      sessionLast: "Last",
      sessionDetail: "Session detail",
      sessionDetailHint: "Live",
      sessionDetailEmpty: "Select a session on the left.",
      sessionDetailUnavailable: "The host exposes no session feed.",
      sessionLoading: "Reading this session…",
      sessionError: "The host did not answer for this session.",
      sessionBudget: "Budget",
      sessionAttemptBudget: "Per-step attempts",
      sessionTurnBudget: "Per-turn retries",
      sessionTimeBudget: "Per-turn wait",
      sessionChain: "Chain",
      sessionChainValue: "attempt {attempt} · turn {turn} · step {step}",
      sessionChainTurnAttempts: "{n} this turn",
      sessionRecent: "Recent retries",
      sessionDeclines: "Not retried",
      sessionNoWait: "No waits.",
      sessionNoActivity: "No retry in this session yet.",
      sessionSummary: "{scheduled} scheduled · {recovered} recovered · {declined} not retried",
      sessionUpdated: "updated {time} ago",
      sessionEmptyDetail: "This session has no retry activity in the current window.",

      policyTitle: "Policy",
      policyDirtyHint: "Apply to write these values into the profile.",
      policyStale: "The host is unreachable; reconnect before applying.",
      saveBarLabel: "Policy changes",
      saveBarDirty: "{n} unsaved",
      saveBarClean: "No unsaved changes",
      save: "Apply",
      saving: "Applying…",
      discard: "Discard",
      saved: "Policy applied. The host reloaded with the new settings.",
      savedStatus: "Saved",
      saveFailed: "The host rejected the change",
      disabledNotice: "Failures go straight to the agent loop.",
      presetsTitle: "Start from a preset",
      presetSafe: "Safe",
      presetBalanced: "Balanced",
      presetUnlimited: "Unlimited",
      presetSafeHint: "8 per step, 20 per turn, 15 min wait",
      presetBalancedHint: "No per-step limit, 40 per turn, no wait limit",
      presetUnlimitedHint: "No attempt, turn or time limit",
      presetCustom: "Custom",
      presetDiff: "{n} settings change",
      presetDiffNone: "Matches the draft",
      presetUse: "Use this preset",
      sectionBasics: "Basics",
      sectionScope: "What gets retried",
      sectionBudgets: "Budgets",
      sectionAdvanced: "Advanced",
      enabled: "Retry enabled",
      enabledHint: "Off hands failures to the agent loop.",
      maxAttempts: "Per-step attempt limit",
      maxAttemptsHint: "Empty means no limit; resets each step.",
      initialDelay: "First delay",
      maxDelay: "Delay ceiling",
      jitter: "Jitter",
      jitterHint: "Randomization per delay, as a share of the nominal value.",
      withoutPolicy: "Retry without a provider policy",
      withoutPolicyHint: "Also retry when the provider has no retryPolicy.",
      classify: "Classify by failure message",
      classifyHint: "Unknown codes are judged by message evidence.",
      recordEvents: "Record session events",
      recordEventsHint: "Writes llm/retry events.",
      log: "Write the plugin log",
      logHint: "Writes to the host log.",
      markerFile: "Marker file",
      markerFileHint: "Absolute path. One policy line per mount.",
      markerFilePlaceholder: "/var/log/unlimited-retry.log",
      markerFileRelative: "Enter an absolute path, or leave the field empty.",
      retryAll: "Retry every code",
      retryAllHint: "All but cancellations and exclusions.",
      retryAllNote: "An unclassified code retries until the turn cap.",
      retryNone: "Nothing is retried by code: only message evidence and the status code can start a retry.",
      retryCodes: "Retry codes",
      retryCodesHint: "Empty means no code-based retries. Message evidence still applies.",
      retryCodesPlaceholder: "e.g. EMPTY_RESPONSE",
      turnCap: "Per-turn retry limit",
      turnCapHint: "All steps in one turn.",
      timeCap: "Per-turn wait budget",
      timeCapHint: "Total wait per turn. Empty means no limit.",
      excludeTitle: "Terminal codes (never retried)",
      excludeHint: "These go back to the loop.",
      excludeEmpty: "No extra exclusions.",
      excludeAdd: "Add a code",
      excludePlaceholder: "e.g. INVALID_REQUEST",
      excludeRemove: "Remove {code}",
      excludeAddAction: "Add",
      excludePreset: "Use recommended set",
      excludeClear: "Clear all",
      excludeUnknown: "Enter a failure code first.",
      alwaysTerminal: "These codes stay terminal: {codes}. A cancellation (ABORTED) is not a fault.",
      alwaysTerminalEmpty: "A cancellation (ABORTED) is not a fault and never retries.",
      excludeDuplicate: "{code} is already listed.",
      dirtyCount: "{n} fields",
      importExportTitle: "Policy JSON",
      importExportHint: "Import validates before writing the draft.",
      exportPolicy: "Export JSON",
      importPolicy: "Import JSON",
      importTitle: "Import policy JSON",
      importHint: "Known keys and valid ranges only.",
      importPlaceholder: "{\n  \"maxRetriesPerTurn\": 20\n}",
      importApply: "Import to draft",
      importDone: "Imported to the draft. Apply to save it.",
      importInvalidJson: "Not valid JSON: {message}",
      importUnknownKey: "Unknown key: {key}",
      importBadType: "{key} must be {type}",
      importOutOfRange: "{key} must be between {min} and {max}",
      importCodeInvalid: "{key} must be a list of failure codes",
      importEmpty: "Enter a policy object first.",
      importNoFields: "No recognized policy field was found.",
      importErrorTitle: "Fix these fields:",
      exportFailed: "The browser did not allow the download.",

      diagTitle: "Diagnostics",
      supportTitle: "Support summary",
      supportHint: "Paste straight into an issue.",
      copyBundle: "Copy support bundle",
      copiedBundle: "Support bundle copied.",
      diagCopyFailed: "The browser did not allow the copy.",
      copyBundleFailed: "The browser did not allow the copy.",
      bundleLastError: "Last poll error",
      bundleNone: "None",
      bundleFeed: "Feed",
      bundleFeedReady: "ready",
      bundleFeedError: "error",
      bundleFeedLoading: "loading",
      envTitle: "Environment",
      envEmpty: "No environment loaded yet.",
      envLoading: "Reading environment…",
      envError: "The host did not answer the diagnostics request.",
      labelNode: "Node",
      labelPlatform: "Platform",
      labelArch: "Arch",
      labelInstallDir: "Install directory",
      labelConfigDocument: "Config document",
      labelDshVersion: "Harness version",
      labelGeneratedAt: "Generated",
      labelRedacted: "redacted",
      metaTitle: "Plugin",
      labelVersion: "Version",
      labelPid: "PID",
      labelMountedAt: "Mounted",
      labelSchema: "Snapshot schema",
      labelUptime: "Uptime",
      labelLastError: "Last error",
      labelStatus: "Status",
      labelStatusNone: "No error",
      projectionTitle: "Session projection",
      projectionOk: "Session events are recorded and the projection is mounted.",
      projectionFailed: "Session events are recorded, but the projection is not available.",
      projectionDisabled: "Session event recording is off by configuration.",
      projectionPending: "Session projection registration is still pending.",
      projectionDegraded: "Session events run, but the projection reports {status}.",
      capabilitiesTitle: "Capabilities",
      capAvailable: "on",
      capUnavailable: "off",
      capUnknown: "unknown",
      capUnlimited: "Unbounded attempts",
      capRetriesEveryCode: "Retries every code",
      capCanWriteConfig: "Can write config",
      capRecordSessionEvents: "Records session events",
      capSessionProjection: "Session projection",
      capDiagnostics: "Diagnostics endpoint",
      capSimulate: "Simulator",
      capControl: "Pause and retry-now",
      diagJsonTitle: "Raw diagnostics JSON",
      diagJsonHint: "Raw /unlimited-retry/diagnostics.",
      diagLoad: "Load diagnostics",
      diagReload: "Reload",
      diagCopy: "Copy",
      diagCopied: "Copied.",
      diagDownload: "Download",
      diagDownloadFailed: "The browser did not allow the download.",
      diagError: "The host did not answer the diagnostics request.",
      diagLoading: "Reading diagnostics…",
      diagEmpty: "No diagnostics loaded yet.",
      diagUnavailable: "This deployment does not expose the diagnostics endpoint.",
      diagDetailsSummary: "Diagnostics JSON",
      diagRedactHint: "Paths are redacted in the support bundle, not in this raw payload.",

      simTitle: "Try this policy",
      simHint: "Does not change counters or waits.",
      simDirtyHint: "Uses the saved policy.",
      simFillLatest: "Use the latest decline",
      simNoDecline: "No recent decline to copy.",
      simCode: "Failure code",
      simMessage: "Failure message",
      simProvider: "Provider",
      simStatus: "HTTP status",
      simRetryAfter: "Provider retry-after (ms)",
      simRun: "Simulate",
      simRunning: "Simulating…",
      simNeedsCode: "Enter a failure code first.",
      simFailed: "The host did not answer the simulation.",
      simResult: "Decision",
      simAction: "Action",
      simReason: "Reason",
      simVerdict: "Verdict",
      simDelay: "Delay",
      simAttempt: "Attempt",
      simEvidence: "Evidence",
      simMatched: "Matched",
      simEmpty: "Fill in a failure and run it.",
      simCodePlaceholder: "e.g. RATE_LIMIT",
      simMessagePlaceholder: "The text the request failed with",
      simProviderPlaceholder: "e.g. deepseek",
      simUnavailable: "This deployment does not expose the simulator.",
      actionRetry: "Retry",
      actionDecline: "Decline",
      verdictRetry: "retry",
      verdictStop: "stop",
      verdictUnknown: "unknown",
      evidenceTransientCode: "Transient failure code",
      evidenceTransientMessage: "Transient message",
      evidencePermanentMessage: "Permanent message",
      evidencePermanentCode: "Permanent code",
      evidenceStatus: "HTTP status",
      evidenceNone: "No evidence",
      evidenceDisabled: "Retry is disabled",

      activityTitle: "Activity",
      activityHint: "What was retried, what was not, and why.",
      windowLabel: "Window",
      windowAll: "All",
      window5m: "5 min",
      window1h: "1 hour",
      searchLabel: "Search",
      searchPlaceholder: "Code, provider, message or session",
      filterCode: "Code",
      filterProvider: "Provider",
      filterOutcome: "Outcome",
      filterAll: "All",
      filterReset: "Clear filters",
      filterEmpty: "No row matches these filters.",
      filterClear: "Clear filters",
      filterResult: "{n} rows",
      outcomeRetried: "retried",
      outcomeCompleted: "re-sent",
      outcomeWaiting: "waiting",
      outcomeRecovered: "recovered",
      outcomeCancelled: "cancelled",
      outcomeSkipped: "skipped",
      outcomeDeclined: "declined",
      outcomeAborted: "aborted",
      declinesTitle: "Not retried",
      declinesHint: "Newest first.",
      declinesEmpty: "No failure has been declined since this process started.",
      declinesByReasonTitle: "Not retried, by reason",
      declinesByReasonHint: "Policy decisions.",
      declinesByReasonEmpty: "No decline in this window.",
      retryThisCode: "Retry this code",
      retryThisCodeHint: "Adds the code to the draft; apply it in Policy.",
      addedToRetryCodes: "{code} added to the retry set. Apply in Policy to save it.",
      alreadyRetryCode: "{code} is already in the retry set.",
      cannotRetryCode: "Allow {code} in Policy first.",
      countersTitle: "Counters",
      countersHint: "Counters survive plugin reloads and reset with the process.",
      reset: "Reset counters",
      resetConfirmTitle: "Reset all retry counters?",
      resetConfirmBody: "This clears retry counts, per-session activity and decline records. The policy is not changed.",
      resetYes: "Reset counters",
      resetNo: "Cancel",
      resetDone: "Counters cleared.",
      resetFailed: "The host did not reset the counters",
      reasonDisabled: "Retry is turned off",
      reasonPaused: "Retries are paused",
      reasonCancelled: "Cancellation",
      reasonExcluded: "Excluded in the terminal list",
      reasonPermanent: "The failure itself says a retry cannot clear it",
      reasonUnknown: "Unfamiliar code with no transient evidence",
      reasonUnprovableChain: "The retry chain is sent without enough history to prove it",
      reasonUnreadableChain: "The retry chain could not be read",
      reasonAttemptLimit: "The per-step attempt limit was reached",
      reasonTurnLimit: "The per-turn retry limit was reached",
      reasonTimeLimit: "The per-turn waiting budget was reached",
      reasonNoProviderPolicy: "The adapter published no retry policy",
      reasonAborted: "The request was aborted",
      reasonUnclassified: "The failure could not be classified",
      expandRow: "Show details",
      collapseRow: "Hide details",
      labelMessage: "Message",
      labelDetail: "Decision detail",
      labelSession: "Session",
      labelCoordinates: "Turn {turn} · step {step}",
      labelTurnStep: "Turn / step",
      labelExactTime: "Exact time",

      dockPaused: "Retries paused",
      dockBudgetStep: "Step",
      dockBudgetTurn: "Turn",
      dockBudgetWait: "Wait",
      dockRetrying: "Retrying",
      dockAttempt: "attempt {n}",
      dockMore: "+{n} more",
      dockRetryNow: "Retry now",
      dockPause: "Pause",
      dockResume: "Resume",
      dockHide: "Hide this banner",
      dockRemaining: "{n} left",
      dockLeft: "left",
      waitEnded: "A retry wait ended.",
      waitEndedPaused: "Retry wait ended; new retries are still paused.",
    };

    const zh = {
      nav: "重试",
      sessionSection: "重试",
      displayTitle: "显示（本机）",
      displayDock: "输入框横幅",
      displayPanel: "会话面板分区",
      presetsHint: "预设只改草稿。",
      title: "模型请求重试",
      tabsLabel: "面板分区",
      tabOverview: "总览",
      tabSessions: "会话",
      tabPolicy: "策略",
      tabActivity: "记录",
      tabDiagnostics: "诊断",

      statusConnecting: "连接中",
      statusLive: "实时",
      statusStale: "已陈旧",
      statusUnreachable: "不可达",
      backOnline: "宿主已恢复连接。",
      runRetrying: "重试中",
      runUnknown: "未知",
      runIdle: "空闲",
      runPaused: "已暂停",
      runDisabled: "已关闭",
      pauseScope: "全进程",
      updatedNever: "尚未更新",
      updatedJustNow: "刚刚更新",
      updatedAgo: "更新于 {time}前",
      staleFor: "上次成功轮询在 {time}前。",
      staleBody: "显示上次快照；控制已禁用。",
      refresh: "刷新",
      refreshing: "刷新中…",
      working: "处理中…",
      pause: "暂停新重试",
      resume: "恢复重试",
      pauseDone: "新的重试已暂停。",
      resumeDone: "重试已恢复。",
      pausedHint: "新重试已暂停；等待中的重试仍会继续。",
      pausedSince: "暂停于 {time} · 还有 {n} 个等待在倒计时。",
      controlFailed: "宿主端没有接受这次控制请求。",
      controlOffline: "宿主暂不可达。",
      unsaved: "有未保存的修改",
      dismiss: "关闭通知",
      close: "关闭",
      loadingBody: "正在读取重试状态…",
      loadingSlow: "仍在等待宿主响应。",
      unreachable: "宿主端没有响应。",
      unreachableStep1: "确认当前 profile 已启用 unlimited-retry 插件。",
      unreachableStep2: "确认页面和 agent 运行在同一个进程里。",
      unreachableStep3: "检查宿主日志里是否有挂载或路由错误。",
      readOnly: "这里没有 config editor，策略只读。",
      noRow: "插件行不可寻址，无法从这里写入策略。",
      footer: "v{version} · pid {pid}",
      lastAt: "最近一次",
      never: "从未",
      uptime: "运行时长",
      mounts: "加载次数",
      ms: "{n} 毫秒",
      seconds: "{n} 秒",
      minutes: "{n} 分钟",
      hours: "{n} 小时",
      ago: "{n}前",
      justNow: "刚刚",
      unitTimes: "次",
      unitSeconds: "秒",
      unitMs: "毫秒",
      exactMs: "≈ {ms} 毫秒",
      unlimited: "不限",
      notAvailable: "—",
      typeBoolean: "布尔值",
      typeInteger: "整数",
      typeNumber: "数字",
      typeList: "列表",
      typeString: "字符串",
      fieldOutOfRange: "请输入 {min} 到 {max} 之间的值。",
      delayOrderError: "延迟上限不能小于首次延迟。",

      nowTitle: "现在",
      nowEmpty: "当前没有等待中的重试。",
      nowPausedEmpty: "当前没有等待；新的重试已暂停。",
      nowHint: "等到延迟结束再重发。",
      waitLeft: "剩余 {time}",
      waitDue: "已到点",
      waitProgress: "已等待 {done} / 共 {total}",
      waitsTitle: "等待中的重试",
      waitsHint: "到点自动重发。",
      waitsEmpty: "当前没有等待重试的请求。",
      colSession: "会话",
      colAttempt: "第几次",
      colCode: "错误码",
      colProvider: "Provider",
      colRemaining: "剩余",
      colActions: "操作",
      colDelay: "延迟",
      colWhen: "时间",
      colOutcome: "结果",
      colReason: "原因",
      colMode: "模式",
      colMaxRetries: "次数上限",
      colCodes: "错误码",
      colSeen: "最近观测",
      retryNow: "立即重试",
      retryNowBusy: "重试中…",
      retryNowDone: "该等待已放行，请求马上重试。",

      policySummaryTitle: "当前策略",
      draftPolicy: "草稿策略",
      policyPerTurn: "每轮 {n} 次",
      policyPerTurnUnlimited: "每轮不限",
      policyPerTurnWait: "每轮等待 {time}",
      policyPerTurnWaitUnlimited: "每轮等待不限",
      policyPerStep: "单步 {n} 次",
      policyPerStepUnlimited: "单步不限",
      policyManage: "策略",
      kpiRecovered: "已恢复",
      statScheduled: "已排期",
      statPerformed: "已重发",
      statRetried: "重试",
      statRecovered: "恢复",
      statDeclined: "未重试",
      statWaiting: "等待",
      kpiPerformed: "已重发",
      kpiWaiting: "等待中",
      kpiDeclined: "未重试的失败",
      kpiSecondary: "跳过 {skipped} · 取消 {cancelled}",
      chartSparkTitle: "最近 60 分钟的重试",
      chartSparkHint: "每柱 5 分钟",
      chartSparkEmpty: "最近 60 分钟没有重试。",
      chartSparkSummary: "共 {n} 次 · 峰值 {peak} 次/5 分钟",
      chartDelayTitle: "延迟分布",
      chartDelayHint: "按等待时长分桶",
      chartDelayEmpty: "还没有排期过任何延迟。",
      chartDeclinesTitle: "未重试的失败 · 按原因",
      chartDeclinesHint: "按原因分桶",
      chartDeclinesEmpty: "还没有拒绝过任何失败。",
      recentTitle: "最近重试",
      recentHint: "最新在前。",
      recentEmpty: "本进程启动以来还没有发生重试。",
      recentAll: "全部记录",
      sessionsRecentTitle: "最近会话",
      sessionsRecentHint: "本插件重试过的会话。",
      sessionsRecentEmpty: "还没有会话发生过重试。",
      sessionsOpen: "打开会话",
      referenceTitle: "参考",
      referenceHint: "只处理前面几层没接手的失败。",

      ladderTitle: "实际重试顺序",
      ladderHint: "只处理前面几层没接手的失败。",
      ladderLocal: "本插件的阶梯",
      ladderLocalEmpty: "宿主端没有返回本地阶梯。",
      ladderProviders: "Provider 重试策略",
      ladderProvidersEmpty: "本进程里还没有适配器发布重试策略。",
      ladderAttempt: "第 {n} 次",
      ladderClamped: "已封顶",
      ladderCap: "至第 {n} 次",
      ladderTerminal: "终止",
      ladderTerminalHint: "被排除的错误码直接结束该轮，不再重试。",
      ladderTerminalCodes: "已排除：{codes}",
      ladderCurrentHint: "高亮的是当前在途（或最近一次）的尝试。",
      byCode: "按错误码",
      byProvider: "按 provider",
      breakdownEmpty: "本进程启动以来还没有发生重试。",

      sessionsTitle: "会话",
      sessionsSearch: "搜索会话",
      sessionsSearchPlaceholder: "会话 id、错误码或 Provider",
      sessionsEmptyTitle: "还没有重试过的会话",
      sessionsEmptyHint: "还没有会话发生重试。",
      sessionsNoMatch: "没有符合搜索的会话。",
      sessionsCount: "{n} 个会话",
      sessionActiveCount: "{n} 个等待",
      sessionLast: "最近",
      sessionDetail: "会话详情",
      sessionDetailHint: "实时",
      sessionDetailEmpty: "在左侧选择一个会话。",
      sessionDetailUnavailable: "宿主没有提供会话数据。",
      sessionLoading: "正在读取该会话…",
      sessionError: "宿主端没有响应这个会话的请求。",
      sessionBudget: "预算",
      sessionAttemptBudget: "单步次数",
      sessionTurnBudget: "每轮重试",
      sessionTimeBudget: "每轮等待",
      sessionChain: "当前链",
      sessionChainValue: "第 {attempt} 次 · 回合 {turn} · 步骤 {step}",
      sessionChainTurnAttempts: "本轮 {n} 次",
      sessionRecent: "最近重试",
      sessionDeclines: "未重试的失败",
      sessionNoWait: "无等待",
      sessionNoActivity: "本会话还没有发生重试。",
      sessionSummary: "排期 {scheduled} · 恢复 {recovered} · 未重试 {declined}",
      sessionUpdated: "更新于 {time}前",
      sessionEmptyDetail: "当前时间窗内该会话没有重试活动。",

      policyTitle: "策略",
      policyDirtyHint: "应用后才会写入当前 profile。",
      policyStale: "宿主暂不可达，恢复连接后再应用。",
      saveBarLabel: "策略修改",
      saveBarDirty: "{n} 项未保存",
      saveBarClean: "没有未保存的修改",
      save: "应用",
      saving: "应用中…",
      discard: "放弃修改",
      saved: "策略已应用，宿主端已按新配置重新加载。",
      savedStatus: "已保存",
      saveFailed: "宿主端拒绝了这次修改",
      disabledNotice: "失败直接交回 Agent 循环。",
      presetsTitle: "从预设开始",
      presetSafe: "温和",
      presetBalanced: "标准",
      presetUnlimited: "激进",
      presetSafeHint: "单步 8 次、每轮 20 次、等待 15 分钟",
      presetBalancedHint: "单步不限、每轮 40 次、等待不限",
      presetUnlimitedHint: "单步、每轮、等待都不限",
      presetCustom: "自定义",
      presetDiff: "改动 {n} 项",
      presetDiffNone: "与当前草稿一致",
      presetUse: "使用这个预设",
      sectionBasics: "基础",
      sectionScope: "哪些错误会被重试",
      sectionBudgets: "预算",
      sectionAdvanced: "高级",
      enabled: "启用重试",
      enabledHint: "关闭后失败交回 agent 循环。",
      maxAttempts: "单步次数上限",
      maxAttemptsHint: "留空不限；每步重新计数。",
      initialDelay: "首次延迟",
      maxDelay: "延迟上限",
      jitter: "抖动",
      jitterHint: "每次延迟围绕基准值的随机浮动比例。",
      withoutPolicy: "无 provider 策略时也重试",
      withoutPolicyHint: "provider 没有 retryPolicy 时也重试。",
      classify: "按错误信息分类",
      classifyHint: "陌生错误码按消息证据判断。",
      recordEvents: "写入会话事件",
      recordEventsHint: "写入聊天链路的 llm/retry 事件。",
      log: "写入插件日志",
      logHint: "写入宿主日志。",
      markerFile: "标记文件",
      markerFileHint: "绝对路径；每次挂载写一行策略快照。",
      markerFilePlaceholder: "/var/log/unlimited-retry.log",
      markerFileRelative: "请填绝对路径，或留空。",
      retryAll: "重试所有错误码",
      retryAllHint: "取消和终止码除外。",
      retryAllNote: "未归类的码会重试到本轮上限。",
      retryNone: "不按错误码重试：只有消息证据和状态码能触发重试。",
      retryCodes: "可重试错误码",
      retryCodesHint: "清空后不再按码重试；消息证据仍然有效。",
      retryCodesPlaceholder: "例如 EMPTY_RESPONSE",
      turnCap: "每轮次数上限",
      turnCapHint: "同一轮所有步骤合计。",
      timeCap: "每轮等待预算",
      timeCapHint: "同一轮等待总时长；留空不限。",
      excludeTitle: "终止码（不重试）",
      excludeHint: "命中的失败交回 Agent 循环。",
      excludeEmpty: "没有终止码。",
      excludeAdd: "添加错误码",
      excludePlaceholder: "例如 INVALID_REQUEST",
      excludeRemove: "移除 {code}",
      excludeAddAction: "添加",
      excludePreset: "使用推荐集合",
      excludeClear: "全部清除",
      excludeUnknown: "请先输入错误码。",
      alwaysTerminal: "{codes} 永不重试；取消（ABORTED）不视为故障。",
      alwaysTerminalEmpty: "取消（ABORTED）不是故障，永不重试。",
      excludeDuplicate: "已经包含 {code}。",
      dirtyCount: "{n} 个字段",
      importExportTitle: "策略 JSON",
      importExportHint: "导入先校验，再写入草稿。",
      exportPolicy: "导出 JSON",
      importPolicy: "导入 JSON",
      importTitle: "导入策略 JSON",
      importHint: "只导入已知字段和合法范围。",
      importPlaceholder: "{\n  \"maxRetriesPerTurn\": 20\n}",
      importApply: "导入到草稿",
      importDone: "已导入到草稿，应用后才会保存。",
      importInvalidJson: "JSON 解析失败：{message}",
      importUnknownKey: "未知字段：{key}",
      importBadType: "{key} 需要 {type}",
      importOutOfRange: "{key} 必须在 {min} 到 {max} 之间",
      importCodeInvalid: "{key} 必须是错误码列表",
      importEmpty: "请先输入策略对象。",
      importNoFields: "没有找到可识别的策略字段。",
      importErrorTitle: "请修正这些字段：",
      exportFailed: "浏览器不允许下载。",

      diagTitle: "诊断",
      supportTitle: "支持摘要",
      supportHint: "可直接粘贴进 issue。",
      copyBundle: "复制支持包",
      copiedBundle: "支持包已复制。",
      diagCopyFailed: "浏览器不允许复制。",
      copyBundleFailed: "浏览器不允许复制。",
      bundleLastError: "最近一次轮询错误",
      bundleNone: "无",
      bundleFeed: "Feed",
      bundleFeedReady: "正常",
      bundleFeedError: "错误",
      bundleFeedLoading: "读取中",
      envTitle: "环境",
      envEmpty: "还没有读取环境信息。",
      envLoading: "正在读取环境…",
      envError: "宿主端没有响应诊断请求。",
      labelNode: "Node",
      labelPlatform: "平台",
      labelArch: "架构",
      labelInstallDir: "安装目录",
      labelConfigDocument: "配置文档",
      labelDshVersion: "Harness 版本",
      labelGeneratedAt: "生成时间",
      labelRedacted: "已脱敏",
      metaTitle: "插件",
      labelVersion: "版本",
      labelPid: "PID",
      labelMountedAt: "挂载于",
      labelSchema: "快照版本",
      labelUptime: "运行时长",
      labelLastError: "最后错误",
      labelStatus: "状态",
      labelStatusNone: "无错误",
      projectionTitle: "会话投影",
      projectionOk: "会话事件已记录，投影已挂载。",
      projectionFailed: "会话事件已记录，但投影不可用。",
      projectionDisabled: "按配置关闭了会话事件写入。",
      projectionPending: "会话投影仍在注册中。",
      projectionDegraded: "重试仍会写入会话事件，但投影状态为 {status}。",
      capabilitiesTitle: "能力",
      capAvailable: "开",
      capUnavailable: "关",
      capUnknown: "未知",
      capUnlimited: "无限次数",
      capRetriesEveryCode: "重试所有错误码",
      capCanWriteConfig: "可写入配置",
      capRecordSessionEvents: "记录会话事件",
      capSessionProjection: "会话投影",
      capDiagnostics: "诊断接口",
      capSimulate: "模拟器",
      capControl: "暂停与立即重试",
      diagJsonTitle: "原始诊断 JSON",
      diagJsonHint: "原始诊断响应。",
      diagLoad: "加载诊断",
      diagReload: "重新加载",
      diagCopy: "复制",
      diagCopied: "已复制。",
      diagDownload: "下载",
      diagDownloadFailed: "浏览器不允许下载。",
      diagError: "宿主端没有响应诊断请求。",
      diagLoading: "正在读取诊断…",
      diagEmpty: "还没有加载诊断。",
      diagUnavailable: "本部署没有提供诊断接口。",
      diagDetailsSummary: "诊断 JSON",
      diagRedactHint: "支持包会脱敏路径；这里的原始内容不会。",

      simTitle: "用这条策略试一次",
      simHint: "不改计数，不改等待队列。",
      simDirtyHint: "使用已保存的策略。",
      simFillLatest: "填入最近一次失败",
      simNoDecline: "没有可复制的最近失败。",
      simCode: "错误码",
      simMessage: "失败信息",
      simProvider: "Provider",
      simStatus: "HTTP 状态码",
      simRetryAfter: "Provider 建议等待（毫秒）",
      simRun: "模拟",
      simRunning: "模拟中…",
      simNeedsCode: "请先输入错误码。",
      simFailed: "宿主端没有响应这次模拟。",
      simResult: "决定",
      simAction: "动作",
      simReason: "原因",
      simVerdict: "判定",
      simDelay: "延迟",
      simAttempt: "第几次",
      simEvidence: "证据",
      simMatched: "命中",
      simEmpty: "填入一个失败再运行。",
      simCodePlaceholder: "例如 RATE_LIMIT",
      simMessagePlaceholder: "请求失败时返回的文本",
      simProviderPlaceholder: "例如 deepseek",
      simUnavailable: "本部署没有提供模拟器。",
      actionRetry: "重试",
      actionDecline: "拒绝",
      verdictRetry: "可重试",
      verdictStop: "终止",
      verdictUnknown: "未知",
      evidenceTransientCode: "瞬时错误码",
      evidenceTransientMessage: "瞬时故障信息",
      evidencePermanentMessage: "永久故障信息",
      evidencePermanentCode: "永久错误码",
      evidenceStatus: "HTTP 状态码",
      evidenceNone: "没有证据",
      evidenceDisabled: "重试已关闭",

      activityTitle: "记录",
      activityHint: "发生了什么、哪些没有重试，以及为什么。",
      windowLabel: "时间窗",
      windowAll: "全部",
      window5m: "5 分钟",
      window1h: "1 小时",
      searchLabel: "搜索",
      searchPlaceholder: "错误码、Provider、信息或会话",
      filterCode: "错误码",
      filterProvider: "Provider",
      filterOutcome: "结果",
      filterAll: "全部",
      filterReset: "清除筛选",
      filterEmpty: "没有符合筛选条件的记录。",
      filterClear: "清除筛选",
      filterResult: "{n} 条记录",
      outcomeRetried: "已重试",
      outcomeCompleted: "已重发",
      outcomeWaiting: "等待中",
      outcomeRecovered: "已恢复",
      outcomeCancelled: "已取消",
      outcomeSkipped: "已跳过",
      outcomeDeclined: "未重试",
      outcomeAborted: "已中止",
      declinesTitle: "未重试的失败",
      declinesHint: "最新在前。",
      declinesEmpty: "本进程启动以来没有拒过任何失败。",
      declinesByReasonTitle: "未重试的失败 · 按原因",
      declinesByReasonHint: "统计策略决定。",
      declinesByReasonEmpty: "当前时间窗内没有拒绝记录。",
      retryThisCode: "重试这个码",
      retryThisCodeHint: "把错误码加入草稿；到策略页应用后生效。",
      addedToRetryCodes: "{code} 已加入可重试集合，前往策略页应用后生效。",
      alreadyRetryCode: "{code} 已经在可重试集合里。",
      cannotRetryCode: "先在策略页允许 {code}。",
      countersTitle: "计数器",
      countersHint: "计数跨插件重载保留，随进程结束归零。",
      reset: "清零计数",
      resetConfirmTitle: "确定清零所有重试计数？",
      resetConfirmBody: "这会清除重试计数、会话活动与拒绝记录；策略不会被修改。",
      resetYes: "清零",
      resetNo: "取消",
      resetDone: "计数已清零。",
      resetFailed: "宿主端没有清零计数",
      reasonDisabled: "重试已关闭",
      reasonPaused: "重试已暂停",
      reasonCancelled: "取消",
      reasonExcluded: "在终止列表中",
      reasonPermanent: "失败本身说明重试无法解决",
      reasonUnknown: "陌生错误码，且信息里没有瞬时故障的证据",
      reasonUnprovableChain: "重试链路缺少足够历史，无法证明可重试",
      reasonUnreadableChain: "重试链路无法读取",
      reasonAttemptLimit: "达到单步次数上限",
      reasonTurnLimit: "达到本轮重试上限",
      reasonTimeLimit: "达到本轮等待预算",
      reasonNoProviderPolicy: "适配器没有发布重试策略",
      reasonAborted: "请求已中止",
      reasonUnclassified: "无法判定失败类型",
      expandRow: "展开详情",
      collapseRow: "收起详情",
      labelMessage: "完整信息",
      labelDetail: "判定细节",
      labelSession: "会话",
      labelCoordinates: "回合 {turn} · 步骤 {step}",
      labelTurnStep: "回合 / 步骤",
      labelExactTime: "精确时间",

      dockPaused: "重试已暂停",
      dockBudgetStep: "单步",
      dockBudgetTurn: "每轮",
      dockBudgetWait: "等待",
      dockRetrying: "重试中",
      dockAttempt: "第 {n} 次",
      dockMore: "另有 {n} 个",
      dockRetryNow: "立即重试",
      dockPause: "暂停",
      dockResume: "恢复",
      dockHide: "隐藏此横幅",
      dockRemaining: "剩余 {n}",
      dockLeft: "剩余",
      waitEnded: "有一个重试等待已结束。",
      waitEndedPaused: "重试等待已结束；新的重试仍处于暂停。",
    };

    // ---------------------------------------------------------------------
    // Formatting helpers
    // ---------------------------------------------------------------------
    function makeFormat(t) {
      const fill = (template, values) => String(template ?? "").replace(/\{(\w+)\}/g, (match, key) =>
        values !== null && values !== undefined && Object.hasOwn(values, key) ? String(values[key]) : match,
      );

      const duration = (ms) => {
        const value = Number(ms);
        if (!Number.isFinite(value) || value < 0) return "—";
        if (value < 1000) return fill(t("ms"), { n: Math.round(value) });
        if (value < 60_000) return fill(t("seconds"), { n: (value / 1000).toFixed(value < 10_000 ? 1 : 0) });
        if (value < 3_600_000) return fill(t("minutes"), { n: (value / 60_000).toFixed(value < 600_000 ? 1 : 0) });
        return fill(t("hours"), { n: (value / 3_600_000).toFixed(1) });
      };

      const relative = (iso, now) => {
        if (typeof iso !== "string" || iso.length === 0) return "—";
        const at = Date.parse(iso);
        if (!Number.isFinite(at)) return "—";
        const delta = Math.max(0, (Number.isFinite(now) ? now : Date.now()) - at);
        if (delta < 5_000) return t("justNow");
        return fill(t("ago"), { n: duration(delta) });
      };

      const clock = (iso) => {
        if (typeof iso !== "string" || iso.length === 0) return "—";
        const at = Date.parse(iso);
        if (!Number.isFinite(at)) return "—";
        return new Date(at).toLocaleTimeString();
      };

      const count = (value) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
        .format(Number.isFinite(Number(value)) ? Number(value) : 0);

      return { fill, duration, relative, clock, count };
    }

    function messageOf(error) {
      if (error === null || error === undefined) return "";
      return String(error.message ?? error);
    }

    /** A session id shortened for a table cell, with the full id kept in `title`. */
    function shortenId(value) {
      const text = typeof value === "string" ? value : "";
      if (text.length === 0) return "—";
      return text.length <= 14 ? text : `${text.slice(0, 10)}…`;
    }

    function uniqueStrings(list) {
      const seen = new Set();
      const result = [];
      for (const entry of Array.isArray(list) ? list : []) {
        if (typeof entry !== "string") continue;
        const text = entry.trim();
        if (text.length === 0 || seen.has(text)) continue;
        seen.add(text);
        result.push(text);
      }
      return result;
    }

    /**
     * Whether a marker path is absolute. The host refuses a relative path; the
     * panel says so before the save rather than after the round trip.
     */
    function isAbsolutePath(value) {
      if (typeof value !== "string" || value.length === 0) return true;
      return value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\");
    }

    function reasonKey(reason) {
      return typeof reason === "string" && Object.hasOwn(REASON_KEYS, reason) ? REASON_KEYS[reason] : null;
    }

    function reasonText(t, reason) {
      if (reason === null || reason === undefined || reason === "") return "—";
      const key = reasonKey(reason);
      return key === null ? String(reason) : t(key);
    }

    function outcomeText(t, outcome) {
      if (outcome === null || outcome === undefined || outcome === "") return "—";
      const key = typeof outcome === "string" && Object.hasOwn(OUTCOME_KEYS, outcome) ? OUTCOME_KEYS[outcome] : null;
      return key === null ? String(outcome) : t(key);
    }

    function actionText(t, action) {
      if (action === null || action === undefined || action === "") return "—";
      const key = typeof action === "string" && Object.hasOwn(ACTION_KEYS, action) ? ACTION_KEYS[action] : null;
      return key === null ? String(action) : t(key);
    }

    function verdictText(t, verdict) {
      if (verdict === null || verdict === undefined || verdict === "") return "—";
      const key = typeof verdict === "string" && Object.hasOwn(VERDICT_KEYS, verdict) ? VERDICT_KEYS[verdict] : null;
      return key === null ? String(verdict) : t(key);
    }

    function evidenceText(t, evidence) {
      if (evidence === null || evidence === undefined || evidence === "") return "—";
      const key = typeof evidence === "string" && Object.hasOwn(EVIDENCE_KEYS, evidence) ? EVIDENCE_KEYS[evidence] : null;
      return key === null ? String(evidence) : t(key);
    }

    /** The filter/display group for an outcome: "completed" and "retried" agree. */
    function outcomeGroup(outcome) {
      if (outcome === "completed" || outcome === "performed") return "retried";
      return typeof outcome === "string" ? outcome : "";
    }

    // ---------------------------------------------------------------------
    // Config helpers
    // ---------------------------------------------------------------------
    function configWithDefaults(config) {
      const source = config !== null && config !== undefined && typeof config === "object" ? config : {};
      const merged = { ...CONFIG_DEFAULTS, ...source };
      if (!Array.isArray(merged.retryCodes)) merged.retryCodes = [...DEFAULT_RETRY_CODES];
      if (!Array.isArray(merged.excludeCodes)) merged.excludeCodes = [];
      return merged;
    }

    function boundedIntOrNull(value, min) {
      if (value === null || value === undefined || value === "") return null;
      const number = Number(value);
      if (!Number.isFinite(number)) return null;
      return Math.max(min, Math.trunc(number));
    }

    function positiveInt(value, fallback) {
      const number = Number(value);
      if (!Number.isFinite(number) || number < 1) return fallback;
      return Math.trunc(number);
    }

    function clampRatio(value, fallback) {
      const number = Number(value);
      if (!Number.isFinite(number)) return fallback;
      return Math.min(1, Math.max(0, number));
    }

    function codeList(value, fallback) {
      if (!Array.isArray(value)) return [...fallback];
      return uniqueStrings(value);
    }

    /**
     * The whole config patch the host may persist, with every key explicit.
     *
     * Built from the draft rather than from the raw snapshot so a missing key
     * (an older host, or `markerFile` omitted while null) still produces a
     * complete, valid patch instead of silently dropping inherited values.
     */
    function configBody(config) {
      const merged = configWithDefaults(config);
      const marker = typeof merged.markerFile === "string" ? merged.markerFile.trim() : "";
      return {
        autoRetry: merged.autoRetry !== false,
        maxAttempts: boundedIntOrNull(merged.maxAttempts, 1),
        initialDelayMs: positiveInt(merged.initialDelayMs, CONFIG_DEFAULTS.initialDelayMs),
        maxDelayMs: positiveInt(merged.maxDelayMs, CONFIG_DEFAULTS.maxDelayMs),
        jitterRatio: clampRatio(merged.jitterRatio, CONFIG_DEFAULTS.jitterRatio),
        retryWithoutProviderPolicy: merged.retryWithoutProviderPolicy !== false,
        classifyTransientFailures: merged.classifyTransientFailures !== false,
        retryCodes: codeList(merged.retryCodes, DEFAULT_RETRY_CODES),
        retryAllCodes: merged.retryAllCodes === true,
        maxRetriesPerTurn: boundedIntOrNull(merged.maxRetriesPerTurn, 1),
        maxRetryTimePerTurnMs: boundedIntOrNull(merged.maxRetryTimePerTurnMs, 1),
        excludeCodes: codeList(merged.excludeCodes, []),
        recordSessionEvents: merged.recordSessionEvents !== false,
        log: merged.log !== false,
        markerFile: marker.length === 0 ? null : marker,
      };
    }

    function configKey(config) {
      return JSON.stringify(configBody(config));
    }

    /** How many effective fields differ between the draft and the baseline. */
    function dirtyKeyCount(draft, base) {
      if (draft === null || base === null) return 0;
      const left = configBody(draft);
      const right = configBody(base);
      let count = 0;
      for (const key of Object.keys(left)) {
        const a = left[key];
        const b = right[key];
        if (Array.isArray(a) || Array.isArray(b)) {
          if (JSON.stringify(a ?? []) !== JSON.stringify(b ?? [])) count += 1;
        } else if (a !== b) {
          count += 1;
        }
      }
      return count;
    }

    function presetMatches(config, preset) {
      const body = configBody(config);
      return PRESET_KEYS.every((key) => JSON.stringify(body[key]) === JSON.stringify(preset.config[key]));
    }

    function secondsText(ms) {
      const value = Number(ms);
      if (!Number.isFinite(value)) return "";
      const seconds = value / 1000;
      if (Number.isInteger(seconds)) return String(seconds);
      return String(Number(seconds.toFixed(3)));
    }

    // ---------------------------------------------------------------------
    // Snapshot readers — tolerant of a v1 snapshot so a mixed deploy still
    // renders instead of crashing on a missing object.
    // ---------------------------------------------------------------------
    function statsOf(data) {
      return data !== null && data !== undefined && typeof data.stats === "object" && data.stats !== null ? data.stats : {};
    }

    function waitsOf(data) {
      return Array.isArray(data?.waits) ? data.waits.filter((wait) => wait !== null && typeof wait === "object") : [];
    }

    function sessionsOf(data) {
      return Array.isArray(data?.sessions) ? data.sessions.filter((row) => row !== null && typeof row === "object") : [];
    }

    function sessionOf(data) {
      return data !== null && data !== undefined && typeof data.session === "object" && data.session !== null ? data.session : null;
    }

    function capabilitiesOf(data) {
      return data !== null && data !== undefined && typeof data.capabilities === "object" && data.capabilities !== null
        ? data.capabilities
        : {};
    }

    function codesOf(data) {
      const codes = data !== null && data !== undefined && typeof data.codes === "object" && data.codes !== null ? data.codes : {};
      return {
        known: uniqueStrings(codes.known ?? data?.knownFailureCodes ?? []),
        harnessRetryable: uniqueStrings(codes.harnessRetryable ?? data?.harnessRetryableCodes ?? []),
        alwaysTerminal: uniqueStrings(codes.alwaysTerminal ?? data?.alwaysTerminalCodes ?? []),
        recommendedExclude: uniqueStrings(codes.recommendedExclude ?? data?.recommendedExclude ?? []),
      };
    }

    function ladderOf(data) {
      const ladder = data?.ladder;
      const local = Array.isArray(ladder?.local) ? ladder.local : Array.isArray(ladder) ? ladder : [];
      const providers = Array.isArray(ladder?.providers) ? ladder.providers : [];
      return {
        local: local.filter((rung) => rung !== null && typeof rung === "object"),
        providers: providers.filter((policy) => policy !== null && typeof policy === "object"),
      };
    }

    function runtimeOf(data) {
      return data !== null && data !== undefined && typeof data.runtime === "object" && data.runtime !== null ? data.runtime : {};
    }

    function pluginOf(data) {
      return data !== null && data !== undefined && typeof data.plugin === "object" && data.plugin !== null ? data.plugin : {};
    }

    function capabilityFlag(data, key, fallback) {
      const capabilities = capabilitiesOf(data);
      return typeof capabilities[key] === "boolean" ? capabilities[key] : fallback;
    }

    function delayBucketsOf(stats) {
      return Array.isArray(stats.delayBuckets)
        ? stats.delayBuckets
            .filter((row) => row !== null && typeof row === "object")
            .map((row) => ({ label: String(row.label ?? "—"), count: Number(row.count) || 0 }))
        : [];
    }

    function declinesByReasonOf(stats) {
      return Array.isArray(stats.declinesByReason)
        ? stats.declinesByReason.filter((row) => row !== null && typeof row === "object")
        : [];
    }

    function connectionState(snapshot) {
      if (snapshot === null || snapshot === undefined) return "connecting";
      if (snapshot.status === "ready") return "live";
      if (snapshot.data !== null && snapshot.data !== undefined) return "stale";
      if (snapshot.status === "error") return "unreachable";
      return "connecting";
    }

    function runStateOf(config, paused, waits) {
      if (config.autoRetry !== true) return "disabled";
      if (paused) return "paused";
      return waits.length > 0 ? "retrying" : "idle";
    }

    // ---------------------------------------------------------------------
    // Persistence and browser helpers (SSR-safe, every call guarded)
    // ---------------------------------------------------------------------
    function readStored(key) {
      try {
        if (typeof window === "undefined" || window === null || window.localStorage === undefined) return undefined;
        const raw = window.localStorage.getItem(key);
        if (raw === null) return undefined;
        return JSON.parse(raw);
      } catch {
        return undefined;
      }
    }

    function writeStored(key, value) {
      try {
        if (typeof window === "undefined" || window === null || window.localStorage === undefined) return;
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* a private window or a full quota must not break the panel */
      }
    }

    function isTabId(value) {
      return typeof value === "string" && TABS.some((entry) => entry.id === value);
    }

    function downloadText(filename, text, mediaType) {
      if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
        throw new Error("download unavailable");
      }
      const blob = new Blob([text], { type: mediaType ?? "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    }

    async function copyText(text) {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined
        && typeof navigator.clipboard.writeText === "function") {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          /* fall through to the selection-based copy */
        }
      }
      if (typeof document !== "undefined" && typeof document.execCommand === "function") {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "readonly");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand("copy");
        area.remove();
        if (copied) return true;
      }
      throw new Error("clipboard unavailable");
    }

    // ---------------------------------------------------------------------
    // Styles — tokens only, so light/dark and future rethemes both follow.
    // Data marks use the business accent; status colours stay semantic.
    // ---------------------------------------------------------------------
    const CSS = `
.duRoot { display: flex; flex-direction: column; gap: 18px; padding: 2px 2px 28px; font: inherit;
  color: var(--dsw-alias-label-primary); }
.duRoot *, .duRoot *::before, .duRoot *::after { box-sizing: border-box; }

.duHead { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 16px 18px;
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 20px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); }
.duHeadIcon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px;
  border-radius: var(--dsw-radius-md, 12px); color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 12%, transparent); }
.duHeadText { flex: 1 1 320px; min-width: 0; }
.duTitleRow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.duTitle { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; letter-spacing: .01em; }
.duSub { margin-top: 2px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.duHeadMeta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px;
  font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duHeadActions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; flex-wrap: wrap; margin-left: auto; }

.duPill { display: inline-flex; align-items: center; gap: 6px; min-height: 22px; padding: 0 9px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2); font-size: 11px; line-height: 1; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.duPill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
.duPill[data-tone="live"] { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="error"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="info"] { color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="dirty"] { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2)); }

.duBtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 32px; padding: 0 14px; border-radius: var(--dsw-radius-sm, 8px); border: 1px solid var(--dsw-alias-border-l2);
  background: transparent; color: inherit; font: inherit; font-size: 12px; line-height: 1; cursor: pointer;
  transition: background .14s ease, border-color .14s ease, opacity .14s ease; }
.duBtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.duBtn:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.duBtn:disabled { opacity: .45; cursor: not-allowed; }
.duBtn[aria-disabled="true"] { opacity: .6; }
.duBtn[data-variant="primary"] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base); font-weight: 600; }
.duBtn[data-variant="primary"]:hover:not(:disabled) { opacity: .88; background: var(--dsw-alias-brand-primary); }
.duBtn[data-variant="quiet"] { border-color: transparent; color: var(--dsw-alias-label-secondary); }
.duBtn[data-variant="quiet"]:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
.duBtn[data-variant="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2)); }
.duBtn[data-variant="danger"]:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.duBtn[data-size="tiny"] { min-height: 28px; padding: 0 10px; border-radius: var(--dsw-radius-sm, 8px); font-size: 11px; }

.duNotice { display: flex; align-items: flex-start; gap: 8px; padding: 10px 14px; border-radius: var(--dsw-radius-md, 12px);
  font-size: 12px; line-height: 18px; border: 1px solid var(--dsw-alias-border-l2); }
.duNotice[data-tone="error"] { color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 42%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
.duNotice[data-tone="ok"] { color: var(--dsw-alias-state-success-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 42%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent); }
.duNotice[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 42%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent); }
.duNotice[data-tone="muted"] { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
.duNoticeBody { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.duNoticeDetail { margin-top: 2px; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; opacity: .8; overflow-wrap: anywhere; }
.duNoticeList { margin: 6px 0 0; padding-left: 18px; }
.duOutcomeSticky { position: sticky; top: 0; z-index: 6; padding: 2px 0;
  background: var(--dsw-alias-bg-layer-1); }

.duTabsWrap { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.duTabs { display: inline-flex; align-items: center; gap: 2px; padding: 4px; border-radius: var(--dsw-radius-md, 12px); max-width: 100%;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-interactive-bg-hover);
  overflow-x: auto; scrollbar-width: none; -ms-overflow-style: none; }
.duTabs::-webkit-scrollbar { display: none; }
.duTab { appearance: none; border: 1px solid transparent; border-radius: var(--dsw-radius-sm, 8px); background: transparent; flex: none;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 1; min-height: 34px;
  padding: 0 14px; cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px;
  transition: background .14s ease, color .14s ease, border-color .14s ease; }
.duTab:hover:not([aria-selected="true"]) { color: var(--dsw-alias-label-primary); }
.duTab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary); font-weight: 600;
  box-shadow: var(--dsw-elevation-soft, 0 1px 2px transparent); }
.duTab:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duTabDot { width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-state-warn-primary); flex: none; }

.duPanel { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.duStack { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.duPageTitle { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
.duPageHint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }

.duPolicyStrip { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 14px;
  border-radius: var(--dsw-radius-md, 12px); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-interactive-bg-hover); }
.duPolicyStripLabel { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); text-transform: uppercase; letter-spacing: .05em; }
.duPolicyStripText { flex: 1 1 320px; min-width: 0; font-size: 13px; line-height: 20px; font-weight: 500; }

.duKpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(124px, 1fr)); gap: 12px; }
.duKpi { padding: 12px 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-interactive-bg-hover); min-width: 0; }
.duKpiKey { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duKpiVal { margin-top: 2px; font-size: 26px; line-height: 32px; font-weight: 500; font-variant-numeric: tabular-nums; }
.duKpiMeta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px; font-size: 11px;
  color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }

.duCard { border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 20px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); min-width: 0; }
.duCardHead { display: flex; align-items: center; gap: 10px; padding: 16px 18px 0; flex-wrap: wrap; }
.duCardTitle { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
.duCardHint { padding: 4px 18px 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duCardBody { padding: 14px 18px 18px; min-width: 0; }

.duWaitList { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.duWaitRow { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 12px); background: var(--dsw-alias-interactive-bg-hover); min-width: 0; }
.duWaitTop { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: nowrap; }
.duWaitSession { flex: 0 1 auto; min-width: 0; max-width: 170px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duWaitAttempt { flex: none; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duWaitCode { flex: 0 1 auto; min-width: 0; max-width: 190px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; line-height: 18px; }
.duWaitProvider { flex: 0 1 auto; min-width: 0; max-width: 150px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duWaitBottom { display: flex; align-items: center; gap: 10px; min-width: 0; }
.duWaitTime { flex: none; display: flex; align-items: baseline; gap: 5px; white-space: nowrap;
  font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.duWaitProgress { flex: 1 1 auto; min-width: 60px; display: flex; align-items: center; }
.duWaitTrack { width: 100%; height: 6px; border-radius: 999px; background: var(--dsw-alias-border-l2); overflow: hidden; }
.duWaitFill { height: 100%; border-radius: 999px; background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.duWaitAction { flex: none; white-space: nowrap; }
.duWaitBreak { display: none; }
.duWaitEmpty { display: flex; align-items: center; gap: 8px; min-height: 32px; font-size: 12px;
  line-height: 18px; color: var(--dsw-alias-label-secondary); }

.duCharts { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; }
.duChartBody { min-width: 0; }
.duChartSummary { margin-top: 6px; font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duSpark { width: 100%; height: 56px; display: block; color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.duSparkLine { fill: none; stroke: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
.duSparkArea { fill: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); opacity: .14; stroke: none; }
.duSparkBase { stroke: var(--dsw-alias-border-l2); stroke-width: 1; }

.duHist { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 5px; align-items: end; height: 112px; }
.duHistCol { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; min-width: 0; height: 100%; }
.duHistCount { font-size: 10px; line-height: 13px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duHistTrack { flex: 1; width: 100%; display: flex; align-items: flex-end; border-radius: var(--dsw-radius-xs, 4px); background: var(--dsw-alias-interactive-bg-hover); overflow: hidden; }
.duHistFill { width: 100%; min-height: 2px; border-radius: var(--dsw-radius-xs, 4px) var(--dsw-radius-xs, 4px) 0 0; background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.duHistLabel { font-size: 9px; line-height: 13px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }

.duBars { display: flex; flex-direction: column; gap: 8px; }
.duBar { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.duBarTop { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; min-width: 0; }
.duBarKey { min-width: 0; overflow-wrap: anywhere; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px; }
.duBarLabelText { min-width: 0; overflow-wrap: anywhere; }
.duBarTrack { height: 6px; border-radius: 999px; background: var(--dsw-alias-border-l2); overflow: hidden; }
.duBarFill { height: 100%; border-radius: 999px; background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.duBarVal { font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; }

.duGrid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
.duGrid3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }

.duTableWrap { overflow-x: auto; border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2));
  border-radius: var(--dsw-radius-md, 12px); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); }
.duTable { width: 100%; border-collapse: collapse; font-size: 12px; }
.duTable th { text-align: left; font-weight: 500; font-size: 11px; color: var(--dsw-alias-label-secondary);
  padding: 10px 12px; white-space: nowrap; background: var(--dsw-alias-interactive-bg-hover); }
.duTable td { padding: 9px 12px; border-top: 1px solid var(--dsw-alias-border-l2);
  font-variant-numeric: tabular-nums; vertical-align: top; }
.duTable tbody tr:hover td { background: var(--dsw-alias-interactive-bg-hover); }
.duTable th:last-child, .duTable td:last-child { padding-right: 12px; }
.duTable td[data-mono="true"] { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; overflow-wrap: anywhere; }
.duTable td[data-muted="true"] { color: var(--dsw-alias-label-secondary); }
.duTable td[data-mono="true"], .duTable td[data-muted="true"], .duTableAction { white-space: nowrap; }
/* The settings column is ~500px wide, which is not enough for eight columns. Below 640px of
   table width each row becomes a wrapping line of labelled values, so no cell is squeezed
   into one-letter columns and nothing has to scroll sideways. */
.duTableWrap { container-type: inline-size; }
@container (max-width: 640px) {
  .duTableStack, .duTableStack tbody { display: block; }
  .duTableStack thead { display: none; }
  .duTableStack tbody tr { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 12px; padding: 9px 12px; }
  .duTableStack tbody tr[hidden] { display: none; }
  .duTableStack tbody tr + tr { border-top: 1px solid var(--dsw-alias-border-l2); }
  .duTableStack tbody tr:hover td { background: none; }
  .duTableStack td { display: inline-flex; align-items: baseline; gap: 6px; padding: 0; border: 0; }
  .duTableStack td::before { content: attr(data-label); font-size: 11px; color: var(--dsw-alias-label-secondary); }
  .duTableStack td:not([data-label])::before { content: none; }
  .duTableStack td[data-wide="true"] { flex: 1 1 200px; min-width: 0; white-space: normal; }
  .duTableStack td.duTableAction { margin-left: auto; }
  .duTableStack td.duDetailCell { display: block; padding: 0; }
  .duTableStack tbody tr:not([hidden]):has(> td.duDetailCell) { display: block; padding: 0 12px 12px; border-top: 0; }
}
.duCountdown { font-variant-numeric: tabular-nums; }
.duNowrap { white-space: nowrap; }
.duRowActions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.duDetailCell { padding: 0 12px 12px; }
.duDetailBox { padding: 10px 12px; border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-interactive-bg-hover);
  font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.duDetailBox dl { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 10px; }
.duDetailBox dt { color: var(--dsw-alias-label-secondary); }
.duDetailBox dd { margin: 0; color: var(--dsw-alias-label-primary); white-space: pre-wrap; }

.duSessionsGrid { display: grid; grid-template-columns: minmax(190px, 240px) minmax(0, 1fr); gap: 16px; align-items: start; }
.duSessionListPanel { display: flex; flex-direction: column; gap: 8px; min-width: 0;
  padding: 12px; border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 20px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); }
.duSearchRow { display: flex; align-items: center; gap: 8px; min-width: 0; }
.duSearchRow .duInput { flex: 1; width: auto; min-width: 0; }
.duSessionList { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none;
  max-height: 560px; overflow-y: auto; }
.duSessionItem { appearance: none; display: flex; flex-direction: column; gap: 3px; width: 100%; text-align: left;
  padding: 9px 10px; border-radius: var(--dsw-radius-sm, 8px); border: 1px solid transparent; background: transparent; color: inherit;
  font: inherit; cursor: pointer; min-width: 0; transition: background .14s ease, border-color .14s ease; }
.duSessionItem:hover { background: var(--dsw-alias-interactive-bg-hover); }
.duSessionItem[aria-pressed="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 45%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 8%, var(--dsw-alias-bg-layer-2)); }
.duSessionItem:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duSessionItemTop { display: flex; align-items: center; gap: 6px; min-width: 0; }
.duSessionItemId { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px;
  overflow-wrap: anywhere; flex: 1; }
.duSessionItemMeta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 10px; line-height: 14px;
  color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duActiveDot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-warn-primary); flex: none; }
.duIdleDot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)); flex: none; }
.duSessionDetail { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.duDetailHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.duDetailId { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 12px;
  line-height: 18px; overflow-wrap: anywhere; }
.duDetailMeta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.duSessionBlock { display: flex; flex-direction: column; gap: 6px; }
.duSessionBlockTitle { margin: 0; font-size: 11px; line-height: 17px; font-weight: 600; color: var(--dsw-alias-label-secondary);
  text-transform: uppercase; letter-spacing: .04em; }
.duBudget { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; align-items: baseline; }
.duBudget + .duBudget { margin-top: 4px; }
.duBudgetLabel { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duBudgetValue { font-size: 11px; line-height: 16px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary); }
.duBudgetTrack { grid-column: 1 / -1; height: 4px; border-radius: 999px; background: var(--dsw-alias-border-l2); overflow: hidden; }
.duBudgetFill { height: 100%; border-radius: 999px; background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.duSessionRow { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 6px; align-items: baseline; }
.duSessionRowIndex { font-size: 10px; line-height: 16px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duSessionRowCode { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px; line-height: 16px; overflow-wrap: anywhere; }
.duSessionOutcome { font-size: 10px; line-height: 16px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.duSessionOutcome[data-outcome="recovered"] { color: var(--dsw-alias-state-success-primary); }
.duSessionOutcome[data-outcome="declined"] { color: var(--dsw-alias-state-error-primary); }
.duSessionRow[data-kind="declined"] { grid-template-columns: 30px auto minmax(0, 1fr); }
.duSessionRow[data-kind="declined"] .duSessionRowCode { white-space: nowrap; overflow-wrap: normal; }
.duSessionRow[data-kind="declined"] .duSessionOutcome { white-space: normal; }
.duSessionChain { font-size: 10px; line-height: 15px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.duSessionEmpty { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 17px; }

.duPolicy { display: flex; flex-direction: column; gap: 16px; width: 100%; max-width: 760px; min-width: 0; }
.duPresets { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
.duPreset { appearance: none; display: flex; flex-direction: column; gap: 3px; text-align: left; padding: 12px;
  border-radius: var(--dsw-radius-md, 12px); border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: inherit;
  font: inherit; cursor: pointer; min-width: 0; transition: background .14s ease, border-color .14s ease; }
.duPreset:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.duPreset[aria-pressed="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 55%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 8%, transparent); }
.duPreset:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duPreset:disabled { opacity: .5; cursor: not-allowed; }
.duPresetName { font-size: 12px; line-height: 18px; font-weight: 600; }
.duPresetHint { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duPresetDiff { font-size: 10px; line-height: 15px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.duPreset[aria-pressed="true"] .duPresetDiff { color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }

.duSaveBar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 12px;
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  position: sticky; top: 8px; z-index: 5; box-shadow: var(--dsw-elevation-soft, 0 1px 3px transparent); }
.duSaveState { flex: 1 1 180px; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary);
  border-radius: var(--dsw-radius-xs, 4px); padding: 2px 4px; }
.duSaveState[data-tone="dirty"] { color: var(--dsw-alias-state-warn-primary); }
.duSaveState[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }
.duSaveState[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.duSaveState:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }

.duFields { display: flex; flex-direction: column; }
.duField { display: grid; grid-template-columns: minmax(150px, 240px) minmax(0, 1fr); gap: 4px 16px;
  align-items: start; padding: 13px 0; }
.duField + .duField { border-top: 1px solid var(--dsw-alias-border-l2); }
.duFieldLabel { font-size: 12px; line-height: 20px; font-weight: 500; }
.duFieldHint { font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.duFieldHint[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.duFieldBody { min-width: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.duFieldNote { flex-basis: 100%; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duFieldBlock { display: flex; flex-direction: column; gap: 6px; padding: 11px 0; }
.duFieldBlock + .duFieldBlock { border-top: 1px solid var(--dsw-alias-border-l2); }
.duFieldBlockHead { display: flex; flex-direction: column; gap: 2px; }

.duInput { font: inherit; font-size: 12px; line-height: 1; min-height: 32px; padding: 0 10px;
  border-radius: var(--dsw-radius-sm, 8px); border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); width: 120px; }
.duInput:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duInput:disabled { opacity: .5; }
.duInput[data-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.duInputWide { width: min(100%, 340px); }
.duUnit { font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.duUnitExact { font-variant-numeric: tabular-nums; opacity: .8; }
.duSelect { font: inherit; font-size: 12px; min-height: 32px; padding: 0 8px; border-radius: var(--dsw-radius-sm, 8px);
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.duSelect:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duSelect:disabled { opacity: .5; }
.duTextarea { font: inherit; font-size: 12px; line-height: 18px; padding: 8px 10px; border-radius: var(--dsw-radius-sm, 8px);
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary); width: 100%; min-height: 92px; resize: vertical; }
.duTextarea:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }

.duSwitch { appearance: none; position: relative; width: 36px; height: 20px; flex: none; padding: 0;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l2));
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2)); cursor: pointer;
  transition: background .16s ease, border-color .16s ease; }
.duSwitch[aria-checked="true"] { background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
  border-color: transparent; }
.duSwitch:disabled { opacity: .5; cursor: not-allowed; }
.duSwitch:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.duSwitch::after { content: ""; position: absolute; top: 50%; left: 2px; width: 16px; height: 16px;
  border-radius: 50%; background: var(--dsw-alias-bg-base); box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent);
  transform: translateY(-50%); transition: left .16s ease; }
.duSwitch[aria-checked="true"]::after { left: 18px; }

.duChips { display: flex; flex-wrap: wrap; gap: 6px; }
.duChip { display: inline-flex; align-items: center; gap: 4px; min-height: 34px; padding: 0 4px 0 9px;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-interactive-bg-hover); font-size: 11px; line-height: 1;
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); }
.duChipX { appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
  background: transparent; color: var(--dsw-alias-label-secondary); font-size: 14px; line-height: 1; }
.duChipX:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent);
  color: var(--dsw-alias-state-error-primary); }
.duChipX:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duChipX:disabled { opacity: .4; cursor: not-allowed; }
.duEmptyLine { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duMt10 { margin-top: 10px; }
.duMt12 { margin-top: 12px; }
.duInline { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.duInlineTight { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }

.duFilterBar { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 12px); background: var(--dsw-alias-interactive-bg-hover); }
.duFilterField { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.duFilterLabel { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duFilterSearch { flex: 1 1 220px; min-width: 0; }
.duFilterSearch .duInput { width: 100%; }

.duTag { display: inline-flex; align-items: center; gap: 4px; min-height: 20px; padding: 0 7px;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); font-size: 11px; line-height: 1;
  color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); white-space: nowrap; }
.duTag[data-tone="ok"] { color: var(--dsw-alias-state-success-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, var(--dsw-alias-border-l2)); }
.duTag[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2)); }
.duTag[data-tone="error"] { color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, var(--dsw-alias-border-l2)); }

.duError { font-size: 11px; line-height: 17px; color: var(--dsw-alias-state-error-primary); }
.duErrorList { margin: 4px 0 0; padding-left: 18px; font-size: 11px; line-height: 17px;
  color: var(--dsw-alias-state-error-primary); }

.duPre { margin: 0; padding: 14px; border-radius: var(--dsw-radius-md, 12px); border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; line-height: 17px; max-height: 360px; overflow: auto; white-space: pre-wrap;
  overflow-wrap: anywhere; }
.duPre:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }

.duMeta { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px 18px; margin: 0; }
.duMetaRow { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.duMetaKey { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duMetaVal { font-size: 12px; line-height: 18px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.duTags { display: flex; flex-wrap: wrap; gap: 6px; }

.duDetails { border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 20px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); }
.duDetails[open] { padding-bottom: 16px; }
.duDetails > summary { cursor: pointer; padding: 14px 16px; font-size: 13px; line-height: 20px; font-weight: 600; }
.duDetails > summary:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: -2px; border-radius: var(--dsw-radius-md, 12px); }
.duDetailsBody { padding: 0 16px; min-width: 0; }
.duDetailsHint { margin: 0 0 8px; font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }

.duLadder { display: flex; flex-direction: column; gap: 4px; }
.duRung { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; align-items: center; gap: 10px;
  padding: 8px 12px; border-radius: var(--dsw-radius-sm, 8px); border: 1px solid transparent;
  background: var(--dsw-alias-interactive-bg-hover); font-size: 12px; line-height: 18px; }
.duRung[data-current="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)) 50%, transparent); }
.duRungIndex { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px;
  color: var(--dsw-alias-label-secondary); }
.duRungName { min-width: 0; overflow-wrap: anywhere; }
.duRungNote { display: inline-flex; align-items: center; gap: 6px; font-size: 11px;
  color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duRung[data-layer="plugin"] .duRungName { font-weight: 600; }
.duSubHead { margin: 0 0 6px; font-size: 12px; line-height: 18px; font-weight: 600; }
.duSubHead + .duLadder { margin-bottom: 12px; }

.duSimGrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px 14px; }
.duSimField { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.duSimField[data-span="2"] { grid-column: 1 / -1; }
.duResultGrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px 14px; margin: 0; }
.duResultRow { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.duResultKey { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duResultVal { font-size: 13px; line-height: 20px; font-weight: 500; overflow-wrap: anywhere; }

.duFoot { display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding-top: 14px; border-top: 1px solid var(--dsw-alias-border-l2); flex-wrap: wrap; }
.duFootMeta { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px;
  color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }

.duSkeleton { height: 12px; border-radius: var(--dsw-radius-xs, 4px);
  background: linear-gradient(90deg, var(--dsw-alias-bg-layer-2), var(--dsw-alias-border-l2), var(--dsw-alias-bg-layer-2));
  background-size: 200% 100%; animation: duPulse 1.3s ease-in-out infinite; }
.duSkeleton + .duSkeleton { margin-top: 8px; }
.duSkeleton[data-w="42"] { width: 42%; }
.duSkeleton[data-w="55"] { width: 55%; }
.duSkeleton[data-w="68"] { width: 68%; }
.duSkeleton[data-w="80"] { width: 80%; }
@keyframes duPulse { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) {
  .duBtn, .duSwitch, .duSwitch::after { transition: none; }
  .duSkeleton { animation: none; }
  .duSparkLine, .duWaitFill, .duBarFill, .duHistFill { transition: none; }
}

.duSrOnly { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

.duModalBackdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center;
  padding: 20px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 66%, transparent); }
.duModal { width: min(460px, 100%); max-height: min(80vh, 640px); overflow-y: auto; padding: 20px;
  border-radius: var(--dsw-radius-xl, 20px); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
  box-shadow: var(--dsw-elevation-prominent, 0 12px 40px transparent); display: flex; flex-direction: column; gap: 12px; }
.duModalHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.duModalTitle { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
.duModalBody { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duModalFooter { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }

/* Session surfaces: a rounded status card above the composer and the Session-panel
   section. One progress bar per card; budgets stay text, not three mini bars. */
.duInputDock { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: center; gap: 6px 12px; width: 100%; min-width: 0; min-height: 56px;
  padding: 10px 12px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font-size: 12px; line-height: 18px; box-sizing: border-box; overflow: hidden; }
.duInputDock *, .duInputDock *::before, .duInputDock *::after { box-sizing: border-box; }
.duInputDock[data-paused="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 6%, var(--dsw-alias-bg-layer-1)); }
.duDockMain { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.duDockTop { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.duDockDot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--dsw-alias-state-warn-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 22%, transparent); }
.duDockDot[data-paused="true"] { background: var(--dsw-alias-label-secondary); box-shadow: none; }
.duDockTitle { font-weight: 600; flex: none; font-size: 13px; line-height: 20px; }
.duDockMeta { color: var(--dsw-alias-label-secondary); font-size: 11px; min-width: 0; padding: 2px 8px;
  border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); }
.duDockTime { margin-left: auto; flex: none; font-variant-numeric: tabular-nums; padding: 2px 8px;
  border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-interactive-bg-hover);
  font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.duDockSub { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--dsw-alias-label-secondary);
  font-size: 11px; line-height: 16px; }
.duDockBudget { min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.duDockActions { display: flex; align-items: center; gap: 6px; flex: none; align-self: center; }
.duDockActions .duBtn { min-height: 28px; padding: 0 10px; font-size: 11px; border-radius: var(--dsw-radius-sm, 8px); }
.duDockError { grid-column: 1 / -1; font-size: 11px; line-height: 16px; color: var(--dsw-alias-state-error-primary);
  overflow-wrap: anywhere; }
.duIconBtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 26px; height: 26px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 15px; line-height: 1; cursor: pointer; }
.duIconBtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.duIconBtn:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.duDockBar { grid-column: 1 / -1; height: 6px; border-radius: 999px; background: var(--dsw-alias-border-l2); overflow: hidden; }
.duDockFill { height: 100%; border-radius: 999px; background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.duDockFill[data-paused="true"] { background: var(--dsw-alias-label-secondary); }
@media (max-width: 560px) {
  .duDockMeta[data-secondary="true"] { display: none; }
  .duInputDock { gap: 6px 8px; padding: 10px; }
  .duDockTime { margin-left: 0; }
  .duDockActions { gap: 4px; }
  .duDockActions .duBtn { padding: 0 8px; }
}

.duSession { display: flex; flex-direction: column; gap: 12px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); }
.duSession *, .duSession *::before, .duSession *::after { box-sizing: border-box; }
.duSessionHead { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.duSessionState { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-weight: 600; }
.duSessionState::before { content: ""; width: 7px; height: 7px; border-radius: 50%; flex: none;
  background: var(--dsw-alias-state-warn-primary); }
.duSessionState[data-paused="true"]::before { background: var(--dsw-alias-label-secondary); }
.duSessionStats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.duSessionStat { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 8px 10px;
  border-radius: var(--dsw-radius-md, 12px); background: var(--dsw-alias-interactive-bg-hover); }
.duSessionStatValue { font-size: 16px; line-height: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.duSessionStatLabel { font-size: 10px; line-height: 14px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.duSessionStat[data-tone="success"] .duSessionStatValue { color: var(--dsw-alias-state-success-primary); }
.duSessionStat[data-tone="warn"] .duSessionStatValue { color: var(--dsw-alias-state-warn-primary); }
.duSessionStat[data-tone="error"] .duSessionStatValue { color: var(--dsw-alias-state-error-primary); }
.duSessionMeta { color: var(--dsw-alias-label-secondary); font-size: 11px; overflow-wrap: anywhere; }
.duSessionBlockTitle { margin: 0; }

@media (max-width: 680px) {
  .duWaitRow { padding: 10px; }
  .duWaitTop { min-height: 18px; }
  .duWaitSession, .duWaitAttempt, .duWaitProvider { display: none; }
  .duWaitCode { max-width: none; font-size: 12px; }
  .duWaitBottom { gap: 8px; flex-wrap: wrap; }
  .duWaitBreak { display: block; flex-basis: 100%; height: 0; }
  .duWaitAction { min-height: 36px; margin-left: auto; }
  .duField { grid-template-columns: 1fr; gap: 6px; }
  .duSessionsGrid { grid-template-columns: minmax(0, 1fr); }
  .duSessionList { max-height: 240px; }
  .duTabsWrap { overflow: hidden; }
  .duTabs { width: 100%; }
  .duTab { flex: 1 0 auto; justify-content: center; }
  .duHead { flex-direction: column; align-items: stretch; padding: 14px; }
  .duHeadActions { width: 100%; margin-left: 0; }
  .duHeadActions .duBtn { flex: 1 1 auto; }
  .duKpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .duSaveBar { top: 4px; border-radius: var(--dsw-radius-md, 12px); }
  .duPolicy { max-width: none; }
  .duHist { height: 96px; }
  .duHistLabel { font-size: 8px; }
}
`;

    // ---------------------------------------------------------------------
    // Transport
    // ---------------------------------------------------------------------
    async function requestJson(url, init) {
      const response = await fetch(url, {
        cache: "no-store",
        credentials: "same-origin",
        headers: { accept: "application/json", ...init?.headers },
        ...init,
      });
      const text = await response.text();
      let payload;
      if (text.length > 0) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = undefined;
        }
      }
      if (!response.ok) {
        const message = typeof payload?.message === "string" ? payload.message : `HTTP ${response.status}`;
        const error = new Error(message);
        error.code = typeof payload?.code === "string" ? payload.code : `http-${response.status}`;
        error.status = response.status;
        throw error;
      }
      return payload;
    }

    function postJson(url, body) {
      return requestJson(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body ?? {}),
      });
    }

    // ---------------------------------------------------------------------
    // Polling feed
    // ---------------------------------------------------------------------
    /**
     * One poll loop per scope: a single store, many renders.
     *
     * `consecutiveFailures` distinguishes "never reached the host" from
     * "reached it once and then lost it", so a transient blip keeps the last
     * known numbers on screen instead of blanking the page.
     *
     * Lifecycle: `start()` is idempotent and revives a stopped feed; `stop()`
     * only decrements a refcount and clears the timer, because the settings
     * shell unmounts the page every time the operator switches section and it
     * must poll again on return; `dispose()` is the permanent teardown and
     * belongs to the plugin context.
     */
    class RetryFeed {
      constructor(query = "", interval = POLL_MS) {
        this.query = query;
        this.interval = interval;
        this.refs = 0;
      }

      store = createSnapshotStore({
        status: "loading",
        data: null,
        error: null,
        errorCode: null,
        fetchedAt: 0,
        lastSuccessAt: 0,
        consecutiveFailures: 0,
      });

      timer = null;
      inflight = null;
      disposed = false;
      active = false;
      failures = 0;
      visibilityBound = false;

      onVisibility = () => {
        if (typeof document === "undefined") return;
        if (document.visibilityState === "hidden") {
          if (this.timer !== null) clearTimeout(this.timer);
          this.timer = null;
          return;
        }
        if (!this.active || this.disposed) return;
        // A page that just became visible is exactly when the numbers matter:
        // refresh at once, then resume the normal cadence.
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        void this.load();
        this.schedule(this.interval);
      };

      bindVisibility() {
        if (this.visibilityBound) return;
        if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
        this.visibilityBound = true;
        document.addEventListener("visibilitychange", this.onVisibility);
      }

      unbindVisibility() {
        if (!this.visibilityBound) return;
        this.visibilityBound = false;
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
          document.removeEventListener("visibilitychange", this.onVisibility);
        }
      }

      async fetchOnce() {
        try {
          const data = await requestJson(ENDPOINTS.stats + this.query, { headers: { accept: "application/json" } });
          if (this.disposed) return;
          this.failures = 0;
          this.store.update((state) => {
            state.status = "ready";
            state.data = data;
            state.error = null;
            state.errorCode = null;
            state.fetchedAt = Date.now();
            state.lastSuccessAt = Date.now();
            state.consecutiveFailures = 0;
          });
        } catch (error) {
          if (this.disposed) return;
          this.failures += 1;
          this.store.update((state) => {
            state.status = "error";
            state.error = messageOf(error);
            state.errorCode = typeof error?.code === "string" ? error.code : null;
            state.fetchedAt = Date.now();
            state.consecutiveFailures = this.failures;
          });
        }
      }

      load() {
        if (this.disposed) return Promise.resolve();
        if (this.inflight !== null) return this.inflight;
        const run = this.fetchOnce();
        this.inflight = run;
        void run.finally(() => {
          if (this.inflight === run) this.inflight = null;
        });
        return run;
      }

      schedule(delay) {
        if (!this.active || this.disposed) return;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.tick();
        }, delay);
      }

      /** Exponential backoff after failures, capped so a long outage stays cheap. */
      nextDelay() {
        if (this.failures === 0) return this.interval;
        const step = Math.min(this.failures - 1, 6);
        return Math.min(POLL_MAX_MS, this.interval * 2 ** step);
      }

      async tick() {
        if (!this.active || this.disposed) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          this.schedule(this.interval);
          return;
        }
        await this.load();
        if (!this.active || this.disposed) return;
        this.schedule(this.nextDelay());
      }

      start() {
        // `stop()` is a pause and revives here; `dispose()` is permanent and
        // must not be undone by a late component mount. `refs` lets the global
        // page and several session surfaces share one poll loop.
        if (this.disposed) return;
        this.refs += 1;
        if (this.active) return;
        this.active = true;
        this.bindVisibility();
        this.schedule(0);
      }

      stop() {
        this.refs = Math.max(0, this.refs - 1);
        if (this.refs > 0) return;
        this.active = false;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.unbindVisibility();
      }

      dispose() {
        this.stop();
        this.disposed = true;
      }
    }

    // ---------------------------------------------------------------------
    // Hooks
    // ---------------------------------------------------------------------
    /** A ticking clock for countdowns and relative timestamps. */
    function useNow(interval, enabled = true) {
      const [now, setNow] = React.useState(() => Date.now());
      React.useEffect(() => {
        if (!enabled) return undefined;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), interval ?? 1000);
        return () => clearInterval(timer);
      }, [interval, enabled]);
      return now;
    }

    function storeSnapshot(store) {
      if (store === null || store === undefined) return null;
      if (typeof store.getSnapshot === "function") return store.getSnapshot();
      if (typeof store.get === "function") return store.get();
      return null;
    }

    /** Read one snapshot store without any host hook plumbing. */
    function useStoreSnapshot(store) {
      const subscribe = React.useCallback((notify) => {
        if (store === null || store === undefined || typeof store.subscribe !== "function") return () => {};
        const off = store.subscribe(notify);
        return typeof off === "function" ? off : () => {};
      }, [store]);
      const get = React.useCallback(() => storeSnapshot(store), [store]);
      return React.useSyncExternalStore(subscribe, get, get);
    }

    const identitySelector = (value) => value;
    const noopFeedHook = () => null;

    /**
     * Read a snapshot either through the host's injected selector hook or the
     * store itself. The hook is what the slot runtime creates from `hooks`;
     * the store is what SSR and a plain component render have.
     */
    function useFeedState(props, feed, hookName) {
      const injected = props !== null && props !== undefined && typeof props[hookName] === "function"
        ? props[hookName]
        : noopFeedHook;
      const injectedState = injected(identitySelector);
      const storeState = useStoreSnapshot(feed?.store);
      return injectedState === null || injectedState === undefined ? storeState : injectedState;
    }

    function usePersistentState(key, initial, isValid, preferInitial = false) {
      const [value, setValue] = React.useState(() => {
        if (preferInitial) return initial;
        const stored = readStored(key);
        return isValid(stored) ? stored : initial;
      });
      React.useEffect(() => {
        writeStored(key, value);
      }, [key, value]);
      return [value, setValue];
    }

    /**
     * The policy draft, kept separate from the polled config.
     *
     * Three rules make it safe against a host that reloads on every write:
     * a poll only adopts the server config when its serialized form changed;
     * a local edit is never overwritten; and after a successful save the
     * submitted body becomes the baseline at once, with the save window
     * suppressing stale snapshots, so the "unsaved" pill cannot flicker back on.
     *
     * @param serverConfig - the config from the latest snapshot, or null.
     */
    function useDraft(serverConfig) {
      const [state, setState] = React.useState(() => ({ draft: null, base: null, baseKey: null }));
      const pendingRef = React.useRef(null);
      const holdTimerRef = React.useRef(null);
      const latestRef = React.useRef(serverConfig);
      latestRef.current = serverConfig;
      const rawKey = serverConfig === null || serverConfig === undefined ? null : JSON.stringify(serverConfig);

      React.useEffect(() => () => {
        if (holdTimerRef.current !== null) {
          clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
      }, []);

      React.useEffect(() => {
        if (rawKey === null) return;
        const pending = pendingRef.current;
        if (pending !== null) {
          if (rawKey === pending.rawKey) {
            pendingRef.current = null;
          } else if (Date.now() < pending.until) {
            // The host half is still reloading: this snapshot predates the save.
            return;
          } else {
            pendingRef.current = null;
          }
        }
        setState((current) => {
          if (current.baseKey === rawKey) return current;
          const editing = current.draft !== null && current.base !== null
            && configKey(current.draft) !== configKey(current.base);
          if (editing) {
            // Keep the operator's edits, but move the baseline so "dirty" is
            // measured against what the host actually holds now.
            return { ...current, base: serverConfig, baseKey: rawKey };
          }
          return { draft: serverConfig, base: serverConfig, baseKey: rawKey };
        });
      }, [rawKey]);

      const patch = React.useCallback((changes) => {
        setState((current) => {
          const base = current.draft ?? current.base;
          if (base === null) return current;
          return { ...current, draft: { ...base, ...changes } };
        });
      }, []);

      const commit = React.useCallback((body) => {
        const merged = { ...body };
        const until = Date.now() + SAVE_HOLD_MS;
        pendingRef.current = { rawKey: JSON.stringify(merged), until };
        setState({ draft: merged, base: merged, baseKey: JSON.stringify(merged) });
        if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current);
        // If the host keeps serving a config that differs from the submitted
        // body, the window must still end: adopt whatever it holds once the
        // write has had time to land, so the draft cannot stay out of sync.
        holdTimerRef.current = setTimeout(() => {
          holdTimerRef.current = null;
          const pending = pendingRef.current;
          if (pending === null || Date.now() < pending.until) return;
          pendingRef.current = null;
          const latest = latestRef.current;
          if (latest === null || latest === undefined) return;
          const latestKey = JSON.stringify(latest);
          setState((current) => {
            if (current.baseKey === latestKey) return current;
            const editing = current.draft !== null && current.base !== null
              && configKey(current.draft) !== configKey(current.base);
            return editing
              ? { ...current, base: latest, baseKey: latestKey }
              : { draft: latest, base: latest, baseKey: latestKey };
          });
        }, SAVE_HOLD_MS + 50);
      }, []);

      const discard = React.useCallback(() => {
        pendingRef.current = null;
        setState((current) => (current.base === null ? current : { ...current, draft: current.base }));
      }, []);

      const dirty = state.draft !== null && state.base !== null
        && configKey(state.draft) !== configKey(state.base);

      return { draft: state.draft, base: state.base, dirty, patch, commit, discard };
    }

    // ---------------------------------------------------------------------
    // Small building blocks
    // ---------------------------------------------------------------------
    /**
     * Parse a numeric field without trapping the user mid-edit.
     *
     * Clearing a number input yields "", and coercing that to 0 or 1
     * immediately rewrites the field the operator is trying to type into. An
     * empty or unparseable entry therefore commits nothing; the draft keeps the
     * last good value while the input keeps its own text buffer.
     *
     * @param raw - the input's current value.
     * @param min - smallest acceptable value.
     * @param max - optional largest acceptable value.
     * @returns the clamped integer, or undefined when the entry is not a number.
     */
    function parseField(raw, min, max) {
      const text = String(raw ?? "").trim();
      if (text.length === 0) return undefined;
      const value = Number(text);
      if (!Number.isFinite(value)) return undefined;
      const clamped = Math.trunc(value);
      const lower = Math.max(min, clamped);
      return max === undefined ? lower : Math.min(max, lower);
    }

    function Pill({ tone, children }) {
      return h("span", { className: "duPill", "data-tone": tone }, children);
    }

    function Tag({ tone, children }) {
      return h("span", { className: "duTag", "data-tone": tone }, children);
    }

    function Switch({ id, checked, disabled, onChange, labelId, describedById, label }) {
      return h("button", {
        type: "button",
        role: "switch",
        id,
        className: "duSwitch",
        "aria-checked": checked === true,
        "aria-labelledby": labelId,
        "aria-describedby": describedById,
        "aria-label": label,
        disabled: disabled === true,
        onClick: () => onChange(checked !== true),
      });
    }

    /**
     * One label/control row.
     *
     * The label carries `<id>-label` and the hint `<id>-hint`, so a control that
     * renders no text of its own points at them instead of repeating the copy.
     */
    function Field({ id, label, hint, hintTone, htmlFor = true, children }) {
      const labelNode = (key) => (htmlFor === false
        ? h("span", { key, id: `${id}-label`, className: "duFieldLabel" }, label)
        : h("label", { key, id: `${id}-label`, htmlFor: id, className: "duFieldLabel" }, label));
      return h("div", { className: "duField" },
        h("div", null,
          hint === undefined
            ? labelNode("l")
            : [
                labelNode("l"),
                h("div", { key: "h", id: `${id}-hint`, className: "duFieldHint", "data-tone": hintTone }, hint),
              ],
        ),
        h("div", { className: "duFieldBody" }, children),
      );
    }

    /** A label/hint block for a control that is itself a group of controls. */
    function FieldBlock({ label, hint, children }) {
      return h("div", { className: "duFieldBlock" },
        h("div", { className: "duFieldBlockHead" },
          h("div", { className: "duFieldLabel" }, label),
          hint === undefined ? null : h("div", { className: "duFieldHint" }, hint),
        ),
        children,
      );
    }

    function SwitchField({ id, label, hint, checked, disabled, onChange }) {
      return h(Field, { id, label, hint, htmlFor: false },
        h(Switch, {
          id,
          checked,
          disabled,
          onChange,
          labelId: `${id}-label`,
          describedById: hint === undefined ? undefined : `${id}-hint`,
          label,
        }),
      );
    }

    function NumberField({ id, value, min, max, step, placeholder, disabled, nullable, describedById, onCommit }) {
      const [text, setText] = React.useState(() => textOfNumber(value));
      const focused = React.useRef(false);

      React.useEffect(() => {
        if (focused.current) return;
        setText(textOfNumber(value));
      }, [value]);

      const trimmed = text.trim();
      const invalid = trimmed.length > 0 && parseField(trimmed, min ?? 0, max) === undefined;

      return h("input", {
        id,
        className: "duInput",
        type: "number",
        inputMode: "numeric",
        min,
        max,
        step,
        value: text,
        placeholder,
        disabled,
        "aria-describedby": describedById,
        "aria-invalid": invalid ? "true" : undefined,
        "data-invalid": invalid ? "true" : undefined,
        onFocus: () => {
          focused.current = true;
        },
        onBlur: () => {
          focused.current = false;
          setText(textOfNumber(value));
        },
        onChange: (event) => {
          const raw = event.target.value;
          setText(raw);
          const next = raw.trim();
          if (next.length === 0) {
            // Clearing a nullable field is a deliberate "no limit"; clearing a
            // required one only clears the buffer so it can be retyped.
            if (nullable === true) onCommit(null);
            return;
          }
          const parsed = parseField(next, min ?? 0, max);
          if (parsed !== undefined) onCommit(parsed);
        },
      });
    }

    /**
     * A seconds field over a millisecond config value.
     *
     * The value is shown and edited in seconds; the draft always holds integer
     * milliseconds. Out-of-range text is kept in the input and flagged, never
     * silently clamped; leaving the field restores the last committed value.
     */
    function SecondsField({ id, valueMs, minMs, maxMs, nullable, disabled, describedById, onCommit, t, fmt }) {
      const [text, setText] = React.useState(() => secondsText(valueMs));
      const [invalid, setInvalid] = React.useState(false);
      const focused = React.useRef(false);

      React.useEffect(() => {
        if (focused.current) return;
        setText(secondsText(valueMs));
        setInvalid(false);
      }, [valueMs]);

      const commit = (raw) => {
        const trimmed = String(raw ?? "").trim();
        if (trimmed.length === 0) {
          setInvalid(false);
          if (nullable === true) onCommit(null);
          return false;
        }
        const seconds = Number(trimmed);
        const ms = Number.isFinite(seconds) ? Math.round(seconds * 1000) : NaN;
        if (!Number.isFinite(ms) || ms < minMs || ms > maxMs) {
          setInvalid(true);
          return false;
        }
        setInvalid(false);
        onCommit(ms);
        return true;
      };

      return [
        h("input", {
          key: "input",
          id,
          className: "duInput",
          type: "number",
          inputMode: "decimal",
          min: minMs / 1000,
          max: maxMs / 1000,
          step: "any",
          value: text,
          disabled,
          "aria-describedby": describedById,
          "aria-invalid": invalid ? "true" : undefined,
          "data-invalid": invalid ? "true" : undefined,
          onFocus: () => {
            focused.current = true;
          },
          onBlur: () => {
            focused.current = false;
            const trimmed = text.trim();
            if (trimmed.length > 0 && !commit(trimmed)) {
              setText(secondsText(valueMs));
              setInvalid(false);
            }
          },
          onChange: (event) => {
            const raw = event.target.value;
            setText(raw);
            commit(raw);
          },
        }),
        h("span", { key: "unit", className: "duUnit" }, t("unitSeconds")),
        invalid
          ? h("span", { key: "error", className: "duError" },
              fmt.fill(t("fieldOutOfRange"), { min: minMs / 1000, max: maxMs / 1000 }))
          : h("span", { key: "exact", className: "duUnit duUnitExact" },
              valueMs === null || valueMs === undefined
                ? t("unlimited")
                : fmt.fill(t("exactMs"), { ms: String(Math.round(Number(valueMs))) })),
      ];
    }

    function textOfNumber(value) {
      if (value === null || value === undefined || value === "") return "";
      return String(value);
    }

    function Kpi({ label, value, meta }) {
      return h("div", { className: "duKpi" },
        h("div", { className: "duKpiKey" }, label),
        h("div", { className: "duKpiVal" }, value),
        meta === undefined ? null : h("div", { className: "duKpiMeta" }, meta),
      );
    }

    function Notice({ tone, children, detail, onDismiss, dismissLabel, checklist }) {
      return h("div", { className: "duNotice", "data-tone": tone, role: tone === "error" ? "alert" : "status" },
        h("div", { className: "duNoticeBody" },
          h("div", null, children),
          detail === undefined || detail === null || String(detail).length === 0
            ? null
            : h("div", { className: "duNoticeDetail" }, String(detail)),
          Array.isArray(checklist) && checklist.length > 0
            ? h("ul", { className: "duNoticeList" }, checklist.map((item, index) => h("li", { key: index }, item)))
            : null,
        ),
        onDismiss === undefined
          ? null
          : h("button", {
              type: "button",
              className: "duBtn",
              "data-variant": "quiet",
              "data-size": "tiny",
              "aria-label": dismissLabel,
              title: dismissLabel,
              onClick: onDismiss,
            }, "×"),
      );
    }

    /** A card with a real heading, so each block is a landmark a reader can jump to. */
    function Section({ title, hint, actions, children, level = 2, id }) {
      const uid = React.useId();
      const titleId = id === undefined ? `${uid}-title` : `${id}-title`;
      const heading = level === 3
        ? h("h3", { id: titleId, className: "duCardTitle" }, title)
        : h("h2", { id: titleId, className: "duCardTitle" }, title);
      return h("section", { className: "duCard", "aria-labelledby": titleId, id },
        h("div", { className: "duCardHead" },
          heading,
          actions === undefined ? null : actions,
        ),
        hint === undefined ? null : h("div", { className: "duCardHint" }, hint),
        h("div", { className: "duCardBody" }, children),
      );
    }

    function Bars({ rows, emptyText, labelledBy }) {
      const max = rows.reduce((peak, row) => Math.max(peak, row.count), 0);
      if (rows.length === 0) return h("div", { className: "duEmptyLine" }, emptyText);
      return h("div", { className: "duBars", "aria-labelledby": labelledBy },
        rows.slice(0, 10).map((row) =>
          h("div", { key: row.key, className: "duBar" },
            h("div", { className: "duBarTop" },
              h("span", { className: "duBarLabelText" }, row.label),
              h("span", { className: "duBarVal" }, row.display),
            ),
            h("div", { className: "duBarTrack", "aria-hidden": "true" },
              h("div", {
                className: "duBarFill",
                style: { width: `${max === 0 ? 0 : Math.max(2, (row.count / max) * 100)}%` },
              }),
            ),
          ),
        ),
      );
    }

    function CodeChips({ codes, disabled, removeLabel, onRemove, emptyText }) {
      if (codes.length === 0) return h("div", { className: "duEmptyLine" }, emptyText);
      return h("div", { className: "duChips" }, codes.map((code) =>
        h("span", { key: code, className: "duChip" },
          h("span", null, code),
          h("button", {
            type: "button",
            className: "duChipX",
            disabled,
            "aria-label": removeLabel(code),
            title: removeLabel(code),
            onClick: () => onRemove(code),
          }, "×"),
        ),
      ));
    }

    function CodeInput({ id, listId, options, disabled, placeholder, addLabel, ariaLabel, existing, t, fmt, onAdd }) {
      const [text, setText] = React.useState("");
      const [error, setError] = React.useState(null);

      const submit = () => {
        const code = text.trim().toUpperCase();
        if (code.length === 0) {
          setError(t("excludeUnknown"));
          return;
        }
        if (existing.includes(code)) {
          setError(fmt.fill(t("excludeDuplicate"), { code }));
          return;
        }
        setError(null);
        setText("");
        onAdd(code);
      };

      return h("div", { className: "duStack" },
        h("div", { className: "duInline" },
          h("input", {
            id,
            className: "duInput",
            type: "text",
            autoComplete: "off",
            spellCheck: false,
            disabled,
            value: text,
            placeholder,
            list: listId,
            "aria-label": ariaLabel,
            onChange: (event) => {
              setError(null);
              setText(event.target.value);
            },
            onKeyDown: (event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              submit();
            },
          }),
          h("datalist", { id: listId },
            options.map((code) => h("option", { key: code, value: code })),
          ),
          h("button", {
            type: "button",
            className: "duBtn",
            disabled: disabled || text.trim().length === 0,
            onClick: submit,
          }, addLabel),
        ),
        error === null ? null : h("div", { className: "duError", role: "alert" }, error),
      );
    }

    // ---------------------------------------------------------------------
    // Header and tabs
    // ---------------------------------------------------------------------
    function UpdatedAgo({ t, fmt, fetchedAt, prefixKey }) {
      const now = useNow(1000);
      if (!Number.isFinite(Number(fetchedAt)) || Number(fetchedAt) <= 0) {
        return h("span", null, t("updatedNever"));
      }
      const delta = Math.max(0, now - Number(fetchedAt));
      if (delta < 5000) return h("span", null, t(prefixKey ?? "updatedJustNow"));
      const text = prefixKey === "sessionUpdated"
        ? fmt.fill(t("sessionUpdated"), { time: fmt.duration(delta) })
        : fmt.fill(t("updatedAgo"), { time: fmt.duration(delta) });
      return h("span", null, text);
    }

    function Header(props) {
      const {
        t, fmt, connection, runState, paused, pausedAt, activeWaits, dirty, pending,
        canControl, controlAllowed, onRefresh, onTogglePause, fetchedAt,
      } = props;

      const reachLabel = connection === "live"
        ? t("statusLive")
        : connection === "stale"
          ? t("statusStale")
          : connection === "unreachable"
            ? t("statusUnreachable")
            : t("statusConnecting");
      const reachTone = connection === "live" ? "live" : connection === "stale" ? "warn" : connection === "unreachable" ? "error" : undefined;
      const runUnknown = connection === "unreachable" || connection === "connecting";
      const runLabel = runUnknown
        ? t("runUnknown")
        : runState === "retrying"
          ? t("runRetrying")
          : runState === "paused"
            ? t("runPaused")
            : runState === "disabled"
              ? t("runDisabled")
              : t("runIdle");
      const runTone = runUnknown ? undefined : runState === "retrying" ? "info" : runState === "paused" || runState === "disabled" ? "warn" : undefined;
      const controlReason = controlAllowed ? undefined : t("controlOffline");

      return h("header", { className: "duHead" },
        h("div", { className: "duHeadIcon", "aria-hidden": "true" }, h(RetryIcon, { size: 20 })),
        h("div", { className: "duHeadText" },
          h("div", { className: "duTitleRow" },
            h("h1", { className: "duTitle" }, t("title")),
            h(Pill, { key: "reach", tone: reachTone }, reachLabel),
            h(Pill, { key: "run", tone: runTone }, runLabel),
            dirty ? h(Pill, { key: "dirty", tone: "dirty" }, t("unsaved")) : null,
          ),
          h("div", { className: "duHeadMeta" },
            h(UpdatedAgo, { key: "updated", t, fmt, fetchedAt }),
            connection === "stale"
              ? h("span", { key: "stale" }, `· ${fmt.fill(t("staleFor"), { time: fmt.duration(Math.max(0, Date.now() - Number(fetchedAt))) })}`)
              : null,
            paused && pausedAt !== null && pausedAt !== undefined
              ? h("span", { key: "pausedAt" },
                  `· ${fmt.fill(t("pausedSince"), { time: fmt.clock(pausedAt), n: activeWaits })}`)
              : null,
          ),
        ),
        h("div", { className: "duHeadActions" },
          h("button", {
            key: "refresh",
            type: "button",
            className: "duBtn",
            disabled: pending === "refresh",
            onClick: onRefresh,
          }, pending === "refresh" ? t("refreshing") : t("refresh")),
          canControl === false
            ? null
            : h("button", {
                key: "pause",
                type: "button",
                className: "duBtn",
                "data-variant": paused ? "primary" : "default",
                disabled: !controlAllowed || pending !== null,
                title: controlReason,
                onClick: onTogglePause,
              }, pending === "pause" || pending === "resume"
                ? t("working")
                : paused
                  ? t("resume")
                  : t("pause")),
        ),
      );
    }

    function TabBar({ t, uid, tab, dirty, onChange }) {
      const focusTab = (id) => {
        if (typeof document === "undefined") return;
        const element = document.getElementById(`${uid}-tab-${id}`);
        if (element !== null && typeof element.focus === "function") element.focus();
      };

      const onKeyDown = (event) => {
        const index = TABS.findIndex((entry) => entry.id === tab);
        let next = null;
        if (event.key === "ArrowRight") next = (index + 1) % TABS.length;
        else if (event.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = TABS.length - 1;
        if (next === null) return;
        event.preventDefault();
        const id = TABS[next].id;
        onChange(id);
        focusTab(id);
      };

      return h("div", { className: "duTabsWrap" },
        h("div", { className: "duTabs", role: "tablist", "aria-label": t("tabsLabel"), onKeyDown },
          TABS.map((entry) => h("button", {
            key: entry.id,
            type: "button",
            role: "tab",
            id: `${uid}-tab-${entry.id}`,
            className: "duTab",
            "aria-selected": tab === entry.id,
            // Only the mounted panel is referenced; the other tabs point at
            // nothing rather than at an id that is not in the document.
            "aria-controls": tab === entry.id ? `${uid}-panel-${entry.id}` : undefined,
            tabIndex: tab === entry.id ? 0 : -1,
            onClick: () => onChange(entry.id),
          },
            t(entry.labelKey),
            entry.id === "policy" && dirty ? h("span", { key: "dot", className: "duTabDot", "aria-hidden": "true" }) : null,
          )),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Budget meters and wait rows
    // ---------------------------------------------------------------------
    /** A budget row. Unlimited dimensions have no bar. */
    function BudgetMeter({ label, value, percent, unlimited, t }) {
      return h("div", { className: "duBudget", "data-unlimited": unlimited ? "true" : "false" }, [
        h("span", { key: "label", className: "duBudgetLabel" }, label),
        h("span", { key: "value", className: "duBudgetValue" }, value),
        unlimited ? null : h("div", {
          key: "track",
          className: "duBudgetTrack",
          role: "progressbar",
          "aria-label": label,
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "aria-valuenow": Math.round(percent),
          "aria-valuetext": value,
        }, h("div", { className: "duBudgetFill", style: { width: `${percent}%` } })),
      ]);
    }

    function sessionBudgets(session, t, fmt) {
      const budget = session?.budget ?? {};
      const rows = [];
      const attemptsUnlimited = budget.maxAttempts === null || budget.maxAttempts === undefined;
      const attemptUsed = attemptsUnlimited ? 0 : Math.max(0, budget.maxAttempts - (budget.remainingAttempts ?? budget.maxAttempts));
      rows.push({
        label: t("sessionAttemptBudget"),
        value: attemptsUnlimited ? t("unlimited") : `${fmt.count(attemptUsed)} / ${fmt.count(budget.maxAttempts)}`,
        percent: attemptsUnlimited ? 0 : Math.max(0, Math.min(100, (attemptUsed / Math.max(1, budget.maxAttempts)) * 100)),
        unlimited: attemptsUnlimited,
      });
      const turnUnlimited = budget.maxRetriesPerTurn === null || budget.maxRetriesPerTurn === undefined;
      const turnUsed = turnUnlimited ? 0 : Math.max(0, budget.maxRetriesPerTurn - (budget.remainingTurnRetries ?? budget.maxRetriesPerTurn));
      rows.push({
        label: t("sessionTurnBudget"),
        value: turnUnlimited ? t("unlimited") : `${fmt.count(turnUsed)} / ${fmt.count(budget.maxRetriesPerTurn)}`,
        percent: turnUnlimited ? 0 : Math.max(0, Math.min(100, (turnUsed / Math.max(1, budget.maxRetriesPerTurn)) * 100)),
        unlimited: turnUnlimited,
      });
      const timeUnlimited = budget.maxRetryTimePerTurnMs === null || budget.maxRetryTimePerTurnMs === undefined;
      const timeUsed = timeUnlimited ? 0 : Math.max(0, budget.maxRetryTimePerTurnMs - (budget.remainingTurnWaitMs ?? budget.maxRetryTimePerTurnMs));
      rows.push({
        label: t("sessionTimeBudget"),
        value: timeUnlimited ? t("unlimited") : `${fmt.duration(timeUsed)} / ${fmt.duration(budget.maxRetryTimePerTurnMs)}`,
        percent: timeUnlimited ? 0 : Math.max(0, Math.min(100, (timeUsed / Math.max(1, budget.maxRetryTimePerTurnMs)) * 100)),
        unlimited: timeUnlimited,
      });
      return rows;
    }

    /** How long is left on a wait, measured from its start so it keeps ticking. */
    function waitRemaining(wait, now) {
      const started = Date.parse(String(wait?.startedAt ?? ""));
      const delay = Number(wait?.delayMs);
      if (Number.isFinite(started) && Number.isFinite(delay)) {
        return Math.max(0, started + delay - now);
      }
      const reported = Number(wait?.remainingMs);
      return Number.isFinite(reported) ? Math.max(0, reported) : null;
    }

    function waitPercent(wait, remaining) {
      const total = Number(wait?.delayMs);
      if (!Number.isFinite(total) || total <= 0 || remaining === null) return 0;
      return Math.max(0, Math.min(100, ((total - remaining) / total) * 100));
    }

    function WaitRow({ wait, now, t, fmt, pending, controlAllowed, onRetryNow, showSession = true }) {
      const remaining = waitRemaining(wait, now);
      const percent = waitPercent(wait, remaining);
      const busy = pending === `retry:${wait.id}`;
      const sessionId = typeof wait.sessionId === "string" ? wait.sessionId : "";
      const code = String(wait.code ?? "—");
      const provider = String(wait.provider ?? "—");
      return h("li", { className: "duWaitRow" },
        // The identity line stays readable at 560-640px content widths; the
        // action line never competes with it for horizontal space.
        h("div", { className: "duWaitTop" },
          showSession === false
            ? null
            : h("span", { className: "duWaitSession", title: sessionId || undefined }, shortenId(sessionId)),
          h("span", { className: "duWaitAttempt" }, `#${wait.attempt ?? "—"}`),
          h("span", { className: "duWaitCode", title: code }, code),
          h("span", { className: "duWaitProvider", title: provider }, provider),
        ),
        h("div", { className: "duWaitBottom" },
          h("span", { className: "duWaitTime" },
            h("span", null, remaining === null ? "—" : remaining === 0 ? t("waitDue") : fmt.fill(t("waitLeft"), { time: fmt.duration(remaining) })),
            h("span", { className: "duUnit" }, remaining === null ? "" : `${Math.round(percent)}%`),
          ),
          h("div", { className: "duWaitProgress" },
            h("div", {
              className: "duWaitTrack",
              role: "progressbar",
              "aria-label": fmt.fill(t("waitProgress"), {
                done: fmt.duration(remaining === null ? 0 : Math.max(0, (wait.delayMs ?? 0) - remaining)),
                total: fmt.duration(wait.delayMs ?? 0),
              }),
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": Math.round(percent),
            }, h("div", { className: "duWaitFill", style: { width: `${percent}%` } })),
          ),
          h("span", { className: "duWaitBreak", "aria-hidden": "true" }),
          h("button", {
            type: "button",
            className: "duBtn duWaitAction",
            "data-size": "tiny",
            disabled: !controlAllowed || busy,
            onClick: () => onRetryNow(wait),
          }, busy ? t("retryNowBusy") : t("retryNow")),
        ),
      );
    }

    function WaitList({ t, fmt, waits, paused, pending, controlAllowed, onRetryNow }) {
      const now = useNow(1000, waits.length > 0);
      if (waits.length === 0) {
        return h("div", { className: "duWaitEmpty" },
          h("span", { "aria-hidden": "true" }, "✓"),
          h("span", null, paused ? t("nowPausedEmpty") : t("nowEmpty")),
        );
      }
      return h("ul", { className: "duWaitList" }, waits.map((wait, index) => h(WaitRow, {
        key: typeof wait.id === "string" ? wait.id : `wait-${index}`,
        wait,
        now,
        t,
        fmt,
        pending,
        controlAllowed,
        onRetryNow,
      })));
    }

    // ---------------------------------------------------------------------
    // Overview
    // ---------------------------------------------------------------------
    function PolicySummary({ t, fmt, config, onManage, titleKey }) {
      const parts = [
        config.maxRetriesPerTurn === null || config.maxRetriesPerTurn === undefined
          ? t("policyPerTurnUnlimited")
          : fmt.fill(t("policyPerTurn"), { n: fmt.count(config.maxRetriesPerTurn) }),
        config.maxRetryTimePerTurnMs === null || config.maxRetryTimePerTurnMs === undefined
          ? t("policyPerTurnWaitUnlimited")
          : fmt.fill(t("policyPerTurnWait"), { time: fmt.duration(config.maxRetryTimePerTurnMs) }),
        config.maxAttempts === null || config.maxAttempts === undefined
          ? t("policyPerStepUnlimited")
          : fmt.fill(t("policyPerStep"), { n: fmt.count(config.maxAttempts) }),
      ];
      return h("div", { className: "duPolicyStrip" },
        h("span", { className: "duPolicyStripLabel" }, t(titleKey ?? "policySummaryTitle")),
        h("span", { className: "duPolicyStripText" }, parts.join(" · ")),
        onManage === undefined
          ? null
          : h("button", { type: "button", className: "duBtn", "data-size": "tiny", onClick: onManage }, t("policyManage")),
      );
    }

    function Sparkline({ t, fmt, recent, now }) {
      const WINDOW = 60 * 60 * 1000;
      const BUCKETS = 12;
      const width = WINDOW / BUCKETS;
      const counts = new Array(BUCKETS).fill(0);
      let total = 0;
      for (const row of recent) {
        const at = Date.parse(String(row?.at ?? ""));
        if (!Number.isFinite(at) || at > now || at < now - WINDOW) continue;
        const index = Math.min(BUCKETS - 1, Math.max(0, Math.floor((at - (now - WINDOW)) / width)));
        counts[index] += 1;
        total += 1;
      }
      const peak = counts.reduce((value, count) => Math.max(value, count), 0);
      if (total === 0) {
        return h("div", { className: "duEmptyLine" }, t("chartSparkEmpty"));
      }
      const points = counts.map((count, index) => {
        const x = (index / (BUCKETS - 1)) * 240;
        const y = 52 - (count / Math.max(1, peak)) * 42 - 4;
        return { x, y };
      });
      const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
      const area = `${line} L240,52 L0,52 Z`;
      return h("div", { className: "duChartBody" },
        h("svg", {
          className: "duSpark",
          viewBox: "0 0 240 56",
          preserveAspectRatio: "none",
          "aria-hidden": "true",
          focusable: "false",
        },
          h("line", { className: "duSparkBase", x1: 0, y1: 52, x2: 240, y2: 52 }),
          h("path", { className: "duSparkArea", d: area }),
          h("path", { className: "duSparkLine", d: line }),
        ),
        h("div", { className: "duChartSummary" }, fmt.fill(t("chartSparkSummary"), { n: fmt.count(total), peak: fmt.count(peak) })),
      );
    }

    function Histogram({ t, fmt, buckets }) {
      const rows = buckets.length > 0
        ? buckets
        : Array.from({ length: 8 }, (_, index) => ({ label: `${index}`, count: 0 }));
      const total = rows.reduce((sum, row) => sum + row.count, 0);
      if (total === 0) return h("div", { className: "duEmptyLine" }, t("chartDelayEmpty"));
      const peak = rows.reduce((value, row) => Math.max(value, row.count), 0);
      const shortLabel = (label) => String(label).replace(/\s*s\+$/, "+").replace(/\s*s$/, "");
      return h("div", { className: "duHist", role: "group", "aria-label": t("chartDelayTitle") },
        rows.map((row) => h("div", { key: row.label, className: "duHistCol", title: row.label },
          h("span", { className: "duHistCount" }, row.count > 0 ? fmt.count(row.count) : ""),
          h("div", { className: "duHistTrack", "aria-hidden": "true" },
            h("div", {
              className: "duHistFill",
              style: { height: `${row.count === 0 || peak === 0 ? 0 : Math.max(3, (row.count / peak) * 100)}%` },
            }),
          ),
          h("span", { className: "duHistLabel" }, shortLabel(row.label)),
        )),
      );
    }

    function DeclineReasonBars({ t, fmt, stats }) {
      const rows = declinesByReasonOf(stats).map((row) => ({
        key: String(row.reason),
        label: reasonText(t, row.reason),
        count: Number(row.count) || 0,
        display: fmt.count(row.count),
      })).sort((a, b) => b.count - a.count);
      return h(Bars, {
        rows,
        emptyText: t("chartDeclinesEmpty"),
        labelledBy: undefined,
      });
    }

    function RecentMiniTable({ t, fmt, rows, now }) {
      if (rows.length === 0) return h("div", { className: "duEmptyLine" }, t("recentEmpty"));
      return h("div", { className: "duTableWrap" },
        h("table", { className: "duTable" },
          h("thead", null,
            h("tr", null, [
              h("th", { key: "w", scope: "col" }, t("colWhen")),
              h("th", { key: "c", scope: "col" }, t("colCode")),
              h("th", { key: "p", scope: "col" }, t("colProvider")),
              h("th", { key: "d", scope: "col" }, t("colDelay")),
              h("th", { key: "s", scope: "col" }, t("colSession")),
              h("th", { key: "o", scope: "col" }, t("colOutcome")),
            ]),
          ),
          h("tbody", null, rows.map((row, index) => h("tr", { key: `${row.at ?? "row"}-${index}` },
            h("td", { "data-muted": "true", title: fmt.clock(row.at) }, fmt.relative(row.at, now)),
            h("td", { "data-mono": "true" }, String(row.code ?? "—")),
            h("td", { "data-mono": "true" }, String(row.provider ?? "—")),
            h("td", null, fmt.duration(row.delayMs)),
            h("td", {
              "data-mono": "true",
              title: typeof row.sessionId === "string" ? row.sessionId : undefined,
            }, shortenId(row.sessionId)),
            h("td", { "data-muted": "true" }, outcomeText(t, row.outcome)),
          ))),
        ),
      );
    }

    function Ladder({ t, fmt, data, config, currentAttempt, now }) {
      const ladder = ladderOf(data);
      const excluded = Array.isArray(config.excludeCodes) ? config.excludeCodes : [];
      const cap = config.maxAttempts === null || config.maxAttempts === undefined ? null : Number(config.maxAttempts);
      const rows = cap !== null && Number.isFinite(cap)
        ? ladder.local.filter((rung) => Number(rung.attempt) <= cap)
        : ladder.local;
      const capLabel = cap === null ? t("unlimited") : fmt.fill(t("ladderCap"), { n: cap });
      let clampedMarked = false;

      return h("div", null,
        h("h3", { className: "duSubHead" }, `${t("ladderLocal")} · ${capLabel}`),
        h("p", { className: "duDetailsHint" }, t("ladderCurrentHint")),
        rows.length === 0
          ? h("div", { className: "duEmptyLine" }, t("ladderLocalEmpty"))
          : h("div", { className: "duLadder" }, rows.map((rung, index) => {
              const attempt = Number(rung.attempt ?? index + 1);
              const current = Number(currentAttempt) > 0 && attempt === Number(currentAttempt);
              const clamped = rung.clamped === true && !clampedMarked;
              if (rung.clamped === true) clampedMarked = true;
              return h("div", {
                key: `${attempt}-${index}`,
                className: "duRung",
                "data-layer": "plugin",
                "data-current": current ? "true" : undefined,
                "aria-current": current ? "step" : undefined,
              },
                h("span", { className: "duRungIndex" }, String(attempt)),
                h("span", { className: "duRungName" }, fmt.fill(t("ladderAttempt"), { n: attempt })),
                h("span", { className: "duRungNote" },
                  fmt.duration(rung.delayMs),
                  clamped ? h(Tag, { key: "cap", tone: "warn" }, t("ladderClamped")) : null,
                ),
              );
            })),
        h("h3", { className: "duSubHead duMt12" }, t("ladderProviders")),
        ladder.providers.length === 0
          ? h("div", { className: "duEmptyLine" }, t("ladderProvidersEmpty"))
          : h("div", { className: "duTableWrap" },
              h("table", { className: "duTable" },
                h("thead", null,
                  h("tr", null, [
                    h("th", { key: "p", scope: "col" }, t("colProvider")),
                    h("th", { key: "m", scope: "col" }, t("colMode")),
                    h("th", { key: "r", scope: "col" }, t("colMaxRetries")),
                    h("th", { key: "i", scope: "col" }, t("initialDelay")),
                    h("th", { key: "d", scope: "col" }, t("maxDelay")),
                    h("th", { key: "c", scope: "col" }, t("colCodes")),
                    h("th", { key: "s", scope: "col" }, t("colSeen")),
                  ]),
                ),
                h("tbody", null, ladder.providers.map((policy, index) => {
                  const codes = Array.isArray(policy.retryableCodes) ? policy.retryableCodes : [];
                  return h("tr", { key: `${policy.provider ?? "provider"}-${index}` },
                    h("td", { "data-mono": "true" }, String(policy.provider ?? "—")),
                    h("td", { "data-mono": "true" }, String(policy.mode ?? "—")),
                    h("td", null, policy.maxRetries === null || policy.maxRetries === undefined
                      ? t("unlimited")
                      : String(policy.maxRetries)),
                    h("td", null, fmt.duration(policy.initialDelayMs)),
                    h("td", null, fmt.duration(policy.maxDelayMs)),
                    h("td", { "data-mono": "true", title: codes.join(", ") }, String(codes.length)),
                    h("td", { "data-muted": "true", title: fmt.clock(policy.seenAt) },
                      fmt.relative(policy.seenAt, now),
                    ),
                  );
                })),
              ),
            ),
        excluded.length === 0
          ? null
          : h("div", { key: "terminal", className: "duFieldHint duMt10 duInline" },
              h(Tag, { key: "tag", tone: "error" }, t("ladderTerminal")),
              t("ladderTerminalHint"),
              " ",
              fmt.fill(t("ladderTerminalCodes"), { codes: excluded.join(", ") }),
            ),
      );
    }

    function OverviewTab(props) {
      const {
        t, fmt, data, stats, waits, sessions, now, paused, pending, controlAllowed,
        onRetryNow, config, onNavigatePolicy, onNavigateActivity, onNavigateSessions, onOpenSession,
      } = props;
      const recent = Array.isArray(stats.recent) ? stats.recent : [];
      const currentAttempt = waits.length > 0
        ? waits.reduce((max, wait) => Math.max(max, Number(wait?.attempt) || 0), 0)
        : stats.lastAttempt;
      const skipped = Number(stats.skipped) || 0;
      const cancelled = Number(stats.cancelled) || 0;
      const recentRows = recent.slice(0, 5);
      const sessionRows = sessions.slice(0, 5);
      const sparkNow = Math.max(now, Date.now());

      const kpis = [
        { key: "recovered", label: t("kpiRecovered"), value: fmt.count(stats.recovered ?? 0) },
        { key: "performed", label: t("kpiPerformed"), value: fmt.count(stats.performed ?? stats.totalRetries ?? 0) },
        { key: "waiting", label: t("kpiWaiting"), value: fmt.count(waits.length) },
        { key: "declined", label: t("kpiDeclined"), value: fmt.count(stats.declined ?? 0) },
      ];

      return h("div", { className: "duStack" },
        h(PolicySummary, { key: "policy", t, fmt, config, onManage: onNavigatePolicy }),

        h(Section, {
          key: "now",
          title: t("nowTitle"),
          hint: paused ? t("pausedHint") : (waits.length > 0 ? t("nowHint") : undefined),
        },
          h(WaitList, { t, fmt, waits, paused, pending, controlAllowed: controlAllowed && pending === null, onRetryNow }),
        ),

        h("div", { key: "kpis", className: "duKpis" }, kpis.map((kpi) => h(Kpi, {
          key: kpi.key,
          label: kpi.label,
          value: kpi.value,
          meta: kpi.key === "performed" && (skipped > 0 || cancelled > 0)
            ? fmt.fill(t("kpiSecondary"), { skipped: fmt.count(skipped), cancelled: fmt.count(cancelled) })
            : undefined,
        }))),

        h("div", { key: "charts", className: "duCharts" },
          h(Section, { key: "spark", title: t("chartSparkTitle"), hint: t("chartSparkHint"), level: 3 },
            h(Sparkline, { t, fmt, recent, now: sparkNow }),
          ),
          h(Section, { key: "delay", title: t("chartDelayTitle"), hint: t("chartDelayHint"), level: 3 },
            h(Histogram, { t, fmt, buckets: delayBucketsOf(stats) }),
          ),
          h(Section, { key: "declines", title: t("chartDeclinesTitle"), hint: t("chartDeclinesHint"), level: 3 },
            h(DeclineReasonBars, { t, fmt, stats }),
          ),
        ),

        h(Section, {
          key: "recent",
          title: t("recentTitle"),
          hint: t("recentHint"),
          actions: h("button", { type: "button", className: "duBtn", "data-size": "tiny", onClick: onNavigateActivity }, t("recentAll")),
        }, h(RecentMiniTable, { t, fmt, rows: recentRows, now })),

        h(Section, {
          key: "sessions",
          title: t("sessionsRecentTitle"),
          hint: t("sessionsRecentHint"),
          actions: sessionRows.length === 0
            ? undefined
            : h("button", { type: "button", className: "duBtn", "data-size": "tiny", onClick: onNavigateSessions }, t("sessionsOpen")),
        },
          sessionRows.length === 0
            ? h("div", { className: "duEmptyLine" }, t("sessionsRecentEmpty"))
            : h("ul", { className: "duSessionList" }, sessionRows.map((session) => h("li", { key: session.id },
                h("button", {
                  type: "button",
                  className: "duSessionItem",
                  onClick: () => onOpenSession(session.id),
                },
                  h("span", { className: "duSessionItemTop" },
                    h("span", { className: session.activeWaits > 0 ? "duActiveDot" : "duIdleDot", "aria-hidden": "true" }),
                    h("span", { className: "duSessionItemId" }, shortenId(session.id)),
                    h("span", { className: "duTag" }, fmt.count(session.activeWaits ?? 0)),
                  ),
                  h("span", { className: "duSessionItemMeta" },
                    `${fmt.count(session.scheduled ?? 0)} ↻ · ${fmt.count(session.recovered ?? 0)} ✓ · ${fmt.count(session.declined ?? 0)} ×`,
                    " · ",
                    session.lastCode === null || session.lastCode === undefined ? t("notAvailable") : String(session.lastCode),
                    " · ",
                    fmt.relative(session.lastAt, now),
                  ),
                ),
              ))),
        ),

        h("details", { key: "reference", className: "duDetails" },
          h("summary", null, t("referenceTitle")),
          h("div", { className: "duDetailsBody" },
            h("p", { className: "duDetailsHint" }, t("referenceHint")),
            h(Ladder, { t, fmt, data, config, currentAttempt, now }),
          ),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Sessions
    // ---------------------------------------------------------------------
    function matchesSessionSearch(session, query) {
      if (query.length === 0) return true;
      const value = query.toLowerCase();
      const fields = [session.id, session.lastCode, session.lastProvider];
      return fields.some((field) => typeof field === "string" && field.toLowerCase().includes(value));
    }

    function SessionWaits({ t, fmt, waits, pending, controlAllowed, onRetryNow }) {
      const now = useNow(1000, waits.length > 0);
      if (waits.length === 0) return h("div", { className: "duSessionEmpty" }, t("sessionNoWait"));
      return h("ul", { className: "duWaitList" }, waits.map((wait, index) => h(WaitRow, {
        key: wait.id ?? `wait-${index}`,
        wait,
        now,
        t,
        fmt,
        pending,
        controlAllowed,
        onRetryNow,
        showSession: false,
      })));
    }

    function SessionDetail(props) {
      const { t, fmt, sessionId, feed, control, pending, controlAllowed } = props;
      const state = useStoreSnapshot(feed?.store);
      const data = state?.data ?? null;
      const session = sessionOf(data);
      const activeWaits = Array.isArray(session?.waits) ? session.waits.length : 0;

      React.useEffect(() => {
        if (feed === null || feed === undefined || typeof feed.start !== "function") return undefined;
        feed.start();
        return () => feed.stop();
      }, [feed]);

      if (sessionId === null || sessionId === undefined) {
        return h("div", { className: "duEmptyLine" }, t("sessionDetailEmpty"));
      }
      if (feed === null || feed === undefined) {
        return h("div", { className: "duEmptyLine" }, t("sessionDetailUnavailable"));
      }
      if (session === null) {
        if (state?.status === "error") {
          return h("div", { className: "duEmptyLine", role: "alert" },
            t("sessionError"),
            state.error === null || state.error === undefined ? null : ` ${state.error}`,
          );
        }
        return h("div", { className: "duCard" },
          h("div", { className: "duCardBody" },
            h("div", { className: "duSkeleton", "data-w": "55" }),
            h("div", { className: "duSkeleton", "data-w": "80" }),
            h("div", { className: "duEmptyLine duMt12" }, t("sessionLoading")),
          ),
        );
      }

      const chain = session.chain ?? {};
      const recent = Array.isArray(session.recent) ? session.recent.slice(0, 8) : [];
      const declines = Array.isArray(session.declines) ? session.declines.slice(0, 5) : [];
      const budgets = sessionBudgets(session, t, fmt);

      return h("div", { className: "duSessionDetail" },
        h("div", { className: "duCard" },
          h("div", { className: "duCardBody" },
            h("div", { className: "duDetailHead" },
              h("div", { style: { minWidth: 0 } },
                h("h2", { className: "duPageTitle" }, t("sessionDetail")),
                h("div", { className: "duDetailId", title: session.id }, session.id),
              ),
              h("div", { className: "duDetailMeta" },
                state?.status === "error" ? h(Tag, { tone: "warn" }, t("statusStale")) : null,
                h(UpdatedAgo, { t, fmt, fetchedAt: state?.lastSuccessAt || state?.fetchedAt }),
              ),
            ),
            h("div", { className: "duDetailMeta duMt10" },
              session.activeWaits > 0
                ? h(Tag, { key: "active", tone: "warn" }, fmt.fill(t("sessionActiveCount"), { n: fmt.count(session.activeWaits) }))
                : null,
              h(Tag, { key: "scheduled" }, `${fmt.count(session.scheduled ?? 0)} ↑`),
              h(Tag, { key: "recovered", tone: "ok" }, `${fmt.count(session.recovered ?? 0)} ✓`),
              h(Tag, { key: "declined" }, `${fmt.count(session.declined ?? 0)} ×`),
            ),
          ),
        ),

        h("div", { className: "duCard" },
          h("div", { className: "duCardBody duStack" },
            h("h3", { className: "duSessionBlockTitle" }, t("sessionBudget")),
            budgets.map((row) => h(BudgetMeter, {
              key: row.label,
              t,
              label: row.label,
              value: row.value,
              percent: row.percent,
              unlimited: row.unlimited,
            })),
            h("h3", { className: "duSessionBlockTitle duMt12" }, t("sessionChain")),
            h("div", { className: "duSessionMeta" },
              fmt.fill(t("sessionChainValue"), {
                attempt: fmt.count(chain.attempt ?? 0),
                turn: chain.turn === null || chain.turn === undefined ? "—" : fmt.count(chain.turn),
                step: chain.step === null || chain.step === undefined ? "—" : fmt.count(chain.step),
              }),
              " · ",
              fmt.fill(t("sessionChainTurnAttempts"), { n: fmt.count(chain.turnAttempts ?? 0) }),
            ),
          ),
        ),

        h("div", { className: "duCard" },
          h("div", { className: "duCardBody duStack" },
            h("h3", { className: "duSessionBlockTitle" }, t("waitsTitle")),
            h(SessionWaits, {
              t, fmt, waits: Array.isArray(session.waits) ? session.waits : [],
              pending, controlAllowed: controlAllowed && state?.status !== "error" && pending === null,
              onRetryNow: (wait) => { if (typeof wait?.id === "string") control("retry-now", wait.id); },
            }),
          ),
        ),

        h("div", { className: "duCard" },
          h("div", { className: "duCardBody duStack" },
            h("h3", { className: "duSessionBlockTitle" }, t("sessionRecent")),
            recent.length === 0
              ? h("div", { className: "duSessionEmpty" }, t("sessionNoActivity"))
              : recent.map((row, index) => h("div", {
                  key: `${row.at}-${index}`,
                  className: "duSessionRow",
                  "data-outcome": row.outcome,
                },
                  h("span", { className: "duSessionMeta" }, `#${row.attempt}`),
                  h("span", { className: "duSessionRowCode" }, `${row.code} · ${row.provider}`),
                  h("span", { className: "duSessionMeta" }, `${fmt.duration(row.delayMs)} · ${outcomeText(t, row.outcome)}`),
                )),
          ),
        ),

        declines.length === 0 ? null : h("div", { className: "duCard" },
          h("div", { className: "duCardBody duStack" },
            h("h3", { className: "duSessionBlockTitle" }, t("sessionDeclines")),
            declines.map((row, index) => h("div", {
              key: `${row.at}-${index}`,
              className: "duSessionRow",
              "data-kind": "declined",
            },
              h("span", { className: "duSessionMeta" }, "—"),
              h("span", { className: "duSessionRowCode" }, String(row.code ?? "—")),
              h("span", { className: "duSessionMeta" }, reasonText(t, row.reason)),
            )),
          ),
        ),
      );
    }

    function SessionsTab(props) {
      const {
        t, fmt, sessions, stats, now, selectedId, onSelect, sessionFeedFor,
        control, pending, controlAllowed,
      } = props;
      const uid = React.useId();
      const [query, setQuery] = React.useState("");
      const ordered = [...sessions].sort((a, b) => {
        const active = (Number(b?.activeWaits) > 0 ? 1 : 0) - (Number(a?.activeWaits) > 0 ? 1 : 0);
        if (active !== 0) return active;
        return (Date.parse(String(b?.lastAt ?? "")) || 0) - (Date.parse(String(a?.lastAt ?? "")) || 0);
      });
      const filtered = ordered.filter((session) => matchesSessionSearch(session, query));
      const effectiveId = selectedId !== null && sessions.some((session) => session.id === selectedId)
        ? selectedId
        : (filtered[0]?.id ?? null);
      const feed = React.useMemo(() => {
        if (typeof sessionFeedFor !== "function" || effectiveId === null) return null;
        return sessionFeedFor(effectiveId);
      }, [effectiveId, sessionFeedFor]);
      const searchId = `${uid}-session-search`;

      return h("div", { className: "duStack" },
        h("div", { className: "duSessionsGrid" },
          h("div", { className: "duSessionListPanel" },
            h("div", { className: "duSearchRow" },
              h("label", { htmlFor: searchId, className: "duSrOnly" }, t("sessionsSearch")),
              h("input", {
                id: searchId,
                className: "duInput",
                type: "search",
                value: query,
                placeholder: t("sessionsSearchPlaceholder"),
                "aria-label": t("sessionsSearch"),
                onChange: (event) => setQuery(event.target.value),
              }),
              h("span", { className: "duUnit" }, fmt.fill(t("sessionsCount"), { n: fmt.count(filtered.length) })),
            ),
            sessions.length === 0
              ? h("div", { className: "duEmptyLine" },
                  h("strong", null, t("sessionsEmptyTitle")),
                  h("div", { className: "duMt10" }, t("sessionsEmptyHint")),
                )
              : filtered.length === 0
                ? h("div", { className: "duEmptyLine" }, t("sessionsNoMatch"))
                : h("ul", { className: "duSessionList" }, filtered.map((session) => h("li", { key: session.id },
                    h("button", {
                      type: "button",
                      className: "duSessionItem",
                      "aria-pressed": session.id === effectiveId,
                      onClick: () => onSelect(session.id),
                    },
                      h("span", { className: "duSessionItemTop" },
                        h("span", { className: session.activeWaits > 0 ? "duActiveDot" : "duIdleDot", "aria-hidden": "true" }),
                        h("span", { className: "duSessionItemId" }, shortenId(session.id)),
                        session.activeWaits > 0
                          ? h(Tag, { tone: "warn" }, fmt.fill(t("sessionActiveCount"), { n: fmt.count(session.activeWaits) }))
                          : null,
                      ),
                      h("span", { className: "duSessionItemMeta" },
                        h("span", null, `↻ ${fmt.count(session.scheduled ?? 0)}`),
                        h("span", null, `✓ ${fmt.count(session.recovered ?? 0)}`),
                        h("span", null, `× ${fmt.count(session.declined ?? 0)}`),
                        h("span", null, session.lastCode === null || session.lastCode === undefined ? "—" : String(session.lastCode)),
                        h("span", null, session.lastProvider === null || session.lastProvider === undefined ? "—" : String(session.lastProvider)),
                        h("span", null, fmt.relative(session.lastAt, now)),
                      ),
                    ),
                  ))),
          ),
          h("div", null,
            typeof sessionFeedFor !== "function"
              ? h("div", { className: "duEmptyLine" }, t("sessionDetailUnavailable"))
              : h(SessionDetail, {
                  t, fmt,
                  sessionId: effectiveId,
                  feed,
                  control,
                  pending,
                  controlAllowed,
                }),
          ),
        ),
        h("div", { className: "duUnit" },
          fmt.fill(t("sessionSummary"), {
            scheduled: fmt.count(stats.scheduled ?? 0),
            recovered: fmt.count(stats.recovered ?? 0),
            declined: fmt.count(stats.declined ?? 0),
          }),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Modal (focus trap, Esc, focus return) — self-drawn; no react-dom portal
    // ---------------------------------------------------------------------
    function Modal({ open, title, description, onClose, children, footer, closeLabel }) {
      const uid = React.useId();
      const titleId = `${uid}-title`;
      const descId = `${uid}-desc`;
      const dialogRef = React.useRef(null);
      const closeRef = React.useRef(onClose);
      closeRef.current = onClose;

      React.useEffect(() => {
        if (!open || typeof document === "undefined") return undefined;
        const previous = document.activeElement;
        const node = dialogRef.current;
        const focusables = () => {
          if (node === null || typeof node.querySelectorAll !== "function") return [];
          return Array.from(node.querySelectorAll(
            "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])",
          ));
        };
        const firstField = node === null || typeof node.querySelector !== "function"
          ? null
          : node.querySelector("input:not([disabled]), textarea:not([disabled]), select:not([disabled])");
        const first = firstField ?? focusables()[0];
        if (first !== null && first !== undefined && typeof first.focus === "function") first.focus();
        else if (node !== null && typeof node.focus === "function") node.focus();

        const onKey = (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeRef.current();
            return;
          }
          if (event.key !== "Tab") return;
          const list = focusables();
          if (list.length === 0) return;
          const firstEl = list[0];
          const lastEl = list[list.length - 1];
          if (event.shiftKey && document.activeElement === firstEl) {
            event.preventDefault();
            lastEl.focus();
          } else if (!event.shiftKey && document.activeElement === lastEl) {
            event.preventDefault();
            firstEl.focus();
          }
        };
        document.addEventListener("keydown", onKey, true);
        return () => {
          document.removeEventListener("keydown", onKey, true);
          if (previous !== null && previous !== undefined && typeof previous.focus === "function") previous.focus();
        };
      }, [open]);

      if (!open) return null;

      return h("div", {
        className: "duModalBackdrop",
        onMouseDown: (event) => {
          if (event.button === 0 && event.target === event.currentTarget) closeRef.current();
        },
      },
        h("div", {
          className: "duModal",
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": titleId,
          "aria-describedby": description === undefined ? undefined : descId,
          tabIndex: -1,
          ref: dialogRef,
        },
          h("div", { className: "duModalHead" },
            h("h2", { id: titleId, className: "duModalTitle" }, title),
            h("button", {
              type: "button",
              className: "duBtn",
              "data-variant": "quiet",
              "data-size": "tiny",
              "aria-label": closeLabel,
              title: closeLabel,
              onClick: () => closeRef.current(),
            }, "×"),
          ),
          description === undefined ? null : h("div", { id: descId, className: "duModalBody" }, description),
          children,
          footer === undefined ? null : h("div", { className: "duModalFooter" }, footer),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Policy
    // ---------------------------------------------------------------------
    const POLICY_TYPES = {
      autoRetry: "boolean",
      retryWithoutProviderPolicy: "boolean",
      classifyTransientFailures: "boolean",
      retryAllCodes: "boolean",
      recordSessionEvents: "boolean",
      log: "boolean",
      maxAttempts: "count",
      maxRetriesPerTurn: "count",
      maxRetryTimePerTurnMs: "delay",
      initialDelayMs: "delay",
      maxDelayMs: "delay",
      jitterRatio: "ratio",
      retryCodes: "codes",
      excludeCodes: "codes",
      markerFile: "path",
    };

    function policyJsonText(config) {
      const body = configBody(config);
      return `${JSON.stringify(body, null, 2)}\n`;
    }

    /**
     * Validate a pasted policy object before it can touch the draft.
     * Known keys only; range checks mirror the host's own config validation.
     * @returns `{ ok: true, patch }` or `{ ok: false, errors }`.
     */
    function validatePolicyJson(text, t, fmt) {
      const raw = String(text ?? "").trim();
      if (raw.length === 0) return { ok: false, errors: [t("importEmpty")] };
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        return { ok: false, errors: [fmt.fill(t("importInvalidJson"), { message: messageOf(error) })] };
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, errors: [t("importNoFields")] };
      }
      const errors = [];
      const patch = {};
      const typeLabel = {
        boolean: t("typeBoolean"),
        count: t("typeInteger"),
        delay: t("typeInteger"),
        ratio: t("typeNumber"),
        codes: t("typeList"),
        path: t("typeString"),
      };

      for (const [key, value] of Object.entries(parsed)) {
        if (key === "$schema") continue;
        if (!Object.hasOwn(POLICY_TYPES, key)) {
          errors.push(fmt.fill(t("importUnknownKey"), { key }));
          continue;
        }
        const type = POLICY_TYPES[key];
        if (type === "boolean") {
          if (typeof value !== "boolean") {
            errors.push(fmt.fill(t("importBadType"), { key, type: typeLabel[type] }));
          } else {
            patch[key] = value;
          }
          continue;
        }
        if (type === "ratio") {
          const number = Number(value);
          if (!Number.isFinite(number) || number < LIMITS.jitter.min || number > LIMITS.jitter.max) {
            errors.push(fmt.fill(t("importOutOfRange"), { key, min: LIMITS.jitter.min, max: LIMITS.jitter.max }));
          } else {
            patch[key] = number;
          }
          continue;
        }
        if (type === "count" || type === "delay") {
          if (value === null) {
            patch[key] = null;
            continue;
          }
          const number = Number(value);
          const range = type === "count" ? LIMITS.count : LIMITS.delayMs;
          if (!Number.isFinite(number) || !Number.isInteger(number) || number < range.min || number > range.max) {
            errors.push(fmt.fill(t("importOutOfRange"), { key, min: range.min, max: range.max }));
          } else {
            patch[key] = number;
          }
          continue;
        }
        if (type === "codes") {
          if (!Array.isArray(value) || value.some((code) => typeof code !== "string"
            || code.trim().length === 0 || code.trim().length > LIMITS.codeMax)) {
            errors.push(fmt.fill(t("importCodeInvalid"), { key }));
          } else {
            patch[key] = uniqueStrings(value.map((code) => code.trim().toUpperCase()));
          }
          continue;
        }
        if (type === "path") {
          if (value === null || value === "") {
            patch[key] = null;
          } else if (typeof value !== "string" || value.length > 4096) {
            errors.push(fmt.fill(t("importBadType"), { key, type: typeLabel[type] }));
          } else if (!isAbsolutePath(value)) {
            errors.push(t("markerFileRelative"));
          } else {
            patch[key] = value;
          }
        }
      }

      if (Object.hasOwn(patch, "initialDelayMs") && Object.hasOwn(patch, "maxDelayMs")
        && patch.maxDelayMs < patch.initialDelayMs) {
        errors.push(t("delayOrderError"));
      }
      if (errors.length > 0) return { ok: false, errors };
      if (Object.keys(patch).length === 0) return { ok: false, errors: [t("importNoFields")] };
      return { ok: true, patch };
    }

    function presetDiffText(config, preset, t, fmt) {
      const body = configBody(config);
      const parts = [];
      const changed = (key) => JSON.stringify(body[key]) !== JSON.stringify(preset.config[key]);
      const count = ["maxAttempts", "maxRetriesPerTurn", "maxRetryTimePerTurnMs", "initialDelayMs", "maxDelayMs", "jitterRatio"]
        .filter(changed).length;
      return count === 0 ? t("presetDiffNone") : fmt.fill(t("presetDiff"), { n: fmt.count(count) });
    }

    function PolicyTab(props) {
      const {
        t, fmt, config, dirty, writable, pending, markerInvalid, stale,
        knownCodes, recommendedExclude, alwaysTerminal,
        onPatch, onDiscard, onSave, onAnnounce, saveFocus,
        outcome, onDismissOutcome, display, onDisplayChange,
      } = props;
      const uid = React.useId();
      const disabled = !writable || pending !== null || stale;
      const retryCodes = Array.isArray(config.retryCodes) ? config.retryCodes : [];
      const excludeCodes = Array.isArray(config.excludeCodes) ? config.excludeCodes : [];
      const retryingEveryCode = config.retryAllCodes === true;
      const retryOptions = uniqueStrings([...knownCodes, ...DEFAULT_RETRY_CODES]).sort();
      const excludeOptions = uniqueStrings([...knownCodes, ...alwaysTerminal]).sort();
      const retryInputId = `${uid}-retry-input`;
      const excludeInputId = `${uid}-exclude-input`;
      const markerId = `${uid}-marker-file`;
      const dirtyFields = dirtyKeyCount(config, props.base);
      const delayOrderInvalid = Number(config.maxDelayMs) < Number(config.initialDelayMs);
      const statusRef = React.useRef(null);
      const [importOpen, setImportOpen] = React.useState(false);
      const [importText, setImportText] = React.useState("");
      const [importErrors, setImportErrors] = React.useState([]);
      const [notice, setNotice] = React.useState(null);
      const activePreset = PRESETS.find((preset) => presetMatches(config, preset))?.id ?? "custom";

      React.useEffect(() => {
        if (saveFocus > 0 && statusRef.current !== null && typeof statusRef.current.focus === "function") {
          statusRef.current.focus();
        }
      }, [saveFocus]);

      React.useEffect(() => {
        if (notice === null) return undefined;
        const timer = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(timer);
      }, [notice]);

      const announce = (text) => {
        setNotice({ tone: "ok", text });
        if (typeof onAnnounce === "function") onAnnounce(text);
      };

      const openImport = () => {
        setImportText("");
        setImportErrors([]);
        setImportOpen(true);
      };

      const runImport = () => {
        const result = validatePolicyJson(importText, t, fmt);
        if (!result.ok) {
          setImportErrors(result.errors);
          return;
        }
        const merged = configWithDefaults({ ...config, ...result.patch });
        if (Number(merged.maxDelayMs) < Number(merged.initialDelayMs)) {
          setImportErrors([t("delayOrderError")]);
          return;
        }
        onPatch(result.patch);
        setImportErrors([]);
        setImportOpen(false);
        announce(t("importDone"));
      };

      const exportPolicy = () => {
        try {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          downloadText(`unlimited-retry-policy-${stamp}.json`, policyJsonText(config), "application/json");
          setNotice(null);
        } catch {
          setNotice({ tone: "error", text: t("exportFailed") });
        }
      };

      let statusText;
      let statusTone;
      if (!writable) {
        statusText = t("readOnly");
      } else if (stale) {
        statusText = t("policyStale");
        statusTone = "error";
      } else if (delayOrderInvalid) {
        statusText = t("delayOrderError");
        statusTone = "error";
      } else if (markerInvalid) {
        statusText = t("markerFileRelative");
        statusTone = "error";
      } else if (dirty) {
        statusText = fmt.fill(t("saveBarDirty"), { n: fmt.count(dirtyFields) });
        statusTone = "dirty";
      } else {
        statusText = t("saveBarClean");
      }

      const applyDisabled = disabled || markerInvalid || delayOrderInvalid;
      const apply = () => {
        if (applyDisabled) return;
        if (!dirty) {
          if (statusRef.current !== null && typeof statusRef.current.focus === "function") statusRef.current.focus();
          return;
        }
        onSave();
      };

      return h("div", { className: "duPolicy" },
        h("div", { key: "savebar", className: "duSaveBar", role: "group", "aria-label": t("saveBarLabel") },
          h("div", {
            ref: statusRef,
            tabIndex: -1,
            className: "duSaveState",
            "data-tone": statusTone,
          }, statusText),
          h("button", {
            type: "button",
            className: "duBtn",
            "data-variant": "quiet",
            disabled: disabled || !dirty,
            onClick: onDiscard,
          }, t("discard")),
          h("button", {
            type: "button",
            className: "duBtn",
            "data-variant": "primary",
            "aria-disabled": applyDisabled || !dirty ? "true" : undefined,
            disabled: applyDisabled,
            onClick: apply,
          }, pending === "save" ? t("saving") : t("save")),
        ),
        outcome === null || outcome === undefined
          ? null
          : h(Notice, {
              key: "save-outcome",
              tone: outcome.tone,
              detail: outcome.detail,
              onDismiss: onDismissOutcome,
              dismissLabel: t("dismiss"),
            }, outcome.text),

        h(Section, { key: "display", title: t("displayTitle") },
          h("div", { className: "duFields" },
            h(SwitchField, {
              key: "dock",
              id: `${uid}-show-dock`,
              label: t("displayDock"),
              checked: display?.dock !== false,
              onChange: (next) => onDisplayChange("dock", next),
            }),
            h(SwitchField, {
              key: "panel",
              id: `${uid}-show-panel`,
              label: t("displayPanel"),
              checked: display?.panel !== false,
              onChange: (next) => onDisplayChange("panel", next),
            }),
          ),
        ),

        h(Section, { key: "presets", title: t("presetsTitle"), hint: t("presetsHint") },
          h("div", { className: "duPresets" }, PRESETS.map((preset) => h("button", {
            key: preset.id,
            type: "button",
            className: "duPreset",
            "aria-pressed": activePreset === preset.id,
            disabled,
            onClick: () => onPatch(preset.config),
          },
            h("span", { className: "duPresetName" }, t(preset.labelKey)),
            h("span", { className: "duPresetHint" }, t(preset.hintKey)),
            h("span", { className: "duPresetDiff" }, presetDiffText(config, preset, t, fmt)),
          ))),
          activePreset === "custom" ? h("div", { className: "duFieldHint duMt10" }, t("presetCustom")) : null,
          h("div", { className: "duPolicyStrip duMt12" },
            h("span", { className: "duPolicyStripLabel" }, t(dirty ? "draftPolicy" : "policySummaryTitle")),
            h("span", { className: "duPolicyStripText" },
              [
                config.maxRetriesPerTurn === null || config.maxRetriesPerTurn === undefined
                  ? t("policyPerTurnUnlimited")
                  : fmt.fill(t("policyPerTurn"), { n: fmt.count(config.maxRetriesPerTurn) }),
                config.maxRetryTimePerTurnMs === null || config.maxRetryTimePerTurnMs === undefined
                  ? t("policyPerTurnWaitUnlimited")
                  : fmt.fill(t("policyPerTurnWait"), { time: fmt.duration(config.maxRetryTimePerTurnMs) }),
                config.maxAttempts === null || config.maxAttempts === undefined
                  ? t("policyPerStepUnlimited")
                  : fmt.fill(t("policyPerStep"), { n: fmt.count(config.maxAttempts) }),
              ].join(" · "),
            ),
          ),
        ),

        h(Section, { key: "basics", title: t("sectionBasics") },
          h("div", { className: "duFields" },
            h(SwitchField, {
              key: "enabled",
              id: `${uid}-enabled`,
              label: t("enabled"),
              hint: t("enabledHint"),
              checked: config.autoRetry === true,
              disabled,
              onChange: (next) => onPatch({ autoRetry: next }),
            }),
            h(Field, {
              key: "attempts",
              id: `${uid}-max-attempts`,
              label: t("maxAttempts"),
              hint: t("maxAttemptsHint"),
            },
              h(NumberField, {
                id: `${uid}-max-attempts`,
                value: config.maxAttempts,
                min: 1,
                step: 1,
                nullable: true,
                placeholder: t("unlimited"),
                disabled,
                describedById: `${uid}-max-attempts-hint`,
                onCommit: (next) => onPatch({ maxAttempts: next }),
              }),
              h("span", { className: "duUnit" }, t("unitTimes")),
            ),
            h(Field, {
              key: "initial",
              id: `${uid}-initial-delay`,
              label: t("initialDelay"),
            },
              h(SecondsField, {
                id: `${uid}-initial-delay`,
                valueMs: config.initialDelayMs,
                minMs: LIMITS.delayMs.min,
                maxMs: LIMITS.delayMs.max,
                nullable: false,
                disabled,
                t,
                fmt,
                onCommit: (next) => onPatch({ initialDelayMs: next }),
              }),
            ),
            h(Field, {
              key: "ceiling",
              id: `${uid}-max-delay`,
              label: t("maxDelay"),
              hint: delayOrderInvalid ? t("delayOrderError") : undefined,
              hintTone: delayOrderInvalid ? "error" : undefined,
            },
              h(SecondsField, {
                id: `${uid}-max-delay`,
                valueMs: config.maxDelayMs,
                minMs: LIMITS.delayMs.min,
                maxMs: LIMITS.delayMs.max,
                nullable: false,
                disabled,
                t,
                fmt,
                describedById: delayOrderInvalid ? `${uid}-max-delay-hint` : undefined,
                onCommit: (next) => onPatch({ maxDelayMs: next }),
              }),
            ),
            h(Field, {
              key: "jitter",
              id: `${uid}-jitter`,
              label: t("jitter"),
              hint: t("jitterHint"),
            },
              h(NumberField, {
                id: `${uid}-jitter`,
                value: Math.round((config.jitterRatio ?? 0) * 100),
                min: 0,
                max: 100,
                step: 1,
                disabled,
                describedById: `${uid}-jitter-hint`,
                onCommit: (next) => onPatch({ jitterRatio: (next ?? 0) / 100 }),
              }),
              h("span", { className: "duUnit" }, "%"),
            ),
          ),
        ),

        h(Section, { key: "scope", title: t("sectionScope") },
          h("div", { className: "duFields" },
            h(SwitchField, {
              key: "all",
              id: `${uid}-retry-all`,
              label: t("retryAll"),
              hint: t("retryAllHint"),
              checked: retryingEveryCode,
              disabled,
              onChange: (next) => onPatch({ retryAllCodes: next }),
            }),
            h(SwitchField, {
              key: "classify",
              id: `${uid}-classify`,
              label: t("classify"),
              hint: t("classifyHint"),
              checked: config.classifyTransientFailures !== false,
              disabled: disabled || config.autoRetry !== true,
              onChange: (next) => onPatch({ classifyTransientFailures: next }),
            }),
            h(FieldBlock, {
              key: "retry-codes",
              label: t("retryCodes"),
              hint: t("retryCodesHint"),
            },
              retryingEveryCode
                ? h("div", { className: "duEmptyLine" }, t("retryAllNote"))
                : [
                    h(CodeChips, {
                      key: "chips",
                      codes: retryCodes,
                      disabled,
                      removeLabel: (code) => fmt.fill(t("excludeRemove"), { code }),
                      onRemove: (code) => onPatch({ retryCodes: retryCodes.filter((entry) => entry !== code) }),
                      emptyText: t("retryNone"),
                    }),
                    h(CodeInput, {
                      key: "input",
                      id: retryInputId,
                      listId: `${uid}-retry-options`,
                      options: retryOptions,
                      disabled,
                      placeholder: t("retryCodesPlaceholder"),
                      addLabel: t("excludeAddAction"),
                      ariaLabel: t("retryCodes"),
                      existing: retryCodes,
                      t,
                      fmt,
                      onAdd: (code) => onPatch({ retryCodes: [...retryCodes, code] }),
                    }),
                  ],
            ),
            h(FieldBlock, {
              key: "exclude-codes",
              label: t("excludeTitle"),
              hint: t("excludeHint"),
            },
              h("div", { className: "duEmptyLine" },
                alwaysTerminal.length === 0
                  ? t("alwaysTerminalEmpty")
                  : fmt.fill(t("alwaysTerminal"), { codes: alwaysTerminal.join(", ") }),
              ),
              h(CodeChips, {
                key: "chips",
                codes: excludeCodes,
                disabled,
                removeLabel: (code) => fmt.fill(t("excludeRemove"), { code }),
                onRemove: (code) => onPatch({ excludeCodes: excludeCodes.filter((entry) => entry !== code) }),
                emptyText: t("excludeEmpty"),
              }),
              h(CodeInput, {
                key: "input",
                id: excludeInputId,
                listId: `${uid}-exclude-options`,
                options: excludeOptions,
                disabled,
                placeholder: t("excludePlaceholder"),
                addLabel: t("excludeAddAction"),
                ariaLabel: t("excludeAdd"),
                existing: excludeCodes,
                t,
                fmt,
                onAdd: (code) => onPatch({ excludeCodes: [...excludeCodes, code] }),
              }),
              h("div", { className: "duInline" },
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-variant": "quiet",
                  disabled: disabled || recommendedExclude.length === 0,
                  onClick: () => onPatch({ excludeCodes: [...recommendedExclude] }),
                }, t("excludePreset")),
                excludeCodes.length === 0
                  ? null
                  : h("button", {
                      type: "button",
                      className: "duBtn",
                      "data-variant": "quiet",
                      disabled,
                      onClick: () => onPatch({ excludeCodes: [] }),
                    }, t("excludeClear")),
              ),
            ),
          ),
        ),

        h(Section, { key: "budgets", title: t("sectionBudgets") },
          h("div", { className: "duFields" },
            h(Field, {
              key: "turncap",
              id: `${uid}-turn-cap`,
              label: t("turnCap"),
              hint: t("turnCapHint"),
            },
              h(NumberField, {
                id: `${uid}-turn-cap`,
                value: config.maxRetriesPerTurn,
                min: 1,
                step: 1,
                nullable: true,
                placeholder: t("unlimited"),
                disabled,
                describedById: `${uid}-turn-cap-hint`,
                onCommit: (next) => onPatch({ maxRetriesPerTurn: next }),
              }),
              h("span", { className: "duUnit" }, t("unitTimes")),
            ),
            h(Field, {
              key: "timecap",
              id: `${uid}-time-cap`,
              label: t("timeCap"),
              hint: t("timeCapHint"),
            },
              h(SecondsField, {
                id: `${uid}-time-cap`,
                valueMs: config.maxRetryTimePerTurnMs,
                minMs: LIMITS.delayMs.min,
                maxMs: LIMITS.delayMs.max,
                nullable: true,
                disabled,
                t,
                fmt,
                describedById: `${uid}-time-cap-hint`,
                onCommit: (next) => onPatch({ maxRetryTimePerTurnMs: next }),
              }),
            ),
          ),
        ),

        h(Section, { key: "advanced", title: t("sectionAdvanced") },
          h("div", { className: "duFields" },
            h(SwitchField, {
              key: "without",
              id: `${uid}-without-policy`,
              label: t("withoutPolicy"),
              hint: t("withoutPolicyHint"),
              checked: config.retryWithoutProviderPolicy === true,
              disabled,
              onChange: (next) => onPatch({ retryWithoutProviderPolicy: next }),
            }),
            h(SwitchField, {
              key: "events",
              id: `${uid}-record-events`,
              label: t("recordEvents"),
              hint: t("recordEventsHint"),
              checked: config.recordSessionEvents === true,
              disabled,
              onChange: (next) => onPatch({ recordSessionEvents: next }),
            }),
            h(SwitchField, {
              key: "log",
              id: `${uid}-log`,
              label: t("log"),
              hint: t("logHint"),
              checked: config.log !== false,
              disabled,
              onChange: (next) => onPatch({ log: next }),
            }),
            h(Field, {
              key: "marker",
              id: markerId,
              label: t("markerFile"),
              hint: markerInvalid ? t("markerFileRelative") : t("markerFileHint"),
              hintTone: markerInvalid ? "error" : undefined,
            },
              h("input", {
                id: markerId,
                className: "duInput duInputWide",
                type: "text",
                autoComplete: "off",
                spellCheck: false,
                disabled,
                value: typeof config.markerFile === "string" ? config.markerFile : "",
                placeholder: t("markerFilePlaceholder"),
                "aria-describedby": `${markerId}-hint`,
                "aria-invalid": markerInvalid ? "true" : undefined,
                "data-invalid": markerInvalid ? "true" : undefined,
                onChange: (event) => {
                  const next = event.target.value;
                  onPatch({ markerFile: next.length === 0 ? null : next });
                },
              }),
            ),
          ),
        ),

        h(Section, { key: "json", title: t("importExportTitle"), hint: t("importExportHint") },
          h("div", { className: "duRowActions" },
            h("button", {
              type: "button",
              className: "duBtn",
              disabled: disabled,
              onClick: exportPolicy,
            }, t("exportPolicy")),
            h("button", {
              type: "button",
              className: "duBtn",
              disabled: disabled,
              onClick: openImport,
            }, t("importPolicy")),
          ),
          notice === null
            ? null
            : h("div", { className: "duNotice duMt10", "data-tone": notice.tone, role: "status" },
                h("div", { className: "duNoticeBody" }, notice.text),
              ),
        ),

        h(Modal, {
          open: importOpen,
          title: t("importTitle"),
          description: t("importHint"),
          onClose: () => setImportOpen(false),
          closeLabel: t("close"),
          footer: [
            h("button", {
              key: "cancel",
              type: "button",
              className: "duBtn",
              "data-variant": "quiet",
              onClick: () => setImportOpen(false),
            }, t("resetNo")),
            h("button", {
              key: "apply",
              type: "button",
              className: "duBtn",
              "data-variant": "primary",
              disabled: disabled || importText.trim().length === 0,
              onClick: runImport,
            }, t("importApply")),
          ],
        },
          h("textarea", {
            id: `${uid}-import`,
            className: "duTextarea",
            value: importText,
            placeholder: t("importPlaceholder"),
            spellCheck: false,
            autoComplete: "off",
            "aria-label": t("importTitle"),
            "aria-invalid": importErrors.length > 0 ? "true" : undefined,
            "aria-describedby": importErrors.length > 0 ? `${uid}-import-errors` : undefined,
            onChange: (event) => {
              setImportText(event.target.value);
              setImportErrors([]);
            },
          }),
          importErrors.length === 0
            ? null
            : h("div", null,
                h("div", { className: "duError" }, t("importErrorTitle")),
                h("ul", { id: `${uid}-import-errors`, className: "duErrorList", role: "alert" },
                  importErrors.map((error, index) => h("li", { key: index }, error)),
                ),
              ),
        ),

        h(Simulator, {
          key: "simulator",
          t, fmt,
          declines: Array.isArray(props.declines) ? props.declines : [],
          allowed: props.simulateAllowed === true,
          offline: stale,
          dirty,
        }),
      );
    }

    // ---------------------------------------------------------------------
    // Simulator (Policy-only; it is a policy tool, not a diagnostics dump)
    // ---------------------------------------------------------------------
    function Simulator({ t, fmt, declines, allowed, dirty, offline }) {
      const uid = React.useId();
      const latest = Array.isArray(declines) && declines.length > 0 ? declines[0] : null;
      const initial = {
        code: typeof latest?.code === "string" ? latest.code : "",
        message: typeof latest?.message === "string" ? latest.message : "",
        provider: typeof latest?.provider === "string" ? latest.provider : "",
        status: "",
        providerRetryAfterMs: "",
      };
      const [form, setForm] = React.useState(initial);
      const [busy, setBusy] = React.useState(false);
      const [result, setResult] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [invalid, setInvalid] = React.useState(false);

      const edit = (key) => (event) => {
        const value = event.target.value;
        setForm((current) => ({ ...current, [key]: value }));
        if (key === "code") setInvalid(false);
      };

      const fillLatest = () => {
        if (latest === null) return;
        setForm({
          code: typeof latest.code === "string" ? latest.code : "",
          message: typeof latest.message === "string" ? latest.message : "",
          provider: typeof latest.provider === "string" ? latest.provider : "",
          status: "",
          providerRetryAfterMs: "",
        });
        setInvalid(false);
      };

      const submit = async () => {
        if (busy || !allowed) return;
        const code = form.code.trim();
        if (code.length === 0) {
          setInvalid(true);
          return;
        }
        const body = { code };
        if (form.message.trim().length > 0) body.message = form.message;
        if (form.provider.trim().length > 0) body.provider = form.provider.trim();
        const status = Number(form.status);
        if (form.status.trim().length > 0 && Number.isFinite(status)) body.status = Math.trunc(status);
        const retryAfter = Number(form.providerRetryAfterMs);
        if (form.providerRetryAfterMs.trim().length > 0 && Number.isFinite(retryAfter)) {
          body.providerRetryAfterMs = Math.trunc(retryAfter);
        }
        setBusy(true);
        setError(null);
        try {
          const payload = await postJson(ENDPOINTS.simulate, body);
          setResult(payload?.decision ?? payload ?? null);
        } catch (cause) {
          setResult(null);
          setError(messageOf(cause));
        } finally {
          setBusy(false);
        }
      };

      const rows = [];
      if (result !== null && typeof result === "object") {
        if (result.action !== undefined) rows.push([t("simAction"), actionText(t, result.action)]);
        if (result.verdict !== undefined) rows.push([t("simVerdict"), verdictText(t, result.verdict)]);
        if (result.reason !== undefined) rows.push([t("simReason"), reasonText(t, result.reason)]);
        if (result.delayMs !== undefined) rows.push([t("simDelay"), fmt.duration(result.delayMs)]);
        if (result.attempt !== undefined) rows.push([t("simAttempt"), String(result.attempt)]);
        if (result.evidence !== undefined) rows.push([t("simEvidence"), evidenceText(t, result.evidence)]);
        if (result.matched !== undefined) rows.push([t("simMatched"), String(result.matched)]);
        if (result.status !== undefined) rows.push([t("simStatus"), String(result.status)]);
        if (result.code !== undefined) rows.push([t("simCode"), String(result.code)]);
      }

      return h(Section, { title: t("simTitle"), hint: t("simHint"), level: 2 },
        allowed
          ? h("div", { className: "duStack" },
              dirty ? h("div", { className: "duNotice", "data-tone": "muted" },
                h("div", { className: "duNoticeBody" }, t("simDirtyHint")),
              ) : null,
              h("div", { className: "duSimGrid" },
                h("div", { className: "duSimField" },
                  h("label", { htmlFor: `${uid}-code`, className: "duFilterLabel" }, t("simCode")),
                  h("input", {
                    id: `${uid}-code`,
                    className: "duInput",
                    type: "text",
                    autoComplete: "off",
                    spellCheck: false,
                    value: form.code,
                    placeholder: t("simCodePlaceholder"),
                    list: `${uid}-code-options`,
                    "aria-invalid": invalid ? "true" : undefined,
                    "data-invalid": invalid ? "true" : undefined,
                    onChange: edit("code"),
                    onKeyDown: (event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      void submit();
                    },
                  }),
                  h("datalist", { id: `${uid}-code-options` },
                    (Array.isArray(declines) ? declines : [])
                      .map((row) => row?.code)
                      .filter((code) => typeof code === "string" && code.length > 0)
                      .filter((code, index, list) => list.indexOf(code) === index)
                      .map((code) => h("option", { key: code, value: code })),
                  ),
                ),
                h("div", { className: "duSimField" },
                  h("label", { htmlFor: `${uid}-provider`, className: "duFilterLabel" }, t("simProvider")),
                  h("input", {
                    id: `${uid}-provider`,
                    className: "duInput",
                    type: "text",
                    autoComplete: "off",
                    spellCheck: false,
                    value: form.provider,
                    placeholder: t("simProviderPlaceholder"),
                    onChange: edit("provider"),
                  }),
                ),
                h("div", { className: "duSimField" },
                  h("label", { htmlFor: `${uid}-status`, className: "duFilterLabel" }, t("simStatus")),
                  h("input", {
                    id: `${uid}-status`,
                    className: "duInput",
                    type: "number",
                    inputMode: "numeric",
                    min: 100,
                    max: 599,
                    value: form.status,
                    onChange: edit("status"),
                  }),
                ),
                h("div", { className: "duSimField" },
                  h("label", { htmlFor: `${uid}-retry-after`, className: "duFilterLabel" }, t("simRetryAfter")),
                  h("input", {
                    id: `${uid}-retry-after`,
                    className: "duInput",
                    type: "number",
                    inputMode: "numeric",
                    min: 0,
                    value: form.providerRetryAfterMs,
                    onChange: edit("providerRetryAfterMs"),
                  }),
                ),
                h("div", { className: "duSimField", "data-span": "2" },
                  h("label", { htmlFor: `${uid}-message`, className: "duFilterLabel" }, t("simMessage")),
                  h("textarea", {
                    id: `${uid}-message`,
                    className: "duTextarea",
                    value: form.message,
                    placeholder: t("simMessagePlaceholder"),
                    onChange: edit("message"),
                  }),
                ),
              ),
              h("div", { className: "duRowActions" },
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-variant": "primary",
                  disabled: busy,
                  onClick: () => {
                    void submit();
                  },
                }, busy ? t("simRunning") : t("simRun")),
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-variant": "quiet",
                  disabled: latest === null,
                  onClick: fillLatest,
                }, t("simFillLatest")),
              ),
              invalid ? h("div", { className: "duError", role: "alert" }, t("simNeedsCode")) : null,
              error === null ? null : h("div", { className: "duError", role: "alert" },
                t("simFailed"),
                " ",
                error,
              ),
              rows.length === 0
                ? h("div", { className: "duEmptyLine" }, t("simEmpty"))
                : [
                    h("h3", { key: "head", className: "duSubHead" }, t("simResult")),
                    h("dl", { key: "grid", className: "duResultGrid" },
                      rows.map(([label, value]) => h("div", { key: label, className: "duResultRow" },
                        h("dt", { className: "duResultKey" }, label),
                        h("dd", { className: "duResultVal" }, value),
                      )),
                    ),
                  ],
            )
          : h("div", { className: "duEmptyLine" }, offline ? t("controlOffline") : t("simUnavailable")),
      );
    }

    // ---------------------------------------------------------------------
    // Activity
    // ---------------------------------------------------------------------
    const ACTIVITY_DEFAULT = { window: "all", code: "", provider: "", outcome: "", search: "" };
    const ACTIVITY_WINDOWS = new Set(["all", "5m", "1h"]);

    function isActivityFilters(value) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
      if (!ACTIVITY_WINDOWS.has(value.window)) return false;
      for (const key of ["code", "provider", "outcome", "search"]) {
        if (typeof value[key] !== "string") return false;
      }
      return true;
    }

    function outcomeFilterLabel(t, value) {
      if (value === "") return t("filterAll");
      const key = Object.hasOwn(OUTCOME_KEYS, value) ? OUTCOME_KEYS[value] : null;
      return key === null ? value : t(key);
    }

    function matchesWindow(row, now, windowMs) {
      if (!Number.isFinite(windowMs) || windowMs <= 0) return true;
      const at = Date.parse(String(row?.at ?? ""));
      return Number.isFinite(at) && at >= now - windowMs;
    }

    function activityRowText(row, t) {
      return [
        row?.code,
        row?.provider,
        row?.message,
        row?.detail,
        row?.sessionId,
        row?.reason === undefined ? undefined : reasonText(t, row.reason),
      ].filter((value) => typeof value === "string").join(" ").toLowerCase();
    }

    function ExpandButton({ t, expanded, controls, onClick }) {
      return h("button", {
        type: "button",
        className: "duBtn",
        "data-size": "tiny",
        "data-variant": "quiet",
        "aria-expanded": expanded,
        "aria-controls": controls,
        onClick,
      }, expanded ? t("collapseRow") : t("expandRow"));
    }

    function RecentActivityTable({ t, fmt, rows, now, emptyText, filtering, onClear }) {
      const uid = React.useId();
      const [expanded, setExpanded] = React.useState(() => new Set());
      const toggle = (key) => {
        setExpanded((current) => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
      };
      if (rows.length === 0) {
        return h("div", { className: "duEmptyLine" },
          emptyText ?? t("filterEmpty"),
          filtering
            ? h("div", { className: "duRowActions duMt10" },
                h("button", { type: "button", className: "duBtn", "data-size": "tiny", onClick: onClear }, t("filterClear")),
              )
            : null,
        );
      }
      return h("div", { className: "duTableWrap" },
        h("table", { className: "duTable duTableStack" },
          h("thead", null,
            h("tr", null, [
              h("th", { key: "w", scope: "col" }, t("colWhen")),
              h("th", { key: "a", scope: "col" }, t("colAttempt")),
              h("th", { key: "c", scope: "col" }, t("colCode")),
              h("th", { key: "p", scope: "col" }, t("colProvider")),
              h("th", { key: "d", scope: "col" }, t("colDelay")),
              h("th", { key: "s", scope: "col" }, t("colSession")),
              h("th", { key: "o", scope: "col" }, t("colOutcome")),
              h("th", { key: "x", scope: "col" }, ""),
            ]),
          ),
          h("tbody", null, rows.map((row, index) => {
            const key = `${row.at ?? "row"}-${index}`;
            const detailId = `${uid}-recent-detail-${index}`;
            const open = expanded.has(key);
            return [
              h("tr", { key },
                h("td", { "data-muted": "true", "data-label": t("colWhen"), title: fmt.clock(row.at) }, fmt.relative(row.at, now)),
                h("td", { "data-mono": "true", "data-label": t("colAttempt") }, String(row.attempt ?? "—")),
                h("td", { "data-mono": "true", "data-label": t("colCode") }, String(row.code ?? "—")),
                h("td", { "data-mono": "true", "data-label": t("colProvider") }, String(row.provider ?? "—")),
                h("td", { "data-label": t("colDelay") }, fmt.duration(row.delayMs)),
                h("td", {
                  "data-mono": "true",
                  "data-label": t("colSession"),
                  title: typeof row.sessionId === "string" ? row.sessionId : undefined,
                }, shortenId(row.sessionId)),
                h("td", { "data-muted": "true", "data-label": t("colOutcome") }, outcomeText(t, row.outcome)),
                h("td", { className: "duTableAction" }, h(ExpandButton, {
                  t,
                  expanded: open,
                  controls: detailId,
                  onClick: () => toggle(key),
                })),
              ),
              h("tr", { key: `${key}-detail`, id: detailId, hidden: !open },
                h("td", { colSpan: 8, className: "duDetailCell" },
                  h("div", { className: "duDetailBox" },
                    h("dl", null,
                      h("dt", null, t("labelExactTime")),
                      h("dd", null, fmt.clock(row.at)),
                      h("dt", null, t("labelSession")),
                      h("dd", { style: { fontFamily: "var(--ds-font-family-code, ui-monospace, monospace)" } },
                        typeof row.sessionId === "string" ? row.sessionId : "—"),
                      h("dt", null, t("labelTurnStep")),
                      h("dd", null, fmt.fill(t("labelCoordinates"), {
                        turn: row.turn === null || row.turn === undefined ? "—" : String(row.turn),
                        step: row.step === null || row.step === undefined ? "—" : String(row.step),
                      })),
                      h("dt", null, t("colOutcome")),
                      h("dd", null, outcomeText(t, row.outcome)),
                    ),
                  ),
                ),
              ),
            ];
          })),
        ),
      );
    }

    function DeclinesActivityTable({ t, fmt, rows, now, retryCodes, retryAllCodes, canEditPolicy, onRetryCode, emptyText, filtering, onClear }) {
      const uid = React.useId();
      const [expanded, setExpanded] = React.useState(() => new Set());
      const toggle = (key) => {
        setExpanded((current) => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
      };
      if (rows.length === 0) {
        return h("div", { className: "duEmptyLine" },
          emptyText ?? t("filterEmpty"),
          filtering
            ? h("div", { className: "duRowActions duMt10" },
                h("button", { type: "button", className: "duBtn", "data-size": "tiny", onClick: onClear }, t("filterClear")),
              )
            : null,
        );
      }
      const codes = Array.isArray(retryCodes) ? retryCodes : [];
      return h("div", { className: "duTableWrap" },
        h("table", { className: "duTable duTableStack" },
          h("thead", null,
            h("tr", null, [
              h("th", { key: "w", scope: "col" }, t("colWhen")),
              h("th", { key: "c", scope: "col" }, t("colCode")),
              h("th", { key: "p", scope: "col" }, t("colProvider")),
              h("th", { key: "r", scope: "col" }, t("colReason")),
              h("th", { key: "a", scope: "col" }, ""),
              h("th", { key: "x", scope: "col" }, ""),
            ]),
          ),
          h("tbody", null, rows.map((row, index) => {
            const key = `${row.at ?? "row"}-${index}`;
            const detailId = `${uid}-decline-detail-${index}`;
            const open = expanded.has(key);
            const code = typeof row.code === "string" ? row.code : "";
            const already = codes.includes(code);
            const actionable = code.length > 0 && RETRYABLE_DECLINE_REASONS.has(row.reason) && !retryAllCodes;
            const reason = reasonText(t, row.reason);
            return [
              h("tr", { key },
                h("td", { "data-muted": "true", "data-label": t("colWhen"), title: fmt.clock(row.at) }, fmt.relative(row.at, now)),
                h("td", { "data-mono": "true", "data-label": t("colCode"), title: row.message ?? undefined }, code.length === 0 ? "—" : code),
                h("td", { "data-mono": "true", "data-label": t("colProvider") }, String(row.provider ?? "—")),
                h("td", { "data-label": t("colReason"), "data-wide": "true" }, reason),
                h("td", { className: "duTableAction" }, actionable
                  ? h("button", {
                      type: "button",
                      className: "duBtn",
                      "data-size": "tiny",
                      "data-variant": "quiet",
                      title: already ? fmt.fill(t("alreadyRetryCode"), { code }) : t("retryThisCodeHint"),
                      disabled: !canEditPolicy || already,
                      onClick: () => onRetryCode(code),
                    }, t("retryThisCode"))
                  : null),
                h("td", { className: "duTableAction" }, h(ExpandButton, {
                  t,
                  expanded: open,
                  controls: detailId,
                  onClick: () => toggle(key),
                })),
              ),
              h("tr", { key: `${key}-detail`, id: detailId, hidden: !open },
                h("td", { colSpan: 6, className: "duDetailCell" },
                  h("div", { className: "duDetailBox" },
                    h("dl", null,
                      h("dt", null, t("labelMessage")),
                      h("dd", null, typeof row.message === "string" && row.message.length > 0 ? row.message : "—"),
                      h("dt", null, t("labelDetail")),
                      h("dd", null, typeof row.detail === "string" && row.detail.length > 0 ? row.detail : "—"),
                      h("dt", null, t("labelExactTime")),
                      h("dd", null, fmt.clock(row.at)),
                      h("dt", null, t("labelSession")),
                      h("dd", { style: { fontFamily: "var(--ds-font-family-code, ui-monospace, monospace)" } },
                        typeof row.sessionId === "string" ? row.sessionId : "—"),
                      h("dt", null, t("labelTurnStep")),
                      h("dd", null, fmt.fill(t("labelCoordinates"), {
                        turn: row.turn === null || row.turn === undefined ? "—" : String(row.turn),
                        step: row.step === null || row.step === undefined ? "—" : String(row.step),
                      })),
                    ),
                  ),
                ),
              ),
            ];
          })),
        ),
      );
    }

    function ActivityTab(props) {
      const {
        t, fmt, stats, now, controlAllowed, pending,
        resetConfirm, onAskReset, onCancelReset, onReset,
        onRetryCode, retryCodes, retryAllCodes, canEditPolicy,
      } = props;
      const [filters, setFilters] = usePersistentState(STORAGE_ACTIVITY, ACTIVITY_DEFAULT, isActivityFilters);
      const uid = React.useId();
      const recent = Array.isArray(stats.recent) ? stats.recent : [];
      const declines = Array.isArray(stats.declines) ? stats.declines : [];
      const codeOptions = uniqueStrings([
        ...recent.map((row) => row?.code),
        ...declines.map((row) => row?.code),
        filters.code,
      ]).sort();
      const providerOptions = uniqueStrings([
        ...recent.map((row) => row?.provider),
        ...declines.map((row) => row?.provider),
        filters.provider,
      ]).sort();
      const windowMs = filters.window === "5m" ? 5 * 60_000 : filters.window === "1h" ? 3_600_000 : 0;
      const search = filters.search.trim().toLowerCase();
      const matchesCommon = (row) => matchesWindow(row, now, windowMs)
        && (filters.code.length === 0 || row?.code === filters.code)
        && (filters.provider.length === 0 || row?.provider === filters.provider)
        && (search.length === 0 || activityRowText(row, t).includes(search));
      const outcomeMatches = (outcome) => {
        if (filters.outcome.length === 0) return true;
        if (filters.outcome === "declined") return false;
        return outcomeGroup(outcome) === filters.outcome;
      };
      const recentRows = recent.filter((row) => matchesCommon(row) && outcomeMatches(row?.outcome));
      const declineRows = declines.filter((row) => matchesCommon(row)
        && (filters.outcome.length === 0 || filters.outcome === "declined"));
      const reasonRows = declines
        .filter((row) => matchesCommon(row)
          && (filters.outcome.length === 0 || filters.outcome === "declined"))
        .reduce((map, row) => {
          const reason = String(row?.reason ?? "—");
          map.set(reason, (map.get(reason) ?? 0) + 1);
          return map;
        }, new Map());
      const reasonBars = [...reasonRows.entries()].map(([reason, count]) => ({
        key: reason,
        label: reasonText(t, reason),
        count,
        display: fmt.count(count),
      })).sort((a, b) => b.count - a.count);

      const filtering = filters.window !== "all" || filters.code.length > 0 || filters.provider.length > 0
        || filters.outcome.length > 0 || filters.search.trim().length > 0;
      const setField = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
      const clear = () => setFilters({ ...ACTIVITY_DEFAULT });

      const outcomeValues = ["", "retried", "recovered", "waiting", "skipped", "cancelled", "aborted", "declined"];

      return h("div", { className: "duStack" },
        h("div", { className: "duFilterBar", role: "group", "aria-label": t("activityTitle") },
          h("div", { className: "duFilterField" },
            h("label", { htmlFor: `${uid}-window`, className: "duFilterLabel" }, t("windowLabel")),
            h("select", {
              id: `${uid}-window`,
              className: "duSelect",
              value: filters.window,
              onChange: (event) => setField("window", event.target.value),
            },
              h("option", { value: "all" }, t("windowAll")),
              h("option", { value: "5m" }, t("window5m")),
              h("option", { value: "1h" }, t("window1h")),
            ),
          ),
          h("div", { className: "duFilterField" },
            h("label", { htmlFor: `${uid}-code`, className: "duFilterLabel" }, t("filterCode")),
            h("select", {
              id: `${uid}-code`,
              className: "duSelect",
              value: filters.code,
              onChange: (event) => setField("code", event.target.value),
            },
              h("option", { value: "" }, t("filterAll")),
              codeOptions.map((code) => h("option", { key: code, value: code }, code)),
            ),
          ),
          h("div", { className: "duFilterField" },
            h("label", { htmlFor: `${uid}-provider`, className: "duFilterLabel" }, t("filterProvider")),
            h("select", {
              id: `${uid}-provider`,
              className: "duSelect",
              value: filters.provider,
              onChange: (event) => setField("provider", event.target.value),
            },
              h("option", { value: "" }, t("filterAll")),
              providerOptions.map((provider) => h("option", { key: provider, value: provider }, provider)),
            ),
          ),
          h("div", { className: "duFilterField" },
            h("label", { htmlFor: `${uid}-outcome`, className: "duFilterLabel" }, t("filterOutcome")),
            h("select", {
              id: `${uid}-outcome`,
              className: "duSelect",
              value: filters.outcome,
              onChange: (event) => setField("outcome", event.target.value),
            },
              outcomeValues.map((value) => h("option", { key: value, value }, outcomeFilterLabel(t, value))),
            ),
          ),
          h("div", { className: "duFilterField duFilterSearch" },
            h("label", { htmlFor: `${uid}-search`, className: "duFilterLabel" }, t("searchLabel")),
            h("input", {
              id: `${uid}-search`,
              className: "duInput",
              type: "search",
              value: filters.search,
              placeholder: t("searchPlaceholder"),
              onChange: (event) => setField("search", event.target.value),
            }),
          ),
          h("button", {
            type: "button",
            className: "duBtn",
            "data-variant": "quiet",
            disabled: !filtering,
            onClick: clear,
          }, t("filterReset")),
        ),

        h(Section, {
          key: "declines-reason",
          title: t("declinesByReasonTitle"),
          hint: t("declinesByReasonHint"),
          actions: h("span", { className: "duUnit" }, fmt.fill(t("filterResult"), { n: fmt.count(recentRows.length + declineRows.length) })),
        },
          h(Bars, {
            rows: reasonBars,
            emptyText: t("declinesByReasonEmpty"),
              }),
        ),

        h(Section, {
          key: "recent",
          title: t("recentTitle"),
          hint: t("recentHint"),
          actions: filtering
            ? h("button", { type: "button", className: "duBtn", "data-size": "tiny", onClick: clear }, t("filterClear"))
            : undefined,
        }, h(RecentActivityTable, {
          t, fmt, rows: recentRows, now,
          emptyText: recent.length === 0 ? t("recentEmpty") : t("filterEmpty"),
          filtering,
          onClear: clear,
        })),

        h(Section, {
          key: "declines",
          title: t("declinesTitle"),
        }, h(DeclinesActivityTable, {
          t, fmt, rows: declineRows, now,
          retryCodes, retryAllCodes, canEditPolicy, onRetryCode,
          emptyText: declines.length === 0 ? t("declinesEmpty") : t("filterEmpty"),
          filtering,
          onClear: clear,
        })),

        h(Section, { key: "counters", title: t("countersTitle"), hint: t("countersHint") },
          h("dl", { className: "duMeta" },
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("statScheduled")),
              h("dd", { className: "duMetaVal" }, fmt.count(stats.scheduled ?? 0)),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("statPerformed")),
              h("dd", { className: "duMetaVal" }, fmt.count(stats.performed ?? 0)),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("kpiRecovered")),
              h("dd", { className: "duMetaVal" }, fmt.count(stats.recovered ?? 0)),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("kpiDeclined")),
              h("dd", { className: "duMetaVal" }, fmt.count(stats.declined ?? 0)),
            ),
          ),
          h("div", { className: "duRowActions duMt12" },
            h("button", {
              type: "button",
              className: "duBtn",
              "data-variant": "danger",
              disabled: !controlAllowed || pending !== null,
              onClick: onAskReset,
            }, t("reset")),
          ),
        ),

        h(Modal, {
          open: resetConfirm,
          title: t("resetConfirmTitle"),
          description: t("resetConfirmBody"),
          onClose: onCancelReset,
          closeLabel: t("close"),
          footer: [
            h("button", {
              key: "cancel",
              type: "button",
              className: "duBtn",
              "data-variant": "quiet",
              disabled: pending === "reset",
              onClick: onCancelReset,
            }, t("resetNo")),
            h("button", {
              key: "yes",
              type: "button",
              className: "duBtn",
              "data-variant": "danger",
              disabled: pending === "reset",
              onClick: onReset,
            }, pending === "reset" ? t("working") : t("resetYes")),
          ],
        }),
      );
    }

    // ---------------------------------------------------------------------
    // Diagnostics
    // ---------------------------------------------------------------------
    function redactDiagnostics(value, key) {
      if (Array.isArray(value)) return value.map((entry) => redactDiagnostics(entry, key));
      if (value !== null && typeof value === "object") {
        const out = {};
        for (const [childKey, childValue] of Object.entries(value)) {
          out[childKey] = redactDiagnostics(childValue, childKey);
        }
        return out;
      }
      if (typeof value === "string"
        && (key === "installDir" || key === "configDocument" || key === "markerFile" || key === "cwd")) {
        return "<redacted>";
      }
      return value;
    }

    function projectionInfo(t, fmt, capabilities) {
      const projection = capabilities.sessionProjection;
      const error = capabilities.sessionProjectionError;
      const ok = projection === true || projection === "registered";
      const off = projection === false || projection === "disabled-by-config";
      const text = ok
        ? t("projectionOk")
        : projection === "disabled-by-config"
          ? t("projectionDisabled")
          : projection === "pending"
            ? t("projectionPending")
            : off
              ? t("projectionFailed")
              : typeof projection === "string"
                ? fmt.fill(t("projectionDegraded"), { status: projection })
                : t("capUnavailable");
      return { text, error, value: ok ? true : off ? false : null };
    }

    function buildSupportBundle({ t, snapshot, data, stats, config, diagnostic, now }) {
      const plugin = pluginOf(data);
      const capabilities = capabilitiesOf(data);
      const projection = projectionInfo(t, makeFormat(t), capabilities);
      const feedStatus = snapshot?.status === "ready"
        ? t("bundleFeedReady")
        : snapshot?.status === "error"
          ? t("bundleFeedError")
          : t("bundleFeedLoading");
      const lastError = snapshot?.error ?? null;
      return {
        generatedAt: new Date(now).toISOString(),
        plugin: {
          name: plugin.name ?? "dsh-unlimited-retry",
          version: plugin.version ?? null,
          pid: plugin.pid ?? null,
          schemaVersion: data?.schemaVersion ?? null,
          mountedAt: plugin.mountedAt ?? null,
          uptimeMs: plugin.uptimeMs ?? null,
        },
        client: {
          feed: snapshot?.status ?? "loading",
          feedLabel: feedStatus,
          fetchedAt: snapshot?.lastSuccessAt || snapshot?.fetchedAt || 0,
          lastSuccessAt: snapshot?.lastSuccessAt ?? 0,
          lastError,
          consecutiveFailures: snapshot?.consecutiveFailures ?? 0,
        },
        capabilities,
        projection: { state: capabilities.sessionProjection ?? null, text: projection.text, error: projection.error ?? null },
        policy: redactDiagnostics(configBody(config), null),
        counters: {
          scheduled: stats.scheduled ?? 0,
          performed: stats.performed ?? 0,
          skipped: stats.skipped ?? 0,
          cancelled: stats.cancelled ?? 0,
          declined: stats.declined ?? 0,
          recovered: stats.recovered ?? 0,
        },
        recent: Array.isArray(stats.recent) ? stats.recent.slice(0, 20) : [],
        declines: Array.isArray(stats.declines) ? stats.declines.slice(0, 10) : [],
        diagnostics: diagnostic === null || diagnostic === undefined
          ? null
          : redactDiagnostics(diagnostic, null),
      };
    }

    function DiagnosticsTab(props) {
      const { t, fmt, data, stats, config, snapshot, now } = props;
      const uid = React.useId();
      const capabilities = capabilitiesOf(data);
      const diagnosticsAllowed = capabilityFlag(data, "diagnostics", false);
      const projection = projectionInfo(t, fmt, capabilities);
      const plugin = pluginOf(data);
      const [state, setState] = React.useState({ status: "idle", payload: null, error: null, fetchedAt: 0 });
      const [reload, setReload] = React.useState(0);
      const [feedback, setFeedback] = React.useState(null);

      React.useEffect(() => {
        if (!diagnosticsAllowed) return undefined;
        let cancelled = false;
        setState((current) => (current.status === "ready"
          ? current
          : { status: "loading", payload: null, error: null, fetchedAt: 0 }));
        requestJson(ENDPOINTS.diagnostics, { headers: { accept: "application/json" } })
          .then((payload) => {
            if (cancelled) return;
            setState({ status: "ready", payload, error: null, fetchedAt: Date.now() });
          })
          .catch((cause) => {
            if (cancelled) return;
            setState({ status: "error", payload: null, error: messageOf(cause), fetchedAt: Date.now() });
          });
        return () => {
          cancelled = true;
        };
      }, [diagnosticsAllowed, reload]);

      const text = React.useMemo(() => {
        if (state.payload === null || state.payload === undefined) return "";
        try {
          return JSON.stringify(state.payload, null, 2);
        } catch {
          return String(state.payload);
        }
      }, [state.payload]);

      const environment = state.payload?.environment ?? null;

      const copy = async (value, doneText, failedText) => {
        try {
          await copyText(value);
          setFeedback(doneText);
        } catch {
          setFeedback(failedText);
        }
      };

      const copyBundle = () => {
        const bundle = buildSupportBundle({ t, snapshot, data, stats, config, diagnostic: state.payload, now: Date.now() });
        void copy(`${JSON.stringify(bundle, null, 2)}\n`, t("copiedBundle"), t("copyBundleFailed"));
      };

      const download = () => {
        try {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          downloadText(`unlimited-retry-diagnostics-${stamp}.json`, text, "application/json");
          setFeedback(null);
        } catch {
          setFeedback(t("diagDownloadFailed"));
        }
      };

      const capabilitiesRows = [
        [t("capUnlimited"), capabilities.unlimited],
        [t("capRetriesEveryCode"), capabilities.retriesEveryCode],
        [t("capCanWriteConfig"), capabilities.canWriteConfig],
        [t("capRecordSessionEvents"), capabilities.recordSessionEvents],
        [t("capSessionProjection"), projection.value],
        [t("capDiagnostics"), capabilities.diagnostics],
        [t("capSimulate"), capabilities.simulate],
        [t("capControl"), capabilities.control],
      ];

      const environmentRows = environment === null
        ? []
        : [
            [t("labelNode"), environment.node],
            [t("labelPlatform"), environment.platform],
            [t("labelArch"), environment.arch],
            [t("labelPid"), environment.pid],
            [t("labelDshVersion"), environment.dshVersion],
            [t("labelInstallDir"), environment.installDir === null ? null : t("labelRedacted")],
            [t("labelConfigDocument"), environment.configDocument === null ? null : t("labelRedacted")],
            [t("labelGeneratedAt"), state.payload?.generatedAt],
          ];

      return h("div", { className: "duStack" },
        h(Section, {
          key: "support",
          title: t("supportTitle"),
          hint: t("supportHint"),
          actions: h("div", { className: "duRowActions" },
            h("button", {
              type: "button",
              className: "duBtn",
              "data-variant": "primary",
              onClick: copyBundle,
            }, t("copyBundle")),
            h("button", {
              type: "button",
              className: "duBtn",
              disabled: !diagnosticsAllowed || state.status === "loading",
              onClick: () => setReload((value) => value + 1),
            }, state.status === "loading" ? t("refreshing") : t("diagReload")),
          ),
        },
          feedback === null
            ? null
            : h("div", { className: "duFieldHint", role: "status" }, feedback),
          h("dl", { className: "duMeta" },
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("labelVersion")),
              h("dd", { className: "duMetaVal" }, String(plugin.version ?? "—")),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("labelPid")),
              h("dd", { className: "duMetaVal" }, String(plugin.pid ?? "—")),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("labelUptime")),
              h("dd", { className: "duMetaVal" }, fmt.duration(plugin.uptimeMs ?? 0)),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("labelSchema")),
              h("dd", { className: "duMetaVal" }, String(data?.schemaVersion ?? "—")),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("bundleFeed")),
              h("dd", { className: "duMetaVal" },
                snapshot?.status === "ready" ? t("bundleFeedReady") : snapshot?.status === "error" ? t("bundleFeedError") : t("bundleFeedLoading")),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("labelLastError")),
              h("dd", { className: "duMetaVal" }, snapshot?.error ?? state.error ?? t("bundleNone")),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("projectionTitle")),
              h("dd", { className: "duMetaVal" }, projection.text),
            ),
          ),
          projection.error === undefined || projection.error === null
            ? null
            : h("div", { className: "duError duMt10" }, String(projection.error)),
          h("div", { className: "duMt12" },
            h("h3", { className: "duSubHead" }, t("capabilitiesTitle")),
            h("div", { className: "duTags" },
              capabilitiesRows.map(([label, value]) => h(Tag, {
                key: label,
                tone: value === true ? "ok" : value === false ? "error" : "muted",
              }, `${label}: ${value === true ? t("capAvailable") : value === false ? t("capUnavailable") : t("capUnknown")}`)),
            ),
          ),
        ),

        h(Section, { key: "env", title: t("envTitle") },
          !diagnosticsAllowed
            ? h("div", { className: "duEmptyLine" }, t("diagUnavailable"))
            : state.status === "error"
              ? h("div", { className: "duError", role: "alert" }, t("envError"), " ", state.error)
              : state.status === "ready" && environmentRows.length > 0
                ? h("dl", { className: "duMeta" }, environmentRows.map(([label, value]) => h("div", { key: label, className: "duMetaRow" },
                    h("dt", { className: "duMetaKey" }, label),
                    h("dd", { className: "duMetaVal" }, value === null || value === undefined ? "—" : String(value)),
                  )))
                : h("div", { className: "duEmptyLine" }, state.status === "loading" ? t("envLoading") : t("envEmpty")),
        ),

        h(Section, {
          key: "json",
          title: t("diagJsonTitle"),
          hint: t("diagJsonHint"),
          actions: h("div", { className: "duRowActions" },
            h("button", {
              type: "button",
              className: "duBtn",
              "data-size": "tiny",
              disabled: !diagnosticsAllowed || state.status === "loading",
              onClick: () => setReload((value) => value + 1),
            }, t("diagReload")),
            h("button", {
              type: "button",
              className: "duBtn",
              "data-size": "tiny",
              disabled: text.length === 0,
              onClick: () => {
                void copy(text, t("diagCopied"), t("diagCopyFailed"));
              },
            }, t("diagCopy")),
            h("button", {
              type: "button",
              className: "duBtn",
              "data-size": "tiny",
              disabled: text.length === 0,
              onClick: download,
            }, t("diagDownload")),
          ),
        },
          diagnosticsAllowed
            ? h("details", { className: "duDetails", id: `${uid}-json` },
                h("summary", null, t("diagDetailsSummary")),
                h("div", { className: "duDetailsBody" },
                  h("p", { className: "duDetailsHint" }, t("diagRedactHint")),
                  state.status === "error"
                    ? h("div", { className: "duError", role: "alert" }, t("diagError"), " ", state.error)
                    : state.status === "ready"
                      ? h("pre", { className: "duPre", tabIndex: 0, "aria-label": t("diagJsonTitle") }, text)
                      : h("div", { className: "duEmptyLine" }, state.status === "loading" ? t("diagLoading") : t("diagEmpty")),
                ),
              )
            : h("div", { className: "duEmptyLine" }, t("diagUnavailable")),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Page shell
    // ---------------------------------------------------------------------
    function LoadingCard({ t, error, onRefresh }) {
      const failed = error !== null && error !== undefined && String(error).length > 0;
      const [slow, setSlow] = React.useState(false);
      React.useEffect(() => {
        if (failed) return undefined;
        const timer = setTimeout(() => setSlow(true), 3000);
        return () => clearTimeout(timer);
      }, [failed]);
      return h("div", { className: "duCard" },
        h("div", { className: "duCardBody" },
          failed
            ? [
                h("div", { key: "alert", className: "duEmptyLine", role: "alert" }, t("unreachable")),
                h("div", { key: "detail", className: "duError" }, String(error)),
                h("ul", { key: "steps", className: "duNoticeList" },
                  h("li", null, t("unreachableStep1")),
                  h("li", null, t("unreachableStep2")),
                  h("li", null, t("unreachableStep3")),
                ),
              ]
            : [
                h("div", { key: "a", className: "duSkeleton", "data-w": "42" }),
                h("div", { key: "b", className: "duSkeleton", "data-w": "68" }),
                h("div", { key: "c", className: "duSkeleton", "data-w": "55" }),
              ],
          failed ? null : h("div", { key: "text", className: "duEmptyLine duMt12" }, t("loadingBody")),
          failed || !slow ? null : h("div", { key: "slow", className: "duFieldHint duMt10" }, t("loadingSlow")),
          failed
            ? h("div", { key: "actions", className: "duRowActions duMt10" },
                h("button", { type: "button", className: "duBtn", onClick: onRefresh }, t("refresh")),
              )
            : null,
        ),
      );
    }

    function Footer({ t, fmt, data, stats, now }) {
      const plugin = pluginOf(data);
      const lastRetry = stats.lastRetryAt;
      const lastText = typeof lastRetry === "string" && lastRetry.length > 0
        ? `${stats.lastCode ?? "—"} · ${stats.lastProvider ?? "—"} · ${fmt.relative(lastRetry, now)}`
        : t("never");
      return h("footer", { className: "duFoot" },
        h("span", { className: "duFootMeta" },
          fmt.fill(t("footer"), {
            version: plugin.version ?? "—",
            pid: plugin.pid ?? "—",
          }),
          " · ",
          `${t("lastAt")}: ${lastText}`,
        ),
      );
    }

    function RetryPanel(props) {
      const { t } = props;
      const feed = props.feed ?? null;
      const uid = React.useId();
      const snapshot = useFeedState(props, feed, "useFeed") ?? {
        status: "loading",
        data: null,
        error: null,
        errorCode: null,
        fetchedAt: 0,
        lastSuccessAt: 0,
        consecutiveFailures: 0,
      };
      const fmt = React.useMemo(() => makeFormat(t), [t]);
      const now = useNow(15000);
      const display = useDisplayPrefs();

      const data = snapshot.data ?? null;
      const serverConfig = data !== null && typeof data.config === "object" && data.config !== null ? data.config : null;
      const draftState = useDraft(serverConfig);
      const config = configWithDefaults(draftState.draft ?? serverConfig);
      // The header, overview and support bundle describe what the host currently
      // holds, not an unsaved draft. The dirty pill is what flags pending edits.
      const activeConfig = configWithDefaults(draftState.base ?? serverConfig);
      const markerInvalid = !isAbsolutePath(config.markerFile);

      const capabilities = capabilitiesOf(data);
      const writable = capabilities.canWriteConfig === true;
      const canControl = capabilityFlag(data, "control", false);
      const codes = codesOf(data);
      const stats = statsOf(data);
      const waits = waitsOf(data);
      const sessions = sessionsOf(data);
      const runtime = runtimeOf(data);
      const serverPaused = runtime.paused === true;
      const connection = connectionState(snapshot);
      const stale = connection === "stale";
      const offline = connection !== "live";
      const controlAllowed = canControl && !offline;
      const simulateAllowed = capabilityFlag(data, "simulate", false) && !offline;

      const explicitTab = isTabId(props.initialTab) ? props.initialTab : isTabId(props.defaultTab) ? props.defaultTab : "overview";
      const [tab, setTab] = usePersistentState(
        STORAGE_TAB,
        explicitTab,
        isTabId,
        isTabId(props.initialTab) || isTabId(props.defaultTab),
      );
      const [pending, setPending] = React.useState(null);
      const [outcome, setOutcome] = React.useState(null);
      const [liveText, setLiveText] = React.useState("");
      const [resetConfirm, setResetConfirm] = React.useState(false);
      const [pauseIntent, setPauseIntent] = React.useState(null);
      const [selectedSession, setSelectedSession] = React.useState(null);
      const [saveFocus, setSaveFocus] = React.useState(0);

      React.useEffect(() => {
        if (feed === null || typeof feed.start !== "function") return undefined;
        feed.start();
        return () => feed.stop();
      }, [feed]);

      React.useEffect(() => {
        if (pauseIntent !== null && serverPaused === pauseIntent) setPauseIntent(null);
      }, [pauseIntent, serverPaused]);

      const paused = pauseIntent === null ? serverPaused : pauseIntent;

      React.useEffect(() => {
        if (outcome !== null && typeof outcome.text === "string") {
          setLiveText(outcome.detail === undefined ? outcome.text : `${outcome.text} ${outcome.detail}`);
        }
      }, [outcome]);

      const previousConnection = React.useRef(connection);
      React.useEffect(() => {
        const previous = previousConnection.current;
        previousConnection.current = connection;
        if (previous === connection || previous === "connecting") return;
        if (connection === "stale") setLiveText(`${t("statusStale")}. ${t("staleBody")}`);
        else if (connection === "unreachable") setLiveText(t("unreachable"));
        else if (connection === "live" && (previous === "stale" || previous === "unreachable")) setLiveText(t("backOnline"));
      }, [connection, t]);

      const waitsSignature = waits.map((wait) => String(wait.id ?? "")).join("|");
      const previousWaitIds = React.useRef(null);
      React.useEffect(() => {
        const currentIds = new Set(waits.map((wait) => String(wait.id ?? "")));
        if (previousWaitIds.current !== null) {
          const ended = [...previousWaitIds.current].filter((id) => id.length > 0 && !currentIds.has(id));
          if (ended.length > 0) setLiveText(paused ? t("waitEndedPaused") : t("waitEnded"));
        }
        previousWaitIds.current = currentIds;
      }, [waitsSignature, paused, t]);

      const notify = (tone, text, detail) => {
        setOutcome({ tone, text, detail });
      };

      const refresh = async () => {
        if (pending === "refresh") return;
        setPending("refresh");
        try {
          await feed?.load?.();
        } finally {
          setPending(null);
        }
      };

      const control = async (action, waitId) => {
        const key = action === "retry-now" ? `retry:${waitId}` : action;
        setPending(key);
        setOutcome(null);
        try {
          await postJson(ENDPOINTS.control, waitId === undefined ? { action } : { action, waitId });
          if (action === "pause") {
            setPauseIntent(true);
            notify("ok", t("pauseDone"));
          } else if (action === "resume") {
            setPauseIntent(false);
            notify("ok", t("resumeDone"));
          } else {
            notify("ok", t("retryNowDone"));
          }
          void feed?.load?.();
        } catch (error) {
          if (action === "pause" || action === "resume") setPauseIntent(null);
          notify("error", t("controlFailed"), messageOf(error));
        } finally {
          setPending(null);
        }
      };

      const save = async () => {
        if (pending !== null || draftState.draft === null || !writable || markerInvalid) return;
        if (Number(draftState.draft.maxDelayMs) < Number(draftState.draft.initialDelayMs)) return;
        const body = configBody(draftState.draft);
        setPending("save");
        setOutcome(null);
        try {
          await postJson(ENDPOINTS.config, body);
          // Optimistic baseline: the submitted body is what the host now holds,
          // so the stale snapshot from before the reload cannot revive "dirty".
          draftState.commit(body);
          notify("ok", t("saved"));
          void feed?.load?.();
        } catch (error) {
          notify("error", t("saveFailed"), messageOf(error));
        } finally {
          setPending(null);
          setSaveFocus((value) => value + 1);
        }
      };

      const discard = () => {
        setOutcome(null);
        draftState.discard();
      };

      const reset = async () => {
        if (pending !== null) return;
        setPending("reset");
        setOutcome(null);
        try {
          await postJson(ENDPOINTS.reset, { confirm: true });
          setResetConfirm(false);
          notify("ok", t("resetDone"));
          void feed?.load?.();
        } catch (error) {
          setResetConfirm(false);
          notify("error", t("resetFailed"), messageOf(error));
        } finally {
          setPending(null);
        }
      };

      const addRetryCode = (code) => {
        if (!writable || typeof code !== "string" || code.length === 0) return;
        if (config.retryAllCodes === true) {
          notify("muted", t("retryAllNote"));
          return;
        }
        const current = Array.isArray(config.retryCodes) ? config.retryCodes : [];
        if (current.includes(code)) {
          notify("muted", fmt.fill(t("alreadyRetryCode"), { code }));
          return;
        }
        if ((Array.isArray(config.excludeCodes) ? config.excludeCodes : []).includes(code)
          || codes.alwaysTerminal.includes(code)) {
          notify("error", fmt.fill(t("cannotRetryCode"), { code }));
          return;
        }
        draftState.patch({ retryCodes: [...current, code] });
        notify("ok", fmt.fill(t("addedToRetryCodes"), { code }));
      };

      const openSession = (id) => {
        setSelectedSession(id);
        setTab("sessions");
      };

      const notices = [];
      if (stale) {
        notices.push(h(Notice, {
          key: "stale",
          tone: "warn",
          detail: Number(snapshot.consecutiveFailures ?? 0) >= 3 ? snapshot.error : undefined,
        }, `${t("statusStale")} · ${fmt.fill(t("staleFor"), {
          time: fmt.duration(Math.max(0, now - Number(snapshot.lastSuccessAt || snapshot.fetchedAt || now))),
        })} ${t("staleBody")}`));
      }
      if (data !== null && !writable) {
        notices.push(h(Notice, { key: "readonly", tone: "muted" },
          capabilities.canWriteConfig === false ? t("readOnly") : t("noRow"),
        ));
      }
      if (data !== null && activeConfig.autoRetry !== true) {
        notices.push(h(Notice, { key: "disabled", tone: "muted" }, t("disabledNotice")));
      }
      const stickyOutcome = outcome !== null && tab !== "policy"
        ? h(Notice, {
            tone: outcome.tone,
            detail: outcome.detail,
            onDismiss: () => setOutcome(null),
            dismissLabel: t("dismiss"),
          }, outcome.text)
        : null;

      let body;
      if (data === null) {
        body = h(LoadingCard, {
          t,
          error: snapshot.status === "error" ? snapshot.error : null,
          onRefresh: () => {
            void refresh();
          },
        });
      } else if (tab === "sessions") {
        body = h(SessionsTab, {
          t, fmt, sessions, stats, now,
          selectedId: selectedSession,
          onSelect: setSelectedSession,
          sessionFeedFor: props.sessionFeedFor,
          control,
          pending,
          controlAllowed,
        });
      } else if (tab === "policy") {
        body = h(PolicyTab, {
          t, fmt, config,
          base: draftState.base,
          dirty: draftState.dirty,
          writable,
          pending,
          markerInvalid,
          stale,
          knownCodes: codes.known,
          recommendedExclude: codes.recommendedExclude,
          alwaysTerminal: codes.alwaysTerminal,
          declines: Array.isArray(stats.declines) ? stats.declines : [],
          simulateAllowed,
          display,
          onDisplayChange: setDisplayPref,
          onPatch: (changes) => {
            setOutcome(null);
            draftState.patch(changes);
          },
          onDiscard: discard,
          onSave: () => {
            void save();
          },
          onAnnounce: (text) => setLiveText(text),
          saveFocus,
          outcome,
          onDismissOutcome: () => setOutcome(null),
        });
      } else if (tab === "activity") {
        body = h(ActivityTab, {
          t, fmt, stats, now,
          pending,
          controlAllowed,
          resetConfirm,
          onAskReset: () => setResetConfirm(true),
          onCancelReset: () => setResetConfirm(false),
          onReset: () => {
            void reset();
          },
          onRetryCode: addRetryCode,
          retryCodes: Array.isArray(config.retryCodes) ? config.retryCodes : [],
          retryAllCodes: config.retryAllCodes === true,
          canEditPolicy: writable && draftState.draft !== null,
        });
      } else if (tab === "diagnostics") {
        body = h(DiagnosticsTab, { t, fmt, data, stats, config: activeConfig, snapshot, now });
      } else {
        body = h(OverviewTab, {
          t, fmt, data, stats, waits, sessions, now,
          paused,
          pending,
          controlAllowed,
          onRetryNow: (wait) => {
            if (typeof wait?.id === "string") void control("retry-now", wait.id);
          },
          config: activeConfig,
          onNavigatePolicy: () => setTab("policy"),
          onNavigateActivity: () => setTab("activity"),
          onNavigateSessions: () => setTab("sessions"),
          onOpenSession: openSession,
        });
      }

      return h("div", { className: "duRoot" }, [
        h("style", { key: "css" }, CSS),
        h("div", {
          key: "live",
          className: "duSrOnly",
          role: "status",
          "aria-live": "polite",
          "aria-atomic": "true",
        }, liveText),
        h(Header, {
          key: "header",
          t,
          fmt,
          connection,
          runState: runStateOf(activeConfig, paused, waits),
          paused,
          pausedAt: runtime.pausedAt ?? null,
          activeWaits: waits.length,
          dirty: draftState.dirty,
          pending,
          canControl,
          controlAllowed,
          fetchedAt: snapshot.lastSuccessAt || snapshot.fetchedAt,
          onRefresh: () => {
            void refresh();
          },
          onTogglePause: () => {
            void control(paused ? "resume" : "pause");
          },
        }),
        h(TabBar, {
          key: "tabs",
          t,
          uid,
          tab,
          dirty: draftState.dirty,
          onChange: setTab,
        }),
        ...notices,
        stickyOutcome === null ? null : h("div", { key: "outcome", className: "duOutcomeSticky" }, stickyOutcome),
        h("div", {
          key: "panel",
          className: "duPanel",
          role: "tabpanel",
          id: `${uid}-panel-${tab}`,
          "aria-labelledby": `${uid}-tab-${tab}`,
        }, body),
        h(Footer, { key: "footer", t, fmt, data, stats, now }),
      ]);
    }

    // ---------------------------------------------------------------------
    // Session surfaces: a 44px banner above the composer and the compact
    // Session-panel section. Both share the ref-counted per-session feed.
    // ---------------------------------------------------------------------
    function RetryInputDock(props) {
      const { t, feed } = props;
      const display = useDisplayPrefs();
      const state = useFeedState(props, feed, "useSessionFeed");
      const fmt = React.useMemo(() => makeFormat(t), [t]);
      const now = useNow(1000);
      const [pending, setPending] = React.useState(null);
      const [error, setError] = React.useState(null);

      React.useEffect(() => {
        if (feed === null || feed === undefined || typeof feed.start !== "function") return undefined;
        feed.start();
        return () => feed.stop();
      }, [feed]);

      if (display?.dock === false) return null;
      const data = state?.data ?? null;
      const session = sessionOf(data);
      const runtime = runtimeOf(data);
      if (session === null) return null;
      const paused = runtime.paused === true;
      const waits = Array.isArray(session.waits) ? session.waits : [];
      if (waits.length === 0 && !(paused && session.known === true)) return null;

      const first = waits[0];
      const feedOffline = state?.status === "error";
      const remaining = first === undefined ? 0 : (waitRemaining(first, now) ?? 0);
      const total = Math.max(1, first?.delayMs ?? 1);
      const percent = first === undefined ? 0 : Math.max(0, Math.min(100, ((total - remaining) / total) * 100));

      const control = async (action, waitId) => {
        if (pending !== null) return;
        setPending(action);
        setError(null);
        try {
          await postJson(ENDPOINTS.control, waitId === undefined ? { action } : { action, waitId });
          await feed?.load?.();
        } catch (cause) {
          setError(messageOf(cause));
        } finally {
          setPending(null);
        }
      };

      const budgetRows = sessionBudgets(session, t, fmt);
      const budgetText = budgetRows.map((row, index) => {
        const label = [t("dockBudgetStep"), t("dockBudgetTurn"), t("dockBudgetWait")][index] ?? row.label;
        return `${label} ${row.value}`;
      }).join(" · ");

      return h(React.Fragment, null,
        h("style", { key: "css" }, CSS),
        h("div", {
          className: "duInputDock",
          "data-paused": paused ? "true" : "false",
          role: "group",
          "aria-label": paused ? t("dockPaused") : t("dockRetrying"),
        }, [
          h("div", { key: "main", className: "duDockMain" }, [
            h("div", { key: "top", className: "duDockTop" }, [
              h("span", { key: "dot", className: "duDockDot", "data-paused": paused ? "true" : "false", "aria-hidden": "true" }),
              h("span", {
                key: "title",
                className: "duDockTitle",
                role: "status",
                "aria-live": "polite",
              }, paused ? t("dockPaused") : t("dockRetrying")),
              first === undefined ? null : h("span", { key: "meta", className: "duDockMeta", "data-secondary": "true", title: `${first.code} · ${first.provider}` },
                `${first.code} · ${first.provider} · ${fmt.fill(t("dockAttempt"), { n: first.attempt })}`),
              waits.length > 1 ? h("span", { key: "more", className: "duDockMeta", "data-secondary": "true" },
                fmt.fill(t("dockMore"), { n: waits.length - 1 })) : null,
              first === undefined ? null : h("span", { key: "time", className: "duDockTime", title: t("colRemaining") }, fmt.duration(remaining)),
            ]),
            h("div", { key: "budget", className: "duDockSub" },
              h("span", { className: "duDockBudget" }, budgetText)),
          ]),
          h("div", { key: "actions", className: "duDockActions" }, [
            first === undefined ? null : h("button", {
              key: "now",
              type: "button",
              className: "duBtn",
              "data-size": "tiny",
              "data-variant": "primary",
              title: feedOffline ? t("controlOffline") : undefined,
              disabled: pending !== null || feedOffline,
              onClick: () => { void control("retry-now", first.id); },
            }, t("dockRetryNow")),
            h("button", {
              key: "pause",
              type: "button",
              className: "duBtn",
              "data-size": "tiny",
              title: feedOffline ? t("controlOffline") : t("pauseScope"),
              disabled: pending !== null || feedOffline,
              onClick: () => { void control(paused ? "resume" : "pause"); },
            }, paused ? t("dockResume") : t("dockPause")),
            h("button", {
              key: "hide",
              type: "button",
              className: "duIconBtn",
              "aria-label": t("dockHide"),
              title: t("dockHide"),
              onClick: () => setDisplayPref("dock", false),
            }, "×"),
          ]),
          // A refused control has to be seen, not just announced: the operator
          // is looking at this card when they press the button.
          error === null ? null : h("div", { key: "error", className: "duDockError", role: "alert" },
            `${t("controlFailed")} ${error}`),
          first === undefined ? null : h("div", {
            key: "bar",
            className: "duDockBar",
            role: "progressbar",
            "aria-label": fmt.fill(t("waitProgress"), {
              done: fmt.duration(Math.max(0, total - remaining)),
              total: fmt.duration(total),
            }),
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": Math.round(percent),
          }, h("div", {
            className: "duDockFill",
            "data-paused": paused ? "true" : "false",
            style: { width: `${percent}%` },
          })),
        ]),
      );
    }

    function SessionStat({ value, label, tone }) {
      return h("div", { className: "duSessionStat", "data-tone": tone }, [
        h("span", { key: "value", className: "duSessionStatValue" }, value),
        h("span", { key: "label", className: "duSessionStatLabel" }, label),
      ]);
    }

    /** The Session panel's compact retry section. Returning null hides the title too. */
    function RetrySessionSection(props) {
      const { t, feed } = props;
      const display = useDisplayPrefs();
      const state = useFeedState(props, feed, "useSessionFeed");
      const fmt = React.useMemo(() => makeFormat(t), [t]);
      const [pending, setPending] = React.useState(null);
      const [error, setError] = React.useState(null);
      const data = state?.data ?? null;
      const session = sessionOf(data);
      const runtime = runtimeOf(data);
      const waits = Array.isArray(session?.waits) ? session.waits : [];
      const now = useNow(1000, waits.length > 0);

      React.useEffect(() => {
        if (feed === null || feed === undefined || typeof feed.start !== "function") return undefined;
        feed.start();
        return () => feed.stop();
      }, [feed]);

      if (display?.panel === false) return null;
      if (session === null) return null;
      const paused = runtime.paused === true;
      const active = waits.length;
      const hasActivity = session.known === true || active > 0;
      if (!hasActivity) return null;

      const control = async (action, waitId) => {
        if (pending !== null) return;
        setPending(action === "retry-now" ? `retry:${waitId}` : action);
        setError(null);
        try {
          await postJson(ENDPOINTS.control, waitId === undefined ? { action } : { action, waitId });
          await feed?.load?.();
        } catch (cause) {
          setError(messageOf(cause));
        } finally {
          setPending(null);
        }
      };

      const chain = session.chain ?? {};
      const feedOffline = state?.status === "error";
      const recent = Array.isArray(session.recent) ? session.recent.slice(0, 6) : [];
      const declines = Array.isArray(session.declines) ? session.declines.slice(0, 3) : [];

      return h(React.Fragment, null,
        h("style", { key: "css" }, CSS),
        h("div", { className: "duSession" }, [
        h("div", { key: "head", className: "duSessionHead" }, [
          h("span", {
            key: "state",
            className: "duSessionState",
            "data-paused": paused ? "true" : "false",
            role: "status",
            "aria-live": "polite",
          }, paused ? t("dockPaused") : active > 0 ? t("dockRetrying") : t("sessionNoWait")),
          h("button", {
            key: "pause",
            type: "button",
            className: "duBtn",
            "data-size": "tiny",
            title: feedOffline ? t("controlOffline") : t("pauseScope"),
            disabled: pending !== null || feedOffline,
            onClick: () => { void control(paused ? "resume" : "pause"); },
          }, paused ? t("dockResume") : t("dockPause")),
        ]),
        error === null ? null : h("div", { key: "error", className: "duError", role: "alert" },
          `${t("controlFailed")} ${error}`),
        h("div", { key: "stats", className: "duSessionStats" }, [
          h(SessionStat, { key: "retried", value: fmt.count(session.scheduled ?? 0), label: t("statRetried") }),
          h(SessionStat, { key: "recovered", value: fmt.count(session.recovered ?? 0), label: t("statRecovered"), tone: "success" }),
          h(SessionStat, { key: "declined", value: fmt.count(session.declined ?? 0), label: t("statDeclined"), tone: (session.declined ?? 0) > 0 ? "error" : undefined }),
          h(SessionStat, { key: "waiting", value: fmt.count(active), label: t("statWaiting"), tone: active > 0 ? "warn" : undefined }),
        ]),
        h("div", { key: "budget", className: "duSessionBlock" }, [
          h("h3", { key: "title", className: "duSessionBlockTitle" }, t("sessionBudget")),
          ...sessionBudgets(session, t, fmt).map((row) => h(BudgetMeter, {
            key: row.label,
            t,
            label: row.label,
            value: row.value,
            percent: row.percent,
            unlimited: row.unlimited,
          })),
        ]),
        active === 0 ? null : h("div", { key: "waits", className: "duSessionBlock" }, [
          h("h3", { key: "title", className: "duSessionBlockTitle" }, t("waitsTitle")),
          h("ul", { key: "wait-list", className: "duWaitList" },
            waits.slice(0, 4).map((wait) => h(WaitRow, {
              key: wait.id ?? `${wait.attempt}-${wait.code}`,
              wait,
              now,
              t,
              fmt,
              pending,
              controlAllowed: !feedOffline && pending === null,
              onRetryNow: (row) => { void control("retry-now", row.id); },
              showSession: false,
            })),
          ),
        ]),
        (chain.attempt ?? 0) > 0 || active > 0
          ? h("div", { key: "chain", className: "duSessionChain" },
              `${t("sessionChain")}: ` + fmt.fill(t("sessionChainValue"), {
                attempt: fmt.count(chain.attempt ?? 0),
                turn: chain.turn === null || chain.turn === undefined ? "—" : fmt.count(chain.turn),
                step: chain.step === null || chain.step === undefined ? "—" : fmt.count(chain.step),
              }) + ` · ${fmt.fill(t("sessionChainTurnAttempts"), { n: fmt.count(chain.turnAttempts ?? 0) })}`)
          : null,
        recent.length === 0 ? null : h("div", { key: "recent", className: "duSessionBlock" }, [
          h("h3", { key: "title", className: "duSessionBlockTitle" }, t("sessionRecent")),
          ...recent.map((row, index) => h("div", {
            key: `${row.at}-${index}`,
            className: "duSessionRow",
          }, [
            h("span", { key: "n", className: "duSessionRowIndex" }, `#${row.attempt}`),
            h("span", { key: "c", className: "duSessionRowCode" }, `${row.code} · ${row.provider}`),
            h("span", { key: "o", className: "duSessionOutcome", "data-outcome": row.outcome },
              `${fmt.duration(row.delayMs)} · ${outcomeText(t, row.outcome)}`),
          ])),
        ]),
        declines.length === 0 ? null : h("div", { key: "declines", className: "duSessionBlock" }, [
          h("h3", { key: "title", className: "duSessionBlockTitle" }, t("sessionDeclines")),
          ...declines.map((row, index) => h("div", {
            key: `${row.at}-${index}`,
            className: "duSessionRow",
            "data-kind": "declined",
          }, [
            h("span", { key: "n", className: "duSessionRowIndex" }, "—"),
            h("span", { key: "c", className: "duSessionRowCode" }, row.code),
            h("span", { key: "r", className: "duSessionOutcome", "data-outcome": "declined" }, reasonText(t, row.reason)),
          ])),
        ]),        ]),
      );
    }

    // ---------------------------------------------------------------------
    // Settings nav icon (inline SVG, no external asset)
    // ---------------------------------------------------------------------
    function RetryIcon(props) {
      const size = Number.isFinite(props?.size) ? props.size : 16;
      return h("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        "aria-hidden": "true",
        focusable: "false",
        stroke: "currentColor",
        strokeWidth: 1.4,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
        h("path", { key: "arc", d: "M13.1 6.3A5.4 5.4 0 1 0 13.2 9.6" }),
        h("path", { key: "head", d: "M13.4 2.8v3.7H9.7" }),
      );
    }

    // ---------------------------------------------------------------------
    // Registration
    // ---------------------------------------------------------------------
    const inject = ["slots", "locale"];

    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { en, zh }), "unlimited-retry: dictionaries");

      const feed = new RetryFeed();
      // One feed per session for the composer banner and the Session-panel
      // section. The feed is ref-counted, so two surfaces on one session share a
      // single poll loop. The map is bounded; stopped feeds are evicted first.
      const sessionFeeds = new Map();
      const sessionFeedFor = (sessionId) => {
        let sessionFeed = sessionFeeds.get(sessionId);
        if (sessionFeed === undefined) {
          sessionFeed = new RetryFeed(`?sessionId=${encodeURIComponent(sessionId)}`, SESSION_POLL_MS);
          sessionFeeds.set(sessionId, sessionFeed);
          while (sessionFeeds.size > MAX_SESSION_FEEDS) {
            const idle = [...sessionFeeds.entries()].find(([, candidate]) => candidate.refs === 0);
            if (idle === undefined) break;
            sessionFeeds.delete(idle[0]);
            idle[1].dispose();
          }
        }
        return sessionFeed;
      };
      const sessionFace = (sessionId) => {
        if (typeof sessionId !== "string" || sessionId.length === 0) {
          return { hooks: {}, feed: null, sessionId };
        }
        const sessionFeed = sessionFeedFor(sessionId);
        return { hooks: { sessionFeed: sessionFeed.store }, feed: sessionFeed, sessionId };
      };

      ctx.effect(() => () => {
        feed.dispose();
        for (const sessionFeed of sessionFeeds.values()) sessionFeed.dispose();
        sessionFeeds.clear();
      }, "unlimited-retry: dispose polling");

      // Ambient status above the composer. Visible from an empty session too,
      // unlike `conversation.composer.dock`; returns null when nothing is live.
      ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
        name: "conversation.input.dock",
        id: "unlimited-retry",
        order: 60,
        label: () => t("dockRetrying"),
        locale: NS,
        inject: sessionFace,
      }, RetryInputDock));

      // The Session panel's detail section. The panel hides the title when the
      // body renders nothing, so the idle case costs no visual noise.
      ctx.slots.inject("conversation.session.panel.section", () => ctx.slots.register({
        name: "conversation.session.panel.section",
        id: "unlimited-retry",
        order: 200,
        label: () => t("sessionSection"),
        locale: NS,
        inject: sessionFace,
      }, RetrySessionSection));

      ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "unlimited-retry",
        order: 35,
        label: () => t("nav"),
        locale: NS,
        inject: () => ({ hooks: { feed: feed.store }, feed, sessionFeedFor }),
      }, RetryPanel)), "unlimited-retry: settings page");

      // A same-id entry in `settings.section.icon` replaces the host's default
      // glyph in the settings nav; the component receives `{ size, active }`.
      ctx.effect(() => ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
        name: "settings.section.icon",
        id: "unlimited-retry",
        order: 35,
        locale: NS,
      }, RetryIcon)), "unlimited-retry: settings icon");
    }

    exports.NS = NS;
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
