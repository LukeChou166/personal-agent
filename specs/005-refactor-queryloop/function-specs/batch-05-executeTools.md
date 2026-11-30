# 函数说明：batch-05 提取 executeTools

**Feature**: 005-refactor-queryloop
**批次**: batch-05（对应任务 T007，US1）

## executeTools

### 签名与职责

`async function* executeTools(input): AsyncGenerator<Message, ExecuteToolsResult>` —— 仅负责「工具执行 + 工具使用摘要生成」：消费 `toolUpdates`（流式 executor 的剩余结果，或 `runTools`），判定是否阻止继续，并异步发起工具使用摘要生成。产出的工具结果消息通过 `yield` 透传，控制流结果通过 `return` 返回。

### 输入示例

```ts
input = {
  toolUseBlocks: [{ id: 'toolu_1', name: 'Read', input: { file_path: 'a.ts' } }],
  assistantMessages: [assistantMessage],
  canUseTool: async () => ({ behavior: 'allow' }),
  toolUseContext: { /* ToolUseContext */ },
  streamingToolExecutor: null,        // 或 StreamingToolExecutor 实例
  queryChainIdForAnalytics: 'uuid-1' as never,
  queryTracking: { chainId: 'uuid-1', depth: 0 },
  config: { gates: { emitToolUseSummaries: true } },
  toolResults: [],                    // 引用，函数内 push
}
```

### 输出示例

```ts
// yield 侧：工具结果消息（update.message）
// return 侧：
{
  updatedToolUseContext: { /* ...原 context + queryTracking */ },
  nextPendingToolUseSummary: Promise<ToolUseSummaryMessage | null> | undefined,
  shouldPreventContinuation: false,
}
```

### 为什么这样设计

- 原代码是 `queryLoop` 内约 140 行的「工具执行 + 摘要生成」块，职责边界清晰，适合整段提取。
- `toolResults` 作为数组引用传入，函数内直接 push，无需返回。
- `updatedToolUseContext` 在 `update.newContext` 时被重新赋值，作为返回值带回主循环。
- `shouldPreventContinuation` 是标量 bool，作为返回值带回（主循环据此决定 `hook_stopped`）。
- `nextPendingToolUseSummary` 是异步 Promise，作为返回值带回（下一轮迭代消费）。

### 输入 → 处理 → 输出

1. 解构入参，初始化 `shouldPreventContinuation = false`、`updatedToolUseContext = toolUseContext`。
2. 记录 `query_tool_execution_start` 与 executor 使用日志。
3. 选择 `toolUpdates` 来源：流式 executor 的 `getRemainingResults()` 或 `runTools(...)`。
4. `for await` 消费工具更新：yield 结果消息；命中 `hook_stopped_continuation` 则置 `shouldPreventContinuation = true`；push 到 `toolResults`；`newContext` 时更新 `updatedToolUseContext`。
5. 记录 `query_tool_execution_end`。
6. 若开启 `emitToolUseSummaries` 且有工具调用且未中止且非子 agent：提取最后 assistant 文本、收集工具信息、异步发起 `generateToolUseSummary`。
7. 返回 `ExecuteToolsResult`。失败/边界路径：中止时不发起摘要（条件判断短路）。
