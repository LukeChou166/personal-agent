# 08 · CLI 联动：后台运行与完成通知

> 本文档回答三个很实际的问题：
> 1. 这个 workflow 引擎，是**单独部署成一个进程**，还是 CLI **开一个线程/进程**创建它？
> 2. 它怎么做到**在后台运行**，不卡住 CLI 主循环？
> 3. 跑完之后，CLI **怎么通知用户**？

---

## 1. 先给结论：不是进程，也不是线程，是"协程"

很多人一听到"后台运行"，第一反应是"开个子进程"或"开个线程"。但这个引擎**两者都不是**：

```
❌ 单独部署成进程    —— 不是（没有 spawn、没有独立服务、没有 IPC）
❌ 开一个线程        —— 不是（没有 new Worker / 没有多线程）
✅ 同一个进程里的一个"异步任务"（协程），靠事件循环调度
```

**为什么？** 因为 Claude Code CLI 跑在 Bun/Node 上，是**单线程 + 事件循环**模型。`async` 函数执行到 `await` 一个 I/O（网络请求 LLM、读写文件）时，会**主动让出**，事件循环就去处理别的事（比如主循环继续和用户对话）。

所以"后台运行一个 workflow"，本质就是：

> 在同一个进程里，**启动一个 async 任务但不去 `await` 它**（fire-and-forget），它自己跑自己的，跑完通过回调/事件通知主循环。

> **Python 对照**：`asyncio.create_task(run_workflow(...))`——不是 `subprocess.Popen`，也不是 `threading.Thread`。Python 的 `asyncio` 和 JS 的 `Promise` 是同一套"协程"思想。

---

## 2. 整体联动架构（一张图）

```
 ┌─────────────────────────────── 同一个 CLI 进程（单线程事件循环）───────────────────────────────┐
 │                                                                                              │
 │  用户 ──▶ REPL 主循环(query.ts) ──▶ 识别 tool_use ──▶ WorkflowTool.call()                      │
 │                ▲                                        │                                      │
 │                │ 立即返回 run_id（不阻塞）               ▼                                      │
 │                │                               taskRegistrar.register()                        │
 │                │                               → 写进 AppState.tasks（footer 可见）              │
 │                │                                        │                                      │
 │                │                                   void runWorkflow(...)  ← 后台异步任务(协程)   │
 │                │                                        │                                      │
 │                │                                 emit 进度事件                                 │
 │                │                                        │                                      │
 │                │                              ProgressStore(reducer)                           │
 │                │                                        │                                      │
 │                │                             /workflows 面板实时刷新（内存订阅）                  │
 │                │                                        │                                      │
 │                │                                emit run_done ──▶ notifications.ts              │
 │                │                                        │                                      │
 │                └── 系统消息"Workflow 完成" ◀── 消息队列 ◀── enqueuePendingNotification           │
 │                                                                                              │
 └──────────────────────────────────────────────────────────────────────────────────────────────┘
```

关键点：**从头到尾没有任何进程/线程边界**。所有组件都在同一个进程里，通过"内存里的订阅（Set<listener>）"和"异步回调"通信。

---

## 3. 启动链路：LLM 调 Workflow 工具时发生了什么

用一张时序图看全流程：

```mermaid
sequenceDiagram
    participant LLM as 主智能体 LLM
    participant Q as 主循环 query.ts
    participant T as WorkflowTool.call
    participant R as TaskRegistrar
    participant E as runWorkflow(后台)
    participant B as ProgressBus/Store
    participant N as Notifications
    participant MQ as 消息队列

    LLM->>Q: tool_use: Workflow(name='deep-research', args='...')
    Q->>T: call(input)
    T->>T: ① 解析脚本 + parseScript 校验
    T->>R: ② register → 拿 runId + signal
    R->>R: ③ registerLocalWorkflowTask(写进 AppState.tasks)
    T-->>Q: ④ 立即返回 run_id
    Q-->>LLM: ⑤ tool_result: "run_id: xxx"
    T->>E: ⑥ void runWorkflow(...)  ← 不 await，后台跑
    E->>B: ⑦ emit run_started/phase/agent 事件
    B->>B: ProgressStore 归约 → 面板实时刷新
    E->>B: ⑧ emit run_done
    B->>N: ⑨ 状态 running→terminal
    N->>MQ: ⑩ enqueuePendingNotification
    MQ-->>LLM: ⑪ 系统消息 "Workflow completed"
```

