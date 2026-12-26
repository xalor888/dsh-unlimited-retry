# dsh-unlimited-retry

[English](README.md) · **简体中文**

[![CI](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-unlimited-retry.svg)](https://www.npmjs.com/package/dsh-unlimited-retry)
[![license](https://img.shields.io/github/license/xalor888/dsh-unlimited-retry.svg)](LICENSE)
[![node](https://img.shields.io/node/v/dsh-unlimited-retry.svg)](package.json)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.3.0--0%20%3C0.4.0--0%20%7C%7C%20%3E%3D0.4.0--alpha.2%20%3C0.5.0--0-8a2be2.svg)](#兼容性)

> **已归档，不再维护。** DeepSeek Harness 0.4 已内置按 Provider 配置的「重试策略」
> （设置 → 模型 → Provider → 重试策略），其中「所有错误」模式会持续重试失败的请求，
> 直到成功或本轮被停止。本仓库仅作只读留档，6.2.0 是最后一个版本。

为 DeepSeek Harness 0.3 / 0.4 的 agent 循环提供**有预算、会话感知**的模型请求重试，
并内置**会话级重试驾驶舱**与五页签诊断面板。

长时间无人值守的任务，不该因为一次瞬时网络抖动就整轮失败。本插件是宿主**请求失败
事件**上**最内层**的恢复层（0.3.0-rc.4 起是 `agent/request-finish`，此前是
`agent/request-error`）：它只看得见没有任何其他恢复层接手的失败，并用指数退避、延迟
上限和一整套可见的预算让这些请求继续重试。

同一个包同时支持 DSH Web 界面和官方桌面客户端（Electron）。6.0.0 补上了此前缺失
的一块：你不必离开会话、打开设置，就能看见“现在在重试什么、还剩多少预算、怎么
停”。重试横幅就在输入框上方，会话面板里有「重试」分区，设置页则升级为五页签
驾驶舱。

> **重试不是无限预算。** 6.2.0 默认不设单步次数上限，但保留了**每轮**重试上限
> （`maxRetriesPerTurn`，默认 40），并提供可选的**每轮等待预算**
> （`maxRetryTimePerTurnMs`）。一个错误如果熬过了整轮的所有步骤，到这里就结束。
> 重试也无法让失效的凭证、耗尽的额度或畸形的请求变成功 —— 它只是给“本来能恢复的
> 失败”多留一点时间。每个界面都展示它正在花掉的预算，而不是暗示重试不要钱。

![总览页签（示例数据）：实时状态、有预算的等待、最近 60 分钟曲线与延迟分布](assets/screenshot-1.png)

<sub>截图数据为示例。布局、文案与控件均来自插件本身。</sub>

## 兼容性

| 要求 | 6.2.0 |
|---|---|
| **DeepSeek Harness** | `>=0.3.0-0 <0.4.0-0 \|\| >=0.4.0-alpha.2 <0.5.0-0`（`engines.dsh`）—— **最后验证于 0.4.0-alpha.2 与 0.3.0-rc.4** |
| **Node.js** | `^24.22.3 \|\| >=26.13.1`（`engines.node`） |
| **客户端运行时** | React 19 —— 0.3 / 0.4 的 Web / 桌面客户端运行时 |
| **界面** | DSH Web 界面（`dsh web`）与官方桌面客户端 |
| **会话格式** | v4（0.3.0 的 `session-format-v3-to-v4` 读取期校验） |
| **DSH 0.2.x** | **6.x 不再支持** —— 请停留在 `dsh-unlimited-retry@4.0.1` |
| **用到的宿主服务** | `webServer`（可选）、`settings`（可选）、`configEditor`（面板写入）、`sessionProjections` + `sessionData`（持久重试事件）、`commands`（可选的 `/retry`） |

`-0` 下界是刻意的：宿主用 `includePrerelease: true` 匹配 `engines.dsh`，只有带预发布
标记的边界才能接纳 `0.3.0-rc.4` 这类预发布运行时；写成 `>=0.3.0` 会静默排除所有
0.3.0 预发布版本。README 里的 dsh 徽章同样按 `-0` 边界书写，与 `engines` 逐字一致。
0.4 线从 `0.4.0-alpha.2` 起算：这是本测试套件实际跑过的第一个 0.4 版本，所以更早的
0.4 预发布版本不在声明范围内。

DSH **不在启动时强制** `engines.node`；它通过兼容性预检强制 `engines.dsh` 和
`dsh-*` peer 范围。所以 `engines.node` 是对包管理器和 CI 的诚实声明，不是启动闸门。

### 从 6.1.x 升级

`6.2.0` 让插件适配 0.4 宿主线，并重做了全部界面。快照（`schemaVersion: 3`）、投影
版本和 15 个配置键都没动，升级等于重启宿主加刷新一次页面。

- **宿主事件。** DSH 0.3.0-rc.4 把 `agent/request-error` 改名为
  `agent/request-finish`，成功请求现在也会触发它。插件同时监听两个名字，并且只处理
  携带失败信息的载荷，所以成功的请求绝不会被重发。
- **宿主范围。** `engines.dsh` 现在是
  `>=0.3.0-0 <0.4.0-0 || >=0.4.0-alpha.2 <0.5.0-0`；0.3 的 profile 不改补丁也能继续用。
- **界面。** 输入框上方的卡片、会话面板分区和设置页共用一套圆角设计系统；宽屏下
  「会话」页签是左列表右详情。
- **修复。** 被宿主拒绝的控制请求现在会在输入框卡片上直接显示，而不是只念给屏幕
  阅读器；卡片的进度条会报告数值；会话面板分区可以直接暂停或恢复重试。

### 从 5.x 升级

**6.0.0 是快照读取方与面板信息架构的破坏性版本，但不是配置层的破坏性版本：15 个
配置键、默认值和文件格式全部不变。**

| 方面 | 5.0.0 | 6.0.0 |
|---|---|---|
| 快照 | `schemaVersion: 2` | `schemaVersion: 3` —— 新增 `sessions`、`session`、`stats.recovered`、`stats.delayBuckets`；既有字段不变 |
| 投影 `stateVersion` | 4 | 5（链身份字段可为 `null`；首次读取时从会话日志重算） |
| 面板 | 设置页里的四个页签 | **五个页签**，外加两处会话内界面 |
| 会话 | 只有一个“重试中的会话”数字 | **会话页签**，列表 + 单会话详情 |
| 会话视图 | — | `/unlimited-retry/stats?sessionId=…` |
| 策略模拟器 | 诊断 | **策略**（它验证的是策略，就该和策略放一起） |
| `/retry` 命令 | — | 新增：status、pause、resume、retry-now、cancel-waits、policy |
| 计数 | `scheduled`、`performed`、`skipped`、`cancelled`、`declined` | 新增 `recovered` |
| 诊断 | JSON 导出 | **支持包**复制 + 环境 + 能力 + 原始 JSON |
| 配置键 | 15 个 | **15 个，不变** —— 不需要改补丁 |
| DSH 范围 | `>=0.3.0-0 <0.4.0-0` | 不变 |

升级命令：

```bash
# 1) 把插件换到 6.2.0（web profile）。宿主可以留在 0.3 线，也可以升到 0.4.0-alpha.2 及以后。
dsh plugin --profile web add dsh-unlimited-retry@6.2.0

# 2) 重启宿主，然后硬刷新浏览器（Cmd+Shift+R / Ctrl+F5）。
```

**官方桌面客户端**请走 **插件 → 添加插件**，输入
`dsh-unlimited-retry@6.2.0`；为什么命令行管不了桌面 profile，见
[装在哪里](#装在哪里)。

如果你是从本仓库安装的，更新检出后重新 link：

```bash
git -C /path/to/dsh-unlimited-retry pull
dsh plugin --profile web add link:/path/to/dsh-unlimited-retry
```

从 **4.x** 过来？5.0.0 已经把插件移到 0.3.0 宿主线并改过若干默认值：先按
[CHANGELOG.md](CHANGELOG.md) 里的 4.x → 5.0.0 对照表处理，再执行上面的 6.0.0
升级。6.0.0 没有新增配置键，5.x 的补丁层可以原样继续用。

**如果你自己的 profile 补丁层重述了本插件的 `config`**，它在加载时仍会替换**整个**
`config` 块。6.0.0 没有新增键，所以没有东西必须补 —— 顺手复核一下 `retryCodes` 和
三个预算键即可。

**如果你读取 HTTP 快照**，请接受 `schemaVersion: 3`。版本 3 是纯增量：版本 2 的每个
字段都保留原名与原义。需要新数据时，再处理 `sessions[]`、`session`、
`stats.recovered` 和 `stats.delayBuckets`；忽略未知字段的读取方可以继续工作。

**如果浏览器里缓存着 v5 客户端**，它仍能在 6.0.0 宿主上正常渲染：它只读自己认识的
字段，而版本 3 没有改名或删除其中任何一个。它只是不会显示会话页签、会话内界面和
新计数。硬刷新即可拿到 v6 客户端；页脚版本号会告诉你当前加载的是哪一版 bundle。

## 在重试阶梯里的位置

DSH 自带 `@deepseek-ai/dsh-llm-retry`，但它只是重试的**执行器** —— 预算挂在每个
provider 适配器的 `retryPolicy` 上。默认的 `mode: "normal"` 在 `maxRetries`（随包
组合里是 5）之后放弃并委派，于是该步骤失败、整轮以错误关闭、任务结束。
`mode: "always"` 会在自己的延迟上限内重试某个 provider 路由的所有失败，但它仍然是
**按 provider** 的：跨路由判断不了陌生错误码，也没有整轮预算。

`agent/request-error` 是瀑布（waterfall）事件，Cordis 按“外层优先”执行监听器，
所以**最后注册的监听器在最内层**。本插件就注册在那里：其他所有恢复层先发言，只有
没人接手的失败才会落到这里。

| 第几次 | 由谁处理 | 行为 |
| --- | --- | --- |
| 1 – N | provider 的 `retryPolicy` | 它自己的预算、错误码与延迟 |
| N+1 – ∞ | **本插件** | 指数退避 + 抖动，单次延迟封顶 `maxDelayMs`，整轮受预算约束 |

`N` 由实际服务的适配器发布 —— 随包组合是 5，而面板显示的是**观测到**的值，不是猜的。
注册在同一事件上的其他层也排在前面：上下文溢出压缩、图片卸载
（`dsh-compaction-image-offload`），以及任何别的重试插件。

## 6.0 新增了什么

- 🧭 **会话级驾驶舱。** 输入框上方的重试横幅 + 会话面板里的「重试」分区，显示**这个
  会话**当前第几次、还剩多久、三个预算各用了多少，并把**立即重试**、**暂停**、
  **恢复**放在手边。
- 🗂️ **五个页签**：总览、会话、策略、记录、诊断。会话页签是新的，不用再从等待行里
  猜会话 id。
- 🔍 **状态说真话。** 可达性与运行状态分开：绿色的 `实时` 不能再掩盖 `已关闭`、
  `已暂停` 或陈旧快照。
- 📊 **预算是第一等公民。** 单步次数、每轮重试、每轮等待各有一行读数，有上限的维度带进度条；`null` 显示为
  **不限**，绝不画成 0。
- ✅ **`recovered`** 统计“重试之后真的恢复”的请求数，进程级与会话级都有。
- 📈 **`delayBuckets`** 把排期延迟变成八档直方图。
- 🎛️ **策略预设** —— 温和、标准、激进 —— 只改预算与延迟键；另有 **JSON 导入/导出**
  方便分享一条策略。
- ⌨️ **`/retry`**：在输入框里就能看状态、暂停、恢复、立即重试、取消等待、改策略。
- 📦 **支持包**：环境、能力、计数与最近决定打成一份 JSON，本机路径已脱敏。

## 功能

### 重试行为

- 🔁 **默认不设单步次数上限**（仅针对策略接受的失败）—— 用每轮硬上限兜底，避免
  永久故障把一轮拖住
- ⏱️ **指数退避 + 抖动**：从 `initialDelayMs` 开始翻倍，封顶 `maxDelayMs`，每次延迟
  都有随机浮动，避免同步重试风暴
- 🧱 **上限是硬约束**：`maxDelayMs` 冲突时优先；即使把首次延迟设成 10 毫秒，也不会
  被悄悄抬高
- ⏲️ **可选的每轮等待预算**（`maxRetryTimePerTurnMs`）：同一轮内本插件排期的延迟
  总和受限，会越界的延迟被截断到剩余额度
- 🎯 **尊重 provider 建议的等待，但仍然封顶**：`providerRetryAfterMs` 会被采纳，再由
  `maxDelayMs` 夹住，单个 provider 无法把任务长期挂起
- 🧭 **按步重置的阶梯**：一条阶梯属于一个 `(turn, step, provider)` 链，新步骤从第 1
  次重新开始，而不是接着上一步的封顶值
- 🔌 **感知 provider 策略**：适配器发布了 `retryPolicy` 就跟着它，完全没发布也能重试
  （`retryWithoutProviderPolicy`），面板会列出每个 provider 观测到的策略
- 🛑 **取消永不重试**：在任何配置下 `ABORTED` 都是终止码（见下文）

### 失败证据

错误**码**是最强的信号，但不是唯一信号。遇到陌生错误码 —— 比如网关给自家错误加的
命名空间 `InferHub.ModelArts.81001.400` —— 插件会依次读取消息与状态码：

1. DSH 自己认定为瞬时的码（`STREAM_CLOSED`、`MALFORMED_RESPONSE`）；
2. 瞬时措辞（`rate limit`、`concurrency limit exceeded`、`timeout`、
   `upstream_stream_interrupted`、`stream interrupted`、`connection reset`、
   `socket hang up`、`5xx` 等）；
3. 永久措辞（`invalid argument`、`unsupported`、`quota`、`unauthorized`、
   `context length`、`payload too large` 等）；
4. 永久错误码（`AUTH`、`QUOTA`、`CONTEXT_WINDOW_EXCEEDED`、`NO_ADAPTER` 等）；
5. HTTP 状态码：`408`、`409`、`425`、`429` 与任何 `5xx` 可重试，其余 `4xx` 终止；
6. 什么都认不出来 → *未知*，**默认不重试**，除非它的码在重试集合里，或打开了
   `retryAllCodes`。

瞬时证据**先于**永久证据判断，这是刻意的。网关完全可能把可恢复的状况包在 4xx 里
（实测过 `tier_limit_exceeded … concurrency limit exceeded` 以一条通用上游错误的
形式返回）；误拒一个瞬时失败会把本来能跑完的一轮弄死，而误重试一个永久失败还有整轮
上限兜着。

每一次拒绝都会连同错误码、原因和原始消息出现在面板里。想只按码和状态码判断，把
`classifyTransientFailures: false` 关掉即可。

### 错误码

`retryCodes` 默认恰好是 DSH 0.3.0 自己的默认重试策略会重发的 6 个码：

```text
EMPTY_RESPONSE
INVALID_TOOL_ARGUMENTS
RATE_LIMIT
SERVER
TIMEOUT
TRANSPORT
```

`INVALID_TOOL_ARGUMENTS` 是 0.3.0 新增的（`MALFORMED_RESPONSE` 现在只表示 provider
流/协议违规）。重试它是安全的：这次尝试在**任何工具运行之前**就失败了，重发等于
重新采样模型，而不是重复执行已经完成的工具调用。

把 `retryCodes` 设成 `[]` 是有意义的选择，不是漏配：没有任何失败会仅因为错误码而
被重试，只有消息证据、可重试的状态码，或 `retryAllCodes` 才能发起重试。

### 每轮预算

三个维度各自独立，都在驾驶舱里可见：

| 配置 | 默认值 | 计的是什么 |
|---|---|---|
| `maxAttempts` | `null` | 一个**步骤**内的重试次数；`null` 表示不限 |
| `maxRetriesPerTurn` | `40` | 一**轮**内（跨所有步骤）排期的重试次数 |
| `maxRetryTimePerTurnMs` | `null` | 一轮内本插件花在**等待**上的毫秒数 |

阶梯每步都会重置，所以 `maxRetriesPerTurn` 才是挡住“跨步骤持续失败”的那道闸。
时间预算则是可选项，回答的是另一个问题 —— “一轮最多允许等多久？” —— 用墙钟数字
而不是次数来表达。会越界的延迟被截到剩余额度；额度用尽后，失败以 `time-limit`
交回上层。

每轮预算跨步骤保留，在 `turn/start` 与 `turn/end` 归零。会话视图直接给出
`remainingAttempts`、`remainingTurnRetries`、`remainingTurnWaitMs`，界面不需要自己
再推算一遍。

### 会话驾驶舱

- **输入框上方的横幅**：状态（`重试中` 或 `重试已暂停`）、第一条等待
  （`错误码 · provider · 第 N 次`）、其余等待（`+N`）、三个预算条、剩余延迟，以及
  两个最常用的控件：**立即重试** 和 **暂停/恢复**。
- **会话面板里的「重试」分区**：同一会话的计数标签、`已排期 · 已恢复 · 未重试`
  摘要、三个预算条、最多四条等待（各带**立即重试**）、链路坐标、最近六次重试、
  最近三条未重试记录。
- 两处读的是同一份 `?sessionId=` 快照，每个会话共用**一个轮询循环**。横幅在第一次
  等待出现时出现，没有等待时消失；进程暂停时，对插件见过的会话保留一行说明。

### 控制

| 控制 | 位置 | 作用 |
|---|---|---|
| 暂停 / 恢复 | 头部、总览、输入横幅、`/retry` | 进程级停止**新的**重试；已经在倒计时的等待继续 |
| 立即重试 | 总览、会话详情、输入横幅、会话面板、`/retry` | 立刻放行一条等待（`/retry` 会放行全部） |
| 取消等待 | `/retry`、`POST /unlimited-retry/control` | 把失败交回循环，不再重试 |
| 应用 / 放弃 | 策略 | 应用写入 profile 补丁层并热重载宿主；放弃恢复宿主当前值 |
| 清零计数 | 记录 | 确认后清空进程计数**与会话活动** |

暂停状态和计数器都属于**进程**，不属于某个会话：一次暂停会停掉该进程里的所有会话；
计数器挂在 `globalThis` 上，所以因写配置触发的重载不会把它们清零。**按会话暂停没有
实现**。

### 持久会话事件

每次排期重试都会追加两条事件，顺序与 `dsh-llm-retry` 一致：

1. `llm/retry` —— 在等待**之前**，日志因此只会记录真实发生过的等待；
2. `llm/retry-started` —— 在等待**之后**，请求真正重发时写入。

因此被中止或插件卸载打断的重试，会留下一条没有配对 `llm/retry-started` 的
`llm/retry` 记录，这正是事实。`mode` 记为 `always`，`policyKey` 是固定命名空间
`unlimited-retry`，不会与任何 provider 预算冲突。

只有在注册的会话投影**证明**了这条链时才会写入事件（见
[会话日志安全](#会话日志安全一条链一个身份)）。

### 诊断

- 🧪 **策略模拟器**（策略页签）：把一次合成失败（错误码、消息、provider、状态码、
  provider 建议等待）喂给循环用的同一个决策引擎，读回动作、判定、原因、第几次、
  延迟与证据。它使用**已保存**的策略，不会改动计数或等待队列。
- 📦 **支持包**（诊断页签）：一份 JSON，包含插件身份、客户端轮询状态、能力、投影
  状态、策略、计数、最近重试与最近拒绝。支持包会把本机路径脱敏；原始诊断 JSON
  保留路径。
- 🪜 **观测到的阶梯**：本插件自己的延迟行，加上本进程里出现过的每个 provider
  `retryPolicy`（模式、`maxRetries`、可重试码、延迟）。
- 🧾 **拒绝台账**：所有交回上层的失败，带面板翻译过的原因码，并支持按错误码、
  provider、结果和时间窗筛选。
- 🧮 **拆分计数**：`scheduled`、`performed`、`skipped`、`cancelled`、`declined`、
  `recovered` 各自独立，被取消的等待绝不会被算成“已重发的重试”。

## 会话驾驶舱

### 出现在哪里

![会话内（示例数据）：输入框上方的重试横幅，以及会话面板里的「重试」分区](assets/screenshot-3.png)

| 界面 | Slot | 显示内容 |
|---|---|---|
| 输入框上方横幅 | `conversation.input.dock` | 状态、第一条等待、三个预算条、剩余时间、立即重试、暂停/恢复 |
| 会话面板分区 | `conversation.session.panel.section` | 四个计数、预算、等待、链路、最近重试、未重试记录 |
| 设置页 | `settings.section`（`重试`） | 下面详细介绍的五页签驾驶舱 |

横幅是快路径：它就在你准备打字的地方，看倒计时不用打开任何面板。会话面板分区是详情
路径：它随面板折叠，也是唯一带单会话历史的**会话内**界面。设置页仍然负责策略、
全局视图和支持输出。

### 输入框上方的横幅

有一条等待在飞时，它用两行文字和一条进度条表达：

```text
● 重试中   TRANSPORT · deepseek · 第 3 次   +1 条                        8 秒   [立即重试] [暂停] [×]
单步 不限 · 每轮 7/40 · 等待 12 秒/15 分钟
▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁
```

- 圆点是运行状态：进行中，或已暂停。
- `错误码 · provider · 第 N 次` 命名第一条等待；`+N` 表示还有别的等待。横幅操作的
  始终是第一条。
- `单步`、`每轮`、`等待` 是三个预算，压成一行文字，横幅才不会长成六列。不设上限
  的维度读作**不限**。
- 底部 2px 的细条是当前等待的进度；右侧数字按 `startedAt` 和 `delayMs` 每秒重算，
  即使某次轮询丢了，倒计时也不会冻住。
- **立即重试**放行第一条等待；**暂停**在进程级停止新重试；**×** 在本机隐藏这条横幅。

### 会话面板里的「重试」分区

分区以四个数字开头 —— 重试、恢复、未重试、等待 —— 然后是：

1. **预算** —— 与横幅相同的三行读数；不设上限的那一维只写「不限」，不画空进度条。
2. **等待中的重试** —— 最多四行：第几次、错误码、provider、剩余时间、进度、
   **立即重试**。
3. **链路** —— `第 N 次 · 回合 N · 步骤 N`，以及本轮已花掉多少次重试。
4. **最近重试** —— 最多六行：第几次、错误码 · provider、延迟与结果
   （`已重发`、`已跳过`、`已取消`、`已恢复`）。
5. **未重试** —— 最多三条拒绝记录及翻译后的原因。

分区内容为空时，框架会把整节（含标题）隐藏，所以空闲会话不占任何垂直空间。

### 什么时候可见

| 场景 | 横幅 | 会话面板分区 |
|---|---|---|
| 没有会话（欢迎页） | 不渲染 | 不渲染 |
| 会话已打开、重试启用、没有等待 | **隐藏** | 该会话没有活动时**隐藏** |
| 有等待在倒计时 | 一次轮询内（≤1.5 秒）出现 | 出现 |
| 进程已暂停、没有等待 | **隐藏**（暂停状态看设置页或面板分区） | 插件见过该会话时显示并带**恢复** |
| 在「策略 → 显示」里关掉了该界面 | 不渲染 | 不渲染 |
| 会话面板被关闭，或窗口太窄放不下停靠面板 | 不受影响 | 打开面板前隐藏 |
| 宿主陈旧或不可达 | 保留最后一份快照；控件禁用 | 保留最后一份快照；控件禁用 |

横幅右侧的 **×** 只隐藏横幅，等价于关掉「策略 → 显示 → 输入框横幅」；两项开关都存在
本机 `localStorage`，不进宿主配置，也不影响其他浏览器。

两个实践细节：横幅属于**会话**，所以刚建好的空会话在第一次重试之前什么都不显示；
不确定是不是这个会话时，设置页是兜底入口。会话面板**默认停靠但可以关闭**，窄窗口下
尤其如此；面板本身关着时，分区不可能出现。

### 驾驶舱里的预算

每个界面都把 `null` 渲染成**不限**。进度条表示已配置上限的使用比例，不是估算：

- **单步次数** —— 当前步骤已用的尝试次数对 `maxAttempts`；阶梯每步重置，所以这条
  进度回到 0 是正常的。
- **每轮重试** —— 本轮已排期的重试次数对 `maxRetriesPerTurn`。
- **每轮等待** —— 本轮已排期的等待毫秒数对 `maxRetryTimePerTurnMs`。

数值来自宿主端的会话视图（`budget`），它从链路状态算出剩余量；客户端不靠计数反推。

### 每个会话一条轮询

同一会话的横幅与会话面板分区共用一个带引用计数的 `?sessionId=` 轮询。两处同时打开
只轮询一次，不是两次。轮询间隔 1.5 秒，宿主持续失败时退避到 15 秒，浏览器标签页
隐藏时暂停，重新可见时立刻刷新。最多保留 48 条会话轮询；需要新建时先回收空闲的。

## 面板

设置分区是一页五个页签。它每 1.2 秒轮询全局快照，在轮询期间保留未保存的策略编辑，
并通过 profile 补丁层写入策略。

### 总览

- **头部** —— 两个药丸：可达性（`实时`、`已陈旧`、`不可达`、`连接中`）与运行状态
  （`重试中`、`已暂停`、`已关闭`、`空闲`；宿主不可达时是`未知`）。右侧是刷新与
  暂停/恢复；策略草稿有改动时出现“有未保存的修改”药丸。这里刻意没有单独的
  “已启用”药丸：`autoRetry` 关闭时，运行状态就是 `已关闭`，所以“宿主能应答”与
  “重试开着”不会互相掩盖。
- **当前策略** —— 一行显示每轮重试上限、每轮等待预算、单步上限，并带一个去策略页的
  快捷入口。
- **现在** —— 每条等待一行：会话、第几次、错误码、provider、剩余时间、进度、
  **立即重试**。空态区分“没有等待”与“已暂停”。
- **KPI** —— **已恢复**、**已重发**（下方带已跳过/已取消）、**等待中**、
  **未重试的失败**。
- **图表** —— 最近 60 分钟的重试（12 个五分钟桶）、延迟分布（从 `0–1 秒` 到
  `60 秒+` 的八档）、按原因的拒绝。
- **最近重试** —— 最新五条，可跳转记录页。
- **最近会话** —— 最新五个会话；点击会打开会话页签并选中它。
- **参考** —— 折叠块：本插件第 1–8 档（超过 `maxAttempts` 截断，`已封顶` 只标
  一次，当前在飞的第几次高亮）、本进程观测到的 provider 策略、当前排除列表。

### 会话

![会话页签（示例数据）：选中一个会话，查看它的预算、链路、等待与历史](assets/screenshot-2.png)

双栏视图：

- **左栏** —— 本进程重试过或拒绝过的每个会话，最近活动在前，有等待在飞的排最前。
  每行显示已排期/已恢复/未重试计数、最近错误码、provider 与时间。搜索框匹配会话 id、
  错误码或 provider。列表有界：进程最多保留 240 个会话，页签列出最近 30 个。
- **右栏** —— 选中会话的详情，每 1.5 秒从 `?sessionId=…` 轮询：
  - 标签与 `已排期 · 已恢复 · 未重试` 摘要，
  - **预算**：单步次数、每轮重试、每轮等待，
  - **链路**：第 N 次、回合 N、步骤 N、本轮重试次数，
  - **等待中的重试**，各带**立即重试**，
  - **最近重试**（最多八条），带延迟与结果，
  - **未重试**（最多五条），带翻译后的原因。

未知会话 id 不是错误：宿主返回一份 `known: false` 的空视图，页签会回退到列表里的
第一个会话。列表、链路和计数都活在宿主进程内存里，所以重启会清空，**清零计数**也会
按需清空。

### 策略

页签顶部是保存栏，先说明“应用”会做什么 —— 只读组合、宿主陈旧、延迟顺序不合法、
标记文件是相对路径、有 N 项未保存、或没有改动 —— 只有点**应用**才落盘。未保存的
编辑会在页签上标记，并在轮询中保留；**放弃**恢复宿主当前值。

- **从预设开始** —— **温和**（单步 8 次、每轮 20 次、等待 15 分钟）、**标准**
  （单步不限、每轮 40 次、等待不限）、**激进**（单步、每轮、等待都不限），或
  **自定义**。预设只改草稿里的六个预算/延迟键，绝不动重试范围或高级开关；每张卡
  会显示与当前草稿的差异。
- **基础** —— 启用重试、单步次数上限、首次延迟、延迟上限、抖动。
- **哪些错误会被重试** —— 可移除的错误码芯片（移除最后一个是真的设置，不是恢复
  默认）、`retryAllCodes`、始终终止的错误码（带添加输入框、*使用推荐集合*、
  *全部清空*）。
- **预算** —— 单步次数上限、每轮重试上限、每轮等待预算。
- **高级** —— 无 provider 策略也重试、按失败消息判定、写入会话事件、写插件日志、
  标记文件。
- **策略 JSON** —— **导出 JSON** 下载全部 15 个字段；**导入 JSON** 校验粘贴的对象
  （只认已知键、检查范围、忽略 `$schema`）后写入草稿。导入不会保存，应用才会。
- **用这条策略试一次** —— 上文所述的模拟器。

数字字段：延迟与等待预算按**秒**输入，旁边显示精确毫秒值；次数是普通数字；抖动按
百分比。可空的字段留空表示“不设上限”，不是 0。

### 记录

- **筛选** —— 时间窗（全部、5 分钟、1 小时）、错误码、provider、结果，以及跨
  错误码/provider/消息/会话的文本搜索；筛选状态在刷新后保留。
- **按原因看未重试** —— 拒绝原因条形图，“为什么没在重试”在滚动之前就有答案。
- **最近重试** —— 最新在前；展开一行可看轮次/步骤、会话与精确时间。
- **未重试** —— 每条拒绝的错误码、provider 与翻译后的原因；展开一行可看决定细节、
  截断的原始消息、会话与轮次/步骤。*这个码也重试* 会把它加入策略草稿
  （`retryAllCodes` 已开、码已在集合里、或被排除/必然终止时会拒绝）。
- **计数器** —— 计数摘要（已排期、已重发、已恢复、未重试）与**清零计数**，需要
  确认。清零会同时清空全局计数与会话活动；暂停状态保留。

### 诊断

- **支持摘要** —— 插件版本、PID、运行时长、快照 schema、轮询状态、最近一次轮询
  错误、会话投影状态，以及**复制支持包**与**重新加载**。支持包会把本机路径
  （`installDir`、`configDocument`、`markerFile`、`cwd`）脱敏为 `<redacted>`。
- **能力** —— `无限次数`、`重试所有错误码`、`可写入配置`、`记录会话事件`、
  `会话投影`、`诊断接口`、`模拟器`、`暂停与立即重试`，各显示开/关/未知。
- **环境** —— Node、平台、架构、PID、Harness 版本（`DSH_INSTALL_DIR` 可见时）、
  安装目录、配置文档与生成时间。表格里路径显示为**已脱敏**；下面的原始 JSON 保留。
- **原始诊断 JSON** —— 默认折叠，带重新加载、复制、下载。

宿主把 `重试所有错误码` 报成“没有配置排除项”（`excludeCodes` 为空），它**不等于**
`retryAllCodes`。判断真实范围请看策略页。

### 头部与页脚

页脚显示当前加载的插件版本、宿主 PID 和最近一次重试。如果它与包版本不一致，说明
浏览器在跑缓存的客户端 bundle —— 硬刷新。

## `/retry` 命令

`/retry` 是**给人用的命令**，不是 agent 工具：暂停、恢复或放宽预算会改变 Harness 的
花费，所以模型永远拿不到它。命令和面板读同一份宿主状态、调用同一批控制/写入函数，
所以从哪边暂停或立即重试，都是同一个动作。

只有当组合里有 `commands` 服务时才会注册。如果 `/retry` 已被别的插件占用，本插件
记一条警告，其余功能照常。

| 命令 | 作用 |
|---|---|
| `/retry` 或 `/retry status` | 状态块：已关闭/已暂停/进行中、在飞的等待、本会话计数、三个预算、最近一次重试、链路、策略摘要，以及其他在等待的会话数 |
| `/retry pause` | 进程级暂停**新的**重试；已在倒计时的等待继续 |
| `/retry resume` | 恢复新重试 |
| `/retry retry-now` | 立刻放行所有等待，请求马上重发 |
| `/retry cancel-waits` | 取消所有等待，失败交回 agent 循环 |
| `/retry policy` | 打印当前策略与阶梯前几档 |
| `/retry policy <key>=<value> …` | 校验并通过 `configEditor` 写入策略补丁；宿主重载插件，进程级生效 |

`policy` 接受 14 个键 —— 除 `markerFile` 之外的每个配置键；标记文件仍由面板或配置
文档决定，免得一个宿主绝对路径进入命令记录。

| 值类型 | 键 | 语法 |
|---|---|---|
| 布尔 | `autoRetry`、`retryWithoutProviderPolicy`、`classifyTransientFailures`、`retryAllCodes`、`recordSessionEvents`、`log` | `true`/`false`、`yes`/`no`、`on`/`off`、`1`/`0` |
| 次数或空 | `maxAttempts`、`maxRetriesPerTurn`、`maxRetryTimePerTurnMs` | `1`–`86400000` 的整数；`none`、`null` 或 `0` 表示不限 |
| 毫秒 | `initialDelayMs`、`maxDelayMs` | `1`–`86400000` 的整数 |
| 比例 | `jitterRatio` | `0`–`1` |
| 码列表 | `retryCodes`、`excludeCodes` | 逗号分隔；逗号后的空格允许；空值表示清空 |

```bash
# 把单次延迟上限提到 30 秒。
/retry policy maxDelayMs=30000

# 只重试两个码。逗号后的空格没问题。
/retry policy retryCodes=SERVER, TIMEOUT

# 取消单步上限，并给本轮 15 分钟等待预算。
/retry policy maxAttempts=none maxRetryTimePerTurnMs=900000

# 不按错误码重试（消息证据仍然有效）。
/retry policy retryCodes=
```

注意：

- 除 `policy` 外，每个动词都不接受参数；多写一个词是可读的错误，不是静默忽略。
- 键或值不合法会返回解析器的说明加用法行；不会写入任何东西。
- `policy` 通过配置编辑器写入。组合里没有编辑器时会返回可读错误；请改
  `cordis.patch.yml`。
- 写策略会重载宿主半部。重载窗口很短，期间命令本身可能暂不可用；插件重新挂载后
  即恢复。
- 命令结果是纯文本。菜单描述是中英并置，因为 DSH 不对命令描述做本地化；面板文案
  正常本地化。
- `status` 只区分 `active` 与 `paused`，暂不报告 `autoRetry: false`。面板的运行
  药丸会显示 `已关闭`，`/retry policy` 会打印 `enabled: no`。

## 安装

### 从 npm（推荐）

```bash
dsh plugin --profile web add dsh-unlimited-retry@6.2.0
```

省略 `@6.0.0` 则安装最新版。

### 从本仓库

```bash
dsh plugin --profile web add github:xalor888/dsh-unlimited-retry
```

> ⚠️ npm 包名和 `github:` 规格指向同一个包名 —— **不要混装**，同时安装会留下互相
> 冲突的记录。如果你是用 `github:` 装的，先执行
> `dsh plugin --profile web remove dsh-unlimited-retry`。

### 本地开发

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-unlimited-retry
```

然后打开 **设置 → 重试**。在会话里，该会话第一次出现等待后，输入框上方会出现重试
横幅。

### 装在哪里

本仓库只维护一条产品线（`main`），同一个包支持两个界面。

| 界面 | 安装方式 |
|---|---|
| **DSH Web 界面** | 打开 **插件**，点 **添加插件**，输入 `dsh-unlimited-retry@6.2.0`；或在终端运行 `dsh plugin --profile web add dsh-unlimited-retry@6.2.0` |
| **官方桌面客户端（Electron）** | 打开 **插件**，点 **添加插件**，输入 `dsh-unlimited-retry@6.2.0` |

对话框接受 npm 包、Git 仓库和本地目录，所以同一个输入框也能填
`github:xalor888/dsh-unlimited-retry` 或 `link:` 路径。

#### 桌面端为什么不能用 `dsh plugin --profile desktop`

桌面客户端读取名为 `desktop` 的 profile，这个 profile 由 Electron 应用独占，命令行
是**故意**拒绝操作的：

```text
error: profile "desktop" is managed exclusively by the Electron application
```

用 `--profile web` 安装会落到 `web` profile，而桌面窗口读的是 `desktop`，于是什么都
不显示。界面安装路径会作用在当前应用真正拥有的 profile 上，所以它才是正确入口。

> 桌面端为什么可行：桌面 profile **就是** Web 模板（`base` + `web-app`），Electron
> 加载的是本地 Web 界面地址，所以 `dsh.client` 面板同样由 `client-modules` 加载，
> 不需要单独的客户端构建。
>
> `dsh web` 命令行使用自己的 `web` profile：更新后重启宿主，再硬刷新浏览器
> （`Ctrl+F5`，macOS 上是 `Cmd+Shift+R`）绕过缓存。

### 装完自检

分别验证宿主端和客户端。

**宿主端** —— 插件挂载了，路由活着：

```bash
# 未携带浏览器会话时返回 401 是正确的：这些路由要求鉴权。
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3080/unlimited-retry/stats
```

把 `markerFile` 设成绝对路径，宿主会在挂载时写一行 JSON —— 这是“宿主端确实跑过”的
最便宜证明，不依赖面板：

```json
{"plugin":"unlimited-retry","version":"6.2.0","mountedAt":"…","pid":4242,"config":{…}}
```

这里的 `401` 表示路由存在且受保护 —— 宿主端挂载了。`404` 表示路由从未注册：
宿主端没有挂载。

**客户端** —— 在浏览器开发者工具的 Network 里可以看到页面请求
`/plugins/??dsh-unlimited-retry/client.js&rev=…`，返回 `200` 说明浏览器半部正在被
提供。页脚显示的版本，是识别陈旧 bundle 最快的方式。

**会话端** —— 在会话里发一条消息，制造一次重试（或等一次瞬时失败），1.5 秒内观察
输入框上方的横幅。会话面板的**重试**分区会出现同样的数字；在输入框里敲 `/retry`
会打印状态块。

宿主端在、客户端不在，通常是缓存问题：硬刷新。

### 排障

**面板不出现。**

1. 打开 **设置**，看有没有 **重试** 这一行。没有的话，客户端半部没有挂载 —— 硬刷新
   页面，重启宿主，并确认插件装在了当前应用使用的 profile 里（`dsh web` 是 `web`，
   桌面应用是 `desktop`）。
2. 确认开发者工具 Network 里 bundle 返回 `200`（见上）。`404` 说明这个页面所在 profile
   里没有客户端半部。
3. 打开 **插件**，找到这个 bundle 的行；它能证明包已安装，即使设置分区缺失。

**宿主端没有挂载。**

1. `dsh --profile web --dump-config | grep -A3 unlimited-retry` 必须能看到 loader 行
   和它的 `config`。
2. 把 `markerFile` 设成绝对路径后重启；文件没出现说明宿主端从未运行（相对路径按设计
   会被忽略并告警）。
3. 读宿主日志：`log: true` 时，插件在挂载、每次排期重试、每次拒绝时都会写
   `[unlimited-retry] …`。日志静默且没有 marker 文件，说明这一行没被挂载。

**更新后面板数据陈旧，或版本号对不上。**

客户端 bundle 是可缓存的。硬刷新（`Ctrl+F5`、`Cmd+Shift+R`）；如果页脚版本仍与包
不一致，重启宿主 —— 面板写 `v5.x` 而宿主是 `6.0.0`，说明是旧的客户端 bundle，
而不是装了两份。

**重试横幅一直不出现。**

1. 横幅属于会话：欢迎页没有会话，也就没有横幅。
2. 只有在有等待、或进程已暂停且插件见过该会话时才渲染。健康的空闲会话什么都不显示。
3. 如果会话面板里也没有「重试」分区，说明该会话还没有重试活动 —— 发一次会瞬时失败
   的请求，再看 **总览 → 现在**。
4. 窄窗口下会话面板可能被隐藏；横幅不依赖面板，但分区依赖。

**斜杠菜单里没有 `/retry`。**

组合里没有 `commands` 服务，或 `retry` 已被别的插件注册。后一种情况下宿主日志会有
`could not register /retry (…); Usage: /retry …`。其余功能不受影响。

**策略是只读的。**

`capabilities.canWriteConfig` 为 `false`。两种原因：组合里没有 `configEditor` 服务，
或者这一行不可唯一寻址（上层覆盖了它，或 id 不是 `unlimited-retry`）。面板会分别
提示；这种情况下直接改 `cordis.patch.yml`。

**想知道某次失败为什么没被重试。**

打开 **策略 → 用这条策略试一次** 复现它，或者看 **记录 → 未重试**：那里列着错误码
与原因，展开一行可看原始消息。每一次拒绝都会记录，不存在静默的不重试。

**重试正常，但没有持久会话事件。**

`capabilities.recordSessionEvents` 为 `false`，且 `capabilities.sessionProjection`
给出了失败状态。0.3.0 的 `sessionProjections` 注册表要求**先挂 `sessionData`
provider**（`dsh-session-data-persisted`），只挂投影插件的组合永远拿不到实例。
随包的 `web` / `desktop` profile 顺序本来就是对的 —— 手工组合或测试替身必须按
`dsh-session-data-persisted` → `dsh-session-projection` 的顺序挂。重试本身不依赖
投影：插件退化为进程内阶梯，并且**宁可不写事件，也不猜 attempt 号**。

## 配置

直接改 `unlimited-retry` 行的 `config` 块，或用面板、`/retry policy`。上层任何覆盖
都会**整体替换** `config`，所以覆盖这一行的层必须把它想保留的字段全部重述。

当 `@deepseek-ai/schemastery` 能解析到时，插件会导出一份 `Config` schema，Loader 因此
会校验这些字段，组合也能读到它们。随包面板声明了自己的设置页
（`settings.configure({ auto: false })`），所以不会有自动生成的表单与它竞争。

| 字段 | 类型 | 默认值 | 作用 |
|---|---|---|---|
| `autoRetry` | boolean | `true` | 关闭后所有失败都交回循环 |
| `maxAttempts` | number \| null | `null` | 单步上限；`null` 表示不限 |
| `initialDelayMs` | number | `1000` | 首次退避延迟；仍受上限约束 |
| `maxDelayMs` | number | `60000` | **单次延迟上限；冲突时优先** |
| `jitterRatio` | number | `0.2` | 每次延迟的随机浮动比例（0–1） |
| `retryWithoutProviderPolicy` | boolean | `true` | 适配器没发布策略时也重试 |
| `classifyTransientFailures` | boolean | `true` | 按消息/状态码判断陌生错误码 |
| `retryCodes` | string[] | 0.3.0 的 6 个码 | 可重试的错误码；`[]` 表示不按码重试 |
| `retryAllCodes` | boolean | `false` | 除取消与排除外全部重试 |
| `maxRetriesPerTurn` | number \| null | `40` | 一轮内跨步骤的硬上限 |
| `maxRetryTimePerTurnMs` | number \| null | `null` | 一轮内的等待预算 |
| `excludeCodes` | string[] | `[]` | 始终终止的错误码；优先于 `retryCodes` |
| `recordSessionEvents` | boolean | `true` | 追加 `llm/retry` / `llm/retry-started` |
| `log` | boolean | `true` | 把重试决定写进宿主日志 |
| `markerFile` | string \| null | `null` | 可选的**绝对路径**，挂载探针 |

退休键：`terminalCodes` 仍会被当作 `excludeCodes` 的别名读取，并打一条写明替代项的
警告。其他未知键在挂载时被忽略，写入路径会直接拒绝。

延迟或抖动字段被清空会回落到默认值，而不是被当成 0：`Number(null)` 是 `0`，对延迟
来说那是忙等，对抖动来说等于没有抖动。清空 `maxAttempts` / `maxRetriesPerTurn` /
`maxRetryTimePerTurnMs` 则表示该维度“不设上限”。

### 单位

配置文档、HTTP 接口和 `/retry policy` 一律使用**毫秒**与普通次数。面板更友好：它按
**秒**接受 `initialDelayMs`、`maxDelayMs`、`maxRetryTimePerTurnMs`，并在字段旁显示
精确毫秒值。抖动按百分比编辑，存成 `0`–`1`。会话视图和所有图表始终用秒或精确次数
表达，不显示裸毫秒总数。

### 范围与 `retryCodes: []`

`retryCodes` 是允许列表，不是“其它全部”的过滤器。一个失败会在分类结果不是 `stop`、
未被排除，且满足以下任一条件时重试：

1. 分类器在错误码或消息里找到了瞬时证据；
2. 错误码在 `retryCodes` 里；
3. `retryAllCodes` 已打开。

因此 `retryCodes: []` 表示“不按错误码重试”：只有消息证据、可重试的 HTTP 状态码或
`retryAllCodes` 能发起重试。这是真实设置，不是漏配；面板的芯片编辑器移除最后一个
芯片就能到达。

`excludeCodes` 优先于以上三者。取消（`ABORTED`）优先于 `excludeCodes`，且不可配置。

### 推荐的“始终终止”集合

面板的 **使用推荐集合** 会把 `excludeCodes` 填成“重发同样的请求也会同样失败”的那些码：

```text
AUTH, BILLING, ACCOUNT_SIGN_IN_REQUIRED, ACCOUNT_TOKEN_INVALID,
CLIENT_UPGRADE_REQUIRED, CONTENT_REFUSED, CONTEXT_WINDOW_EXCEEDED,
CONTEXT_OVERFLOW, CONTEXT_LENGTH, DISCOVERY_FAILED, DISCOVERY_UNSUPPORTED,
INVALID_CREDENTIAL, INVALID_REQUEST, INVALID_RESPONSE, MISSING_CREDENTIAL,
MODEL_NOT_FOUND, MODEL_UNSUPPORTED, NO_ADAPTER, NO_CREDENTIAL_STORE,
NO_DISCOVERY, QUOTA, ACCOUNT_QUOTA, UNKNOWN_MODEL, UNSUPPORTED_CONTENT,
UNSUPPORTED_OPTION, UNSUPPORTED_REASONING_EFFORT
```

它是预设，不是默认值：`excludeCodes` 初始为空，上面这些码本来也会被插件自己的分类器
判为终止。

> `IMAGE_OFFLOAD_REQUIRED` 是**故意不列的**：`dsh-compaction-image-offload` 通过缩小
> 请求来恢复它，并且注册在本插件之前。如果它放弃了，重试才是正确的下一步，因为重试
> 路径会重新准备请求。

### 预算取舍

三个预算回答不同的问题：挑与你担心的风险对应的那个，不要三个都留空。

| 担心什么 | 用哪个约束 | 代价 |
|---|---|---|
| 某个步骤永远卡住 | `maxAttempts` | 本来第 9 次能恢复的步骤在第 8 次被放弃 |
| 故障熬过每一个步骤 | `maxRetriesPerTurn` | 即使每步都在推进，过长的一轮也会被截断 |
| 一轮等上几个小时 | `maxRetryTimePerTurnMs` | 会越界的等待被截断；额度用尽后，后续等待以 `time-limit` 拒绝 |
| 单个 provider 挂住任务 | `maxDelayMs` | 合法的长 `Retry-After` 也会被夹住 |

三个都为 `null` 时插件会在挂载时告警，因为剩下的唯一约束是每次等待的 `maxDelayMs`。
`retryAllCodes: true` 同时扩大了范围，请配合 `excludeCodes`。

两个容易忘记的成本：每次重试都会追加一条 runtime-context 消息，极长的重试链会吃掉
上下文窗口；而重试就是一次**新的模型请求**，即使最终成功也是真实开销。

## 失败是怎么判定的

`planRetry` 是纯函数：循环和模拟器共用同一套策略。对一次失败，它按顺序套用下列规则，
第一条命中即生效：

1. `autoRetry` 关闭 → `disabled`；
2. 已暂停 → `paused`；
3. `retryWithoutProviderPolicy: false` 且适配器没有发布策略 → `no-provider-policy`；
4. 错误码是 `ABORTED` → `cancelled`（任何配置下都不重试）；
5. 错误码在 `excludeCodes` 中 → `excluded`；
6. 永久证据 → `permanent`；
7. 错误码不在 `retryCodes`、未开 `retryAllCodes`、消息里也没有瞬时证据 →
   `unknown-code`；
8. 达到单步次数上限 → `attempt-limit`；
9. 达到每轮重试上限 → `turn-limit`；
10. 每轮等待预算耗尽 → `time-limit`；
11. 否则 → 重试，带延迟、次数与身份。

在上述判断之前，插件会先调用瀑布的其余部分（`next()`），如果下游已经给出 `retry`
就直接尊重它。投影的两种情形要分开看：完全**没有**注册投影时，重试继续，只是不写
持久事件；注册了投影、但读取它时抛错，失败会以 `unreadable-chain` 交回，而不是带着
猜出来的身份重试。循环不再报告 `turn`/`step`/`provider` 时，插件也会退到进程内阶梯
继续重试、不写事件，而不是拒绝。

### `ABORTED`：唯一无条件终止的码

取消不是故障 —— 是这一轮被停掉了，或者进程正在退出。当
`signal.aborted || code === "ABORTED"` 时，`dsh-llm` 会产生 `aborted` 收尾，所以
`ABORTED` 失败完全可能在本轮信号仍然活着时到达。

重试它等于重跑你刚取消的工作，因此这道守卫在 `excludeCodes` **之前**执行，清空
排除列表也不能把它重新打开。错误码比较不区分大小写并去掉两端空白，所以 `Aborted`、
`ABORTED` 和 ` aborted ` 是同一个码。

## 会话日志安全：一条链，一个身份

Harness 按 `(turn, step, provider, policyKey)` 存储重试链，并在会话**被读取**时校验
（会话格式 v4）。规则是：

- 一条链只有一个 `retryId`；
- attempt 从 1 开始，逐次加一；
- `llm/retry-started` 的坐标与 attempt 必须与对应的 `llm/retry` 一致。

一个把同一身份带过步骤边界的插件，在**写**的时候不会报错 —— 它写出的是下次打开会话
才会被拒绝的日志，这比直接崩掉更糟。所以：

- 每个新步骤或新 provider 都从 attempt 1 开始，并分配新的 `retryId`；只有坐标一致的
  那条链才继续沿用身份；
- 每轮预算跨步骤保留，`maxRetriesPerTurn` 仍然跨步骤计数；
- 只有在注册的会话投影**证明**了链时才写重试事件。没有投影时，重试照旧进行，但不写
  `llm/retry` 事件，面板在能力里报告 `recordSessionEvents: false`。插件绝不猜 attempt
  号：猜正是把日志写坏的原因；
- 投影状态 schema 带版本（本版本是 **5**）。版本变化会让注册表从会话日志重算状态，
  而不是信任旧的缓存单元；
- 已经被 3.1.0 写坏的会话不会被 6.0.0 修好；6.0.0 只防止新的破坏。修复既有文件意味着
  重写它的 `llm/retry` 记录 —— 先备份。

会话驾驶舱读的是**另一份进程内视图**。它不是第二个投影，也从不写会话：`sessions.js`
只保存给界面用的计数和环形缓冲，投影仍是唯一的持久状态。

## HTTP 接口

六个路由都是精确路径，全部声明 `auth: "required"`，且只回 JSON
（`cache-control: no-store`、`x-content-type-options: nosniff`）。DSH 的 WebServer 在
进入处理函数之前就通过自己的授权钩子完成准入：未登录的浏览器请求得到 `401`，不受信
来源由同一个钩子拒绝；处理函数本身不做任何准入检查。

| 路由 | 方法 | 作用 |
|---|---|---|
| `/unlimited-retry/stats` | `GET`、`HEAD` | 快照 v3 —— 面板渲染的读模型；可选 `?sessionId=…` |
| `/unlimited-retry/config` | `POST` | 校验补丁并通过 `configEditor` 持久化 |
| `/unlimited-retry/reset` | `POST` | 清零计数与会话活动（必须 `{"confirm": true}`；保留暂停状态） |
| `/unlimited-retry/control` | `POST` | `{"action": "pause" \| "resume" \| "retry-now" \| "cancel-waits", "waitId"?: "…"}` |
| `/unlimited-retry/simulate` | `POST` | `{"code", "message"?, "provider"?, "status"?, "providerRetryAfterMs"?, "providerPolicy"?}` → 决定 |
| `/unlimited-retry/diagnostics` | `GET`、`HEAD` | `{generatedAt, environment, snapshot}` |

`?sessionId=…` 选择单会话视图。id 必须是 1–200 个字符且不含控制字符（否则 `400`）。
**未知** id 不是错误：响应带一份 `known: false` 的空摘要和当前预算，这样驾驶舱挂到新
会话上不会报错。这个查询只返回插件本来就持有的重试元数据 —— 计数、链路坐标、等待行，
以及它自己截断过的拒绝消息；它从不返回会话正文或模型输出。

写请求必须是 `application/json`（否则 `415`），且限制在 16 KiB（超限 `413`）。请求体
非法是 `400`，未知控制动作是 `400`，没有 `configEditor` 或行不可寻址是 `409`，
编辑器写入失败是 `500`。`simulate` 不会改动计数、等待队列或暂停状态。

这些路由是给面板用的便利设施。**重试行为从不依赖它们**：headless / ACP / SDK 组合
即使没有 Web server，策略照样工作。

```bash
# 这些路由要求宿主的浏览器会话，裸 shell 会得到 401。
# 面板发出的就是下面这些请求形状。
curl -s http://127.0.0.1:3080/unlimited-retry/stats | head -c 400

# 单个会话的重试视图。
curl -s 'http://127.0.0.1:3080/unlimited-retry/stats?sessionId=01J…' | head -c 400

# 暂停新的重试，再恢复。
curl -s -X POST -H 'content-type: application/json' \
  -d '{"action":"pause"}' http://127.0.0.1:3080/unlimited-retry/control

# 让策略回答一个假设的失败。
curl -s -X POST -H 'content-type: application/json' \
  -d '{"code":"RATE_LIMIT","message":"tier_limit_exceeded"}' \
  http://127.0.0.1:3080/unlimited-retry/simulate
```

## 安全与限制

- **准入交给宿主。** 每个路由都声明 `auth: "required"`，插件不重新实现鉴权。能访问
  这些路由的人本来就能暂停重试或改写本插件配置 —— 他已经拥有这个 profile。
- **只接受 JSON 写入。** 必须 `content-type: application/json`，跨站 HTML 表单无法
  伪造该请求；请求体上限 16 KiB。
- **没有 HTML，也没有注入。** 面板只用 `React.createElement`：没有 JSX、没有
  `dangerouslySetInnerHTML`、没有 `eval`。诊断内容和消息都按文本渲染（JSON 用
  `<pre>`），宿主存储的失败消息会截断到 300 字符。
- **会话查询只读重试数据。** `?sessionId=` 读的是插件自己有界的会话表，不是会话
  存储或正文；id 先校验再使用，未知 id 返回空视图而不是 404。
- **`markerFile` 只接受绝对路径**，默认关闭，且只用于诊断。相对路径在挂载时被忽略并
  告警，面板直接以 `400` 拒绝 —— 相对路径会落到宿主碰巧所在的工作目录。它在挂载时写
  一行 JSON，不是日志出口，也从不影响重试行为。`/retry policy` 不能设置它。
- **诊断信息不含凭证。** 内容只有版本、平台、PID、DSH 安装目录、配置文档路径、快照和
  能力开关。插件配置里没有秘密字段；插件根本不读 provider 密钥。**支持包**会脱敏
  本机路径，原始诊断 JSON 不会。
- **内存有界。** 240 个会话、每会话 24 条重试与 12 条拒绝、每个全局环形缓冲各 60
  条、512 条兜底阶梯、16 KiB 请求体；没有任何结构随轮次无限增长。
- **暂停是进程级的。** 驾驶舱能停掉该进程里的所有会话，而不只是眼前这一个。这就是
  `/control` 与 `/retry pause` 的真实影响范围；按会话暂停没有实现。
- **“不设上限”的代价。** 当 `maxAttempts`、`maxRetriesPerTurn`、
  `maxRetryTimePerTurnMs` 全为 `null` 时，策略接受的失败可以让一轮一直活着，直到它
  自己好转。`maxDelayMs` 约束的是**每次等待**，不是等待的次数。没有配置任何上限时，
  插件会在挂载日志里明确警告，面板显示 `不限` 而不是编造一个数字。
- **`retryAllCodes: true` 是真风险。** 除取消与排除外的所有码都变得可重试，包括适配器
  没能归类的码（`PI_AI_ERROR` 同时覆盖瞬时与永久状态）。这正是 3.0.0 移除的行为；
  请有意开启，并配合 `excludeCodes`。
- **重试会累积上下文。** DSH 每次重试都会追加一条 runtime-context 消息，所以极长的
  重试链会吃掉上下文窗口。每轮上限是实际上的护栏；`maxRetryTimePerTurnMs` 约束的是
  同一问题的等待侧。
- **会话格式 v4 是读取期硬约束。** 违反上述规则的重试链会让存下来的会话以后再也读不
  回来。这就是持久事件必须“先证明链”的原因，也是插件宁可退化为不写事件、也不猜
  attempt 号的原因。

## 本插件不碰的东西：工具调用与 MCP 调用

这里的重试**只重发模型请求**，绝不会重跑工具。

这是结构决定的，不是承诺：`agent/request-error` 由 `dsh-agent-loop` 在唯一一处发出
—— 当 assistant 的**流**以 `kind === "error"` 或 `"aborted"` 结束时 —— 而工具执行发生
在消息产出之后。抛错的工具不会变成 `request-error`，它变成 `tool/result` 错误并由循环
抛出。

重试 `INVALID_TOOL_ARGUMENTS` 不违反这条：这次尝试在解析模型给出的工具调用时就失败了，
任何工具都还没运行，所以重发是重新采样模型，而不是重放副作用。

因此，如果一轮看起来在反复调用同一个工具，那个循环属于模型或工具，不属于本插件：

- **模型**反复选择失败的工具，是 `dsh-repeat-tool-reminder` 要解决的问题；
- **MCP 服务器**返回错误，在修好之前会一直返回错误；
- 本插件只决定要不要重发**请求**，也只处理可能恢复的失败。

## 开发与测试

```bash
npm ci
npm test                    # node --test test/*.test.mjs
npm run test:coverage       # 同一套测试，附 Node 覆盖率报告
```

测试套件共 **9 个文件、239 条测试**。它覆盖决策引擎（每个原因码、证据顺序、各类上限、
`retryCodes: []`、退休键、绝对路径 `markerFile`）、快照 v3（形状、会话、预算、
`recovered`、`delayBuckets`）、每个路由（方法、准入、体积上限、校验、清零确认、控制、
模拟、诊断、`?sessionId` 校验）、`/retry` 的解析与渲染（每个动词、键语法、空白、
错误）、面板 bundle（注册、i18n 键闭合、五页签、渲染状态、每次挂载的 DOM id 唯一）、
两处会话内界面（横幅、分区、各自的 null 情形、共享轮询）、包形状（清单、engines、
补丁完整性、图标、许可证），以及针对真实 Harness 的集成测试 —— 投影注册、链身份、
会话格式 v4 校验、取消语义。

集成测试会挂载真实 DSH，没有安装时会**跳过**。指向一份安装即可运行：

```bash
DSH_INSTALL_DIR="$HOME/.local/lib/node_modules/@deepseek-ai/dsh" npm test
```

该变量可以指向 `@deepseek-ai/dsh` 包目录，也可以指向它的 `node_modules`，两种都接受。

CI 在 **Node 24 与 26** 上跑完整套件；另有一个独立 job 安装 **DSH 0.4.0-alpha.2**，在它
上面跑投影与路由集成测试；最后打包 tarball、断言发布文件集合、装进干净工程、挂载安装
后的宿主半部，并验证“瞬时失败会重试、取消不会重试”。

```bash
# 与 CI 等价地本地执行。
node --check index.js
for file in src/host/*.js; do node --check "$file"; done
npm test
```

## 架构

```text
index.js                     # 生命周期、投影、监听器、路由、命令、拆除
src/host/constants.js        # 版本、路径、上限、码表、默认值、原因
src/host/classify.js         # statusOf + classifyFailure（判定 + 证据）
src/host/config.js           # Config schema、normalize、configPayload、补丁校验
src/host/backoff.js          # 延迟、重试身份、可取消等待、信号融合
src/host/stats.js            # 进程级计数、provider 策略、延迟分桶、环形缓冲
src/host/sessions.js         # 每会话计数、摘要、预算、恢复边界
src/host/policy.js           # 纯函数 planRetry 决策引擎
src/host/http.js             # JSON 响应、方法守卫、有界请求体读取
src/host/command.js          # /retry 解析器、状态与策略渲染
client.js                    # 浏览器 bundle（五页签驾驶舱 + 会话内界面）
```

决策引擎没有 I/O，也不依赖 Cordis —— 正因如此，面板的模拟器才能和循环共用同一套
策略，`/retry` 的解析器也能脱离 Harness 单测。模块职责、数据流、状态机、
快照 v3 schema、命令语法、slot 树与测试策略见
[docs/ARCHITECTURE.md](https://github.com/xalor888/dsh-unlimited-retry/blob/main/docs/ARCHITECTURE.md)。

## 更新记录

6.0.0 与 5.0.0 / 4.x 历史见 [CHANGELOG.md](CHANGELOG.md)。

## 发布流程

发布由 tag 驱动；任何分支都不会发布，仓库里也不存 npm 凭证。工作流使用**可信发布**：
npm 校验 GitHub 签发给该 job 的短期 OIDC token，并与包上登记的仓库和工作流文件比对。

```bash
# 1. 改 package.json 的版本号 —— 这是唯一一处，插件从它读取自身版本
npm version major --no-git-tag-version   # 6.0.0
# 2. 合入后在合入的 commit 上打 tag
git tag v6.0.0 && git push origin v6.0.0
```

`Release` 工作流会拒绝与 `package.json` 不一致的 tag，跑测试、打包、带 provenance
发布、把 tarball 附到 GitHub release，最后从 registry 重装已发布的版本以证明那份拷贝
能挂载。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
