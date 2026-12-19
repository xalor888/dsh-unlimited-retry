/**
 * dsh-unlimited-retry — browser half.
 *
 * The Settings page for the unbounded model-request retry policy. The host half
 * (`index.js`) serves read/write endpoints under `/unlimited-retry/*`; this page
 * polls the snapshot, renders four tabs (Overview, Policy, Activity,
 * Diagnostics), and writes policy changes through the Harness config route so a
 * change lands in the profile patch, survives a restart, and hot-reloads the
 * host half through the normal Loader path.
 *
 * Bundle format: the client-modules loader evaluates this file through
 * `window.__ModuleLoader__.load({ id, factory })`. Only platform seed words
 * (`react`, `react/jsx-runtime`, `@deepseek-ai/dsh-client-store`) are
 * requireable without declaring them in `dsh.client.external`; this page needs
 * just `react` and the snapshot store, and styles everything else with its own
 * classes and `--dsw-alias-*` / `--ds-font-family-code` tokens.
 *
 * No JSX and no build step: every node is `React.createElement`, so the file is
 * both the source and the shipped artifact, and every component renders under
 * `react-dom/server` for tests.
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
    const POLL_MAX_MS = 15000;
    // A config write reloads the host half, so the first polls after a save can
    // still carry the old values. The submitted body is held as the baseline for
    // this long, and stale snapshots are ignored while the window is open.
    const SAVE_HOLD_MS = 6000;

    const DEFAULT_RETRY_CODES = [
      "EMPTY_RESPONSE",
      "INVALID_TOOL_ARGUMENTS",
      "RATE_LIMIT",
      "SERVER",
      "TIMEOUT",
      "TRANSPORT",
    ];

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
      { id: "policy", labelKey: "tabPolicy" },
      { id: "activity", labelKey: "tabActivity" },
      { id: "diagnostics", labelKey: "tabDiagnostics" },
    ];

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
      cancelled: "outcomeCancelled",
      skipped: "outcomeSkipped",
      declined: "outcomeDeclined",
    };

    const ACTION_KEYS = {
      retry: "actionRetry",
      decline: "actionDecline",
    };

    // A decline is actionable only when the policy could actually change the
    // answer; "permanent" and "excluded" are decisions, not oversights.
    const RETRYABLE_DECLINE_REASONS = new Set(["unknown-code", "unclassified"]);

    // ---------------------------------------------------------------------
    // Copy — every key exists in both dictionaries (tests check the closure).
    // ---------------------------------------------------------------------
    const en = {
      nav: "Retry",
      title: "Model request retry",
      subtitle: "Unbounded retry for requests that no other recovery layer handled.",
      tabsLabel: "Panel sections",
      tabOverview: "Overview",
      tabPolicy: "Policy",
      tabActivity: "Activity",
      tabDiagnostics: "Diagnostics",
      statusLive: "Live",
      statusError: "Unreachable",
      statusLoading: "Connecting",
      statusPaused: "Paused",
      pausedHint: "New retries are paused. Waits already in flight keep counting down.",
      refresh: "Refresh",
      refreshing: "Refreshing…",
      working: "Working…",
      pause: "Pause",
      resume: "Resume",
      pauseDone: "New retries are paused.",
      resumeDone: "Retries resumed.",
      retryNowDone: "The wait was released; the request retries now.",
      controlFailed: "The host did not accept this control request.",
      unsaved: "Unsaved changes",
      save: "Apply",
      saving: "Saving…",
      discard: "Discard",
      saved: "Policy saved. The host half reloaded with the new settings.",
      saveFailed: "The host rejected the change",
      policyHint: "Writes to this profile's patch layer. Values survive a restart.",
      policyDirtyHint: "Apply to write these values into the profile.",
      loadingBody: "Reading retry state…",
      unreachable: "The host half did not answer. It may be disabled, or this page may be served by a different process.",
      readOnly: "This composition has no config editor, so the policy is read-only here.",
      noRow: "The plugin row is not addressable, so the policy cannot be written from here.",
      footer: "v{version} · pid {pid}",
      dismiss: "Dismiss",
      never: "never",
      uptime: "Uptime",
      mounts: "Mounts",
      ms: "{n} ms",
      seconds: "{n} s",
      minutes: "{n} min",
      hours: "{n} h",
      ago: "{n} ago",
      justNow: "just now",

      lastAt: "Last retry",
      statScheduled: "Scheduled",
      statPerformed: "Performed",
      statActiveWaits: "Waits in flight",
      statSessions: "Sessions retrying",

      waitsTitle: "Waits in flight",
      waitsHint: "Each row is a request this plugin is holding open until its delay elapses.",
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
      waitDue: "due now",

      ladderTitle: "Effective retry ladder",
      ladderHint: "Earlier layers get the first word. This plugin only handles what nobody recovered.",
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
      byCode: "By failure code",
      byProvider: "By provider",
      breakdownEmpty: "Nothing has been retried since this process started.",

      sectionBasics: "Basics",
      sectionScope: "What gets retried",
      sectionAdvanced: "Advanced",
      enabled: "Retry enabled",
      enabledHint: "Turn off to leave every failure to the agent loop.",
      maxAttempts: "Attempt limit",
      maxAttemptsHint: "Empty means no limit — retries continue until one succeeds.",
      unlimited: "No limit",
      initialDelay: "First delay",
      maxDelay: "Delay ceiling",
      jitter: "Jitter",
      jitterHint: "Randomization per delay, as a share of the nominal value.",
      withoutPolicy: "Retry without a provider policy",
      withoutPolicyHint: "Also retry when the serving adapter published no retryPolicy.",
      classify: "Read the failure message",
      classifyHint: "Judge an unfamiliar code by what its message says — rate limit, timeout, invalid argument — instead of declining it outright.",
      recordEvents: "Record session events",
      recordEventsHint: "Append llm/retry and llm/retry-started so the chat surface shows the chain.",
      log: "Write the plugin log",
      logHint: "Log every scheduled and declined retry to the host log for later diagnosis.",
      markerFile: "Marker file",
      markerFileHint: "Optional absolute path. On mount, writes one JSON line describing the active policy.",
      markerFilePlaceholder: "/var/log/unlimited-retry.log",
      markerFileRelative: "Enter an absolute path, or leave the field empty.",
      retryAll: "Retry every code",
      retryAllHint: "Retry anything that is not a cancellation or an exclusion, including unclassified adapter codes.",
      retryAllNote: "Every code is eligible. A code nobody classified can then retry until the turn ceiling.",
      retryNone: "Nothing is retried by code: only message evidence and the status code can start a retry.",
      retryCodes: "Retry codes",
      retryCodesHint: "Codes that may retry. Remove the last one to stop retrying by code alone; message evidence still applies.",
      retryCodesPlaceholder: "e.g. EMPTY_RESPONSE",
      turnCap: "Retries per turn",
      turnCapHint: "Hard stop across all steps of one turn. The step ladder restarts each step, so this is what stops a fault that survives every step.",
      timeCap: "Time budget per turn",
      timeCapHint: "Total time this plugin may spend waiting within one turn. Empty means no limit.",
      excludeTitle: "Always terminal",
      excludeHint: "Failures with these codes are left to the loop instead of retried.",
      excludeEmpty: "No extra exclusions: the retry set alone decides what is retried.",
      excludeAdd: "Add a code",
      excludePlaceholder: "e.g. INVALID_REQUEST",
      excludeRemove: "Remove {code}",
      excludeAddAction: "Add",
      excludePreset: "Use recommended set",
      excludeClear: "Clear all",
      excludeUnknown: "Enter a failure code first.",
      alwaysTerminal: "{codes} always stay terminal: a cancellation is not a fault, so it is never retried.",
      excludeDuplicate: "{code} is already listed.",

      recentTitle: "Recent retries",
      recentHint: "Newest first. The host keeps the last few hundred.",
      recentEmpty: "No retry has been performed since this process started.",
      outcomeRetried: "retried",
      outcomeCancelled: "cancelled",
      outcomeSkipped: "skipped",
      outcomeDeclined: "declined",
      declinesTitle: "Left to the loop",
      declinesHint: "Failures this plugin declined to retry, newest first, with the reason. A silent decline is indistinguishable from a broken plugin, so every one is listed.",
      declinesEmpty: "No failure has been declined since this process started.",
      filterCode: "Code",
      filterProvider: "Provider",
      filterAll: "All",
      filterReset: "Clear filters",
      filterEmpty: "No row matches these filters.",
      retryThisCode: "Retry this code",
      addedToRetryCodes: "{code} was added to the retry set. Apply the policy to save it.",
      countersTitle: "Counters",
      countersHint: "Counters are kept across plugin reloads and reset with the process.",
      reset: "Reset counters",
      resetConfirm: "Reset all retry counters?",
      resetYes: "Reset",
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

      diagTitle: "Diagnostics",
      diagHint: "Everything needed to explain a decision, without guessing from the log.",
      simTitle: "Policy simulator",
      simHint: "Run one synthetic failure through the decision engine. It never changes counters or waits.",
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
      simEmpty: "Fill in a failure and run it to see how the policy answers.",
      simCodePlaceholder: "e.g. RATE_LIMIT",
      simMessagePlaceholder: "The text the request failed with",
      simProviderPlaceholder: "e.g. deepseek",
      simUnavailable: "This deployment does not expose the simulator.",
      actionRetry: "Retry",
      actionDecline: "Decline",
      diagJsonTitle: "Diagnostics JSON",
      diagJsonHint: "The exact payload /unlimited-retry/diagnostics returns, including environment and snapshot.",
      diagLoad: "Load diagnostics",
      diagReload: "Reload",
      diagCopy: "Copy",
      diagCopied: "Copied.",
      diagDownload: "Download",
      diagCopyFailed: "The browser did not allow the copy.",
      diagDownloadFailed: "The browser did not allow the download.",
      diagError: "The host did not answer the diagnostics request.",
      diagLoading: "Reading diagnostics…",
      diagEmpty: "No diagnostics loaded yet.",
      diagUnavailable: "This deployment does not expose the diagnostics endpoint.",
      projectionTitle: "Session projection",
      projectionOk: "Session events are recorded and the projection is mounted.",
      projectionFailed: "Session events are recorded, but the projection is not available.",
      projectionDisabled: "Session event recording is off by configuration.",
      projectionPending: "Session projection registration is still pending.",
      projectionDegraded: "Session events run, but the projection reports {status}.",
      capabilitiesTitle: "Capabilities",
      capAvailable: "on",
      capUnavailable: "off",
      capUnlimited: "Unbounded attempts",
      capRetriesEveryCode: "Retries every code",
      capCanWriteConfig: "Can write config",
      capRecordSessionEvents: "Records session events",
      capSessionProjection: "Session projection",
      capDiagnostics: "Diagnostics endpoint",
      capSimulate: "Simulator",
      capControl: "Pause and retry-now",
      metaTitle: "Plugin",
      labelVersion: "Version",
      labelPid: "PID",
      labelMountedAt: "Mounted",
      labelSchema: "Snapshot schema",
    };

    const zh = {
      nav: "重试",
      title: "模型请求重试",
      subtitle: "对所有未被其他恢复层处理的请求做无限重试。",
      tabsLabel: "面板分区",
      tabOverview: "总览",
      tabPolicy: "策略",
      tabActivity: "活动",
      tabDiagnostics: "诊断",
      statusLive: "实时",
      statusError: "不可达",
      statusLoading: "连接中",
      statusPaused: "已暂停",
      pausedHint: "新的重试已暂停；已在倒计时的等待会继续走完。",
      refresh: "刷新",
      refreshing: "刷新中…",
      working: "处理中…",
      pause: "暂停",
      resume: "恢复",
      pauseDone: "新的重试已暂停。",
      resumeDone: "重试已恢复。",
      retryNowDone: "该等待已放行，请求马上重试。",
      controlFailed: "宿主端没有接受这次控制请求。",
      unsaved: "有未保存的修改",
      save: "应用",
      saving: "保存中…",
      discard: "放弃修改",
      saved: "策略已保存，宿主端已按新配置重新加载。",
      saveFailed: "宿主端拒绝了这次修改",
      policyHint: "写入当前 profile 的补丁层，重启后仍然生效。",
      policyDirtyHint: "应用后才会写入当前 profile。",
      loadingBody: "正在读取重试状态…",
      unreachable: "宿主端没有响应：插件可能已停用，或当前页面由另一个进程提供。",
      readOnly: "当前组合没有 configEditor，因此这里只能查看策略。",
      noRow: "插件行不可寻址，无法从这里写入策略。",
      footer: "v{version} · pid {pid}",
      dismiss: "关闭",
      never: "从未",
      uptime: "运行时长",
      mounts: "加载次数",
      ms: "{n} 毫秒",
      seconds: "{n} 秒",
      minutes: "{n} 分钟",
      hours: "{n} 小时",
      ago: "{n}前",
      justNow: "刚刚",

      lastAt: "最近一次",
      statScheduled: "已排期",
      statPerformed: "已完成",
      statActiveWaits: "等待中",
      statSessions: "重试中的会话",

      waitsTitle: "等待中的重试",
      waitsHint: "每一行都是本插件挂起等待、到点后重发的请求。",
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
      waitDue: "已到点",

      ladderTitle: "实际重试顺序",
      ladderHint: "越靠前的恢复层越先决定，本插件只处理没人接手的失败。",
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
      byCode: "按错误码",
      byProvider: "按 provider",
      breakdownEmpty: "本进程启动以来还没有发生重试。",

      sectionBasics: "基础",
      sectionScope: "哪些错误会被重试",
      sectionAdvanced: "高级",
      enabled: "启用重试",
      enabledHint: "关闭后所有失败都交回 agent 循环处理。",
      maxAttempts: "次数上限",
      maxAttemptsHint: "留空表示不设上限，一直重试到成功为止。",
      unlimited: "不设上限",
      initialDelay: "首次延迟",
      maxDelay: "延迟上限",
      jitter: "抖动",
      jitterHint: "每次延迟围绕基准值的随机浮动比例。",
      withoutPolicy: "无 provider 策略时也重试",
      withoutPolicyHint: "当 provider 适配器没有发布 retryPolicy 时同样重试。",
      classify: "读取失败信息",
      classifyHint: "陌生错误码按信息内容判断（限流、超时、参数非法），而不是一律拒掉。",
      recordEvents: "写入会话事件",
      recordEventsHint: "追加 llm/retry 与 llm/retry-started，聊天界面才会显示重试链路。",
      log: "写入插件日志",
      logHint: "把每次排期和拒绝的重试都写进宿主日志，便于事后排查。",
      markerFile: "标记文件",
      markerFileHint: "可选的绝对路径。插件挂载时写入一行描述当前策略的 JSON。",
      markerFilePlaceholder: "/var/log/unlimited-retry.log",
      markerFileRelative: "请填绝对路径，或留空。",
      retryAll: "重试所有错误码",
      retryAllHint: "除取消和终止码之外全部重试，包括适配器未能归类的码。",
      retryAllNote: "所有错误码都可重试。未能归类的码会一直重试到本轮上限。",
      retryNone: "不按错误码重试：只有消息证据和状态码能触发重试。",
      retryCodes: "可重试错误码",
      retryCodesHint: "允许重试的错误码。移除最后一个后就不再按码重试；消息证据仍然有效。",
      retryCodesPlaceholder: "例如 EMPTY_RESPONSE",
      turnCap: "每轮重试上限",
      turnCapHint: "同一轮内所有步骤合计的硬上限。阶梯每步都会重置，所以这才是挡住「跨步骤持续失败」的那道闸。",
      timeCap: "每轮等待预算",
      timeCapHint: "同一轮内本插件最多花在等待上的总时长。留空表示不设上限。",
      excludeTitle: "始终终止",
      excludeHint: "命中这些错误码的失败交回上层，不再重试。",
      excludeEmpty: "没有终止错误码：重试集合本身决定哪些会被重试。",
      excludeAdd: "添加错误码",
      excludePlaceholder: "例如 INVALID_REQUEST",
      excludeRemove: "移除 {code}",
      excludeAddAction: "添加",
      excludePreset: "使用推荐集合",
      excludeClear: "全部清除",
      excludeUnknown: "请先输入错误码。",
      alwaysTerminal: "{codes} 始终终止：取消不是故障，因此永不重试。",
      excludeDuplicate: "已经包含 {code}。",

      recentTitle: "最近重试",
      recentHint: "最新在前，宿主端只保留最近数百条。",
      recentEmpty: "本进程启动以来还没有发生重试。",
      outcomeRetried: "已重试",
      outcomeCancelled: "已取消",
      outcomeSkipped: "已跳过",
      outcomeDeclined: "已拒绝",
      declinesTitle: "交回上层",
      declinesHint: "本插件决定不重试的失败，按时间倒序，附原因。静默不重试和插件坏掉无法区分，所以每一条都列出来。",
      declinesEmpty: "本进程启动以来没有拒过任何失败。",
      filterCode: "错误码",
      filterProvider: "Provider",
      filterAll: "全部",
      filterReset: "清除筛选",
      filterEmpty: "没有符合筛选条件的记录。",
      retryThisCode: "这个码也重试",
      addedToRetryCodes: "{code} 已加入可重试集合，应用策略后生效。",
      countersTitle: "计数器",
      countersHint: "计数跨插件重载保留，随进程结束归零。",
      reset: "清零计数",
      resetConfirm: "确定清零所有重试计数？",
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

      diagTitle: "诊断",
      diagHint: "解释每一次决定所需的全部信息，不必再从日志里猜。",
      simTitle: "策略模拟器",
      simHint: "把这个失败喂给决策引擎。它不会改动计数或等待队列。",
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
      simEmpty: "填入一个失败再运行，看看策略会怎么回答。",
      simCodePlaceholder: "例如 RATE_LIMIT",
      simMessagePlaceholder: "请求失败时返回的文本",
      simProviderPlaceholder: "例如 deepseek",
      simUnavailable: "本部署没有提供模拟器。",
      actionRetry: "重试",
      actionDecline: "拒绝",
      diagJsonTitle: "诊断 JSON",
      diagJsonHint: "/unlimited-retry/diagnostics 返回的原始内容，包含环境与快照。",
      diagLoad: "加载诊断",
      diagReload: "重新加载",
      diagCopy: "复制",
      diagCopied: "已复制。",
      diagDownload: "下载",
      diagCopyFailed: "浏览器不允许复制。",
      diagDownloadFailed: "浏览器不允许下载。",
      diagError: "宿主端没有响应诊断请求。",
      diagLoading: "正在读取诊断…",
      diagEmpty: "还没有加载诊断。",
      diagUnavailable: "本部署没有提供诊断接口。",
      projectionTitle: "会话投影",
      projectionOk: "会话事件已记录，投影已挂载。",
      projectionFailed: "会话事件已记录，但投影不可用。",
      projectionDisabled: "按配置关闭了会话事件写入。",
      projectionPending: "会话投影仍在注册中。",
      projectionDegraded: "重试仍会写入会话事件，但投影状态为 {status}。",
      capabilitiesTitle: "能力",
      capAvailable: "开",
      capUnavailable: "关",
      capUnlimited: "无限次数",
      capRetriesEveryCode: "重试所有错误码",
      capCanWriteConfig: "可写入配置",
      capRecordSessionEvents: "记录会话事件",
      capSessionProjection: "会话投影",
      capDiagnostics: "诊断接口",
      capSimulate: "模拟器",
      capControl: "暂停与立即重试",
      metaTitle: "插件",
      labelVersion: "版本",
      labelPid: "PID",
      labelMountedAt: "挂载于",
      labelSchema: "快照版本",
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
      return text.length <= 12 ? text : `${text.slice(0, 8)}…`;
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
     * The whole config patch the host may persist, with every v5 key explicit.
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

    // ---------------------------------------------------------------------
    // Snapshot readers — tolerant of a v1 snapshot so a mixed deploy still
    // renders instead of crashing on a missing object.
    // ---------------------------------------------------------------------
    function statsOf(data) {
      return data !== null && data !== undefined && typeof data.stats === "object" && data.stats !== null ? data.stats : {};
    }

    function waitsOf(data) {
      return Array.isArray(data?.waits) ? data.waits : [];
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

    // ---------------------------------------------------------------------
    // Styles — tokens only, so light/dark and future rethemes both follow.
    // ---------------------------------------------------------------------
    const CSS = `
.duRoot { display: flex; flex-direction: column; gap: 16px; padding: 2px 2px 28px; font: inherit; color: var(--dsw-alias-label-primary); }
.duRoot *, .duRoot *::before, .duRoot *::after { box-sizing: border-box; }

.duHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.duHeadText { min-width: 0; }
.duTitleRow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.duTitle { font-size: 16px; line-height: 24px; font-weight: 600; letter-spacing: .01em; }
.duSub { margin-top: 2px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duHeadActions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

.duPill { display: inline-flex; align-items: center; gap: 6px; height: 20px; padding: 0 8px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2); font-size: 11px; line-height: 1; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.duPill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
.duPill[data-tone="live"] { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="error"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="paused"] { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2)); }
.duPill[data-tone="dirty"] { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2)); }

.duBtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 30px; padding: 0 12px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l2);
  background: transparent; color: inherit; font: inherit; font-size: 12px; line-height: 1; cursor: pointer;
  transition: background .14s ease, border-color .14s ease, opacity .14s ease; }
.duBtn:hover:not(:disabled) { background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-2)); }
.duBtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.duBtn:disabled { opacity: .45; cursor: not-allowed; }
.duBtn[data-variant="primary"] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base); font-weight: 600; }
.duBtn[data-variant="primary"]:hover:not(:disabled) { opacity: .88; background: var(--dsw-alias-brand-primary); }
.duBtn[data-variant="quiet"] { border-color: transparent; color: var(--dsw-alias-label-secondary); }
.duBtn[data-variant="quiet"]:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
.duBtn[data-size="tiny"] { min-height: 24px; padding: 0 8px; font-size: 11px; }

.duNotice { display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: 8px;
  font-size: 12px; line-height: 18px; border: 1px solid var(--dsw-alias-border-l2); }
.duNotice[data-tone="error"] { color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 42%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
.duNotice[data-tone="ok"] { color: var(--dsw-alias-state-success-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 42%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent); }
.duNotice[data-tone="muted"] { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); }
.duNoticeBody { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.duNoticeDetail { margin-top: 2px; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; opacity: .8; overflow-wrap: anywhere; }

.duTabsWrap { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.duTabs { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border-radius: 9px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.duTab { appearance: none; border: 1px solid transparent; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 1; height: 26px;
  padding: 0 12px; cursor: pointer; white-space: nowrap; }
.duTab:hover:not([aria-selected="true"]) { color: var(--dsw-alias-label-primary); }
.duTab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary); font-weight: 600; }
.duTab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }

.duPanel { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.duStack { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.duIntro { display: flex; flex-direction: column; gap: 2px; }
.duPageTitle { margin: 0; font-size: 14px; line-height: 22px; font-weight: 600; }
.duPageHint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }

.duStats { display: grid; grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 10px; }
.duStat { padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2); min-width: 0; }
.duStatKey { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duStatVal { margin-top: 2px; font-size: 19px; line-height: 26px; font-weight: 500;
  font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.duStatVal[data-size="small"] { font-size: 13px; line-height: 20px; }

.duCard { border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); min-width: 0; }
.duCardHead { display: flex; align-items: center; gap: 10px; padding: 12px 14px 0; flex-wrap: wrap; }
.duCardTitle { margin: 0; font-size: 13px; line-height: 20px; font-weight: 600; }
.duCardHint { padding: 4px 14px 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duCardBody { padding: 12px 14px 14px; min-width: 0; }

.duActionBar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.duActionBarMeta { flex: 1 1 180px; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }

.duLadder { display: flex; flex-direction: column; gap: 6px; }
.duRung { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; align-items: center; gap: 10px;
  padding: 7px 10px; border-radius: 7px; border: 1px solid transparent;
  background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 18px; }
.duRung[data-current="true"] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); }
.duRungIndex { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px;
  color: var(--dsw-alias-label-secondary); }
.duRungName { min-width: 0; overflow-wrap: anywhere; }
.duRungNote { display: inline-flex; align-items: center; gap: 6px; font-size: 11px;
  color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.duRung[data-layer="plugin"] .duRungName { font-weight: 600; }
.duSubHead { margin: 0 0 6px; font-size: 12px; line-height: 18px; font-weight: 600; }
.duSubHead + .duLadder { margin-bottom: 12px; }

.duFields { display: flex; flex-direction: column; }
.duField { display: grid; grid-template-columns: minmax(150px, 240px) minmax(0, 1fr); gap: 4px 16px;
  align-items: start; padding: 11px 0; }
.duField + .duField { border-top: 1px solid var(--dsw-alias-border-l2); }
.duFieldLabel { font-size: 12px; line-height: 20px; font-weight: 500; }
.duFieldHint { font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.duFieldHint[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.duFieldBody { min-width: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
@media (max-width: 680px) { .duField { grid-template-columns: 1fr; } }

.duFieldBlock { display: flex; flex-direction: column; gap: 6px; padding: 11px 0; }
.duFieldBlock + .duFieldBlock { border-top: 1px solid var(--dsw-alias-border-l2); }
.duFieldBlockHead { display: flex; flex-direction: column; gap: 2px; }

.duInput { font: inherit; font-size: 12px; line-height: 1; min-height: 30px; padding: 0 9px;
  border-radius: 7px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); width: 120px; }
.duInput:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.duInput:disabled { opacity: .5; }
.duInput[data-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.duInputWide { width: min(100%, 340px); }
.duUnit { font-size: 11px; color: var(--dsw-alias-label-secondary); }

.duSelect { font: inherit; font-size: 12px; min-height: 30px; padding: 0 8px; border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.duSelect:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.duSelect:disabled { opacity: .5; }
.duTextarea { font: inherit; font-size: 12px; line-height: 18px; padding: 7px 9px; border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary); width: 100%; min-height: 64px; resize: vertical; }
.duTextarea:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }

.duSwitch { appearance: none; position: relative; width: 40px; height: 22px; flex: none; padding: 0;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2); cursor: pointer;
  transition: background .16s ease, border-color .16s ease; }
.duSwitch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.duSwitch:disabled { opacity: .5; cursor: not-allowed; }
.duSwitch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.duSwitch::after { content: ""; position: absolute; top: 50%; left: 3px; width: 14px; height: 14px;
  border-radius: 50%; background: var(--dsw-alias-bg-base); transform: translateY(-50%);
  transition: left .16s ease; }
.duSwitch[aria-checked="true"]::after { left: 21px; }

.duChips { display: flex; flex-wrap: wrap; gap: 6px; }
.duChip { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 4px 0 8px;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2); font-size: 11px; line-height: 1;
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); }
.duChipX { appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 15px; height: 15px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
  background: transparent; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1; }
.duChipX:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent);
  color: var(--dsw-alias-state-error-primary); }
.duChipX:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.duChipX:disabled { opacity: .4; cursor: not-allowed; }
.duEmptyLine { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.duMt10 { margin-top: 10px; }
.duMt12 { margin-top: 12px; }
.duInline { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.duInlineTight { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }

.duBars { display: flex; flex-direction: column; gap: 7px; }
.duBar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; font-size: 12px; }
.duBarLabel { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.duBarKey { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace); font-size: 11px;
  overflow-wrap: anywhere; }
.duBarTrack { height: 4px; border-radius: 999px; background: var(--dsw-alias-border-l2); overflow: hidden; }
.duBarFill { height: 100%; border-radius: 999px; background: var(--dsw-alias-brand-primary); }
.duBarVal { font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); font-size: 11px; }

.duGrid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }

.duTableWrap { overflow-x: auto; }
.duTable { width: 100%; border-collapse: collapse; font-size: 12px; }
.duTable th { text-align: left; font-weight: 500; font-size: 11px; color: var(--dsw-alias-label-secondary);
  padding: 0 12px 6px 0; white-space: nowrap; }
.duTable td { padding: 6px 12px 6px 0; border-top: 1px solid var(--dsw-alias-border-l2);
  font-variant-numeric: tabular-nums; vertical-align: top; }
.duTable th:last-child, .duTable td:last-child { padding-right: 0; }
.duTable td[data-mono="true"] { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; overflow-wrap: anywhere; }
.duTable td[data-muted="true"] { color: var(--dsw-alias-label-secondary); }
.duCountdown { font-variant-numeric: tabular-nums; }
.duNowrap { white-space: nowrap; }
.duRowActions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.duFilterBar { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.duFilterField { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.duFilterLabel { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }

.duTag { display: inline-flex; align-items: center; gap: 4px; min-height: 20px; padding: 0 7px;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); font-size: 11px; line-height: 1;
  color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); white-space: nowrap; }
.duTag[data-tone="ok"] { color: var(--dsw-alias-state-success-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, var(--dsw-alias-border-l2)); }
.duTag[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2)); }
.duTag[data-tone="error"] { color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, var(--dsw-alias-border-l2)); }

.duError { font-size: 11px; line-height: 17px; color: var(--dsw-alias-state-error-primary); }

.duPre { margin: 0; padding: 12px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace);
  font-size: 11px; line-height: 17px; max-height: 360px; overflow: auto; white-space: pre-wrap;
  overflow-wrap: anywhere; }
.duPre:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }

.duMeta { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px 18px; margin: 0; }
.duMetaRow { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.duMetaKey { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.duMetaVal { font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.duTags { display: flex; flex-wrap: wrap; gap: 6px; }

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

.duSkeleton { height: 12px; border-radius: 6px;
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
}
.duSrOnly { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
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
     * One poll loop for the whole page: a single store, many renders.
     *
     * `consecutiveFailures` distinguishes "never reached the host" from "reached
     * it once and then lost it", so a transient blip keeps the last known
     * numbers on screen instead of blanking the page.
     *
     * Lifecycle: `start()` is idempotent and revives a stopped feed; `stop()`
     * only clears the timer, because the settings shell unmounts the page every
     * time the operator switches section and it must poll again on return;
     * `dispose()` is the permanent teardown and belongs to the plugin context.
     */
    class RetryFeed {
      store = createSnapshotStore({
        status: "loading",
        data: null,
        error: null,
        errorCode: null,
        fetchedAt: 0,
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
        this.schedule(POLL_MS);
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
          const data = await requestJson(ENDPOINTS.stats, { headers: { accept: "application/json" } });
          if (this.disposed) return;
          this.failures = 0;
          this.store.update((state) => {
            state.status = "ready";
            state.data = data;
            state.error = null;
            state.errorCode = null;
            state.fetchedAt = Date.now();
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
        if (this.failures === 0) return POLL_MS;
        const step = Math.min(this.failures - 1, 6);
        return Math.min(POLL_MAX_MS, POLL_MS * 2 ** step);
      }

      async tick() {
        if (!this.active || this.disposed) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          this.schedule(POLL_MS);
          return;
        }
        await this.load();
        if (!this.active || this.disposed) return;
        this.schedule(this.nextDelay());
      }

      start() {
        // `stop()` is a pause and revives here; `dispose()` is permanent and
        // must not be undone by a late component mount.
        if (this.disposed) return;
        if (this.active) return;
        this.active = true;
        this.bindVisibility();
        this.schedule(0);
      }

      stop() {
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
    function useNow(interval) {
      const [now, setNow] = React.useState(() => Date.now());
      React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), interval ?? 1000);
        return () => clearInterval(timer);
      }, [interval]);
      return now;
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

    function Switch({ id, checked, disabled, onChange, labelId, describedById }) {
      return h("button", {
        type: "button",
        role: "switch",
        id,
        className: "duSwitch",
        "aria-checked": checked === true,
        "aria-labelledby": labelId,
        "aria-describedby": describedById,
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
    function Field({ id, label, hint, hintTone, children }) {
      return h("div", { className: "duField" },
        h("div", null,
          hint === undefined
            ? h("label", { key: "l", id: `${id}-label`, htmlFor: id, className: "duFieldLabel" }, label)
            : [
                h("label", { key: "l", id: `${id}-label`, htmlFor: id, className: "duFieldLabel" }, label),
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
      return h(Field, { id, label, hint },
        h(Switch, {
          id,
          checked,
          disabled,
          onChange,
          labelId: `${id}-label`,
          describedById: hint === undefined ? undefined : `${id}-hint`,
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

    function textOfNumber(value) {
      if (value === null || value === undefined || value === "") return "";
      return String(value);
    }

    function Stat({ label, value, small }) {
      return h("div", { className: "duStat" },
        h("div", { className: "duStatKey" }, label),
        h("div", { className: "duStatVal", "data-size": small === true ? "small" : undefined }, value),
      );
    }

    function Notice({ tone, children, detail, onDismiss, dismissLabel }) {
      return h("div", { className: "duNotice", "data-tone": tone, role: tone === "error" ? "alert" : "status" },
        h("div", { className: "duNoticeBody" },
          h("div", null, children),
          detail === undefined || detail === null || String(detail).length === 0
            ? null
            : h("div", { className: "duNoticeDetail" }, String(detail)),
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
    function Section({ title, hint, actions, children }) {
      const uid = React.useId();
      const titleId = `${uid}-title`;
      return h("section", { className: "duCard", "aria-labelledby": titleId },
        h("div", { className: "duCardHead" },
          h("h3", { id: titleId, className: "duCardTitle" }, title),
          actions === undefined ? null : actions,
        ),
        hint === undefined ? null : h("div", { className: "duCardHint" }, hint),
        h("div", { className: "duCardBody" }, children),
      );
    }

    function Bars({ title, hint, rows, emptyText }) {
      const max = rows.reduce((peak, row) => Math.max(peak, row.count), 0);
      return h(Section, { title, hint },
        rows.length === 0
          ? h("div", { className: "duEmptyLine" }, emptyText)
          : h("div", { className: "duBars" }, rows.slice(0, 10).map((row) =>
              h("div", { key: row.key, className: "duBar" },
                h("div", { className: "duBarLabel" },
                  h("div", { className: "duBarKey" }, row.label),
                  h("div", { className: "duBarTrack" },
                    h("div", {
                      className: "duBarFill",
                      style: { width: `${max === 0 ? 0 : Math.max(2, (row.count / max) * 100)}%` },
                    }),
                  ),
                ),
                h("div", { className: "duBarVal" }, row.display),
              ),
            )),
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
    function Header({ t, status, paused, dirty, pending, controlAllowed, onRefresh, onTogglePause }) {
      const pill = status === "ready"
        ? h(Pill, { key: "live", tone: "live" }, t("statusLive"))
        : status === "error"
          ? h(Pill, { key: "error", tone: "error" }, t("statusError"))
          : h(Pill, { key: "loading" }, t("statusLoading"));

      return h("header", { className: "duHead" },
        h("div", { className: "duHeadText" },
          h("div", { className: "duTitleRow" },
            h("span", { className: "duTitle" }, t("title")),
            pill,
            paused ? h(Pill, { key: "paused", tone: "paused" }, t("statusPaused")) : null,
            dirty ? h(Pill, { key: "dirty", tone: "dirty" }, t("unsaved")) : null,
          ),
          h("div", { className: "duSub" }, t("subtitle")),
        ),
        h("div", { className: "duHeadActions" },
          h("button", {
            type: "button",
            className: "duBtn",
            disabled: pending === "refresh",
            onClick: onRefresh,
          }, pending === "refresh" ? t("refreshing") : t("refresh")),
          controlAllowed
            ? h("button", {
                type: "button",
                className: "duBtn",
                "data-variant": paused ? "primary" : "quiet",
                disabled: pending !== null,
                onClick: onTogglePause,
              }, pending === "pause" || pending === "resume"
                ? t("working")
                : paused
                  ? t("resume")
                  : t("pause"))
            : null,
        ),
      );
    }

    function TabBar({ t, uid, tab, onChange }) {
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
          }, t(entry.labelKey))),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Overview
    // ---------------------------------------------------------------------
    function StatGrid({ t, fmt, data, stats, waits }) {
      const plugin = pluginOf(data);
      const activeWaits = Number.isFinite(Number(stats.activeWaits)) ? Number(stats.activeWaits) : waits.length;
      return h("div", { className: "duStats" },
        h(Stat, { key: "scheduled", label: t("statScheduled"), value: fmt.count(stats.scheduled ?? 0) }),
        h(Stat, { key: "performed", label: t("statPerformed"), value: fmt.count(stats.performed ?? stats.totalRetries ?? 0) }),
        h(Stat, { key: "active", label: t("statActiveWaits"), value: fmt.count(activeWaits) }),
        h(Stat, { key: "sessions", label: t("statSessions"), value: fmt.count(stats.sessionsRetrying ?? 0) }),
        h(Stat, { key: "uptime", label: t("uptime"), value: fmt.duration(plugin.uptimeMs ?? 0), small: true }),
        h(Stat, { key: "mounts", label: t("mounts"), value: fmt.count(plugin.mounts ?? 0), small: true }),
      );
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

    function ActiveWaits({ t, fmt, waits, now, paused, pending, controlAllowed, onRetryNow }) {
      const columns = [t("colSession"), t("colAttempt"), t("colCode"), t("colProvider"), t("colRemaining"), t("colActions")];
      return h(Section, {
        title: t("waitsTitle"),
        hint: paused ? t("pausedHint") : t("waitsHint"),
      },
        waits.length === 0
          ? h("div", { className: "duEmptyLine" }, t("waitsEmpty"))
          : h("div", { className: "duTableWrap" },
              h("table", { className: "duTable" },
                h("thead", null,
                  h("tr", null, columns.map((label) => h("th", { key: label, scope: "col" }, label))),
                ),
                h("tbody", null, waits.map((wait, index) => {
                  const id = typeof wait.id === "string" && wait.id.length > 0 ? wait.id : `wait-${index}`;
                  const remaining = waitRemaining(wait, now);
                  const busy = pending === `retry:${wait.id}`;
                  return h("tr", { key: id },
                    h("td", {
                      "data-mono": "true",
                      title: typeof wait.sessionId === "string" ? wait.sessionId : undefined,
                    }, shortenId(wait.sessionId)),
                    h("td", { "data-mono": "true" }, String(wait.attempt ?? "—")),
                    h("td", { "data-mono": "true" }, String(wait.code ?? "—")),
                    h("td", { "data-mono": "true" }, String(wait.provider ?? "—")),
                    h("td", { className: "duCountdown" },
                      remaining === null ? "—" : remaining === 0 ? t("waitDue") : fmt.duration(remaining),
                    ),
                    h("td", null,
                      h("div", { className: "duRowActions" },
                        h("button", {
                          type: "button",
                          className: "duBtn",
                          "data-size": "tiny",
                          disabled: !controlAllowed || busy,
                          onClick: () => onRetryNow(wait),
                        }, busy ? t("retryNowBusy") : t("retryNow")),
                      ),
                    ),
                  );
                })),
              ),
            ),
      );
    }

    function LadderCard({ t, fmt, data, config, now }) {
      const ladder = ladderOf(data);
      const excluded = Array.isArray(config.excludeCodes) ? config.excludeCodes : [];
      const capLabel = config.maxAttempts === null || config.maxAttempts === undefined
        ? t("unlimited")
        : fmt.fill(t("ladderCap"), { n: config.maxAttempts });

      return h(Section, { title: t("ladderTitle"), hint: t("ladderHint") },
        h("h4", { className: "duSubHead" }, `${t("ladderLocal")} · ${capLabel}`),
        ladder.local.length === 0
          ? h("div", { className: "duEmptyLine" }, t("ladderLocalEmpty"))
          : h("div", { className: "duLadder" }, ladder.local.map((rung, index) => {
              const attempt = rung.attempt ?? index + 1;
              return h("div", {
                key: `${attempt}-${index}`,
                className: "duRung",
                "data-layer": "plugin",
                "data-current": index === 0 ? "true" : undefined,
              },
                h("span", { className: "duRungIndex" }, String(attempt)),
                h("span", { className: "duRungName" }, fmt.fill(t("ladderAttempt"), { n: attempt })),
                h("span", { className: "duRungNote" },
                  fmt.duration(rung.delayMs),
                  rung.clamped === true ? h(Tag, { key: "cap", tone: "warn" }, t("ladderClamped")) : null,
                ),
              );
            })),

        h("h4", { className: "duSubHead" }, t("ladderProviders")),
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

    function Breakdown({ t, fmt, stats }) {
      const codeRows = (Array.isArray(stats.byCode) ? stats.byCode : []).map((row) => ({
        key: String(row.code),
        label: String(row.code),
        count: Number(row.count) || 0,
        display: fmt.count(row.count),
      }));
      const providerRows = (Array.isArray(stats.byProvider) ? stats.byProvider : []).map((row) => ({
        key: String(row.provider),
        label: String(row.provider),
        count: Number(row.count) || 0,
        display: fmt.count(row.count),
      }));
      return h("div", { className: "duGrid2" },
        h(Bars, { key: "bycode", title: t("byCode"), rows: codeRows, emptyText: t("breakdownEmpty") }),
        h(Bars, { key: "byprovider", title: t("byProvider"), rows: providerRows, emptyText: t("breakdownEmpty") }),
      );
    }

    function OverviewTab(props) {
      const { t, fmt, data, stats, waits, now, paused, pending, controlAllowed, onRetryNow, config } = props;
      return h("div", { className: "duStack" },
        h(StatGrid, { t, fmt, data, stats, waits }),
        h(ActiveWaits, { t, fmt, waits, now, paused, pending, controlAllowed, onRetryNow }),
        h(LadderCard, { t, fmt, data, config, now }),
        h(Breakdown, { key: "dist", t, fmt, stats }),
      );
    }

    // ---------------------------------------------------------------------
    // Activity
    // ---------------------------------------------------------------------
    function RecentTable({ t, fmt, rows, now, emptyText }) {
      return h(Section, { title: t("recentTitle"), hint: t("recentHint") },
        rows.length === 0
          ? h("div", { className: "duEmptyLine" }, emptyText)
          : h("div", { className: "duTableWrap" },
              h("table", { className: "duTable" },
                h("thead", null,
                  h("tr", null, [
                    h("th", { key: "w", scope: "col" }, t("colWhen")),
                    h("th", { key: "a", scope: "col" }, t("colAttempt")),
                    h("th", { key: "c", scope: "col" }, t("colCode")),
                    h("th", { key: "p", scope: "col" }, t("colProvider")),
                    h("th", { key: "d", scope: "col" }, t("colDelay")),
                    h("th", { key: "s", scope: "col" }, t("colSession")),
                    h("th", { key: "o", scope: "col" }, t("colOutcome")),
                  ]),
                ),
                h("tbody", null, rows.map((row, index) => h("tr", { key: `${row.at ?? "row"}-${index}` },
                  h("td", { "data-muted": "true", title: fmt.clock(row.at) }, fmt.relative(row.at, now)),
                  h("td", { "data-mono": "true" }, String(row.attempt ?? "—")),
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
            ),
      );
    }

    function DeclinesTable({ t, fmt, rows, now, emptyText, onRetryCode, retryCodes, retryAllCodes, canEditPolicy }) {
      return h(Section, { title: t("declinesTitle"), hint: t("declinesHint") },
        rows.length === 0
          ? h("div", { className: "duEmptyLine" }, emptyText)
          : h("div", { className: "duTableWrap" },
              h("table", { className: "duTable" },
                h("thead", null,
                  h("tr", null, [
                    h("th", { key: "w", scope: "col" }, t("colWhen")),
                    h("th", { key: "c", scope: "col" }, t("colCode")),
                    h("th", { key: "p", scope: "col" }, t("colProvider")),
                    h("th", { key: "r", scope: "col" }, t("colReason")),
                    h("th", { key: "a", scope: "col" }, ""),
                  ]),
                ),
                h("tbody", null, rows.map((row, index) => {
                  const code = String(row.code ?? "—");
                  const already = Array.isArray(retryCodes) && retryCodes.includes(code);
                  const actionable = RETRYABLE_DECLINE_REASONS.has(row.reason) && !retryAllCodes;
                  return h("tr", { key: `${row.at ?? "row"}-${index}` },
                    h("td", { "data-muted": "true", title: fmt.clock(row.at) }, fmt.relative(row.at, now)),
                    h("td", { "data-mono": "true", title: row.message ?? undefined }, code),
                    h("td", { "data-mono": "true" }, String(row.provider ?? "—")),
                    h("td", { title: row.detail ?? row.message ?? undefined }, reasonText(t, row.reason)),
                    h("td", null, actionable
                      ? h("button", {
                          type: "button",
                          className: "duBtn",
                          "data-size": "tiny",
                          "data-variant": "quiet",
                          disabled: !canEditPolicy || already,
                          onClick: () => onRetryCode(code),
                        }, t("retryThisCode"))
                      : null),
                  );
                })),
              ),
            ),
      );
    }

    function ActivityTab(props) {
      const {
        t, fmt, stats, now, pending, controlAllowed,
        resetConfirm, onAskReset, onCancelReset, onReset,
        onRetryCode, retryCodes, retryAllCodes, canEditPolicy,
      } = props;
      const uid = React.useId();
      const [codeFilter, setCodeFilter] = React.useState("");
      const [providerFilter, setProviderFilter] = React.useState("");

      const recent = Array.isArray(stats.recent) ? stats.recent : [];
      const declines = Array.isArray(stats.declines) ? stats.declines : [];
      const codeOptions = uniqueStrings([
        ...recent.map((row) => row?.code),
        ...declines.map((row) => row?.code),
      ]).sort();
      const providerOptions = uniqueStrings([
        ...recent.map((row) => row?.provider),
        ...declines.map((row) => row?.provider),
      ]).sort();
      const matches = (row) => (codeFilter.length === 0 || row?.code === codeFilter)
        && (providerFilter.length === 0 || row?.provider === providerFilter);
      const recentRows = recent.filter(matches);
      const declineRows = declines.filter(matches);
      const filtering = codeFilter.length > 0 || providerFilter.length > 0;
      const emptyText = filtering ? t("filterEmpty") : t("recentEmpty");

      return h("div", { className: "duStack" },
        h("div", { key: "filters", className: "duFilterBar" },
          h("div", { className: "duFilterField" },
            h("label", { htmlFor: `${uid}-filter-code`, className: "duFilterLabel" }, t("filterCode")),
            h("select", {
              id: `${uid}-filter-code`,
              className: "duSelect",
              value: codeFilter,
              onChange: (event) => setCodeFilter(event.target.value),
            },
              h("option", { value: "" }, t("filterAll")),
              codeOptions.map((code) => h("option", { key: code, value: code }, code)),
            ),
          ),
          h("div", { className: "duFilterField" },
            h("label", { htmlFor: `${uid}-filter-provider`, className: "duFilterLabel" }, t("filterProvider")),
            h("select", {
              id: `${uid}-filter-provider`,
              className: "duSelect",
              value: providerFilter,
              onChange: (event) => setProviderFilter(event.target.value),
            },
              h("option", { value: "" }, t("filterAll")),
              providerOptions.map((provider) => h("option", { key: provider, value: provider }, provider)),
            ),
          ),
          h("button", {
            key: "clear",
            type: "button",
            className: "duBtn",
            "data-variant": "quiet",
            disabled: !filtering,
            onClick: () => {
              setCodeFilter("");
              setProviderFilter("");
            },
          }, t("filterReset")),
        ),

        h(RecentTable, {
          key: "recent",
          t, fmt, rows: recentRows, now,
          emptyText: recent.length === 0 ? t("recentEmpty") : emptyText,
        }),

        h(DeclinesTable, {
          key: "declines",
          t, fmt, rows: declineRows, now,
          emptyText: declines.length === 0 ? t("declinesEmpty") : emptyText,
          onRetryCode, retryCodes, retryAllCodes, canEditPolicy,
        }),

        h(Section, { key: "counters", title: t("countersTitle"), hint: t("countersHint") },
          resetConfirm
            ? h("div", {
                className: "duInline",
                role: "group",
                "aria-label": t("resetConfirm"),
              },
                h("span", null, t("resetConfirm")),
                h("button", {
                  type: "button",
                  className: "duBtn",
                  disabled: pending !== null,
                  onClick: onReset,
                }, pending === "reset" ? t("working") : t("resetYes")),
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-variant": "quiet",
                  disabled: pending !== null,
                  onClick: onCancelReset,
                }, t("resetNo")),
              )
            : h("button", {
                type: "button",
                className: "duBtn",
                disabled: !controlAllowed || pending !== null,
                onClick: onAskReset,
              }, t("reset")),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Policy
    // ---------------------------------------------------------------------
    function PolicyTab(props) {
      const {
        t, fmt, config, dirty, writable, pending, markerInvalid,
        knownCodes, recommendedExclude, alwaysTerminal,
        onPatch, onDiscard, onSave,
      } = props;
      const uid = React.useId();
      const disabled = !writable || pending !== null;
      const retryCodes = Array.isArray(config.retryCodes) ? config.retryCodes : [];
      const excludeCodes = Array.isArray(config.excludeCodes) ? config.excludeCodes : [];
      const retryingEveryCode = config.retryAllCodes === true;
      const retryOptions = uniqueStrings([...knownCodes, ...DEFAULT_RETRY_CODES]).sort();
      const excludeOptions = uniqueStrings([...knownCodes, ...alwaysTerminal]).sort();
      const retryInputId = `${uid}-retry-input`;
      const excludeInputId = `${uid}-exclude-input`;
      const markerId = `${uid}-marker-file`;

      return h("div", { className: "duStack" },
        h("div", { key: "actions", className: "duActionBar" },
          h("span", { className: "duActionBarMeta" }, dirty ? t("policyDirtyHint") : t("policyHint")),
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
            disabled: disabled || !dirty || markerInvalid,
            onClick: onSave,
          }, pending === "save" ? t("saving") : t("save")),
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
            ),
            h(Field, {
              key: "initial",
              id: `${uid}-initial-delay`,
              label: t("initialDelay"),
            },
              h(NumberField, {
                id: `${uid}-initial-delay`,
                value: config.initialDelayMs,
                min: 1,
                step: 100,
                disabled,
                onCommit: (next) => onPatch({ initialDelayMs: next }),
              }),
              h("span", { className: "duUnit" }, "ms"),
            ),
            h(Field, {
              key: "ceiling",
              id: `${uid}-max-delay`,
              label: t("maxDelay"),
            },
              h(NumberField, {
                id: `${uid}-max-delay`,
                value: config.maxDelayMs,
                min: 1,
                step: 1000,
                disabled,
                onCommit: (next) => onPatch({ maxDelayMs: next }),
              }),
              h("span", { className: "duUnit" }, "ms"),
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
            h(SwitchField, {
              key: "without",
              id: `${uid}-without-policy`,
              label: t("withoutPolicy"),
              hint: t("withoutPolicyHint"),
              checked: config.retryWithoutProviderPolicy === true,
              disabled,
              onChange: (next) => onPatch({ retryWithoutProviderPolicy: next }),
            }),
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
            ),
            h(Field, {
              key: "timecap",
              id: `${uid}-time-cap`,
              label: t("timeCap"),
              hint: t("timeCapHint"),
            },
              h(NumberField, {
                id: `${uid}-time-cap`,
                value: config.maxRetryTimePerTurnMs,
                min: 1,
                step: 1000,
                nullable: true,
                placeholder: t("unlimited"),
                disabled,
                describedById: `${uid}-time-cap-hint`,
                onCommit: (next) => onPatch({ maxRetryTimePerTurnMs: next }),
              }),
              h("span", { className: "duUnit" }, "ms"),
            ),
            h(FieldBlock, {
              key: "exclude-codes",
              label: t("excludeTitle"),
              hint: t("excludeHint"),
            },
              h("div", { className: "duEmptyLine" },
                fmt.fill(t("alwaysTerminal"), { codes: alwaysTerminal.join(", ") }),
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

        h(Section, { key: "advanced", title: t("sectionAdvanced") },
          h("div", { className: "duFields" },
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
      );
    }

    // ---------------------------------------------------------------------
    // Diagnostics
    // ---------------------------------------------------------------------
    function Simulator({ t, fmt, codes, allowed }) {
      const uid = React.useId();
      const [form, setForm] = React.useState({ code: "", message: "", provider: "", status: "", providerRetryAfterMs: "" });
      const [busy, setBusy] = React.useState(false);
      const [result, setResult] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [invalid, setInvalid] = React.useState(false);

      const edit = (key) => (event) => {
        const value = event.target.value;
        setForm((current) => ({ ...current, [key]: value }));
        if (key === "code") setInvalid(false);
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
        if (result.verdict !== undefined) rows.push([t("simVerdict"), String(result.verdict)]);
        if (result.reason !== undefined) rows.push([t("simReason"), reasonText(t, result.reason)]);
        if (result.delayMs !== undefined) rows.push([t("simDelay"), fmt.duration(result.delayMs)]);
        if (result.attempt !== undefined) rows.push([t("simAttempt"), String(result.attempt)]);
        if (result.evidence !== undefined) rows.push([t("simEvidence"), String(result.evidence)]);
        if (result.matched !== undefined) rows.push([t("simMatched"), String(result.matched)]);
        if (result.status !== undefined) rows.push([t("simStatus"), String(result.status)]);
        if (result.code !== undefined) rows.push([t("simCode"), String(result.code)]);
      }

      return h(Section, { title: t("simTitle"), hint: t("simHint") },
        allowed
          ? h("div", { className: "duStack" },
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
                    codes.map((code) => h("option", { key: code, value: code })),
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
                    h("h4", { key: "head", className: "duSubHead" }, t("simResult")),
                    h("dl", { key: "grid", className: "duResultGrid" },
                      rows.map(([label, value]) => h("div", { key: label, className: "duResultRow" },
                        h("dt", { className: "duResultKey" }, label),
                        h("dd", { className: "duResultVal" }, value),
                      )),
                    ),
                  ],
            )
          : h("div", { className: "duEmptyLine" }, t("simUnavailable")),
      );
    }

    function DiagnosticsTab({ t, fmt, data, now }) {
      const uid = React.useId();
      const capabilities = capabilitiesOf(data);
      const simulateAllowed = capabilityFlag(data, "simulate", false);
      const diagnosticsAllowed = capabilityFlag(data, "diagnostics", false);
      const codes = codesOf(data);
      const [state, setState] = React.useState({ status: "idle", payload: null, error: null, fetchedAt: 0 });
      const [reload, setReload] = React.useState(0);
      const [feedback, setFeedback] = React.useState(null);

      React.useEffect(() => {
        if (!diagnosticsAllowed) return undefined;
        let cancelled = false;
        setState({ status: "loading", payload: null, error: null, fetchedAt: 0 });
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

      const copy = async () => {
        try {
          if (typeof navigator === "undefined" || navigator.clipboard === undefined) {
            throw new Error("clipboard unavailable");
          }
          await navigator.clipboard.writeText(text);
          setFeedback(t("diagCopied"));
        } catch {
          setFeedback(t("diagCopyFailed"));
        }
      };

      const download = () => {
        try {
          if (typeof document === "undefined" || typeof URL === "undefined" || typeof Blob === "undefined") {
            throw new Error("download unavailable");
          }
          const blob = new Blob([text], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = `unlimited-retry-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(url);
          setFeedback(null);
        } catch {
          setFeedback(t("diagDownloadFailed"));
        }
      };

      const plugin = pluginOf(data);
      const projection = capabilities.sessionProjection;
      const projectionError = capabilities.sessionProjectionError;
      const projectionOk = projection === true || projection === "registered";
      const projectionOff = projection === false || projection === "disabled-by-config";
      const projectionText = projectionOk
        ? t("projectionOk")
        : projection === "disabled-by-config"
          ? t("projectionDisabled")
          : projection === "pending"
            ? t("projectionPending")
            : projectionOff
              ? t("projectionFailed")
              : typeof projection === "string"
                ? fmt.fill(t("projectionDegraded"), { status: projection })
                : t("capUnavailable");
      const projectionCapability = projectionOk ? true : projectionOff ? false : null;
      const capabilityRows = [
        [t("capUnlimited"), capabilities.unlimited],
        [t("capRetriesEveryCode"), capabilities.retriesEveryCode],
        [t("capCanWriteConfig"), capabilities.canWriteConfig],
        [t("capRecordSessionEvents"), capabilities.recordSessionEvents],
        [t("capSessionProjection"), projectionCapability],
        [t("capDiagnostics"), capabilities.diagnostics],
        [t("capSimulate"), capabilities.simulate],
        [t("capControl"), capabilities.control],
      ];

      return h("div", { className: "duStack" },
        h("div", { key: "intro", className: "duIntro" },
          h("h2", { className: "duPageTitle" }, t("diagTitle")),
          h("p", { className: "duPageHint" }, t("diagHint")),
        ),

        h(Simulator, { key: "simulator", t, fmt, codes: codes.known, allowed: simulateAllowed }),

        h(Section, {
          key: "json",
          title: t("diagJsonTitle"),
          hint: t("diagJsonHint"),
          actions: diagnosticsAllowed
            ? h("div", { className: "duRowActions" },
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-size": "tiny",
                  disabled: state.status === "loading",
                  onClick: () => setReload((value) => value + 1),
                }, state.status === "loading" ? t("refreshing") : t("diagReload")),
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-size": "tiny",
                  disabled: text.length === 0,
                  onClick: () => {
                    void copy();
                  },
                }, t("diagCopy")),
                h("button", {
                  type: "button",
                  className: "duBtn",
                  "data-size": "tiny",
                  disabled: text.length === 0,
                  onClick: download,
                }, t("diagDownload")),
              )
            : undefined,
        },
          diagnosticsAllowed
            ? state.status === "error"
              ? h("div", { className: "duError", role: "alert" }, t("diagError"), " ", state.error)
              : state.status === "ready"
                ? [
                    feedback === null ? null : h("div", { key: "feedback", className: "duFieldHint", role: "status" }, feedback),
                    h("pre", { key: "pre", className: "duPre", tabIndex: 0, "aria-label": t("diagJsonTitle") }, text),
                  ]
                : h("div", { className: "duEmptyLine" },
                    state.status === "loading" ? t("diagLoading") : t("diagEmpty"),
                    state.status === "loading"
                      ? null
                      : h("div", { className: "duRowActions duMt10" },
                          h("button", {
                            type: "button",
                            className: "duBtn",
                            onClick: () => setReload((value) => value + 1),
                          }, t("diagLoad")),
                        ),
                  )
            : h("div", { className: "duEmptyLine" }, t("diagUnavailable")),
        ),

        h(Section, { key: "meta", title: t("metaTitle") },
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
              h("dt", { className: "duMetaKey" }, t("labelMountedAt")),
              h("dd", { className: "duMetaVal", title: fmt.clock(plugin.mountedAt) },
                fmt.relative(plugin.mountedAt, now),
              ),
            ),
            h("div", { className: "duMetaRow" },
              h("dt", { className: "duMetaKey" }, t("labelSchema")),
              h("dd", { className: "duMetaVal" }, String(data?.schemaVersion ?? "—")),
            ),
          ),
          h("h4", { className: "duSubHead" }, t("projectionTitle")),
          h("div", { className: "duMetaVal" }, projectionText),
          projectionError === undefined || projectionError === null
            ? null
            : h("div", { className: "duError" }, String(projectionError)),
          h("h4", { className: "duSubHead" }, t("capabilitiesTitle")),
          h("div", { className: "duTags" },
            capabilityRows.map(([label, value]) => h(Tag, {
              key: label,
              tone: value === true ? "ok" : value === false ? "error" : "muted",
            }, `${label}: ${value === true ? t("capAvailable") : value === false ? t("capUnavailable") : "—"}`)),
          ),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Page
    // ---------------------------------------------------------------------
    function useEmptyFeed() {
      return null;
    }

    function initialTabOf(value) {
      return TABS.some((entry) => entry.id === value) ? value : "overview";
    }

    function LoadingCard({ t, error, onRefresh }) {
      const failed = error !== null && error !== undefined && String(error).length > 0;
      return h("div", { className: "duCard" },
        h("div", { className: "duCardBody" },
          failed
            ? [
                h("div", { key: "alert", className: "duEmptyLine", role: "alert" }, t("unreachable")),
                h("div", { key: "detail", className: "duError" }, String(error)),
              ]
            : [
                h("div", { key: "a", className: "duSkeleton", "data-w": "42" }),
                h("div", { key: "b", className: "duSkeleton", "data-w": "68" }),
                h("div", { key: "c", className: "duSkeleton", "data-w": "55" }),
              ],
          failed ? null : h("div", { key: "text", className: "duEmptyLine duMt12" }, t("loadingBody")),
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
      const readFeed = typeof props.useFeed === "function" ? props.useFeed : useEmptyFeed;
      const state = readFeed((value) => value);
      const fmt = React.useMemo(() => makeFormat(t), [t]);
      const now = useNow(1000);

      const snapshot = state ?? {
        status: "loading",
        data: null,
        error: null,
        errorCode: null,
        fetchedAt: 0,
        consecutiveFailures: 0,
      };
      const data = snapshot.data ?? null;
      const serverConfig = data !== null && typeof data.config === "object" && data.config !== null ? data.config : null;
      const draftState = useDraft(serverConfig);
      const config = configWithDefaults(draftState.draft ?? serverConfig);
      const markerInvalid = !isAbsolutePath(config.markerFile);

      const capabilities = capabilitiesOf(data);
      const writable = capabilities.canWriteConfig === true;
      const controlAllowed = capabilityFlag(data, "control", false);
      const codes = codesOf(data);
      const stats = statsOf(data);
      const waits = waitsOf(data);
      const runtime = runtimeOf(data);
      const serverPaused = runtime.paused === true;

      const [tab, setTab] = React.useState(() => initialTabOf(props.initialTab ?? props.defaultTab));
      const [pending, setPending] = React.useState(null);
      const [outcome, setOutcome] = React.useState(null);
      const [resetConfirm, setResetConfirm] = React.useState(false);
      const [pauseIntent, setPauseIntent] = React.useState(null);

      React.useEffect(() => {
        if (feed === null || typeof feed.start !== "function") return undefined;
        feed.start();
        return () => feed.stop();
      }, [feed]);

      React.useEffect(() => {
        if (pauseIntent !== null && serverPaused === pauseIntent) setPauseIntent(null);
      }, [pauseIntent, serverPaused]);

      const paused = pauseIntent === null ? serverPaused : pauseIntent;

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
            setOutcome({ tone: "ok", text: t("pauseDone") });
          } else if (action === "resume") {
            setPauseIntent(false);
            setOutcome({ tone: "ok", text: t("resumeDone") });
          } else {
            setOutcome({ tone: "ok", text: t("retryNowDone") });
          }
          void feed?.load?.();
        } catch (error) {
          if (action === "pause" || action === "resume") setPauseIntent(null);
          setOutcome({ tone: "error", text: t("controlFailed"), detail: messageOf(error) });
        } finally {
          setPending(null);
        }
      };

      const save = async () => {
        if (pending !== null || draftState.draft === null || !writable || markerInvalid) return;
        const body = configBody(draftState.draft);
        setPending("save");
        setOutcome(null);
        try {
          await postJson(ENDPOINTS.config, body);
          // Optimistic baseline: the submitted body is what the host now holds,
          // so the stale snapshot from before the reload cannot revive "dirty".
          draftState.commit(body);
          setOutcome({ tone: "ok", text: t("saved") });
          void feed?.load?.();
        } catch (error) {
          setOutcome({ tone: "error", text: t("saveFailed"), detail: messageOf(error) });
        } finally {
          setPending(null);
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
          setOutcome({ tone: "ok", text: t("resetDone") });
          void feed?.load?.();
        } catch (error) {
          setOutcome({ tone: "error", text: t("resetFailed"), detail: messageOf(error) });
        } finally {
          setPending(null);
        }
      };

      const addRetryCode = (code) => {
        if (!writable) return;
        const current = Array.isArray(config.retryCodes) ? config.retryCodes : [];
        if (current.includes(code)) return;
        draftState.patch({ retryCodes: [...current, code] });
        setOutcome({ tone: "ok", text: fmt.fill(t("addedToRetryCodes"), { code }) });
        setTab("policy");
      };

      const patchDraft = (changes) => {
        setOutcome(null);
        draftState.patch(changes);
      };

      const notices = [];
      if (snapshot.status === "error" && data !== null && Number(snapshot.consecutiveFailures ?? 0) >= 3) {
        notices.push(h(Notice, {
          key: "network",
          tone: "error",
          detail: snapshot.error,
        }, t("unreachable")));
      }
      if (data !== null && !writable) {
        notices.push(h(Notice, { key: "readonly", tone: "muted" },
          capabilities.canWriteConfig === false ? t("readOnly") : t("noRow"),
        ));
      }
      if (outcome !== null) {
        notices.push(h(Notice, {
          key: "outcome",
          tone: outcome.tone,
          detail: outcome.detail,
          onDismiss: () => setOutcome(null),
          dismissLabel: t("dismiss"),
        }, outcome.text));
      }

      let body;
      if (data === null) {
        body = h(LoadingCard, {
          t,
          error: snapshot.status === "error" ? snapshot.error : null,
          onRefresh: () => {
            void refresh();
          },
        });
      } else if (tab === "policy") {
        body = h(PolicyTab, {
          t, fmt, config,
          dirty: draftState.dirty,
          writable,
          pending,
          markerInvalid,
          knownCodes: codes.known,
          recommendedExclude: codes.recommendedExclude,
          alwaysTerminal: codes.alwaysTerminal,
          onPatch: patchDraft,
          onDiscard: discard,
          onSave: () => {
            void save();
          },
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
        body = h(DiagnosticsTab, { t, fmt, data, now });
      } else {
        body = h(OverviewTab, {
          t, fmt, data, stats, waits, now,
          paused,
          pending,
          controlAllowed,
          onRetryNow: (wait) => {
            if (typeof wait?.id === "string") void control("retry-now", wait.id);
          },
          config,
        });
      }

      return h("div", { className: "duRoot" }, [
        h("style", { key: "css" }, CSS),
        h(Header, {
          key: "header",
          t,
          status: snapshot.status,
          paused,
          dirty: draftState.dirty,
          pending,
          controlAllowed,
          onRefresh: () => {
            void refresh();
          },
          onTogglePause: () => {
            void control(paused ? "resume" : "pause");
          },
        }),
        h(TabBar, { key: "tabs", t, uid, tab, onChange: setTab }),
        ...notices,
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
      ctx.effect(() => () => feed.dispose(), "unlimited-retry: dispose polling");

      ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "unlimited-retry",
        order: 35,
        label: () => t("nav"),
        locale: NS,
        inject: () => ({ hooks: { feed: feed.store }, feed }),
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
