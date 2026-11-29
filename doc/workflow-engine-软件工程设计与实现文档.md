# Workflow 工作流编排引擎 —— 软件工程设计与实现文档

| 文档属性 | 内容 |
|---------|------|
| 文档编号 | DOC-WFE-001 |
| 文档版本 | V1.0 |
| 编制人 | __待填__ |
| 审核人 | __待填__ |
| 批准人 | __待填__ |
| 编制日期 | 2026-11-10 |
| 密级 | 内部公开 |
| 状态 | 评审稿 |

**修订记录**

| 版本 | 日期 | 修订人 | 修订说明 |
|------|------|--------|----------|
| V1.0 | 2026-11-10 | — | 首次发布 |

---

## 目录

1. [需求分析](#1-需求分析)
2. [接口设计](#2-接口设计)
3. [技术方案总体设计](#3-技术方案总体设计)
4. [技术方案详细设计](#4-技术方案详细设计)
5. [测试方案](#5-测试方案)
6. [附录](#6-附录)

---

## 1. 需求分析

### 1.1 项目背景

Claude Code CLI 在单次会话中，主智能体（Main Agent）可以通过 `Task`/`Agent` 工具派发子智能体（Sub-Agent）完成单一子任务，但**缺少一套面向"多智能体协作编排"的确定性基础设施**。当需要多个子智能体以并行、流水线、分阶段等方式协同完成一个复杂任务时，存在以下痛点：

1. **编排逻辑不可复用**：每次编排都依赖主智能体"临场发挥"，无法固化为可版本化、可测试的脚本。
2. **无确定性/可重放能力**：LLM 调用、文件系统、时钟等非确定性因素混杂在编排流程中，导致"同样的编排脚本跑两次结果不一致"，无法稳定回归与审计。
3. **无断点续跑**：长流程中断后必须全部重来，浪费大量 token 与时间。
4. **无统一进度观测**：并行派发的多个子智能体缺乏统一的进度、阶段（phase）、token/tool 消耗的可视化入口。

为此，引入 **Workflow 工作流编排引擎**：将"编排"这一层从 LLM 的非确定性中剥离，变成**确定性、可重放、可测试**的纯 JS 脚本，并通过对外的端口适配器（Ports & Adapters）与具体 Agent 后端、存储、UI 解耦。

### 1.2 建设目标

- **确定性编排**：同一脚本 + 同一入参，产生同一 journal（执行日志），可重放、可审计。
- **编排与执行解耦**：核心引擎零运行时依赖，通过端口适配器接入任意 Agent 后端（Claude Code 核心、Anthropic SDK、本地模型等）。
- **脚本化、可版本化**：工作流以 `.ts/.js/.mjs` 脚本文件形式存在，可进 Git 版本库，支持 `/` 命令直接触发。
- **后台异步 + 实时观测**：工作流后台运行，立即返回 `run_id`，通过监控面板实时查看阶段与智能体进度。
- **工程化质量**：TypeScript 严格模式零错误、178 个单元测试、路径安全防护、并发/预算硬上限。

### 1.3 功能需求

#### 1.3.1 功能清单

| 功能编号 | 功能项 | 功能描述 | 优先级 |
|---------|--------|----------|--------|
| F1 | 脚本化编排 DSL | 提供 `agent`/`parallel`/`pipeline`/`phase`/`log`/`workflow` 六大原语及 `args`/`budget` 注入变量，用纯 JS 脚本描述编排逻辑 | P0 |
| F2 | 三种脚本来源 | 脚本可来自：内联 `script`、命名工作流 `name`（`.claude/workflows/`）、文件路径 `scriptPath` | P0 |
| F3 | 后台异步执行 | `Workflow` 工具调用后立即返回 `run_id`，脚本在后台 detached 执行，完成后通知 | P0 |
| F4 | 实时进度监控 | `/workflows` 面板三栏展示：运行列表、阶段（phase）、智能体（agent）及 token/tool 实时消耗 | P1 |
| F5 | 断点续跑 | 基于 journal 的确定性重放：`resumeFromRunId` 续跑，已完成的 `agent()` 调用直接命中缓存 | P0 |
| F6 | 结构化输出 | `agent(schema)` 传入 JSON Schema，结果经 Ajv 校验，非法输出判为 `dead` 并支持重试 | P0 |
| F7 | 并发控制 | 信号量（Semaphore）限流，默认并发 3、硬上限 16，可经 `maxConcurrency` 覆盖 | P1 |
| F8 | Token 预算 | `Budget` 累加器对单次运行输出 token 设硬上限，脚本可读 `budget.total/spent/remaining` | P1 |
| F9 | 生命周期管理 | 支持 `kill`（杀整个 run）、`killAgent`（精确杀单个 agent）、`shutdown`（进程退出清理） | P1 |
| F10 | 持久化与 GC | journal 写入 `journal.jsonl`、终态快照写 `state.json`，自动 GC 保留最近 50 个 run | P1 |
| F11 | 完成通知 | 状态从 running → terminal 时，经消息队列桥接自动通知主会话 | P1 |
| F12 | 多后端路由 | `AgentAdapterRegistry` 支持按 `agentType`/`model`/自定义规则路由到不同后端 | P2 |
| F13 | 子工作流嵌套 | `workflow()` 原语支持单层子工作流，共享 journal/并发/预算 | P2 |
| F14 | 命名工作流命令 | 自动扫描 `.claude/workflows/`，为每个脚本生成 `/` 命令 | P1 |

#### 1.3.2 系统上下文图

```mermaid
flowchart LR
    User["用户 / 主智能体 LLM"] -->|"调用 Workflow 工具"| WT["Workflow 工具<br/>F2/F3"]
    User -->|"输入 /workflows"| Panel["Workflow 监控面板<br/>F4"]
    User -->|"输入 /<name>"| NC["命名工作流命令<br/>F14"]

    WT -->|"编排"| ENG["Workflow 引擎<br/>F1/F5/F6/F7/F8/F13"]
    NC -->|"扫描 .claude/workflows"| ENG

    ENG -->|"agent() 调用"| REGY["Agent 适配器注册表<br/>F12"]
    REGY -->|"委托"| CORE["Claude Code runAgent 核心"]

    ENG -->|"进度事件"| BUS["事件总线"]
    BUS -->|"状态归约"| Panel
    BUS -->|"后台任务 / 通知"| NOTIF["任务注册中心<br/>F9/F11"]
    ENG -->|"journal/state"| DISK["持久化<br/>F10"]
```

### 1.4 非功能需求

| 类别 | 需求项 | 指标/说明 |
|------|--------|-----------|
| 确定性 | 可重放性 | 同一脚本 + 同一入参 → 同一 journal（`Date.now`/`Math.random` 在沙箱中被禁止） |
| 可测试性 | 单元测试 | 核心引擎 178 个用例，测试注入 fake ports，不触真实副作用 |
| 解耦性 | 零运行时依赖 | 核心层仅依赖 `ajv`/`zod`（结构化校验）+ Node 内置模块，不依赖任何 Agent 实现 |
| 性能 | 并发上限 | 单 run 并发 ≤ 16，单 run agent 总数 ≤ 1000，单次 `parallel`/`pipeline` 项数 ≤ 4096 |
| 安全性 | 路径穿越防护 | 命名工作流名消毒（`sanitizeWorkflowName`）+ 路径包含校验（`containsPath`） |
| 健壮性 | 单点失败隔离 | 单个 agent 失败不拖垮整个 run（`dead → null`），自动重试一次 |
| 可维护性 | 类型安全 | TypeScript strict 零错误；`WorkflowInput` 由 `z.infer` 派生避免 schema/type 漂移 |

### 1.5 需求约束

1. 脚本执行模型为 `new AsyncFunction` 函数体，**非 ESM 模块、不做 TS 转译**——脚本内禁止 `import`/`export`/TS 类型语法，`agent` 等原语通过参数注入。
2. 并发默认值 3 不可静默提升，任何非 3 的值须先经用户确认（由工具 prompt 约束模型行为）。
3. 功能由 `WORKFLOW_SCRIPTS` feature flag 编译期开关，默认关闭。

---

## 2. 接口设计

### 2.1 接口总体模型

Workflow 系统对外暴露四类接口：**脚本 DSL 接口**（脚本作者面向）、**工具输入接口**（LLM 面向）、**端口适配器接口**（引擎与宿主之间）、**进度事件协议**（引擎与 UI 之间）。核心引擎通过 `WorkflowPorts` 聚合了全部对外端口，是唯一的耦合缝。

```mermaid
flowchart TB
    subgraph EXTERNAL["宿主侧 (Host Side)"]
        LLM["LLM 模型"]
        CORE["runAgent 核心"]
        UI["Ink/React UI"]
        TASK["任务注册中心"]
        DISK["文件系统"]
    end

    subgraph BOUNDARY["端口适配层 Ports"]
        P["WorkflowPorts 聚合接口"]
    end

    subgraph ENGINE["核心引擎 (零依赖)"]
        DSL["脚本 DSL<br/>WorkflowHooks"]
        TOOL["WorkflowTool 输入<br/>Zod Schema"]
        EVT["进度事件协议<br/>ProgressEvent"]
    end

    LLM -->|"工具输入 (script/name/args)"| TOOL
    DSL -->|"agent()"| P
    P --> CORE
    P --> TASK
    P --> DISK
    EVT --> UI
```

### 2.2 脚本 DSL 接口（`WorkflowHooks`）

脚本是 `new AsyncFunction` 的函数体，引擎注入以下形参（`src/workflow` 与 `packages/workflow-engine/src/engine/script.ts`）。

| 接口元素 | 签名 | 说明 |
|---------|------|------|
| `agent` | `(prompt: string, opts?: AgentRunParams) => Promise<unknown>` | 调用一次子智能体，返回输出或 `null` |
| `parallel` | `(thunks: Array<() => Promise<T>>) => Promise<Array<T\|null>>` | 屏障式扇出，有界并发，单项失败返回 `null` |
| `pipeline` | `(items: T[], ...stages: Array<(prev, item, i) => Promise<unknown>>) => Promise<Array<R\|null>>` | 流水线，逐 stage 串行变换 |
| `phase` | `(title: string) => void` | 声明逻辑阶段（显示 + 进度分组） |
| `log` | `(message: string) => void` | 发 `log` 进度事件 |
| `workflow` | `(nameOrRef: string\|{scriptPath}, args?) => Promise<unknown>` | 调用子工作流（单层嵌套） |
| `args` | `unknown` | 工具传入的入参（真实 JSON 值） |
| `budget` | `Budget` | token 预算累加器（只读接口） |
| `Date` / `Math` | 沙箱版 | `Date.now()`/`Math.random()` 抛异常，禁止非确定性 |

示例脚本（对应 `packages/workflow-engine/examples/smoke.ts:37`）：

```js
export const meta = { name: 'smoke', description: 'minimal end-to-end smoke' }
phase('Smoke')
const points = await parallel(angles.map(a => () =>
  agent('说明 workflow 编排的「' + a + '」', { label: 'p:' + a, schema: POINT_SCHEMA })
))
const summary = await agent('把以下要点综合成一句结论。要点：' + joined, { label: 'summary' })
return { points, summary }
```

### 2.3 Workflow 工具输入接口（`WorkflowInput`）

由 `zod` 定义并经 `z.infer` 派生类型（`packages/workflow-engine/src/tool/schema.ts:4`），保证 schema 与类型永不漂移。

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `script` | `string` | 否 | 内联脚本源码 |
| `name` | `string` | 否 | 命名工作流，解析到 `.claude/workflows/<name>.ts\|js\|mjs` |
| `scriptPath` | `string` | 否 | 已有脚本文件的绝对路径 |
| `args` | `unknown` | 否 | 传给脚本的 `args` 全局变量（真实 JSON 值） |
| `resumeFromRunId` | `string` | 否 | 续跑指定 run，重放 journal |
| `description` | `string` | 否 | 本次调用简短描述（3-5 词） |
| `title` | `string` | 否 | 进度查看器标题 |
| `maxConcurrency` | `int 1..16` | 否 | 并发上限，默认 3 |

> 约束：`script`/`name`/`scriptPath` 三者至少提供其一（`WorkflowTool.ts:260`）。

### 2.4 端口适配器接口（`WorkflowPorts`）

核心引擎只依赖该接口，具体实现由宿主注入（`packages/workflow-engine/src/ports.ts:136`）。

| 端口 | 类型 | 职责 |
|------|------|------|
| `agentRunner` | `AgentRunner` | `agent()` 后端（`runAgentToResult`），兼容旧路径 |
| `agentAdapterRegistry?` | `AgentAdapterRegistry` | 多后端路由注册表，存在时优先于 `agentRunner` |
| `progressEmitter` | `ProgressEmitter` | 进度事件发射（`emit(event)`） |
| `taskRegistrar` | `TaskRegistrar` | 后台任务注册/完成/失败/kill，及 agent 级中止控制器 |
| `journalStore` | `JournalStore` | journal 读写/截断（`read`/`append`/`truncate`） |
| `permissionGate` | `PermissionGate` | 取消/权限门（`isAborted`） |
| `logger` | `Logger` | 日志/遥测（`debug`/`event`/`warn?`） |
| `hostFactory` | `HostFactory` | 从工具调用上下文构造 `WorkflowHostContext` |

**`TaskRegistrar` 关键方法**（`ports.ts:53`）：

| 方法 | 说明 |
|------|------|
| `register(opts, host)` | 注册后台任务，返回 `{ runId, signal }`（续跑时复用已有 `runId`） |
| `complete(runId, summary?)` / `fail(runId, error)` / `kill(runId)` | 终态回写 |
| `registerAgentAbort?` / `unregisterAgentAbort?` | 注册/注销单个 agent 的 AbortController |
| `killAgent?(runId, agentId)` | 精确中止单个 agent，返回是否命中 |
| `pendingAction(runId)` | 返回挂起的 skip/retry 动作（v1 保留缝，恒 null） |

**不透明句柄 `HostHandle`**（`ports.ts:14`）：核心侧每个工具调用构造一个，内部含 `toolUseContext`/`canUseTool`/`parentMessage` 等，包内**只透传、不解析**——这是包与宿主之间唯一的耦合缝。

### 2.5 进度事件协议（`ProgressEvent`）

引擎通过 `progressEmitter.emit` 广播事件，所有变体携带 `runId` 用于多并发 run 路由（`types.ts:85`）。

| 事件 | 关键载荷 | 触发时机 |
|------|----------|----------|
| `run_started` | `workflowName`, `meta` | run 开始 |
| `phase_started` / `phase_done` | `phase` | 阶段切换 / 终止 |
| `agent_started` | `agentId`, `label`, `phase` | 单个 agent 开始 |
| `agent_done` | `agentId`, `result` | 单个 agent 结束 |
| `agent_progress` | `agentId`, `tokenCount`, `toolCount` | 单个 agent 实时消耗 |
| `log` | `message` | 脚本 `log()` |
| `run_done` | `status`, `returnValue?`, `error?` | run 终态 |

### 2.6 核心数据类型

**`AgentRunResult`**（`types.ts:43`）—— agent 调用结果三态：

| kind | 含义 | 附加字段 |
|------|------|----------|
| `ok` | 成功 | `output`, `usage.outputTokens`, `model?`, `toolCount?`, `tokenCount?` |
| `skipped` | 被跳过（v1 预留） | — |
| `dead` | 死亡 | `reason?`（`no-structured-output`/`invalid-structured-output`/`runagent-threw`/`worktree-failed`/`unknown`）、`detail?` |

**`JournalEntry`**（`types.ts:77`）：`{ key, seq, result }`，`key = sha256(prompt + 规范参数)` 为确定性重放键，`seq` 为 agent 调用序（并行完成顺序 ≠ 调用顺序，读时按 `seq` 重排）。

### 2.7 服务接口（`WorkflowService`）

CLI 集成层的进程单例，是工具与面板共享的唯一入口（`src/workflow/service.ts:49`）。

| 方法 | 说明 |
|------|------|
| `launch(input, toolUseContext, canUseTool)` | 面板/工具启动工作流：解析→校验→注册→detached 运行，返回 `{ runId, scriptPath? }` |
| `kill(runId)` / `killAgent(runId, agentId)` / `shutdown()` | 生命周期 |
| `listRuns()` / `getRun(runId)` / `getRunAsync(runId)` | 查询（内存/磁盘） |
| `loadPersistedRuns()` | 磁盘扫描水合历史 run（单例标志幂等） |
| `subscribe(listener)` | 订阅状态变化（供 React `useSyncExternalStore`） |
| `listNamed(dir?)` | 列出命名工作流 |

---

## 3. 技术方案总体设计

### 3.1 总体架构

采用**端口-适配器（六边形）架构**，核心引擎为纯逻辑内核，通过端口与宿主解耦；宿主侧（CLI 集成层）负责实现端口、接入 Ink UI 与任务系统。

```mermaid
flowchart TB
    subgraph UI["表现层 UI Layer (Ink/React)"]
        PANEL["WorkflowsPanel<br/>/workflows 面板"]
        PILL["BackgroundTasks 后台任务 pill"]
        NOTIFY["完成通知"]
    end

    subgraph INT["CLI 集成层 Integration Layer (src/workflow)"]
        SVC["WorkflowService 单例"]
        PORTS["createWorkflowPorts<br/>(实现全部端口)"]
        REGY["buildRegistry"]
        BE["claudeCodeBackend"]
        PERS["persistence (state.json + GC)"]
        BRIDGE["notifications (状态→通知)"]
        BUS["progress/bus + store"]
    end

    subgraph CORE["核心引擎层 Core Engine (packages/workflow-engine)"]
        RW["runWorkflow"]
        HOOKS["hooks (六大原语)"]
        SCR["script (解析 + 沙箱)"]
        JRN["journal (确定性键 + jsonl)"]
        BUD["budget"]
        CONC["concurrency (Semaphore)"]
        SO["structuredOutput (Ajv)"]
        WTB["WorkflowTool (descriptor)"]
    end

    subgraph OUT["外部世界 Outside World"]
        LLM["LLM API"]
        FSW["文件系统"]
        TASKR["任务注册中心"]
        CORE_AGENT["Claude Code runAgent"]
    end

    UI -->|"service 方法 / useSyncExternalStore"| SVC
    SVC --> PORTS
    PORTS --> REGY --> BE --> CORE_AGENT --> LLM
    PORTS --> FSW
    PORTS --> TASKR
    PORTS --> CORE
    BUS --> UI
```

**关键设计决策**：

1. **引擎零依赖**：核心层只 `import` 类型 + `node:fs/promises`/`node:crypto`/`node:path` + `ajv`/`zod`，保证可独立测试、可发布为 npm 包（`@claude-code-best/workflow-engine`）。
2. **`WorkflowTool` 自包含描述符**：引擎侧产出 `WorkflowToolDescriptor`（零宿主依赖），由 `wiring.ts` 适配成宿主 `buildTool`，实现"引擎定义工具、宿主注册工具"的分工。
3. **事件驱动 + 单一数据源**：`ProgressBus`（广播）→ `ProgressStore`（reducer 归约）→ `useSyncExternalStore`（React 订阅），保证 UI 与引擎解耦且状态可预测。
4. **进程单例**：`getWorkflowService()` 缓存服务，工具/面板/通知共享同一 `ports`/`registry`/`store`，避免多实例状态分裂。

### 3.2 模块划分

| 模块 | 路径 | 职责 |
|------|------|------|
| 核心引擎包 | `packages/workflow-engine/` | 确定性编排内核（解析、执行、journal、并发、预算、校验、工具描述符） |
| 服务层 | `src/workflow/service.ts` | 进程单例，工具/面板统一入口 |
| 端口实现 | `src/workflow/ports.ts` | 组装 `WorkflowPorts`，维护 `runId → RunBinding` 与 agent 级中止 |
| 工具适配 | `src/workflow/wiring.ts` | `descriptor → buildTool` |
| 后端 | `src/workflow/backends/claudeCodeBackend.ts` | `AgentAdapter` 实现，委托 `runAgent` |
| 注册表 | `src/workflow/registry.ts` | 构建多后端注册表 |
| 进度 | `src/workflow/progress/{bus,store}.ts` | 事件总线 + 响应式状态仓库 |
| 持久化 | `src/workflow/persistence.ts` | `state.json` 快照、GC、历史水合 |
| 通知 | `src/workflow/notifications.ts` | 状态变化 → 宿主通知桥接 |
| 命令 | `src/workflow/namedWorkflowCommands.ts` | 扫描命名工作流生成 `/` 命令 |
| 面板 | `src/workflow/panel/` | `/workflows` Ink UI |
| 后台任务 | `src/tasks/LocalWorkflowTask/` | 任务注册/终态/kill/skip/retry |

### 3.3 关键技术选型

| 技术点 | 选型 | 理由 |
|--------|------|------|
| 脚本执行 | `new AsyncFunction` + 参数注入 | 免转译、免 ESM 模块加载、可注入沙箱版 `Date`/`Math` |
| 结构化校验 | Ajv（JSON Schema） | 编译缓存（WeakMap）、`allErrors` 全错误上报 |
| 输入 Schema | Zod v4 + `z.infer` | 单一事实源，杜绝 schema/type 漂移 |
| 确定性键 | `sha256(prompt + 规范参数)` | journal 重放时按内容寻址，参数排序后序列化保证稳定 |
| 并发 | 自研 `Semaphore`（含 AbortSignal 取消） | 精确控制令牌，取消不占位 |
| 状态同步 | `useSyncExternalStore` + 稳定快照 | React 原生外部订阅，避免额外状态库 |
| 持久化 | JSONL（journal）+ JSON（state）原子写 | journal 追加、state 写 tmp 后 `rename` 原子替换 |

### 3.4 目录结构

```
packages/workflow-engine/          # 核心引擎（可独立发布）
  src/
    index.ts                       # 包导出
    types.ts / constants.ts / ports.ts / agentAdapter.ts
    engine/                        # runWorkflow/hooks/script/journal/budget/concurrency/context/errors/namedWorkflows/paths/structuredOutput
    tool/                          # WorkflowTool/schema/persistInline
    progress/events.ts
    examples/                      # smoke.ts（真实 SDK）/ registry-demo.ts（多后端）
src/workflow/                      # CLI 集成层
  service.ts / wiring.ts / registry.ts / hostHandle.ts / ports.ts
  persistence.ts / notifications.ts / namedWorkflowCommands.ts / WorkflowPermissionRequest.tsx
  backends/claudeCodeBackend.ts
  progress/{bus,store}.ts
  panel/                           # WorkflowsPanel/AgentList/PhaseSidebar/TabsBar/selectors/status/useWorkflowKeyboard/panelCall
src/tasks/LocalWorkflowTask/       # 后台任务封装
src/tools.ts                       # feature('WORKFLOW_SCRIPTS') 注册 WorkflowTool
src/commands.ts                    # /workflows 命令 + 命名工作流命令
```

---

## 4. 技术方案详细设计

### 4.1 核心类图

```mermaid
classDiagram
    class WorkflowService {
        +ports: WorkflowPorts
        +launch(input, toolUseContext, canUseTool)
        +kill(runId)
        +killAgent(runId, agentId)
        +shutdown()
        +listRuns()
        +getRun(runId)
        +getRunAsync(runId)
        +loadPersistedRuns()
        +subscribe(listener)
        +listNamed(dir)
    }

    class EngineContext {
        +ports: WorkflowPorts
        +host: HostHandle
        +signal: AbortSignal
        +runId: string
        +workflowName: string
        +cwd: string
        +resources: SharedResources
        +journal: JournalEntry[]
        +journalIndex: number
        +currentPhase: string
    }

    class SharedResources {
        +semaphore: Semaphore
        +budget: Budget
        +agentCountBox: value
        +agentIdSeq: value
        +depth: number
    }

    class Semaphore {
        -available: number
        -waiters: list
        +acquire(signal)
        -release()
    }

    class Budget {
        -spentTokens: number
        +total: number
        +spent()
        +remaining()
        +addOutputTokens(n)
        +assertCanSpend()
    }

    class AgentAdapterRegistry {
        -adapters: Map
        -rules: list
        -defaultId: string
        +register(adapter)
        +default(id)
        +route(rule)
        +resolve(params)
        +initializeAll()
        +disposeAll()
    }

    class AgentAdapter {
        <<interface>>
        +id: string
        +capabilities
        +run(params, ctx)
        +initialize()
        +dispose()
    }

    class claudeCodeBackend {
        +id = "claude-code"
        +capabilities
        +run(params, ctx)
    }

    class ProgressStore {
        +apply(event)
        +list()
        +get(runId)
        +hydrate(run)
        +subscribe(fn)
        +getSnapshot()
    }

    class WorkflowHooks {
        <<interface>>
        +agent(prompt, opts) Promise
        +parallel(thunks) Promise
        +pipeline(items, stages) Promise
        +phase(title) void
        +log(message) void
        +workflow(nameOrRef, args) Promise
    }

    class JournalStore {
        <<interface>>
        +read(runId) JournalEntry[]
        +append(runId, entry) void
        +truncate(runId) void
    }

    class WorkflowToolDescriptor {
        +name: string
        +inputSchema: ZodType
        +isEnabled() boolean
        +isReadOnly(input) boolean
        +call(input, context, canUseTool, parentMessage) object
        +renderToolUseMessage(input) string
    }

    WorkflowService --> EngineContext : 通过 runWorkflow 创建
    EngineContext --> SharedResources
    SharedResources --> Semaphore
    SharedResources --> Budget
    AgentAdapterRegistry --> AgentAdapter
    claudeCodeBackend ..|> AgentAdapter
    WorkflowService --> ProgressStore
    EngineContext --> WorkflowHooks : makeHooks 注入
    EngineContext --> JournalStore : journal 读写
    WorkflowService --> WorkflowToolDescriptor : createWorkflowTool 构建
```

### 4.2 脚本解析与执行机制（`engine/script.ts`）

1. **提取 meta**：正则匹配 `export const meta = {...}`，花括号配对扫描（处理字符串/转义/嵌套），用**无参 `Function`** 求值纯字面量——任何标识符引用都会抛 `ReferenceError`，强制 meta 为纯字面量。
2. **校验 body**：`assertScriptBody` 拦截三类违规并给出精确指引——`import`（非 ESM）、动态 `import()`（绕过沙箱）、多余的 `export`。
3. **沙箱**：`Date` 被替换为禁用 `now()`/无参构造的版本，`Math` 被 `Proxy` 拦截 `random()`——保证 resume 确定性。
4. **执行**：`new AsyncFunction('agent','parallel','pipeline','phase','log','workflow','args','budget','Date','Math', body)`，把 `WorkflowHooks` 各原语作为参数注入。

### 4.3 工作流执行主流程（`engine/runWorkflow.ts`）

```mermaid
flowchart TD
    A["runWorkflow(opts)"] --> B{"parseScript"}
    B -->|"语法/结构错误"| C["emit run_done(failed)"]
    C --> Z["return failed"]
    B -->|"成功"| D{"resume 且脚本未变?"}
    D -->|"是"| E["journalStore.read(runId)"]
    D -->|"脚本已变"| F["truncate + 标记 invalidated"]
    D -->|"否(新 run)"| G["journal = []"]
    E --> H["createEngineContext<br/>(semaphore/budget/counters)"]
    F --> H
    G --> H
    H --> I["emit run_started"]
    I --> J["makeHooks + parsed.execute(body)"]
    J --> K{"执行结果"}
    K -->|"正常 return"| L["status = completed"]
    K -->|"WorkflowAbortedError"| M["status = killed"]
    K -->|"其他异常"| N["status = failed"]
    L --> O["emit 终止 phase_done"]
    M --> O
    N --> O
    O --> P["emit run_done"]
    P --> Q["return WorkflowRunResult"]
```

### 4.4 `agent()` 调用流程（`engine/hooks.ts`）

```mermaid
flowchart TD
    A["agent(prompt, opts)"] --> B{"超过 MAX_TOTAL_AGENTS?"}
    B -->|"是"| C["抛 WorkflowError"]
    B -->|"否"| D["agentId = seq++"]
    D --> E["构造 params + assertValidJsonSchema"]
    E --> F["key = sha256(prompt+规范参数)"]
    F --> G{"journal 命中?"}
    G -->|"命中且有效"| H["返回缓存结果(重校验 schema)"]
    G -->|"未命中/发散"| I["invalidateJournal(截断后续)"]
    I --> J["semaphore.acquire(signal)"]
    J --> K{"signal 已中止?"}
    K -->|"是"| L["抛 WorkflowAbortedError"]
    K -->|"否"| M["budget.assertCanSpend"]
    M --> N{"pendingAction=skip?"}
    N -->|"是"| O["emit agent_done(skipped) → null"]
    N -->|"否"| P["agentCountBox++ / emit agent_started"]
    P --> Q["registry.resolve → adapter"]
    Q --> R["adapter.run(后端)"]
    R --> S["validateStructuredResult"]
    S --> T{"dead 或抛错?"}
    T -->|"是"| U["自动重试一次"]
    U --> V{"仍失败?"}
    V -->|"是"| W["dead(reason)"]
    V -->|"否"| X["ok"]
    T -->|"否"| X
    X --> Y["budget.addOutputTokens"]
    W --> Z["emit agent_done"]
    Y --> Z
    Z --> AA["journal.push + append"]
    AA --> AB["return output / null"]
    H --> AB
    O --> AB
```

> **容错设计**：单个 agent 的 `dead`/异常**不会**向上传播使整个 run 失败，而是返回 `null`（`parallel`/`pipeline` 内部再降级为 `null`），实现"单点失败隔离"；仅 `WorkflowAbortedError`（用户 kill）会穿透以维持终态为 `killed`。

### 4.5 Journal 断点续跑机制（`engine/journal.ts` + `hooks.ts`）

**确定性重放键**：`agentCallKey = sha256(prompt + '\n' + 规范化参数)`，参数剔除 `label`/`phase` 等展示字段后按 key 排序序列化，保证稳定。

```mermaid
flowchart LR
    subgraph FIRST["首次运行"]
        A["agent(prompt,opts)"] --> B["计算 key"]
        B --> C["调用后端"]
        C --> D["写 journal.jsonl<br/>{key,seq,result}"]
    end

    subgraph RESUME["续跑 resume"]
        E["agent(prompt,opts)"] --> F["计算 key"]
        F --> G{"journal[key] 命中?"}
        G -->|"是"| H["直接返回缓存<br/>(重新校验 schema)"]
        G -->|"否(参数发散)"| I["截断后续 journal<br/>从该点起 live 运行"]
    end
```

> 关键点：journal 按**完成顺序** push，读时按 `seq` 重排（`journal.ts:37`），使续跑时调用顺序与 journal 顺序对齐、key 索引稳定。

### 4.6 并发控制（`engine/concurrency.ts`）

`Semaphore` 自研实现，核心约束：

- `acquire()` 返回释放函数，令牌在无等待者时归还、有等待者时**直接转移**给下一个（令牌总量守恒）。
- `acquire(signal?)` 支持取消：信号中止时立即 reject、移除等待者、**不消耗令牌**（避免被取消的 agent 占着并发槽）。
- `clampMaxConcurrency`：`undefined/NaN → 3`、`<1 → 1`、`>16 → 16`、否则截断取整。

### 4.7 结构化输出校验（`engine/structuredOutput.ts` + `backends/claudeCodeBackend.ts`）

1. **前端（后端）**：`claudeCodeBackend` 在 `schema` 模式下改写 prompt，要求 agent 以**纯文本 JSON** 收尾（不调用 StructuredOutput 工具），用括号栈扫描 + fenced 代码块容错地提取 JSON（`claudeCodeBackend.ts:82`）。
2. **引擎边界**：`hooks.ts` 用 Ajv 对所有 `agent(schema)` 结果做**二次校验**（`validateStructuredResult`），不合法则判 `dead(invalid-structured-output)`——即使第三方 adapter 未自行校验也能兜底。
3. **提前失败**：schema 在调用后端前先 `assertValidJsonSchema` 编译，配置错误（非瞬时故障）**直接抛出、不重试**。

### 4.8 进度事件与状态管理（`progress/`）

`ProgressStore` 是事件驱动的 reducer：订阅 `ProgressBus`，把 `ProgressEvent` 归约成 `RunProgress`/`AgentProgress`，通过 `useSyncExternalStore` 提供稳定快照。

```mermaid
stateDiagram-v2
    [*] --> running : run_started
    running --> running : phase_started/agent_started/agent_progress
    running --> completed : run_done(completed)
    running --> failed : run_done(failed)
    running --> killed : run_done(killed)
    completed --> [*]
    failed --> [*]
    killed --> [*]
```

```mermaid
stateDiagram-v2
    [*] --> running : agent_started
    running --> running : agent_progress
    running --> done : agent_done
    done --> [*]
    note right of done : resultKind = ok / dead / skipped
```

> 关键：`agent_started`/`agent_done` 用引擎下发的 `agentId` 精确关联（修正了旧的 LIFO 竞态）；`log` 事件不产生可见状态变化，直接早退避免无谓的 React 重渲染。

### 4.9 后台任务与通知（时序图）

```mermaid
sequenceDiagram
    participant M as 主智能体 LLM
    participant WT as WorkflowTool
    participant SVC as WorkflowService
    participant TR as TaskRegistrar
    participant ENG as runWorkflow
    participant HK as hooks.agent
    participant RY as AgentAdapterRegistry
    participant BE as claudeCodeBackend
    participant CA as runAgent 核心
    participant BUS as ProgressBus
    participant ST as ProgressStore
    participant NF as Notifications

    M->>WT: call(script/name/args)
    WT->>WT: resolveScriptSource + parseScript 校验
    WT->>TR: register → runId + signal
    TR->>ST: 创建后台任务(LocalWorkflowTask)
    WT-->>M: 立即返回 run_id
    WT->>ENG: runWorkflow(detached 不 await)
    ENG->>BUS: emit run_started
    ENG->>HK: execute(脚本 body)
    HK->>RY: resolve(params)
    RY->>BE: adapter.run
    BE->>CA: runAgent(异步流)
    CA-->>BE: 消息流(onProgress 累加 token/tool)
    BE-->>HK: AgentRunResult
    HK->>BUS: emit agent_done
    HK->>HK: journal.append
    ENG->>BUS: emit run_done
    BUS->>ST: apply(reducer)
    ST-->>NF: subscribe 状态变化
    NF->>M: enqueuePendingNotification(完成通知)
```

### 4.10 持久化方案（`engine/journal.ts` + `src/workflow/persistence.ts`）

| 数据 | 路径 | 格式 | 写入时机 |
|------|------|------|----------|
| journal | `.claude/workflow-runs/<runId>/journal.jsonl` | JSONL 追加 | 每个 agent 完成 |
| 终态快照 | `.claude/workflow-runs/<runId>/state.json` | JSON 原子写（tmp→rename） | `run_done` |
| 内联脚本 | `.claude/workflow-runs/<runId>/script.js` | 文本 | 内联启动时（失败降级不阻断） |

- **原子性**：`state.json` 先写 `.tmp` 再 `rename`，进程崩溃最多残留 tmp，下次写覆盖。
- **GC**：`cleanupOldRuns` 按 `updatedAt` 保留最近 `KEEP_MAX_RUNS=50` 个，无 `state.json` 的孤儿目录优先清理；`loadPersistedRuns` 仅水合最近 `LOAD_PERSISTED_LIMIT=20` 个到内存。
- **容错**：所有磁盘读写均为 best-effort，异常仅 `logForDebugging`，不向上传播（工作流已成功，持久化失败只影响重启后的可查询性）。

### 4.11 多后端路由（`agentAdapter.ts`）

`AgentAdapterRegistry` 按**插入顺序**匹配路由规则，首中即返，无命中走默认，均无则抛 `AdapterNotFoundError`：

| 规则类型 | 匹配方式 |
|----------|----------|
| `agentType` | `params.agentType === rule.agentType` |
| `model` | `params.model?.startsWith(rule.pattern)` |
| `custom` | `rule.match(params)` 自定义谓词 |

当前 v1 仅注册 `claude-code` 后端为默认（`registry.ts:11`），通过 `capabilities` 声明能力，脚本可据此降级（如后端不支持 schema 时退化为文本 + 解析）。`registry-demo.ts` 演示了 `researcher` → strong、其余 → fast 的多后端插拔路由。

### 4.12 安全与确定性设计

| 威胁/问题 | 防护措施 | 位置 |
|-----------|----------|------|
| 路径穿越 | `sanitizeWorkflowName`（拒绝分隔符/`\0`/`.`/`..`）+ `containsPath`（解析后须在目录内）双重防护 | `engine/paths.ts` |
| 非确定性逃逸 | 沙箱版 `Date`/`Math`；禁止 `import`/动态 `import()`/多余 `export` | `engine/script.ts` |
| 资源滥用 | 并发 ≤16、总 agent ≤1000、单次项数 ≤4096、token 预算硬上限 | `constants.ts` + `hooks.ts` |
| 单点故障拖垮全流程 | 单 agent 失败降级 `null`、自动重试一次、预算不重复计费 | `hooks.ts` |
| 终止信号丢失 | `ctx.signal → runAgent.abortController` 桥接，kill 后能穿透到内部 fetch | `claudeCodeBackend.ts:246` |

### 4.13 Worktree 隔离机制（`claudeCodeBackend.ts`）

当 `agent({ isolation: 'worktree' })` 时，子智能体运行在**独立 git worktree** 中，使多个并行 agent 的并发写操作互不冲突。

```mermaid
flowchart LR
    A["agent(isolation:'worktree')"] --> B["makeWorkflowWorktreeSlug<br/>sha256(runId:agentId)"]
    B --> C["createAgentWorktree(slug)"]
    C -->|"成功"| D["runWithCwdOverride(worktreePath)<br/>AsyncLocalStorage 保持路径"]
    C -->|"失败"| E["fail-closed → dead(worktree-failed)"]
    D --> F["agent 内 Bash/Read 看到 worktree 路径"]
    F --> G["cleanupWorkflowWorktree<br/>无变更才删除 / 有变更保留"]
```

关键实现要点：

1. **slug 确定性生成**（`claudeCodeBackend.ts:159`）：`wf_${sha256(runId:agentId)}` 派生前 8+3+5 位十六进制，匹配清理正则 `^wf_[0-9a-f]{8}-[0-9a-f]{3}-\d+$`；`sha256` 保证确定性映射，`agentId` 保证同 run 内多个 agent 的 slug 唯一。
2. **路径注入**（`claudeCodeBackend.ts:237`）：`runWithCwdOverride` 基于 AsyncLocalStorage，跨 await 保持 worktree 路径，使 agent 内的 Bash/Read 等工具看到 worktree 路径（`runAgent` 的 `worktreePath` 参数仅写元数据，不改变实际 cwd）。
3. **fail-closed 降级**（`claudeCodeBackend.ts:226`）：worktree 创建失败直接返回 `dead(worktree-failed)`，**不静默降级到共享 cwd**（否则并发写会竞态）。
4. **清理策略**（`claudeCodeBackend.ts:169`）：`hasWorktreeChanges` 检测到无变更才 `removeAgentWorktree`；有变更或检测失败则保留并记日志（避免误删用户改动）。

### 4.14 错误处理与重试策略

**错误分类体系**（`engine/errors.ts` + 各模块自定义错误）：

| 错误类 | 含义 | 传播路径 | 终态 |
|--------|------|----------|------|
| `WorkflowError` | 引擎预期错误（脚本错误、超限、嵌套超层） | 抛给 `runWorkflow` | `failed` |
| `WorkflowAbortedError` | 用户 kill / 信号中止 | 穿透所有层级 | `killed` |
| `BudgetExhaustedError` | token 预算耗尽 | 抛给 `runWorkflow` | `failed` |
| `ScriptError` | 脚本语法/结构/meta 非法 | `parseScript` 阶段抛出 | `failed` |
| `AdapterNotFoundError` | 无匹配后端（配置错误） | 直接传播，**不重试** | `failed` |
| `NonDeterministicError` | 沙箱内 `Date.now()`/`Math.random()` | 脚本内抛出 | `failed` |

**单 agent 重试策略**（`hooks.ts:191`）：

```mermaid
flowchart TD
    A["调用后端"] --> B{"结果"}
    B -->|"ok / skipped"| C["直接采用"]
    B -->|"dead"| D["记 warn + 重试一次"]
    B -->|"非 abort 抛错"| D
    B -->|"WorkflowAbortedError"| E["不重试(用户意图)"]
    D --> F{"重试结果"}
    F -->|"ok"| C
    F -->|"dead / 再抛错"| G["降级 dead(runagent-threw)"]
    G --> H["返回 null(不拖垮 run)"]
```

> 关键约束：预算**不重复计费**——`dead` 不计 `outputTokens`，重试成功仅在最终 `ok` 计一次（`hooks.ts:248`）。配置类错误（`AdapterNotFoundError`、schema 非法）**不重试**，避免掩盖真正的配置缺陷。

**`dead` 原因分类**（`types.ts:66`，用于日志聚合/事后审计）：

| reason | 含义 |
|--------|------|
| `no-structured-output` | agent 完成但最终文本无结构化 JSON |
| `invalid-structured-output` | 产出不匹配调用方 JSON Schema |
| `runagent-threw` | `runAgent` 抛非 abort 错误（API 失败/上下文溢出） |
| `worktree-failed` | `isolation:'worktree'` 创建失败 |
| `unknown` | 未分类（兼容旧 journal/第三方适配器） |

### 4.15 UI 交互设计（`src/workflow/panel/`）

`/workflows` 面板采用**三栏焦点模型**：

| 区域 | 组件 | 职责 |
|------|------|------|
| 顶部 Tab 栏 | `TabsBar` | 运行中 run 切换（Tab 循环） |
| 左侧阶段栏 | `PhaseSidebar` | 阶段列表（含 `All`），done/total 计数 |
| 右侧智能体栏 | `AgentList` | 当前阶段 agent 列表，实时 token/tool/model |

**键盘操作**（`useWorkflowKeyboard.ts`）：

| 键 | 动作 |
|----|------|
| `Tab` / `Shift+Tab` | 切换 run（正/反向） |
| `←` / `→` | 切换焦点列（phases ↔ agents） |
| `↑` / `↓` | 列内移动 |
| `x` | kill 当前 agent（仅 agents 列，二次确认） |
| `K` | kill 整个 workflow（二次确认） |
| `r` | resume（`resumeFromRunId`） |
| `q` / `Esc` | 退出（确认态下为取消） |

**状态派生**（`selectors.ts`）：

- `mergePhases`：合并 `declaredPhases`（meta 声明）+ 实际运行阶段 + 仅出现在 agent 上的阶段，避免"agent 运行在未列出的阶段"。
- `derivePhaseStatus`：优先级 `phase_done` 权威 > agent 状态派生（全 done 则 done）> 实际记录回退（running/pending）。
- `filterActiveRuns`：仅显示 `running`，历史终态 run 隐藏，避免淹没 Tab 行（旧版导致终端宽度溢出、渲染错乱）。
- `capTabsForDisplay`：超 `maxTabs` 折叠为 `+N`。

**自动退出**：焦点 run 从 `running → terminal` 时，800ms 延迟后自动关闭面板（`isRunTerminatedTransition`），避免面板阻塞主会话等待 Workflow 工具结果。

---

## 5. 测试方案

### 5.1 测试框架与分布

采用 `bun:test`（内置断言 + mock），测试就近放置于源码旁 `__tests__/`。

| 测试层 | 位置 | 规模 |
|--------|------|------|
| 核心引擎 | `packages/workflow-engine/src/__tests__/` | 21 文件 / 178 用例 |
| CLI 集成层 | `src/workflow/__tests__/` | 12 文件 |
| 后台任务 | `src/tasks/LocalWorkflowTask/__tests__/` | 1 文件 |

### 5.2 测试策略

1. **确定性优先**：核心引擎不 mock 自身逻辑，注入 fake ports（in-memory `journalStore`、`createBufferingEmitter`），验证 journal 重放一致性——这是引擎的核心价值。
2. **只 mock 副作用依赖链**：`log.ts`/`debug.ts` 使用共享 mock（`tests/mocks/`），不 mock 纯函数模块。
3. **测试隔离**：`makeService` 支持注入 `cwdOverride`/`runsDirProvider`，测试不触真实项目目录（Bun ESM 模块命名空间只读，无法 monkey-patch `getRunsDir`）。
4. **多后端验证无需 API key**：`examples/registry-demo.ts` 用 mock adapter 证明插拔路由；`examples/smoke.ts` 用真实 SDK 做端到端冒烟。

### 5.3 关键用例覆盖点

| 模块 | 覆盖点 |
|------|--------|
| `script` | meta 提取、非纯字面量报错、`import`/`export` 拦截、沙箱 `Date`/`Math` |
| `journal` | `agentCallKey` 确定性、`seq` 重排稳定、脚本变更截断 |
| `concurrency` | `Semaphore` 令牌守恒、取消不占位、`clampMaxConcurrency` 边界 |
| `budget` | `assertCanSpend` 硬上限、`remaining` 计算 |
| `structuredOutput` | schema 校验、非法输出判 `dead` |
| `service` | `launch`/`kill`/`killAgent`/持久化/GC |
| `hooks` | 重试、journal 命中重放、单点失败隔离、`WorkflowAbortedError` 穿透 |

### 5.4 验证命令

```bash
bun test                                  # 全部测试
bun test packages/workflow-engine         # 核心引擎
bun test src/workflow                     # 集成层
bun run typecheck                         # tsc 零错误
bun run lint                              # Biome 检查
```

---

## 6. 附录

### 6.1 关键常量

| 常量 | 值 | 位置 |
|------|-----|------|
| `WORKFLOW_TOOL_NAME` | `'Workflow'` | `engine/constants.ts:7` |
| `WORKFLOW_DIR_NAME` | `'.claude/workflows'` | `constants.ts:10` |
| `WORKFLOW_RUNS_DIR` | `'.claude/workflow-runs'` | `constants.ts:13` |
| `WORKFLOW_SCRIPT_EXTENSIONS` | `['.ts','.js','.mjs']` | `constants.ts:16` |
| `DEFAULT_MAX_CONCURRENCY` | `3` | `constants.ts:23` |
| `MAX_CONCURRENCY_CAP` | `16` | `constants.ts:26` |
| `MAX_TOTAL_AGENTS` | `1000` | `constants.ts:29` |
| `MAX_ITEMS_PER_CALL` | `4096` | `constants.ts:32` |
| `KEEP_MAX_RUNS` | `50` | `src/workflow/persistence.ts:25` |
| `LOAD_PERSISTED_LIMIT` | `20` | `src/workflow/service.ts:30` |

### 6.2 文件清单

**核心引擎层**（`packages/workflow-engine/src/`）

| 文件 | 职责 |
|------|------|
| `types.ts` | 纯类型定义（Meta/Params/Result/JournalEntry/ProgressEvent） |
| `constants.ts` | 引擎级常量 |
| `ports.ts` | `WorkflowPorts` 聚合 + `HostHandle` 不透明句柄 |
| `agentAdapter.ts` | `AgentAdapter` 接口 + `AgentAdapterRegistry` |
| `engine/runWorkflow.ts` | 主入口（解析/加载 journal/执行/发事件） |
| `engine/script.ts` | 脚本解析 + meta 提取 + 沙箱 + AsyncFunction 包装 |
| `engine/hooks.ts` | 六大原语实现 + 重试 + 结构化校验 |
| `engine/journal.ts` | 确定性键 + 文件 journal store |
| `engine/concurrency.ts` | `Semaphore` + 并发归一化 |
| `engine/budget.ts` | token 预算累加器 |
| `engine/context.ts` | `EngineContext` + `SharedResources` |
| `engine/errors.ts` | `WorkflowError` / `WorkflowAbortedError` |
| `engine/namedWorkflows.ts` | 命名工作流解析/列举 |
| `engine/paths.ts` | 路径包含校验 + 名字消毒 |
| `engine/structuredOutput.ts` | Ajv JSON Schema 校验 |
| `tool/WorkflowTool.ts` | 自包含工具描述符 |
| `tool/schema.ts` | Zod 输入 schema |
| `tool/persistInline.ts` | 内联脚本持久化 |

**CLI 集成层**（`src/workflow/`）

| 文件 | 职责 |
|------|------|
| `service.ts` | `WorkflowService` 单例 |
| `wiring.ts` | 描述符 → `buildTool` |
| `registry.ts` | 构建后端注册表 |
| `hostHandle.ts` | 宿主句柄 bundle 构建/读取 |
| `ports.ts` | 组装 `WorkflowPorts` + run 绑定 |
| `persistence.ts` | state 快照 + GC |
| `notifications.ts` | 状态→通知桥接 |
| `namedWorkflowCommands.ts` | 命名工作流 `/` 命令 |
| `backends/claudeCodeBackend.ts` | Claude Code 深度集成后端 |
| `progress/{bus,store}.ts` | 事件总线 + 响应式仓库 |
| `panel/*` | `/workflows` UI |

**任务与注册**（`src/`）

| 文件 | 职责 |
|------|------|
| `tasks/LocalWorkflowTask/LocalWorkflowTask.ts` | 后台任务封装（register/complete/fail/kill/skip/retry） |
| `tools.ts:157` | `feature('WORKFLOW_SCRIPTS')` 注册 WorkflowTool |
| `commands.ts:96` | `/workflows` 命令 + 命名工作流命令注册 |

---

*（文档完）*
