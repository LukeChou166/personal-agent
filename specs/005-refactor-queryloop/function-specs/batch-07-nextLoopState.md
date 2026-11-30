# 函数说明：batch-07 提取 nextLoopState

**Feature**: 005-refactor-queryloop
**批次**: batch-07（对应任务 T009，US2）

## nextLoopState

### 签名与职责

`function nextLoopState(input): State` —— 统一构造下一轮循环的 `State` 快照。各 continue 路径只传「必填字段（messages、toolUseContext、turnCount、transition）+ 差异字段」，恢复计数类字段提供默认值（`maxOutputTokensRecoveryCount`→0、`hasAttemptedReactiveCompact`→false、其余→undefined）。新增 State 字段时只需改这一处。

### 输入示例

```ts
nextLoopState({
  messages: [...messagesForQuery, ...assistantMessages, recoveryMessage],
  toolUseContext,
  autoCompactTracking: tracking,
  maxOutputTokensRecoveryCount: maxOutputTokensRecoveryCount + 1,
  hasAttemptedReactiveCompact,
  turnCount,
  transition: { reason: 'max_output_tokens_recovery', attempt: 2 },
})
```

### 输出示例

```ts
{
  messages: [...],
  toolUseContext,
  autoCompactTracking: tracking,
  maxOutputTokensRecoveryCount: 1,
  hasAttemptedReactiveCompact: false,
  maxOutputTokensOverride: undefined,
  pendingToolUseSummary: undefined,
  stopHookActive: undefined,
  turnCount,
  transition: { reason: 'max_output_tokens_recovery', attempt: 2 },
}
```

### 为什么这样设计

- 原代码在 `handleCompletionAndRecovery` 与主循环末尾共有 7 处重复的 `State` 构造块（Shotgun Surgery 坏味道），新增 State 字段要同步改 7 处。
- 收敛为单一纯函数后，新增字段只需改「State 类型定义 + `nextLoopState` 函数体」两处。
- `maxOutputTokensRecoveryCount` / `hasAttemptedReactiveCompact` 等「恢复计数类」字段在多数路径下为 0 / false / undefined，作为默认值省略，只在差异路径（如 `max_output_tokens_recovery` 的 +1、`stop_hook_blocking` 的 stopHookActive: true）显式传。
- `transition` 作为必填字段，强制每条 continue 路径声明「为何继续」，防止漏写导致语义漂移。

### 输入 → 处理 → 输出

1. 读取必填字段 `messages`、`toolUseContext`、`turnCount`、`transition`。
2. 读取可选字段，缺省时回填默认值：`autoCompactTracking`/`maxOutputTokensOverride`/`pendingToolUseSummary`/`stopHookActive` 为 undefined，`maxOutputTokensRecoveryCount` 为 0，`hasAttemptedReactiveCompact` 为 false。
3. 组装并返回完整的 `State` 对象。无失败/边界路径（纯内存操作，字段一一映射）。

## 等价性验证

本批次同时验证 7 种 continue 路径的 `State` 字段等价性（原 7 处构造块 → `nextLoopState` 调用）：

| 路径 | 差异字段 | 默认字段 |
|------|---------|---------|
| `collapse_drain_retry` | autoCompactTracking、maxOutputTokensRecoveryCount、hasAttemptedReactiveCompact | override/pendingSummary/stopHook→默认 |
| `reactive_compact_retry` | maxOutputTokensRecoveryCount、hasAttemptedReactiveCompact: true | autoCompactTracking→undefined 等默认 |
| `max_output_tokens_escalate` | autoCompactTracking、maxOutputTokensRecoveryCount、hasAttemptedReactiveCompact、maxOutputTokensOverride | 其余默认 |
| `max_output_tokens_recovery` | autoCompactTracking、maxOutputTokensRecoveryCount+1、hasAttemptedReactiveCompact | 其余默认 |
| `stop_hook_blocking` | autoCompactTracking、hasAttemptedReactiveCompact、stopHookActive: true | maxOutputTokensRecoveryCount→0 默认 |
| `token_budget_continuation` | autoCompactTracking | 计数类字段→0/false 默认 |
| `next_turn` | autoCompactTracking、pendingToolUseSummary、stopHookActive | maxOutputTokensRecoveryCount→0、hasAttemptedReactiveCompact→false 默认 |

各路径语义与重构前逐一对应，无字段漏赋值（typecheck 通过 + `queryAutonomyProviderBoundary.test.ts` 通过）。
