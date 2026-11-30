# 重构基线记录

**Feature**: 005-refactor-queryloop
**记录时间**: 2026-11-30
**目的**: 作为「零回归」的对照基准（T001）。

## 基线结果

| 命令 | 结果 | 说明 |
|------|------|------|
| `bun run typecheck` | ✅ 通过（退出码 0） | `tsc --noEmit` 零错误 |
| `bun test src/__tests__/queryAutonomyProviderBoundary.test.ts` | ✅ 2 pass / 0 fail | query 相关边界测试 |
| `bun test`（全量） | ⚠️ 6078 pass / 10 skip / 4 fail | 见下方「预先存在的失败」 |

## 预先存在的失败（与本次重构无关）

以下 4 个失败在重构前已存在，非 `queryLoop` / `query.ts` 引起，重构后若仍为同样的 4 个失败即视为零回归：

1. `skill search prefetch > auto-loads high-confidence project skill content`
2. `skill search prefetch > records a pending skill gap on the first unmatched prompt (no draft file yet)`
3. `lossless settings resolution > environment overrides settings and reports its source`
4. `skillLearning smoke > ingests corrections, evolves a learned skill, and skill search finds it`

## T002 契约通读确认

已通读 `contracts/query-contract.md` 的 7 类不可变边界与 `data-model.md` 的 5 个阶段返回契约：

- [x] 函数签名不可变（`query()` / `QueryParams` / `Terminal`）
- [x] 消息流与事件序列不可变（8 类 yield）
- [x] 压缩 / 恢复路径不可变
- [x] fallback 行为不可变
- [x] 中断与终止原因（10 个 reason）不可变
- [x] 副作用不可变（Langfuse trace、日志键名）
- [x] 验证口径明确（quickstart.md 1-5）