---

## 4. 核心代码：`call()` 里的"后台启动"

关键就一行：**`void runWorkflow(...)`**。看 `WorkflowTool.call()` 的精简版：

```typescript
// tool/WorkflowTool.ts —— call() 的精简（对应原版 packages/workflow-engine/src/tool/WorkflowTool.ts）

async call(input, context, canUseTool, parentMessage) {
  const host = ports.hostFactory({ context, canUseTool, parentMessage })

  // ① 解析脚本来源（name / script / scriptPath）
  const { script } = await resolveScriptSource(input, host.cwd)

  // ② 快速校验（meta + 语法），失败直接返回错误，不进后台
  parseScript(script)

  // ③ 注册后台任务：拿 runId + AbortController.signal（用于将来 kill）
  const { runId, signal } = ports.taskRegistrar.register(
    { workflowName: input.name ?? input.title ?? 'workflow' },
    host.handle,
  )

  // ⑥ ★ 核心：detached 启动。注意是 void + .then，不是 await！
  void runWorkflow({ script, runId, ports, host: host.handle, signal, cwd: host.cwd })
    .then(result => onFinish(ports, result, runId))   // 完成后：complete/fail/kill
    .catch(e => ports.taskRegistrar.fail(runId, e.message))

  // ④ 立即返回 run_id 给 LLM，主循环不被阻塞
  return {
    data: {
      output: [
        'Workflow started (running in the background).',
        `run_id: ${runId}`,
        '',
        'You will be notified on completion. Use /workflows to view live progress.',
      ].join('\n'),
    },
  }
}
```

**为什么是 `void runWorkflow(...)` 而不是 `await runWorkflow(...)`？**

- 如果 `await`，那这个工具调用会**卡住**，直到整个 deepsearch 跑完（可能几分钟到几十分钟）才返回。主循环、LLM 全被堵死。
- 用 `void`（丢弃 Promise，不 await），工具**立刻返回 `run_id`**，主循环继续。workflow 在后台自己跑，跑完用 `.then()` 挂的回调处理终态。

> **Python 对照**：
> ```python
> # 错误：await 会阻塞
> # result = await run_workflow(...)
>
> # 正确：create_task 后台跑，立即返回 run_id
> task = asyncio.create_task(run_workflow(...))
> task.add_done_callback(on_finish)
> return {"run_id": run_id}
> ```

---

## 5. 后台任务如何"可见"：写进 AppState.tasks

CLI 底部有个"后台任务"指示器（footer pill），用户按 `Shift+Down` 能看到正在跑的任务并手动 kill。workflow 就是通过 `taskRegistrar.register` 挂上去的：

```typescript
// src/workflow/ports.ts —— taskRegistrar.register（对应原版 ports.ts）

register(regOpts, host) {
  const bundle = readHostBundle(host)
  // 把 workflow 注册成 CLI 认识的一种"后台任务"
  const taskId = registerLocalWorkflowTask(setAppState, {
    description: regOpts.summary ?? regOpts.workflowName,
    workflowName: regOpts.workflowName,
    abortController,          // 用于将来 kill
  })
  const runId = regOpts.runId ?? taskId
  bindings.set(runId, { taskId, setAppState, abortController, ... })
  return { runId, signal: abortController.signal }
}
```

`registerLocalWorkflowTask` 内部调 `registerTask(task, setAppState)`，把任务写进 React 的 `AppState.tasks`。于是：

- footer pill 显示"1 个后台任务在跑"；
- 用户在 `Shift+Down` 对话框里能 kill 它（`killWorkflowTask` → `abortController.abort()` → 引擎收到 signal → 中止）。

