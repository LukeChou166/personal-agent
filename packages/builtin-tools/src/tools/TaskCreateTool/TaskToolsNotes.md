# Task 工具体系源码笔记

> 来源：与 AI 的代码讲解问答整理。覆盖 `TaskCreateTool` / `TaskGetTool` / `TaskListTool` / `TaskUpdateTool` / `TaskOutputTool` 的架构、实现方法、设计模式与任务执行流程。

---

## 一、先分清两组工具（易混淆）

| 工具 | 存储位置 | 用途 |
|---|---|---|
| `TaskCreate/Get/List/Update` | 磁盘 JSON 文件（`~/.claude/tasks/<taskListId>/N.json`） | 持久化任务清单，供 agent 团队（swarm）共享、跨进程协作 |
| `TaskOutput` | 内存 AppState（`appState.tasks`） | 读取运行中后台任务（后台 shell / 子 agent / 远程会话）的输出，与任务清单无关 |

### 模块架构图

```mermaid
%%{init: {'theme':'base','themeCSS':'svg { background-color: #ffffff !important; }','themeVariables':{'background':'#ffffff','primaryColor':'#ffffff','primaryBorderColor':'#334155','primaryTextColor':'#0f172a','secondaryColor':'#f1f5f9','tertiaryColor':'#f8fafc','lineColor':'#475569','clusterBkg':'#ffffff','clusterBorder':'#94a3b8','fontSize':'14px'}}}%%
flowchart TB
    subgraph Registry["注册层 src/tools.ts"]
        A["getAllBaseTools()<br/>按 isTodoV2Enabled() 条件挂载"]
    end
    subgraph ToolLayer["工具定义层 packages/builtin-tools/src/tools/Task*Tool"]
        B["buildTool 工厂<br/>schema + 权限 + 执行 + 渲染"]
    end
    subgraph Store["存储层 src/utils/tasks.ts"]
        C[("磁盘 JSON<br/>~/.claude/tasks/&lt;taskListId&gt;/N.json")]
        D["文件锁 proper-lockfile<br/>+ High Water Mark"]
    end
    subgraph Runtime["后台任务运行时 src/tasks/*"]
        E["appState.tasks<br/>LocalShellTask / LocalAgentTask / RemoteAgentTask"]
    end

    A --> B
    B -->|createTask/getTask/updateTask/listTasks| Store
    B -.->|TaskOutput 读取| E
    Store --- D
```

---

## 二、整体架构三层职责

1. **注册层**（`src/tools.ts`）：显式组装工具列表，按 `isEnabled()` / `isTodoV2Enabled()` 做特性开关（非交互会话默认关闭 Task 工具、保留 TodoWrite；`CLAUDE_CODE_ENABLE_TASKS=1` 可强开）。
2. **工具定义层**：每个工具一个目录，三个文件：
   - `constants.ts` — 工具名常量
   - `prompt.ts` — 给模型看的 description/prompt（prompt 与逻辑分离）
   - `TaskXxxTool.ts` — 定义本体（`buildTool({...})`）
3. **存储层**（`src/utils/tasks.ts`）：Repository 模式，CRUD 全在这里，工具层不碰文件系统。

### 一次 tool_use 的完整生命周期（时序图）

```mermaid
%%{init: {'theme':'base','themeCSS':'svg { background-color: #ffffff !important; }','themeVariables':{'background':'#ffffff','primaryColor':'#ffffff','primaryBorderColor':'#334155','primaryTextColor':'#0f172a','lineColor':'#475569','actorBkg':'#ffffff','actorBorder':'#334155','signalColor':'#334155','signalTextColor':'#0f172a','noteBkgColor':'#ffffff','noteBorderColor':'#94a3b8','noteTextColor':'#0f172a','labelBoxBkgColor':'#ffffff','labelBoxBorderColor':'#334155','labelTextColor':'#0f172a','loopTextColor':'#0f172a','activationBkgColor':'#ffffff','activationBorderColor':'#334155','sequenceNumberColor':'#0f172a','fontSize':'14px'}}}%%
sequenceDiagram
    participant M as 模型
    participant Q as query.ts
    participant T as Tool 对象
    participant V as validateInput/checkPermissions
    participant C as call()
    participant API as Anthropic API
    participant UI as Ink UI

    M->>Q: tool_use(TaskCreate, input)
    Q->>T: 按 name/alias 查找 (toolMatchesName)
    T->>T: zod inputSchema 校验 (strictObject)
    T->>V: validateInput → checkPermissions
    V-->>Q: 通过（只读工具自动放行）
    Q->>C: call(input, context)
    C-->>Q: { data } 结构化结果
    Q->>T: mapToolResultToToolResultBlockParam(data)
    T-->>API: tool_result 纯文本块
    Q->>UI: renderToolUseMessage / renderToolResultMessage
    UI-->>UI: Ink 组件渲染（消费 data）
```

