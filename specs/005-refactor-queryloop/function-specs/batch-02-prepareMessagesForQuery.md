# 函数说明：batch-02 提取 prepareMessagesForQuery

**Feature**: 005-refactor-queryloop
**批次**: batch-02（对应任务 T004，US1）

## prepareMessagesForQuery

### 签名与职责

`async function* prepareMessagesForQuery(input): AsyncGenerator<Message, PrepareMessagesResult>` —— 仅负责「消息压缩管线」：把原始 `messages` 变换为可供 API 调用的 `messagesForQuery`，依次执行 toolUseResult 释放、工具结果预算（applyToolResultBudget）、snip、microcompact、context-collapse、autocompact，并构造 `fullSystemPrompt`。产出的 boundary 消息通过 `yield` 透传，控制流数据通过 `return` 返回。

### 输入示例

```ts
input = {
  messages: [userMessage, assistantMessage],
  toolUseContext: { /* ToolUseContext 实例，已含 queryTracking */ },
  querySource: 'repl_main_thread',
  systemPrompt: ['...', '...'],
  systemContext: { cwd: '/proj', git: '...' },
  userContext: {},
  queryTracking: { chainId: 'uuid-1', depth: 0 },
  deps: productionDeps(),           // callModel / microcompact / autocompact / uuid
  taskBudget: undefined,
  taskBudgetRemaining: undefined,
  autoCompactTracking: undefined,
}
```

### 输出示例

```ts
// yield 侧：snip boundary message、postCompactMessages（仅当触发时）
// return 侧：
{
  messagesForQuery: [...],            // 压缩/剥离后的消息数组
  tracking: { compacted: true, turnId: 'uuid', turnCounter: 0, consecutiveFailures: 0 },
  snipTokensFreed: 0,                 // 供后续 blocking-limit / predictive 检查使用
  fullSystemPrompt: ['...', '...'],   // SystemPrompt（branded readonly string[]）
  taskBudgetRemaining: undefined,     // 跨迭代结转（compact 时更新）
  toolUseContext: { /* ...原对象 + messages 字段更新 */ },
  compactionResult: undefined,        // CompactionResult | undefined，供后续判断
}
```

### 为什么这样设计

- 原代码是 `queryLoop` 内连续约 270 行的管线逻辑，职责边界清晰（输入 messages → 输出 messagesForQuery + 压缩副作用），适合整段提取。
- 选择 `async function*` 而非纯函数：管线内部需要 `yield` snip boundary 和 postCompactMessages，必须保持生成器语义以维持 yield 顺序。
- 返回值用 `PrepareMessagesResult` 对象打包（而非 6 个裸参数）：管线既产出消息（yield）又产出控制流数据（return），二者严格分离，符合 data-model.md 的设计原则。
- `taskBudgetRemaining` 与 `toolUseContext` 是「in/out」：入参传入旧值，函数内更新，返回值带回新值。因为它们在循环中跨迭代存在，不能做成函数内局部变量。
- 额外把 `compactionResult` 纳入返回值：主循环后续的 blocking-limit 检查与 predictive autocompact 需要 `!compactionResult` 判断，因此必须透传出来。

### 输入 → 处理 → 输出

1. 解构入参，复制 `toolUseContext` / `taskBudgetRemaining` 到局部可变变量。
2. `getMessagesAfterCompactBoundary(messages)` 截取压缩边界后的消息。
3. 对每条 user 消息浅拷贝并删除 `toolUseResult` 载荷（避免与 UI 状态 `mutableMessages` 共享引用导致渲染竞态）。
4. `applyToolResultBudget` 按工具结果大小执行逐消息预算（contentReplacementState 为 undefined 时空操作）。
5. 若 `HISTORY_SNIP` 开启，执行 snip，yield boundary message，记录 `snipTokensFreed`。
6. `deps.microcompact` 执行 microcompact，释放被清空工具结果的原始字符串；`pendingCacheEdits` 计算后在本阶段不用（原样保留供后续延迟处理）。
7. 若 `CONTEXT_COLLAPSE` 开启，执行 context-collapse。
8. 构造 `fullSystemPrompt = asSystemPrompt(appendSystemContext(...))`。
9. `deps.autocompact` 执行 autocompact：有结果则记录日志、更新 `taskBudgetRemaining`、重置 `tracking`、yield postCompactMessages；失败则传播 `consecutiveFailures`。
10. 更新 `toolUseContext.messages = messagesForQuery`。
11. 返回 `PrepareMessagesResult`。失败/边界路径：compact 失败时 `compactionResult` 为 undefined、`tracking` 携带失败计数；snip/collapse 未开启时对应步骤为空操作。
