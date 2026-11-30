# 函数说明：batch-04 提取 handleCompletionAndRecovery

**Feature**: 005-refactor-queryloop
**批次**: batch-04（对应任务 T006，US1）

## handleCompletionAndRecovery

### 签名与职责

`async function* handleCompletionAndRecovery(input): AsyncGenerator<..., CompletionResult>` —— 仅负责 `queryLoop` 的「完成与恢复」分支（原 `if (!needsFollowUp)` 块）：处理 prompt-too-long / media-size / max_output_tokens 的恢复、stop hooks、token budget。产出边界消息与错误消息，通过 `return` 返回 `CompletionResult`（终止或新 State）。

### 输入示例

```ts
input = {
  messagesForQuery: [...],
  assistantMessages: [assistantMessage],
  toolUseContext: { /* ToolUseContext */ },
  tracking: undefined,
  taskBudgetRemaining: undefined,
  maxOutputTokensRecoveryCount: 0,
  hasAttemptedReactiveCompact: false,
  maxOutputTokensOverride: undefined,
  stopHookActive: undefined,
  turnCount: 1,
  previousTransitionReason: undefined,   // state.transition?.reason
  systemPrompt: ['...'],
  userContext: {},
  systemContext: {},
  querySource: 'repl_main_thread',
  queryChainIdForAnalytics: 'uuid-1' as never,
  queryTracking: { chainId: 'uuid-1', depth: 0 },
  budgetTracker: null,                   // feature('TOKEN_BUDGET') 时非空
  taskBudget: undefined,
  mediaRecoveryEnabled: false,
}
```

### 输出示例

```ts
// yield 侧：postCompactMessages、被隐藏的错误消息
// return 侧（终止）：
{ kind: 'terminal', terminal: { reason: 'completed' } }
{ kind: 'terminal', terminal: { reason: 'prompt_too_long' } }
{ kind: 'terminal', terminal: { reason: 'image_error' } }
{ kind: 'terminal', terminal: { reason: 'model_error', error } }
{ kind: 'terminal', terminal: { reason: 'stop_hook_prevented' } }
// return 侧（continue）：
{
  kind: 'continue',
  nextState: { messages: [...], toolUseContext, /* ... */ transition: { reason: 'reactive_compact_retry' } },
  taskBudgetRemaining: 0,
}
```

### 为什么这样设计

- 原代码是 `queryLoop` 内约 330 行的「恢复/终止」块，内有 6 处 `state = next; continue` 与多处 `return { reason: ... }`，是循环控制流的集中地，适合整段提取。
- 返回值用 `CompletionResult` 联合类型区分「终止」与「继续」：原代码的 `return { reason: ... }` 改为 `{ kind: 'terminal', terminal: ... }`，原代码的 `state = next; continue` 改为 `{ kind: 'continue', nextState, taskBudgetRemaining }`，由主循环判定。
- `taskBudgetRemaining` 作为 in/out：reactive compact 分支会更新它，因此 continue 分支需连同新值一起返回。
- `previousTransitionReason` 用 `state.transition?.reason` 传入，替代函数内直接读取外部 `state`，保持函数纯输入输出。
- 6 处 `State` 构造仍有重复，将在 T009（`nextLoopState`）统一，本批次先保持语义等价。

### 输入 → 处理 → 输出

1. 解构入参，复制 `taskBudgetRemaining` 为局部可变变量，取 `lastMessage`。
2. 判断 `isWithheld413` / `isWithheldMedia`。
3. `isWithheld413` 时先尝试 collapse drain（需 `CONTEXT_COLLAPSE` 且上次非 collapse_drain_retry），成功则返回 continue。
4. `isWithheld413 || isWithheldMedia` 且有 reactiveCompact：尝试 reactive compact，成功则 yield postCompactMessages、更新 taskBudgetRemaining、返回 continue；失败则暴露错误返回终止。
5. `max_output_tokens` 恢复：先 64k escalate，再注入恢复消息（< 次数上限），否则暴露错误。
6. 最后消息为 API 错误时跳过 stop hooks 返回终止。
7. `handleStopHooks` 后按 `preventContinuation` / `blockingErrors` 分支处理。
8. `TOKEN_BUDGET` 开启时检查预算，决定继续或完成。
9. 无异常时返回 `{ reason: 'completed' }` 终止。失败/边界路径由上述各分支覆盖。