> **设计要点**：引擎的 `TaskRegistrar` 端口，把"引擎的 run"和"CLI 的后台任务系统"解耦了——引擎只知道"注册/完成/失败/kill"这几个动作，不知道 CLI 具体怎么展示。

---

## 6. 进度如何实时显示：同进程内存订阅

workflow 跑的时候，`/workflows` 面板能实时看到阶段和智能体进度。这条链路**全是内存操作，没有网络、没有 IPC**：

```
引擎 emit 进度事件
   │
   ▼ ProgressBus.emit（遍历内存里的订阅者 Set）
   │
   ▼ ProgressStore.apply（reducer：把事件归约成 RunProgress 状态）
   │
   ▼ useSyncExternalStore 触发 React 重渲染
   │
   ▼ /workflows 面板刷新
```

```typescript
// progress/store.ts —— 状态仓库（reducer 模式）
bus.subscribe(event => apply(event))   // 订阅总线，事件来了就归约状态

function apply(event: ProgressEvent) {
  const p = ensure(runId)              // 找到/新建这个 run 的状态
  switch (event.type) {
    case 'phase_started': p.phases.push({ title: event.phase, status: 'running' }); break
    case 'agent_done':    /* 标记该 agent 完成，记 token/tool */; break
    case 'run_done':      p.status = event.status; break
  }
  notify()                             // 通知 React 重渲染
}
```

---

## 7. 完成后如何通知用户：`run_done` → 消息队列

这是"通知"的完整链路，也是最容易绕晕的地方，分三步：

**第 1 步：引擎发 `run_done` 事件**（05 篇 `runWorkflow` 的 finally 里）：

```typescript
ports.progressEmitter.emit({ type: 'run_done', runId, status: 'completed', returnValue })
```

**第 2 步：`notifications.ts` 监听状态转换**，把 `running → terminal` 变成一条通知：

```typescript
// src/workflow/notifications.ts（对应原版 notifications.ts）

export function installWorkflowNotifications(service: WorkflowService) {
  const prevStatus = new Map<string, string>()

  service.subscribe(() => {                       // 订阅状态变化
    for (const run of service.listRuns()) {
      const prev = prevStatus.get(run.runId)
      if (prev === run.status) continue
      // 状态变了，且进入终态（completed/failed/killed）→ 发通知
      if (prev !== undefined && ['completed','failed','killed'].includes(run.status)) {
        enqueuePendingNotification({ value: buildMessage(run), mode: 'task-notification' })
      }
      prevStatus.set(run.runId, run.status)
    }
  })
}

function buildMessage(run: RunProgress): string {
  const statusText = run.status === 'completed' ? 'completed successfully'
    : run.status === 'failed' ? 'failed' : 'was stopped'
  return `Workflow "${run.workflowName}" ${statusText}${run.error ? ': ' + run.error : ''}`
}
```

**第 3 步：`enqueuePendingNotification` 把消息塞进"命令队列"**：

```typescript
// src/utils/messageQueueManager.ts
export function enqueuePendingNotification(command: QueuedCommand): void {
  commandQueue.push({ ...command, priority: command.priority ?? 'later' })  // 注意 priority='later'
  notifySubscribers()
}
```

这个"命令队列"是 CLI 的**统一消息队列**：用户输入、任务通知、孤儿权限……都进这个队列。主循环（打印流）消费它，最终以一条**系统消息**的形式显示给用户：

> `Workflow "deep-research" completed successfully`

**为什么 `priority: 'later'`？** 队列优先级是 `now > next > later`。通知用 `later`，是为了**永远不抢占用户的输入**——用户正在打字时，系统通知排在后面，不会插队打扰。

> **Python 对照**：这一步 ≈ 一个 `asyncio.Queue`。引擎跑完往队列里 `put` 一条消息，主循环 `await queue.get()` 拿到后显示给用户。

---

