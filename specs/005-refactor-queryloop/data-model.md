# Data Model: 重构 queryLoop 函数

**Feature**: 005-refactor-queryloop
**Phase**: 1（Design & Contracts）

本 feature 是纯重构，不新增/删除任何实体，也不改变现有实体的字段语义。本文档梳理与 `queryLoop` 拆分强相关的现有类型，明确它们在拆分后的职责边界，作为实现时的「形状契约」。

## 1. State（queryLoop 跨迭代状态）

**来源**: `src/query.ts`（`type State`）

| 字段 | 类型 | 说明 | 拆分后归属 |
|------|------|------|-----------|
| `messages` | `Message[]` | 当前对话消息 | 主循环持有，阶段函数只读或产出新值 |
| `toolUseContext` | `ToolUseContext` | 工具执行上下文，迭代内唯一可变 | 跨阶段显式传递 |
| `autoCompactTracking` | `AutoCompactTrackingState \| undefined` | 压缩追踪（compacted/turnId/turnCounter/consecutiveFailures） | 由 `prepareMessagesForQuery` 更新 |
| `maxOutputTokensRecoveryCount` | `number` | max_output_tokens 恢复次数 | 由 `handleCompletionAndRecovery` 更新 |
| `hasAttemptedReactiveCompact` | `boolean` | 是否已尝试 reactive compact | 由 `handleCompletionAndRecovery` 更新 |
| `maxOutputTokensOverride` | `number \| undefined` | 输出 token 上限覆盖 | 由 `handleCompletionAndRecovery` 更新 |
| `pendingToolUseSummary` | `Promise<ToolUseSummaryMessage \| null> \| undefined` | 待产出的工具摘要 | 由 `executeTools` 发起、下一轮消费 |
| `stopHookActive` | `boolean \| undefined` | stop hook 是否激活 | 由 `handleCompletionAndRecovery` 更新 |
| `turnCount` | `number` | 轮次计数 | 主循环持有 |
| `transition` | `Continue \| undefined` | 上一轮为何继续 | 由 `nextLoopState` 统一写入 |

**拆分后不变式**: 字段语义、类型完全不变，仅「被赋值/转移的方式」从 7 处分散构造收敛为 `nextLoopState(overrides)` 统一出口。

## 2. Continue / Terminal（控制流结果类型）

**来源**: `src/query/transitions.ts`（本次不改动）

- **Continue**（7 个成员）: `collapse_drain_retry`、`reactive_compact_retry`、`max_output_tokens_escalate`、`max_output_tokens_recovery`、`stop_hook_blocking`、`token_budget_continuation`、`next_turn`。对应循环内 7 处 `state = next; continue`。
- **Terminal**（10 个成员）: `completed`、`blocking_limit`、`image_error`、`model_error`、`aborted_streaming`、`aborted_tools`、`prompt_too_long`、`stop_hook_prevented`、`hook_stopped`、`max_turns`。

**拆分后不变式**: 这两个类型是 `query()` 的对外契约，重构后 17 个成员的值语义与触发路径逐一对应不变。

## 3. QueryConfig / QueryDeps（注入依赖）

**来源**: `src/query/config.ts`、`src/query/deps.ts`（本次不改动）

- `QueryConfig`: 入口快照（sessionId、gates），阶段函数通过参数接收 `config`，不重新 `buildQueryConfig()`。
- `QueryDeps`: `callModel`、`microcompact`、`autocompact`、`uuid`。测试注入点，重构不改变其形状，确保既有测试继续可用。

## 4. 阶段函数的返回值形状（拆分新增的内部契约）

以下为拆分引入的**模块私有**返回值，非导出类型，仅用于阶段间交接：

| 阶段函数 | 返回（`return` 值，非 yield） |
|----------|------------------------------|
| `prepareMessagesForQuery` | `{ messagesForQuery, tracking, snipTokensFreed }` |
| `streamModelWithFallback` | `{ assistantMessages, toolUseBlocks, needsFollowUp }` |
| `handleCompletionAndRecovery` | `{ terminal?: Terminal; continueState?: State }`（二选一） |
| `executeTools` | `{ updatedToolUseContext, nextPendingToolUseSummary, shouldPreventContinuation }` |
| `processAttachmentsAndCommands` | `{ toolResults, updatedToolUseContext }` |

**设计原则**: 这些返回值是「非消息」的控制流数据，通过 `return` 返回；消息类内容一律通过 `yield` 透传，二者严格分离。

## 5. 状态转换规则

- 每轮迭代从 `state` 解构出只读快照（`messages`、`tracking`、`turnCount` 等）与可变引用（`toolUseContext`）。
- 阶段函数产出新值后，主循环调用 `nextLoopState(overrides)` 生成 `next: State`，再 `state = next; continue`。
- `transition` 字段必须由每条 continue 路径显式声明，作为「为何继续」的强类型证据（防止漏写导致语义漂移）。