**双通道设计**：`data` 给 UI（React 组件消费结构化数据），`mapToolResult...` 给模型（纯文本），互不污染。

---

## 三、TaskCreateTool.ts:81-137 逐段逻辑

### 1. 创建任务（L81-90）

- `getTaskListId()` 决定存哪个清单，优先级：`CLAUDE_CODE_TASK_LIST_ID` 环境变量 → teammate 团队名 → leader 团队名 → session ID
- 新任务固定：`pending`、无 owner、无阻塞关系
- `createTask` 内部：文件锁 → 读 high water mark → 自增 ID → 写 `<id>.json`

### 2. 执行 TaskCreated hooks（L92-108）

- async generator 逐个消费多个异步 hook 的结果
- 只收集 `blockingError`；`context?.abortController?.signal` 支持中断级联取消

### 3. 补偿回滚（L110-113）

- hook 否决 → `deleteTask` 删掉刚创建的任务（Saga 补偿），再抛错
- 对外语义："创建失败、无残留"

### 4. UI 联动 + 返回（L115-129）

- `expandedView: 'tasks'` 自动切到任务面板；幂等保护（已是 tasks 视图返回原对象）
- 返回结构化 `{ data: { task: { id, subject } } }`，由 `mapToolResultToToolResultBlockParam` 转成 `Task #1 created successfully: xxx` 回传 API

---

## 四、任务创建后，模型怎么执行？

**关键认知：任务工具本身不执行任何工作，它只是共享的状态账本。** 执行仍是模型在对话循环里调其它工具完成。

### 执行流程时序图（三种模式）

```mermaid
%%{init: {'theme':'base','themeCSS':'svg { background-color: #ffffff !important; }','themeVariables':{'background':'#ffffff','primaryColor':'#ffffff','primaryBorderColor':'#334155','primaryTextColor':'#0f172a','lineColor':'#475569','actorBkg':'#ffffff','actorBorder':'#334155','signalColor':'#334155','signalTextColor':'#0f172a','noteBkgColor':'#ffffff','noteBorderColor':'#94a3b8','noteTextColor':'#0f172a','labelBoxBkgColor':'#ffffff','labelBoxBorderColor':'#334155','labelTextColor':'#0f172a','loopTextColor':'#0f172a','activationBkgColor':'#ffffff','activationBorderColor':'#334155','sequenceNumberColor':'#0f172a','fontSize':'14px'}}}%%
sequenceDiagram
    participant L as Leader 模型
    participant TU as TaskCreate/Update
    participant FS as 磁盘任务清单
    participant MB as Mailbox
    participant TM as Teammate 模型(独立循环)
    participant AG as 后台子Agent
    participant TO as TaskOutput

    rect rgb(255,255,255)
    Note over L: 模式1 主会话自执行
    L->>TU: TaskCreate (pending)
    L->>L: Bash/Edit/Read 实际干活
    L->>TU: TaskUpdate(status=in_progress) → owner 自动认领
    L->>L: 继续干活
    L->>TU: TaskUpdate(status=completed) → TaskCompleted hooks
    TU-->>L: 结果附提示 "Call TaskList now"（自驱动循环）
    TU-->>L: 3+任务无验证 → nudge "spawn verification agent"
    end

    rect rgb(255,255,255)
    Note over L,TM: 模式2 Swarm 分派
    L->>TU: TaskCreate + TaskUpdate(owner=teammate)
    TU->>FS: 写任务 JSON + 状态
    TU->>MB: writeToMailbox(task_assignment JSON)
    MB-->>TM: teammate 收到分配
    TM->>FS: claimTask（文件锁 + blockedBy 检查 + agent_busy 检查）
    TM->>TM: 独立 query loop 干活
    TM->>TU: TaskUpdate(completed)
    TU-->>TM: 提醒 TaskList 找下一个任务
    end

    rect rgb(255,255,255)
    Note over L,TO: 模式3 后台子 Agent
    L->>AG: AgentTool spawn (后台)
    AG->>AG: 独立执行
    L->>TO: TaskOutput(block=true, timeout)
    TO->>TO: 100ms 轮询 waitForTaskCompletion
    AG-->>TO: 完成
    TO-->>L: 结果 + <task-notification> 注入
    end
```