### 7.1 附：主循环到底在哪"循环读队列"

**队列本体**：`src/utils/messageQueueManager.ts` 里的模块级数组 `commandQueue`，配套 `enqueue`（入队）、`dequeue`（出队，按 `now > next > later` 优先级）。

**消费它的是两条路径**：

**路径 A —— Headless / streaming 模式（`src/cli/print.ts`）**，最直接的 while 循环：

```typescript
// print.ts:1984 —— drainCommandQueue()
const drainCommandQueue = async () => {
  while ((command = dequeue(isMainThread))) {   // ← 循环读队列，直到空
    // 处理这一条 command（prompt / task-notification / orphaned-permission）
  }
}
```

外层还套了一个 **do-while**（`print.ts:2481`），作用是"等后台 agent 跑完、通知入队后，再 drain 一遍"：

```typescript
do {
  await drainCommandQueue()                     // ① 消费队列
  if (hasRunningBg || hasMainThreadQueued) {    // ② 还有后台任务？队列还有东西？
    waitingForAgents = true
    await sleep(100)                            // ③ 没有就等 100ms 再循环
  }
} while (waitingForAgents)
```

**触发机制（关键）**：这不是死循环空转。队列**有东西时才唤醒**——`print.ts:1909` 用 `subscribeToCommandQueue(...)` 订阅队列，`enqueue` 时会触发。`run()` 开头还有互斥锁 `if (running) return`（`print.ts:1916`），保证同一时刻只有一个消费者在 drain。

**路径 B —— 交互 REPL 模式（`src/hooks/useQueueProcessor.ts` + `src/utils/queueProcessor.ts`）**，靠 React 订阅驱动反复触发：

`useQueueProcessor` 用 `useSyncExternalStore(subscribeToCommandQueue, getCommandQueueSnapshot)` 订阅队列，队列一变就重渲染；`useEffect` 里当"队列非空 + 没有正在跑的 query"时调 `processQueueIfReady()`。它每次 `peek()` 取最高优先级 → `dequeue()`/`dequeueAllMatching()` 消费 → 队列变化 → React 再次触发，直到队列空。**等价于循环，但由订阅驱动，而不是 while(true) 空转。**

---

## 8. 进程退出：清理孤儿任务

如果用户直接退出 CLI，后台还有 workflow 在跑怎么办？`main.tsx` 里挂了退出钩子：

```typescript
// src/main.tsx（对应原版 main.tsx）
process.on('exit', () => {
  // 杀掉所有 running 的 workflow，避免孤儿 task 留在 AppState 里
  peekWorkflowService()?.shutdown()
})
```

`shutdown()` 遍历所有 `running` 的 run，逐个 `taskRegistrar.kill(runId)` → `abortController.abort()`，让引擎收到中止信号、优雅退出。

---

## 9. 设计思想（第 8 点）

**"异步编排 + 消息队列解耦"**：

1. **协程代替进程/线程**：JS/TS（和 Python asyncio）里，"后台任务"的最优解不是开进程/线程，而是"启动一个 async 任务但不 await"。它开销极小、天然共享内存、无需 IPC。判断标准——"这个后台任务是不是 I/O 密集型（等网络/等文件）？是，就用协程；CPU 密集才考虑 Worker/进程"。
2. **fire-and-forget + 回调终态**：长任务"立即返回句柄（run_id），完成后通过回调/事件通知"，而不是让调用方干等。这是"异步 API"的标准姿势。
3. **统一消息队列**：所有"系统要主动告诉用户的事"都进一个带优先级的队列，主循环统一消费。这样通知、输入、权限请求不会互相打架，优先级保证用户输入永远优先。

> 复用到其他项目：任何"CLI/服务里要跑一个长任务，不阻塞主流程，跑完通知用户"的场景（后台构建、定时任务、批量处理），都套这个结构：**create_task 后台跑 → 立即返回 id → 完成时 emit 事件 → 消息队列通知**。

---

*回到 [00-README](./00-README.md) 查看完整索引。*
