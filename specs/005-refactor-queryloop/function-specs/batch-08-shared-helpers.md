# 函数说明：batch-08 提取共享 helper（abort 清理 + executor 重建）

**Feature**: 005-refactor-queryloop
**批次**: batch-08（对应任务 T010、T011，US3）

## cleanupComputerUseOnAbort

### 签名与职责

`async function cleanupComputerUseOnAbort(toolUseContext: ToolUseContext): Promise<void>` —— 仅负责 chicago MCP 的中断清理：在 `CHICAGO_MCP` 开启且非子 agent 时，动态导入 `cleanupComputerUseAfterTurn` 并执行，失败静默。

### 输入示例

```ts
toolUseContext = { agentId: undefined, /* 主线程 context */ }
```

### 输出示例

```ts
// 无返回值；副作用：调用 cleanupComputerUseAfterTurn(toolUseContext)
// 子 agent（agentId 非空）或 feature 关闭时直接返回，无副作用
```

### 为什么这样设计

- 原代码在「流式中止」（`aborted_streaming`）与「工具调用中止」（`aborted_tools`）两处有完全相同的 `CHICAGO_MCP` 清理块（约 12 行），属于 Duplicated Code 坏味道。
- 提取为共享 helper 后，两处调用点各只剩一行 `await cleanupComputerUseOnAbort(toolUseContext)`。
- 失败静默保持原语义（内部 try/catch，不抛出）。

### 输入 → 处理 → 输出

1. 判断 `feature('CHICAGO_MCP')` 且 `!toolUseContext.agentId`；不满足则直接返回。
2. 动态 import `./utils/computerUse/cleanup.js` 的 `cleanupComputerUseAfterTurn`。
3. `await cleanupComputerUseAfterTurn(toolUseContext)`。
4. 任何异常被 catch 静默吞掉（非关键路径）。

## recreateStreamingExecutor

### 签名与职责

`function recreateStreamingExecutor(toolUseContext: ToolUseContext, canUseTool: CanUseToolFn): StreamingToolExecutor` —— 仅负责创建全新的 `StreamingToolExecutor`（配合调用方先 `discard()` 旧实例）。

### 输入示例

```ts
toolUseContext = { options: { tools: [...] }, /* ... */ }
canUseTool = async (tool, input) => ({ behavior: 'allow' })
```

### 输出示例

```ts
new StreamingToolExecutor(toolUseContext.options.tools, canUseTool, toolUseContext)
```

### 为什么这样设计

- 原代码在「流式 fallback」与「模型 fallback」两处有相同的 `new StreamingToolExecutor(toolUseContext.options.tools, canUseTool, toolUseContext)` 构造（3 行），属于 Duplicated Code 坏味道。
- 提取为纯函数后，两处调用点各变为一行 `recreateStreamingExecutor(toolUseContext, canUseTool)`，且 `discard()` 逻辑保留在调用方（语义明确：先丢弃旧、再建新）。
- 纯函数无副作用、易测试。

### 输入 → 处理 → 输出

1. 读取 `toolUseContext.options.tools` 作为工具列表。
2. 用 `canUseTool` 与 `toolUseContext` 构造并返回新的 `StreamingToolExecutor`。无失败/边界路径。
