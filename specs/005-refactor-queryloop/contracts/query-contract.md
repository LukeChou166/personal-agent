# Contract: query() 对外行为契约

**Feature**: 005-refactor-queryloop
**Purpose**: 本契约定义 `query()` 与 `queryLoop()` 的对外可观察行为边界。重构的唯一硬性要求是**这些行为零变化**。本文档作为回归验证的判定标准（引用 spec.md 的 FR-001 / FR-002 / SC-004）。

## 1. 函数签名（不可变）

```ts
export async function* query(
  params: QueryParams,
): AsyncGenerator<
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage,
  Terminal
>
```

- 输入 `QueryParams` 与输出 `Terminal` 的类型、字段、可选性一律不变。
- `queryLoop` 是模块私有函数，不对外导出；本次拆分不改变其存在性（可作为内部 helper 保留同名入口或改名，均不影响对外契约）。

## 2. 消息流与事件序列（不可变）

产出的 `yield` 序列（类型 + 顺序）必须与重构前一致，包括但不限于：

1. `stream_request_start` 事件（每轮迭代开始）
2. assistant 消息（含 backfill 后的 tool_use inputs）
3. `tombstone` 消息（流式 fallback 时的孤儿消息清理）
4. fallback 系统消息（模型 fallback 触发，`warning` 级别）
5. 压缩边界消息（boundary message，来自 snip / microcompact / autocompact / collapse）
6. `tool_result` / `attachment` 消息（工具执行、附件注入、prefetch 注入）
7. 中断消息（`createUserInterruptionMessage`）
8. 工具使用摘要（`ToolUseSummaryMessage`）

## 3. 压缩 / 恢复路径（不可变）

以下路径的触发条件、参数、产出必须逐一等价：

- auto-compact、microcompact、snip、context-collapse、predictive autocompact
- prompt-too-long 恢复（collapse drain → reactive compact）
- media-size 恢复（reactive compact strip-retry）
- max_output_tokens 恢复（escalate 到 64k → 多轮 recovery）
- token budget 续接（continuation）

## 4. Fallback 行为（不可变）

- 模型 fallback（`FallbackTriggeredError`）：切换 `fallbackModel` 重试、清空 assistant 消息、重建 executor、产出 fallback 系统消息、记录 `tengu_model_fallback_triggered` 事件。
- 流式 fallback（`streamingFallbackOccured`）：为孤儿消息 yield tombstone、清空累积、重建 executor。

## 5. 中断与终止原因（不可变）

`Terminal` 的 10 个 `reason` 值与触发条件逐一对应不变：

- `aborted_streaming`（流式中止）、`aborted_tools`（工具执行中止）
- `completed`、`max_turns`、`blocking_limit`、`prompt_too_long`
- `model_error`、`image_error`、`stop_hook_prevented`、`hook_stopped`

## 6. 副作用（不可变）

- Langfuse trace 的创建/结束/flush、闭包链断开、JSC Performance 缓冲清理（在 `query()` 的 `finally` 中，不在 `queryLoop` 内，本次不动）。
- `learningLog` / `logEvent` / `queryCheckpoint` 的调用点与参数键名不变（日志键名是外部可观察的观测契约，遵循 constitution 原则 VI 第 3 条不译）。

## 7. 验证口径

重构是否「零回归」以上述 1-6 为判定标准，通过 `quickstart.md` 中的验证场景落地。