### 推动模型行为的机制（都在 `TaskUpdateTool.ts`）

| 机制 | 位置 | 作用 |
|---|---|---|
| 自动认领 | L188-199 | teammate 标 `in_progress` 未写 owner 时自动填 `getAgentName()` |
| 完成提醒 | L387-394 | tool_result 追加 "Call TaskList now..." 驱动自驱动循环 |
| 验证 nudge | L333-349 | 3+ 任务无验证任务 → 注入 "spawn the verification agent" |
| 完成 hooks | L232-264 | `status=completed` 跑 hooks，否决则状态不变 |
| mailbox 分派 | L277-298 | owner 变更时写 `task_assignment` JSON 到队友邮箱 |

**一句话总结**：Task 工具 = 共享白板；执行 = 模型自己的工具调用循环；工具通过 tool_result 里注入的提示文本间接驱动模型的下一步行为——"用自然语言编程模型行为"的典型手法。

---

## 五、从 0 到 1 实现步骤

1. **数据模型与存储**（`src/utils/tasks.ts`）：zod 定义 `TaskSchema` → `getTaskListId()` 解析链 → CRUD（写 `jsonStringify`，读后 `safeParse`，坏数据返回 null 不 throw）
2. **工具定义**：`constants.ts` 工具名 → `inputSchema`（`z.strictObject` + 每字段 `.describe()`，describe 会进 API JSON Schema）+ `outputSchema` → `buildTool({...})`：`call()` 调存储层，`mapToolResult...` 生成模型文本
3. **注册**：`src/tools.ts` import + 按 `isEnabled` 条件加入 `getAllBaseTools()`
4. **UI**（可选）：`renderToolUseMessage` / `renderToolResultMessage` 返回 Ink 组件
5. **测试**：存储层纯函数直接测，不需要 mock

---

## 六、设计模式与编程技巧清单

| # | 模式/技巧 | 体现 |
|---|---|---|
| 1 | Builder 工厂 + 默认值合并 | `buildTool`：`ToolDef` = `Omit & Partial<Pick<>>` 类型层镜像 `{...TOOL_DEFAULTS, ...def}`；`satisfies ToolDef<Input, Output>` 双向类型推断 |
| 2 | Repository + 文件锁 | `proper-lockfile` 独占锁 + 重试退避（预算按 10 并发 agent 算）；锁内 `updateTaskUnsafe` 变体避免重入死锁 |
| 3 | High Water Mark | `.highwatermark` 防删除后 ID 复用；`findHighestTaskId = max(文件, 水位线)` |
| 4 | 观察者 | `createSignal()` + `onTasksUpdated`；emit 包 try/catch（订阅者失败不影响主操作） |
| 5 | 补偿事务（Saga） | hook 否决 → `deleteTask` 回滚 |
| 6 | 惰性初始化 | `lazySchema` + getter `get inputSchema()` 按需求值，60+ 工具 schema 不在模块加载时全量构造 |
| 7 | 策略/类型收窄分发 | `TaskOutputTool.getTaskOutputData` 按 `task.type` discriminated union 分发 |
| 8 | 向后兼容别名 | `aliases: ['AgentOutputTool', 'BashOutputTool']` |
| 9 | 能力标志位协议 | `isReadOnly/isConcurrencySafe/isDestructive/shouldDefer/interruptBehavior` — 权限、并发、UI 靠谓词决策，开闭原则 |
| 10 | 包边界与深导入 | exports map `./tools/*` 深导入，避免 barrel 拉入全部 60 个工具，利于 tree-shaking |

**总纲**：工具层只做"协议适配"（zod 进、结构化 data 出、文本回 API），业务全在存储层，框架能力（权限/并发/渲染/hooks）靠 `Tool` 接口的标志位方法声明式接入。练手建议：先抄 `TaskGetTool`（最简单：只读 + 无状态）做变体，再逐步加锁、hooks 和 UI。

