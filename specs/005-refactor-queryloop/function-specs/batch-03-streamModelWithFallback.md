# 函数说明：batch-03 提取 streamModelWithFallback

**Feature**: 005-refactor-queryloop
**批次**: batch-03（对应任务 T005，US1）

## streamModelWithFallback

### 签名与职责

`async function* streamModelWithFallback(input): AsyncGenerator<StreamEvent | Message | TombstoneMessage, StreamModelResult>` —— 仅负责「模型流式调用 + fallback 重试 + 错误处理」：调用 `deps.callModel` 流式消费模型响应，做 tool_use inputs 回填、可恢复错误隐藏、孤儿消息 tombstone、两种 fallback 重试，并在 catch 中处理图片错误与模型错误。产出消息通过 `yield` 透传，控制流结果通过 `return` 返回。

### 输入示例

```ts
input = {
  messagesForQuery: [...],            // 已压缩/剥离的消息
  toolUseContext: { /* ToolUseContext */ },
  fullSystemPrompt: ['...'],
  currentModel: 'claude-sonnet-4-5',
  querySource: 'repl_main_thread',
  queryTracking: { chainId: 'uuid-1', depth: 0 },
  queryChainIdForAnalytics: 'uuid-1' as never,
  deps: productionDeps(),
  config: { gates: { fastModeEnabled: true, /* ... */ } },
  appState: { fastMode: false, mcp: { tools: [], clients: [] }, /* ... */ },
  canUseTool: async () => ({ behavior: 'allow' }),
  fallbackModel: 'claude-opus-4-5',
  maxOutputTokensOverride: undefined,
  skipCacheWrite: false,
  dumpPromptsFetch: undefined,
  streamingToolExecutor: null,
  assistantMessages: [],               // 引用，函数内 push
  toolResults: [],                     // 引用，函数内 push
  toolUseBlocks: [],                   // 引用，函数内 push
  mediaRecoveryEnabled: false,
  taskBudget: undefined,
  taskBudgetRemaining: undefined,
  userContext: {},
}
```

### 输出示例

```ts
// yield 侧：assistant 消息、tombstone、fallback 系统消息、API 错误消息
// return 侧（正常完成）：
{
  kind: 'completed',
  messagesForQuery: [...],            // fallback 时可能被 stripSignatureBlocks
  streamingToolExecutor: null,        // fallback 时可能被重建
  currentModel: 'claude-opus-4-5',    // fallback 时被切换
  needsFollowUp: false,
}
// return 侧（终止）：
{ kind: 'terminal', terminal: { reason: 'image_error' } }
{ kind: 'terminal', terminal: { reason: 'model_error', error } }
```

### 为什么这样设计

- 原代码是 `queryLoop` 内约 400 行的「模型调用 + 重试」块，职责边界清晰（调用模型 → 处理流 → 处理 fallback/错误），适合整段提取。
- 返回值用 `StreamModelResult` 联合类型区分「正常完成」与「终止」：原代码在 catch 里 `return { reason: 'image_error' }` / `return { reason: 'model_error' }` 会直接终止 queryLoop，提取后改为返回 `kind: 'terminal'`，由主循环判定并 return。
- `assistantMessages` / `toolResults` / `toolUseBlocks` 是数组引用，函数内直接 push（含 fallback 时 `length = 0` 清空），无需作为返回值，减少返回值复杂度。
- `toolUseContext` 作为引用传入，fallback 时原地改 `options.mainLoopModel`，主循环无需重新接收。
- `needsFollowUp` 是标量 bool，在函数内从 `false` 起被修改，作为返回值带回。

### 输入 → 处理 → 输出

1. 解构入参，把 `messagesForQuery` / `currentModel` / `streamingToolExecutor` 复制为局部可变变量，`needsFollowUp` 置 `false`。
2. `while (attemptWithFallback)` 内调用 `deps.callModel` 流式消费：
   - `streamingFallbackOccured` 时：为孤儿消息 yield tombstone、清空三个累积数组、重建 executor。
   - 对 assistant 消息做 tool_use inputs 回填（仅「新增」字段时克隆）。
   - 判断可恢复错误（collapse / reactive / media / max-output-tokens），命中则 withhold。
   - 收集 assistant 消息、tool_use 块、流式完成的工具结果。
3. 内层 catch：若 `FallbackTriggeredError` 且有 fallbackModel，切换模型、清空累积、重建 executor、剥离 thinking 签名、记录事件、yield fallback 系统消息，`continue` 重试。
4. 外层 catch：图片错误 → `{ kind: 'terminal', terminal: { reason: 'image_error' } }`；其余 → 记录错误、yield 错误消息、`{ kind: 'terminal', terminal: { reason: 'model_error', error } }`。
5. 正常结束返回 `{ kind: 'completed', ... }`。失败/边界路径由外层 catch 覆盖。
