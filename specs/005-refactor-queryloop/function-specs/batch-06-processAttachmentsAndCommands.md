# 函数说明：batch-06 提取 processAttachmentsAndCommands

**Feature**: 005-refactor-queryloop
**批次**: batch-06（对应任务 T008，US1）

## processAttachmentsAndCommands

### 签名与职责

`async function* processAttachmentsAndCommands(input): AsyncGenerator<Message, { updatedToolUseContext }>` —— 仅负责「附件注入 + 队列命令处理 + 工具刷新」：获取附件消息、消费 memory/skill/tool 三个 prefetch、处理队列命令 claim/remove、刷新工具。产出的 attachment 消息通过 `yield` 透传，刷新后的 `updatedToolUseContext` 通过 `return` 返回。

### 输入示例

```ts
input = {
  toolUseBlocks: [{ id: 'toolu_1', name: 'Sleep', input: {} }],
  querySource: 'repl_main_thread',
  toolUseContext: { /* ToolUseContext，含 readFileState */ },
  updatedToolUseContext: { /* ...executeTools 之后的 context */ },
  messagesForQuery: [...],
  assistantMessages: [assistantMessage],
  toolResults: [],                    // 引用，函数内 push
  consumedAutonomyCommands: [],       // 引用，函数内 push
  consumedCommandUuids: [],           // 引用，函数内 push
  pendingMemoryPrefetch: undefined,   // 引用，函数内改 consumedOnIteration
  pendingSkillPrefetch: undefined,
  pendingToolPrefetch: undefined,
  queryChainIdForAnalytics: 'uuid-1' as never,
  queryTracking: { chainId: 'uuid-1', depth: 0 },
  turnCount: 1,
}
```

### 输出示例

```ts
// yield 侧：attachment、memory/skill/tool discovery 附件
// return 侧：
{ updatedToolUseContext: { /* ...可能刷新了 tools */ } }
```

### 为什么这样设计

- 原代码是 `queryLoop` 内约 180 行的「附件 + 队列」块，职责边界清晰，适合整段提取。
- 三个累积数组（`toolResults`、`consumedAutonomyCommands`、`consumedCommandUuids`）作为数组引用传入，函数内直接 push，无需返回。
- `pendingMemoryPrefetch` 作为对象引用传入，函数内修改 `consumedOnIteration`，无需返回。
- `updatedToolUseContext` 在 `refreshTools` 时被重新赋值，作为返回值带回主循环。
- 队列命令的 claim/remove 逻辑与附件获取强耦合，放在同一函数内保持内聚。

### 输入 → 处理 → 输出

1. 解构入参，复制 `updatedToolUseContext` 为局部可变变量。
2. 根据 `toolUseBlocks` 是否含 Sleep 与线程归属，取排队命令快照并过滤（斜杠命令排除、主/子 agent 按 agentId 分流）。
3. `claimConsumableQueuedAutonomyCommands` 认领命令：stale 命令移除；claimed 命令 push 进 `consumedAutonomyCommands` / `consumedCommandUuids` 并通知 lifecycle。
4. `getAttachmentMessages` 获取附件，逐个 yield 并 push 进 `toolResults`。
5. 消费 memory prefetch（仅已 settle 且未消费时），过滤去重后生成附件。
6. 消费 skill/tool 两个 discovery prefetch，生成附件。
7. 移除真正作为附件消费的命令。
8. 记录文件变更附件埋点与 `tengu_query_after_attachments`。
9. 若开启 `refreshTools` 且返回新工具，更新 `updatedToolUseContext`。
10. 返回 `{ updatedToolUseContext }`。失败/边界路径：prefetch 未 settle 时跳过（零等待），由下一轮重试。