---

## 七、举例：输入"帮我实现用户登录功能"，三种模式各发生什么

### 选型逻辑

leader 模型读 AgentTool prompt 的指导自主决策：小任务/需精细控制 → 主会话自己干；大任务可拆 → spawn teammate 团队分派；独立子任务不想阻塞主线 → `run_in_background=true`。**分界线是 context window 的隔离方式和通信通道**。

### 模式1 主会话自执行

1. 用户消息进 `query.ts` → leader 输出 `TaskCreate` ×3（表单 UI / 登录 API / 测试），任务面板自动展开
2. `TaskUpdate #1 in_progress` → `Read src/auth/*` → `Edit LoginForm.tsx` → `Bash lint`，每个工具结果都回到**同一个 context window**
3. `#1 completed` → 触发 TaskCompleted hooks；3+ 任务无验证任务时 tool_result 注入验证 nudge
4. 串行推进 #2 #3 → 全部完成 → 汇总。`TaskCreate` 只是写盘计划，干活的是模型紧接着的工具调用。

### 模式2 Swarm 团队分派

1. leader `Task(name=frontend-dev, team_name=login-feature)` spawn teammate —— in-process 时用 `runWithTeammateContext`（AsyncLocalStorage）隔离上下文，注册 `InProcessTeammateTask`
2. leader `TaskCreate` 三个任务并设 `#3 blockedBy #1,#2`；`TaskUpdate #1 owner=frontend-dev` → `writeToMailbox(task_assignment)` 通知
3. teammate 侧 `inProcessRunner`：`listTasks` 找 availableTask → `claimTask`（文件锁 + blockedBy + agent_busy 检查）→ `updateTask in_progress`（owner 自动认领）→ **独立 query loop 干活**（自己的 context window）
4. teammate 间协作走 `send_message`（写对方 mailbox），消息以 `<teammate-message>` XML 注入对方对话；权限请求经 mailbox 桥转发 leader
5. 完成后 tool_result 提醒 "Call TaskList now" → 空闲者 `claimTask` 抢被解锁的 #3（**自动负载均衡**）
6. idle 时不退出：`waitForNextPromptOrShutdown` 每 500ms 轮询 mailbox；leader 侧 `useTaskListWatcher` 监听任务文件变化后汇总

### 模式3 后台子 Agent

1. leader `AgentTool(run_in_background=true, 详细prompt)` → `is_async=true` 注册 `LocalAgentTask` 到 `appState.tasks`
2. 工具**立即返回** "started in background"，leader 不阻塞——可以同时回复用户/干别的
3. 后台子 agent 跑完整 query loop；完成时 `<task-notification>` 附件自动注入 leader 对话（prompt 明确禁止 sleep/poll）
4. leader 需要细节时 `TaskOutput(task_id, block=true)`；子 agent 只回传**摘要**，中间过程不占 leader context（省 token 核心）

### 对比

| | 模式1 主会话 | 模式2 Swarm | 模式3 后台 Agent |
|---|---|---|---|
| 谁干活 | leader 自己 | teammate（多并行） | 子 agent |
| context | 共享一份 | 各自隔离 | 各自隔离 |
| 通信 | 无需 | 任务清单 + mailbox | task-notification |
| leader 可见性 | 全程 | 只有汇报 | 只有摘要 |
| 适用 | 小任务/精细控制 | 大任务拆分并行 | 独立子任务不阻塞 |

### 涉及源码索引

- `packages/builtin-tools/src/tools/AgentTool/AgentTool.tsx:558` — `is_async` 判定（run_in_background / selectedAgent.background）
- `packages/builtin-tools/src/tools/AgentTool/prompt.ts:176` — 后台完成自动通知、禁止轮询的指导
- `src/utils/swarm/inProcessRunner.ts:638-655` — teammate 领任务：listTasks → claimTask → in_progress
- `src/utils/swarm/inProcessRunner.ts:700` — `waitForNextPromptOrShutdown` 500ms mailbox 轮询
- `src/utils/swarm/inProcessRunner.ts:466` — `formatAsTeammateMessage`（`<teammate-message>` XML 注入）
- `src/hooks/useTaskListWatcher.ts` — leader 侧任务文件变化监听
