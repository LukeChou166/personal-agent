# 函数说明：batch-01 提取 createInitialState

**Feature**: 005-refactor-queryloop
**批次**: batch-01（对应任务 T003，US1）

## createInitialState

### 签名与职责

`function createInitialState(params: QueryParams): State` —— 仅负责把 `QueryParams` 的输入字段映射为 `queryLoop` 所需的初始 `State` 快照，无任何副作用、不 `yield`。

### 输入示例

```ts
params = {
  messages: [userMessage, assistantMessage],
  toolUseContext: { /* ToolUseContext 实例 */ },
  maxOutputTokensOverride: undefined,
  // ... 其余 QueryParams 字段
}
```

### 输出示例

```ts
{
  messages: [userMessage, assistantMessage],
  toolUseContext: { /* 原样透传 */ },
  maxOutputTokensOverride: undefined,
  autoCompactTracking: undefined,
  stopHookActive: undefined,
  maxOutputTokensRecoveryCount: 0,
  hasAttemptedReactiveCompact: false,
  turnCount: 1,
  pendingToolUseSummary: undefined,
  transition: undefined,
}
```

### 为什么这样设计

- 原代码是 `queryLoop` 内联的一个 12 行对象字面量，属于「构造初始状态」的独立职责。提取成纯函数后，`queryLoop` 入口的 `let state: State = {...}` 变为 `let state: State = createInitialState(params)`，主循环体少 11 行。
- 选择纯函数而非 generator：初始构造不产生任何 `yield`，纯函数签名更简洁、更易测试。
- 拒绝「直接内联保留」：内联会让 `queryLoop` 入口混入状态字段细节，后续若 State 字段变化，需要在两处（类型定义 + 初始化）同步，提取后集中到单一函数。

### 输入 → 处理 → 输出

1. 从 `params` 读取 `messages`、`toolUseContext`、`maxOutputTokensOverride` 三个输入字段。
2. 其余字段写入固定初值：`autoCompactTracking`/`stopHookActive`/`pendingToolUseSummary`/`transition` 置 `undefined`，`maxOutputTokensRecoveryCount` 置 0，`hasAttemptedReactiveCompact` 置 `false`，`turnCount` 置 1。
3. 直接返回构造好的 `State` 对象。无失败/边界路径（纯内存操作）。
