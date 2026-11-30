# Quickstart: 验证 queryLoop 重构零回归

**Feature**: 005-refactor-queryloop

本指南提供重构完成后的可运行验证场景，用于证明 `queryLoop` 拆分未引入行为回归。判定标准见 [contracts/query-contract.md](./contracts/query-contract.md)。

## 前置条件

- 已安装依赖：`bun install`
- 当前分支已切到 `005-refactor-queryloop`（或实现分支）

## 1. 静态门禁（每次提交前必跑）

```bash
bun run typecheck        # tsc 零错误
bun run lint             # Biome 检查
bun test                 # 全量测试
```

**若触及 `feature()` 宏**，额外执行（`tsc` 无法捕获其位置限制）：

```bash
bun build --target=bun --production src/main.tsx
```

**预期结果**：全部零错误、零失败。

## 2. 状态转移等价性回归（针对 FR-004 / SC-002）

`queryAutonomyProviderBoundary.test.ts` 使用 `deps` 注入 fake `callModel`，验证 autonomy 边界。重构后需确认：

- 7 种 continue 路径（`collapse_drain_retry` / `reactive_compact_retry` / `max_output_tokens_escalate` / `max_output_tokens_recovery` / `stop_hook_blocking` / `token_budget_continuation` / `next_turn`）各自的 `State` 字段值与原实现逐一等价。
- 新增 `State` 字段时，仅需改「类型定义 + `nextLoopState` 单一转移点」。

```bash
bun test src/__tests__/queryAutonomyProviderBoundary.test.ts
```

**预期结果**：测试通过，无字段漏赋值。

## 3. 真实对话端到端（针对 FR-001 / SC-004）

用 pipe 模式跑一轮含多轮工具调用的对话，人工核对消息流：

```bash
echo "读取 package.json 并总结其 scripts 字段" | bun run src/entrypoints/cli.tsx -p
```

**预期结果**：模型会先调用 Read 工具、再基于结果回答，工具结果与最终文本与重构前一致。

## 4. 关键路径人工验证清单

| 场景 | 操作 | 预期 |
|------|------|------|
| 压缩触发 | 长对话直到触发 auto-compact | 出现压缩边界行为，上下文正确精简 |
| 中断 | 对话中 Ctrl+C | 出现中断消息，`aborted_streaming` 终止 |
| fallback | 触发模型 fallback | 出现 fallback 系统消息、孤儿消息 tombstone |
| 空对话完成 | `echo "hi" | bun run src/entrypoints/cli.tsx -p` | 正常 `completed` |

## 5. 函数体与复杂度核对（针对 SC-001 / SC-006）

重构后人工核对 `src/query.ts`：

- `queryLoop` 主循环体约 100 行，7 个拆分函数每个 ≤200 行。
- 无新增 `as any`；`feature()` 调用仍在 if/三元条件内。

## 完成定义

上述 1-5 全部通过，即视为零回归，可进入 `/speckit.tasks` 拆分实施批次。
