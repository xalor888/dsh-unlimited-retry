# dsh-unlimited-retry

[English](README.md) · **简体中文**

[![CI](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/xalor888/dsh-unlimited-retry/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-unlimited-retry.svg)](https://www.npmjs.com/package/dsh-unlimited-retry)
[![license](https://img.shields.io/github/license/xalor888/dsh-unlimited-retry.svg)](LICENSE)
[![node](https://img.shields.io/node/v/dsh-unlimited-retry.svg)](package.json)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.3.0--0%20%3C0.4.0--0-8a2be2.svg)](#兼容性)

为 DeepSeek Harness 0.3 的 agent 循环提供的**无限次、策略感知**的模型请求重试，
外加一块实时诊断面板。

长时间无人值守的任务，不该因为一次瞬时网络抖动就整轮失败。本插件是
`agent/request-error` 上**最内层**的恢复层：它只看得见没有任何其他恢复层接手的
失败，并用指数退避、延迟上限和一整套可见的预算让这些请求继续重试。

标准的 DSH bundle 插件，一条命令安装。**同一个包同时支持 DSH Web 界面和官方桌面
客户端（Electron）。**

> **重试不是无限预算。** 5.0.0 默认不设单步次数上限，但保留了**每轮**重试上限
> （`maxRetriesPerTurn`，默认 40），并提供可选的**每轮等待预算**
> （`maxRetryTimePerTurnMs`）。一个错误如果熬过了整轮的所有步骤，到这里就结束。
> 重试也无法让失效的凭证、耗尽的额度或畸形的请求变成功 —— 它只是给“本来能恢复的
> 失败”多留一点时间。

![总览页签：实时状态、计数、等待中的重试，以及实际生效的重试阶梯](assets/screenshot-1.png)

<sub>截图数据为示例。布局、文案与控件均来自插件本身。</sub>

## 兼容性

| 要求 | 5.0.0 |
|---|---|
| **DeepSeek Harness** | `>=0.3.0-0 <0.4.0-0`（`engines.dsh`）—— **最后验证于 0.3.0-rc.4** |
| **Node.js** | `^24.22.3 \|\| >=26.13.1`（`engines.node`） |
| **客户端运行时** | React 19 —— 0.3.0 的 Web / 桌面客户端运行时 |
| **界面** | DSH Web 界面（`dsh web`）与官方桌面客户端 |
| **会话格式** | v4（0.3.0 的 `session-format-v3-to-v4` 读取期校验） |
| **DSH 0.2.x** | **5.0.0 不再支持** —— 请停留在 `dsh-unlimited-retry@4.0.1` |
| **用到的宿主服务** | `webServer`（可选）、`settings`（可选）、`configEditor`（面板写入）、`sessionProjections` + `sessionData`（持久重试事件） |

`-0` 下界是刻意的：宿主用 `includePrerelease: true` 匹配 `engines.dsh`，只有带预发布
标记的边界才能接纳 `0.3.0-rc.4` 这类预发布运行时；写成 `>=0.3.0` 会静默排除所有
0.3.0 预发布版本。README 里的 dsh 徽章同样按 `-0` 边界书写，与 `engines` 逐字一致。

DSH **不在启动时强制** `engines.node`；它通过兼容性预检强制 `engines.dsh` 和
`dsh-*` peer 范围。所以 `engines.node` 是对包管理器和 CI 的诚实声明，不是启动闸门。

### 从 4.x 升级

**5.0.0 是破坏性版本**，原因有三：支持的 DSH 线从 0.2.x 换到 0.3.x、默认可重试
范围多了一个码、面板与 HTTP 接口重写。

| 方面 | 4.x | 5.0.0 |
|---|---|---|
| `engines.dsh` | `>=0.2.3-0 <0.3.0-0` | `>=0.3.0-0 <0.4.0-0` |
| `engines.node` | `>=20` | `^24.22.3 \|\| >=26.13.1` |
| 默认 `retryCodes` | 5 个码 | **6 个码**，新增 `INVALID_TOOL_ARGUMENTS` |
| `maxRetryTimePerTurnMs` | — | 新增：每轮墙钟等待预算（`null` 表示不设上限） |
| `retryCodes: []` | 静默回退成默认 5 个码 | **表示“不按错误码重试”**；消息证据仍然有效 |
| `markerFile` | 任意字符串（相对路径也会被写） | **仅绝对路径**；挂载时忽略相对值，面板直接拒绝 |
| `retryAllCodes` | 每次挂载都误报“已移除” | 现行配置键，不再告警 |
| 面板 | 单页长滚动 | **四个页签**：总览、策略、活动、诊断 |
| 快照 | `schemaVersion: 1` | `schemaVersion: 2`（v1 读取方需要适配） |
| 接口 | `stats`、`config`、`reset` | 新增 `control`、`simulate`、`diagnostics` |
| 请求体上限 | 8 KiB | 16 KiB，仍然只接受 JSON |
| 投影 `stateVersion` | 3 | 4（首次读取时从会话日志重算） |
| 计数 | 一个把“已取消”也算进去的完成数 | 拆成 `scheduled`、`performed`、`skipped`、`cancelled`、`declined` |
| 拒绝记录 | 达到上限时不记录 | 每次拒绝都带机器可读原因，包括 `time-limit` |

升级命令：

```bash
# 1) 先升级宿主本身 —— 5.0.0 需要 0.3.0 的 agent 循环
npm install -g @deepseek-ai/dsh@0.3.0-rc.4

# 2) 把插件换到 5.0.0（web profile）
dsh plugin --profile web add dsh-unlimited-retry@5.0.0

# 3) 重启宿主，然后硬刷新浏览器（Cmd+Shift+R / Ctrl+F5）
```

**官方桌面客户端**请走 **插件 → 添加插件**，输入
`dsh-unlimited-retry@5.0.0`；为什么命令行管不了桌面 profile，见
[装在哪里](#装在哪里)。

如果你是从本仓库安装的，更新检出后重新 link：

```bash
git -C /path/to/dsh-unlimited-retry pull
dsh plugin --profile web add link:/path/to/dsh-unlimited-retry
```

如果你自己的 profile 补丁层重述了本插件的 `config`，它会替换**整个** `config` 块：
请在那里补上 `maxRetryTimePerTurnMs: null`（或具体值）并复核 `retryCodes`，否则
你的覆盖层会继续沿用 4.x 的默认值。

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

在一轮之内，除了单步的 `maxAttempts`，还有两道彼此独立的闸门：

| 配置 | 默认值 | 计的是什么 |
|---|---|---|
| `maxRetriesPerTurn` | `40` | 一轮内（跨所有步骤）排期的重试次数 |
| `maxRetryTimePerTurnMs` | `null` | 一轮内本插件花在**等待**上的毫秒数（所有排期延迟之和） |

阶梯每步都会重置，所以 `maxRetriesPerTurn` 才是挡住“跨步骤持续失败”的那道闸。
时间预算则是可选项，回答的是另一个问题 —— “一轮最多允许等多久？” —— 用墙钟数字
而不是次数来表达。会越界的延迟被截到剩余额度；额度用尽后，失败以 `time-limit`
交回上层。

每轮预算跨步骤保留，在 `turn/start` 与 `turn/end` 归零。

### 控制

| 控制 | 位置 | 作用 |
|---|---|---|
| 暂停 / 恢复 | 总览 | 进程级停止**新的**重试；已经在倒计时的等待继续 |
| 立即重试 | 总览，逐条等待 | 立刻放行某条等待，不再等延迟走完 |
| 取消等待 | `POST /unlimited-retry/control` | 把失败交回循环，不再重试 |
| 应用 / 放弃 | 策略 | 写入 profile 补丁层，宿主端带新配置热重载 |

暂停状态和计数器都属于**进程**，不属于某个会话：一次暂停会停掉该进程里的所有会话；
计数器挂在 `globalThis` 上，所以因写配置触发的重载不会把它们清零。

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

- 🧪 **策略模拟器**：把一次合成失败（错误码、消息、provider、状态码、provider 建议
  等待）喂给循环用的同一个决策引擎，读回动作、原因、第几次、延迟、判定与证据。
  它不会改动计数或等待队列。
- 📤 **诊断导出**：一份 JSON，包含环境、完整快照、投影状态与能力开关，可在面板里
  复制与下载。
- 🪜 **观测到的阶梯**：本插件自己的延迟行，加上本进程里出现过的每个 provider
  `retryPolicy`（模式、`maxRetries`、可重试码、延迟）。
- 🧾 **拒绝台账**：所有交回上层的失败，带面板翻译过的原因码，并支持按错误码和
  provider 筛选。
- 🧮 **拆分计数**：`scheduled`、`performed`、`skipped`、`cancelled`、`declined`
  各自独立，被取消的等待绝不会被算成“已执行的重试”。

## 安装

### 从 npm（推荐）

```bash
dsh plugin --profile web add dsh-unlimited-retry
```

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

然后打开 **设置 → 重试**。

### 装在哪里

本仓库只维护一条产品线（`main`），同一个包支持两个界面。

| 界面 | 安装方式 |
|---|---|
| **DSH Web 界面** | 打开 **插件**，点 **添加插件**，输入 `dsh-unlimited-retry`；或在终端运行 `dsh plugin --profile web add dsh-unlimited-retry` |
| **官方桌面客户端（Electron）** | 打开 **插件**，点 **添加插件**，输入 `dsh-unlimited-retry` |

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
{"plugin":"unlimited-retry","version":"5.0.0","mountedAt":"…","pid":4242,"config":{…}}
```

这里的 `401` 表示路由存在且受保护 —— 宿主端挂载了。`404` 表示路由从未注册：
宿主端没有挂载。

**客户端** —— 在浏览器开发者工具的 Network 里可以看到页面请求
`/plugins/??dsh-unlimited-retry/client.js&rev=…`，返回 `200` 说明浏览器半部正在被
提供。面板页脚显示的版本，是识别陈旧 bundle 最快的方式。

宿主端在、客户端不在，通常是缓存问题：硬刷新。

### 排障

**面板不出现。**

1. 打开 **设置**，看有没有 **重试** 这一行。没有的话，客户端半部没有挂载 —— 硬刷新
   页面，重启宿主，并确认插件装在了当前应用使用的 profile 里（`dsh web` 是 `web`，
   桌面应用是 `desktop`）。
2. 确认开发者工具 Network 里 bundle 返回 `200`（见上）。`404` 说明这个页面所在 profile
   里没有客户端半部。
3. 打开 **插件**，找到这个 bundle 的行：同一个面板也能从它的详情页进入，行存在本身
   就证明客户端半部已加载。

**宿主端没有挂载。**

1. `dsh --profile web --dump-config | grep -A3 unlimited-retry` 必须能看到 loader 行
   和它的 `config`。
2. 把 `markerFile` 设成绝对路径后重启；文件没出现说明宿主端从未运行（相对路径按设计
   会被忽略并告警）。
3. 读宿主日志：`log: true` 时，插件在挂载、每次排期重试、每次拒绝时都会写
   `[unlimited-retry] …`。日志静默且没有 marker 文件，说明这一行没被挂载。

**更新后面板数据陈旧，或版本号对不上。**

客户端 bundle 是可缓存的。硬刷新（`Ctrl+F5`、`Cmd+Shift+R`）；如果页脚版本仍与包
不一致，重启宿主 —— 面板写 `v4.x` 而宿主是 `5.0.0`，说明是旧的客户端 bundle，
而不是装了两份。

**重试正常，但没有持久会话事件。**

`capabilities.recordSessionEvents` 为 `false`，且 `capabilities.sessionProjection`
给出了失败状态。0.3.0 的 `sessionProjections` 注册表要求**先挂 `sessionData`
provider**（`dsh-session-data-persisted`），只挂投影插件的组合永远拿不到实例。
随包的 `web` / `desktop` profile 顺序本来就是对的 —— 手工组合或测试替身必须按
`dsh-session-data-persisted` → `dsh-session-projection` 的顺序挂。重试本身不依赖投影：
插件退化为进程内阶梯，并且**宁可不写事件，也不猜 attempt 号**。

**策略是只读的。**

`capabilities.canWriteConfig` 为 `false`。两种原因：组合里没有 `configEditor` 服务，
或者这一行不可唯一寻址（上层覆盖了它，或 id 不是 `unlimited-retry`）。面板会分别
提示；这种情况下直接改 `cordis.patch.yml`。

**想知道某次失败为什么没被重试。**

打开 **诊断 → 策略模拟器** 复现它，或者看 **活动 → 交回上层**：那里列着错误码、原因
和原始消息。每一次拒绝都会记录，不存在静默的不重试。

## 面板

面板是一个设置分区，分四个页签。它轮询快照、在轮询期间保留未保存的编辑，并通过
profile 补丁层写入策略。

### 总览

- 状态药丸 —— `Live`、`Connecting`、`Paused` 或 `Unreachable`。
- 刷新、暂停/恢复。
- 统计卡片 —— `已排期`、`已完成`、`等待中`、`重试中的会话`，以及运行时长和加载次数。
- **等待中的重试** —— 每个被挂起的请求一行：会话、第几次、错误码、provider、剩余时间，
  以及 **立即重试** 按钮。
- **实际重试顺序** —— 本插件第 1–8 次的延迟行，一旦应用了延迟上限就标上 `已封顶`；
  后面是本进程里观测到的每个 provider 策略卡片（模式、次数上限、错误码、最近观测时间）。
- **分布** —— 按错误码、按 provider 的重试次数。
- 必然终止提示（取消永不重试）和当前排除列表，让“看起来比预期窄”的策略能自己解释
  自己。

### 策略

三组加“应用 / 放弃”：

- **基础** —— 启用重试、次数上限、首次延迟、延迟上限、抖动。
- **哪些错误会被重试** —— 可移除的错误码芯片（移除最后一个是真的设置，不是恢复默认）、
  `retryAllCodes`、始终终止的错误码（带添加输入框和“使用推荐集合”）、每轮重试上限、
  每轮等待预算。
- **高级** —— 写入会话事件、写插件日志、标记文件。

![策略页签：重试范围、每轮预算，以及“始终终止”列表](assets/screenshot-2.png)

数字输入留空表示“不设上限”，而不是 0。未保存的编辑会被标记，并在轮询中保留；
点“应用”写入补丁，宿主随之重载。

### 活动

- **最近重试** —— 最新在前：时间、第几次、错误码、provider、延迟、结果
  （`已重试`、`已跳过`、`已取消`）。
- **交回上层** —— 每个被拒绝的失败，带翻译后的原因、原始消息，支持按错误码和 provider
  筛选，并提供“这个码也重试”的快捷操作（把该码加入策略草稿）。
- **计数器** —— 清零需要显式确认；暂停状态不会被清零。

### 诊断

- **策略模拟器** —— 失败表单与它产生的决定。
- **会话投影** —— 持久事件是否在写、为什么没在写。
- **能力** —— 只读表格，列出本部署能做到什么（`canWriteConfig`、
  `recordSessionEvents`、`diagnostics`、`simulate`、`control`）。
- **诊断 JSON** —— `/unlimited-retry/diagnostics` 的原始内容，支持复制与下载，并显示
  版本、PID、挂载时间与快照版本。

## 配置

直接改 `unlimited-retry` 行的 `config` 块，或用面板。上层任何覆盖都会**整体替换**
`config`，所以覆盖这一行的层必须把它想保留的字段全部重述。

当 `@deepseek-ai/schemastery` 能解析到时，插件会导出一份 `Config` schema，Loader 因此
会校验这些字段，组合也能读到它们。随包面板声明了自己的设置页
（`settings.configure({ auto: false })`），所以不会有自动生成的表单与它竞争。

| 字段 | 类型 | 默认值 | 作用 |
|---|---|---|---|
| `autoRetry` | boolean | `true` | 关闭后所有失败都交回循环 |
| `maxAttempts` | number \| null | `null` | 单步上限；空/`null` 表示不限 |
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
警告。其他未知键会被忽略。`retryAllCodes` 是现行键 —— 4.x 对它的告警是错的。

延迟或抖动字段被清空会回落到默认值，而不是被当成 0：`Number(null)` 是 `0`，对延迟
来说那是忙等，对抖动来说等于没有抖动。清空 `maxAttempts` / `maxRetriesPerTurn` /
`maxRetryTimePerTurnMs` 则表示该维度“不设上限”。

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
猜出来的身份重试。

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
- 投影状态 schema 带版本（本版本是 4）。版本变化会让注册表从会话日志重算状态，而不是
  信任旧的缓存单元；
- 已经被 3.1.0 写坏的会话不会被 5.0.0 修好；5.0.0 只防止新的破坏。修复既有文件意味着
  重写它的 `llm/retry` 记录 —— 先备份。

## HTTP 接口

六个路由都是精确路径，全部声明 `auth: "required"`，且只回 JSON
（`cache-control: no-store`、`x-content-type-options: nosniff`）。DSH 的 WebServer 在
进入处理函数之前就通过自己的授权钩子完成准入：未登录的浏览器请求得到 `401`，不受信
来源由同一个钩子拒绝；处理函数本身不做任何准入检查。

| 路由 | 方法 | 作用 |
|---|---|---|
| `/unlimited-retry/stats` | `GET`、`HEAD` | 快照 v2 —— 面板渲染的读模型 |
| `/unlimited-retry/config` | `POST` | 校验补丁并通过 `configEditor` 持久化 |
| `/unlimited-retry/reset` | `POST` | 清零计数（必须 `{"confirm": true}`；保留暂停状态） |
| `/unlimited-retry/control` | `POST` | `{"action": "pause" \| "resume" \| "retry-now" \| "cancel-waits", "waitId"?: "…"}` |
| `/unlimited-retry/simulate` | `POST` | `{"code", "message"?, "provider"?, "status"?, "providerRetryAfterMs"?, "providerPolicy"?}` → 决定 |
| `/unlimited-retry/diagnostics` | `GET`、`HEAD` | `{generatedAt, environment, snapshot}` |

写请求必须是 `application/json`（否则 `415`），且限制在 16 KiB（超限 `413`）。请求体
非法是 `400`，未知控制动作是 `400`，没有 `configEditor` 或行不可寻址是 `409`，
编辑器写入失败是 `500`。`simulate` 不会改动计数、等待队列或暂停状态。

这些路由是给面板用的便利设施。**重试行为从不依赖它们**：headless / ACP / SDK 组合
即使没有 Web server，策略照样工作。

```bash
# 这些路由要求宿主的浏览器会话，裸 shell 会得到 401。
# 面板发出的就是下面这些请求形状。
curl -s http://127.0.0.1:3080/unlimited-retry/stats | head -c 400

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
- **`markerFile` 只接受绝对路径**，默认关闭，且只用于诊断。相对路径在挂载时被忽略并
  告警，面板直接以 `400` 拒绝 —— 相对路径会落到宿主碰巧所在的工作目录。它在挂载时写
  一行 JSON，不是日志出口，也从不影响重试行为。
- **诊断信息不含凭证。** 内容只有版本、平台、PID、DSH 安装目录、配置文档路径、快照和
  能力开关。插件配置里没有秘密字段；插件根本不读 provider 密钥。
- **“不设上限”的代价。** 当 `maxAttempts`、`maxRetriesPerTurn`、
  `maxRetryTimePerTurnMs` 全为 `null` 时，策略接受的失败可以让一轮一直活着，直到它
  自己好转。`maxDelayMs` 约束的是**每次等待**，不是等待的次数。没有配置任何上限时，
  插件会在挂载日志里明确警告，面板显示 `不设上限` 而不是编造一个数字。
- **`retryAllCodes: true` 是真风险。** 除取消与排除外的所有码都变得可重试，包括适配器
  没能归类的码（`PI_AI_ERROR` 同时覆盖瞬时与永久状态）。这正是 3.0.0 移除的行为；
  请有意开启，并配合 `excludeCodes`。
- **重试会累积上下文。** DSH 每次重试都会追加一条 runtime-context 消息，所以极长的
  重试链会吃掉上下文窗口。每轮上限是实际上的护栏；`maxRetryTimePerTurnMs` 约束的是
  同一问题的等待侧。
- **会话格式 v4 是读取期硬约束。** 违反上述规则的重试链会让存下来的会话以后再也读不
  回来。这就是持久事件必须“先证明链”的原因，也是投影宁可退化、也不猜的原因。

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
- 本插件只决定要不要重发**请求**，而且只针对有可能恢复的失败。

## 开发与测试

```bash
npm ci
npm test                    # node --test test/*.test.mjs
npm run test:coverage       # 同一套测试，附 Node 覆盖率报告
```

测试覆盖决策引擎（每个原因码、证据顺序、各类上限、`retryCodes: []`、退休键、绝对路径
`markerFile`）、快照 v2（形状、能力、阶梯、码表）、每个路由（方法、准入、体积上限、
校验、清零确认、控制、模拟、诊断）、面板 bundle（注册、i18n 键闭合、各种渲染状态、
每次挂载的 DOM id 唯一）、包形状（清单、engines、补丁完整性、图标、许可证），以及针对
真实 Harness 的集成测试 —— 投影注册、链身份、会话格式 v4 校验、取消语义。

集成测试会挂载真实 DSH，没有安装时会**跳过**。指向一份安装即可运行：

```bash
DSH_INSTALL_DIR="$HOME/.local/lib/node_modules/@deepseek-ai/dsh" npm test
```

该变量可以指向 `@deepseek-ai/dsh` 包目录，也可以指向它的 `node_modules`，两种都接受。

CI 在 **Node 24 与 26** 上跑完整套件；另有一个独立 job 安装 **DSH 0.3.0-rc.4**，在它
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
index.js                     # 生命周期、投影、监听器、路由、拆除
src/host/constants.js        # 版本、路径、上限、码表、默认值、原因
src/host/classify.js         # statusOf + classifyFailure（判定 + 证据）
src/host/config.js           # Config schema、normalize、configPayload、补丁校验
src/host/backoff.js          # 延迟、重试身份、可取消等待、信号融合
src/host/stats.js            # 进程级计数、provider 策略、环形缓冲
src/host/policy.js           # 纯函数 planRetry 决策引擎
src/host/http.js             # JSON 响应、方法守卫、有界请求体读取
client.js                    # 浏览器 bundle（四页签面板）
```

决策引擎没有 I/O，也不依赖 Cordis —— 正因如此，面板的模拟器才能和循环共用同一套策略。
模块职责、决策顺序、状态机、请求时序、快照 schema 与测试策略见
[docs/ARCHITECTURE.md](https://github.com/xalor888/dsh-unlimited-retry/blob/main/docs/ARCHITECTURE.md)。

## 更新记录

5.0.0 与 4.x 历史见 [CHANGELOG.md](CHANGELOG.md)。

## 发布流程

发布由 tag 驱动；任何分支都不会发布，仓库里也不存 npm 凭证。工作流使用**可信发布**：
npm 校验 GitHub 签发给该 job 的短期 OIDC token，并与包上登记的仓库和工作流文件比对。

```bash
# 1. 改 package.json 的版本号 —— 这是唯一一处，插件从它读取自身版本
npm version patch --no-git-tag-version   # 或 minor / major
# 2. 合入后在合入的 commit 上打 tag
git tag v5.0.0 && git push origin v5.0.0
```

`Release` 工作流会拒绝与 `package.json` 不一致的 tag，跑测试、打包、带 provenance
发布、把 tarball 附到 GitHub release，最后从 registry 重装已发布的版本以证明那份拷贝
能挂载。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
