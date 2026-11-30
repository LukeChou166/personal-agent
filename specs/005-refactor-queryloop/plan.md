# Implementation Plan: 重构 queryLoop 函数

**Branch**: `005-refactor-queryloop` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-refactor-queryloop/spec.md`

**Note**: This template is filled in by the `/speckit.plan` command; its definition describes the execution workflow.

## Summary

将 `src/query.ts` 中约 1900 行的 `queryLoop` 巨型函数（God Function）按数据流阶段拆分为 7 个职责单一的单元：`createInitialState`、`prepareMessagesForQuery`、`streamModelWithFallback`、`handleCompletionAndRecovery`、`executeTools`、`processAttachmentsAndCommands`、`nextLoopState`，并收敛 7 处重复的 `State` 重建与两处 fallback executor 重建。核心约束是**零行为回归**——对外可观察的消息流、事件序列、压缩/恢复、fallback、中断行为完全不变。技术路线见 `research.md`。

## Technical Context

**Language/Version**: TypeScript（Bun 运行时，ESM + TSX `react-jsx`）

**Primary Dependencies**: `bun:test`（内置断言 + mock）、`@anthropic-ai/sdk`（流式类型）、Biome（lint/format）、`bun:bundle` 的 `feature()` 宏

**Storage**: N/A（纯逻辑重构，不涉及持久化）

**Testing**: `bun test`、`bunx tsc --noEmit`、`bun build --target=bun --production src/main.tsx`

**Target Platform**: Node.js / Bun CLI

**Project Type**: CLI 工具（Claude Code fork）

**Performance Goals**: 重构前后行为一致，无性能/内存回归（尤其 Langfuse trace 与 `toolUseResult` 释放的 GC 语义保持）

**Constraints**: 零行为回归；`feature()` 宏只能出现在 if/三元条件（`bun build` 位置限制）；生产代码禁止 `as any`；注释统一中文

**Scale/Scope**: 单一函数 `queryLoop`（`query.ts:447-2348`）约 1900 行；拆分为 7 个单元 + 2 个共享 helper

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| 原则 | 检查项 | 状态 |
|------|--------|------|
| I. 规格先行 | `spec.md` 已存在并含验收标准 | ✅ 通过 |
| II. 小步可验证 | 按 7 个函数拆分，每批 ≤500 行、独立可验证 | ✅ 通过（见 tasks 拆分） |
| III. 自动 CR | `after_implement` 钩子已注册，实现后执行 | ✅ 合规 |
| IV. 质量门禁 | typecheck / test / build 三项，触及 `feature()` 额外 build 验证 | ✅ 通过（约束已写入 FR-007） |
| V. 本地优先 | 本次无持久化改动 | ✅ 不适用 |
| VI. 中文注释 | 重构触及文件注释统一中文（本文件已完成双语→中文） | ✅ 通过 |
| VII. 函数说明 | 每批随 `function-specs/batch-*.md` | ✅ 通过 |

**结论**：无 constitution 违反项，无需 Complexity Tracking 说明。

## Project Structure

### Documentation (this feature)

```text
specs/005-refactor-queryloop/
├── plan.md              # 本文件（/speckit.plan 输出）
├── spec.md              # 特性规格（/speckit.specify 输出，含拆分方案）
├── research.md          # Phase 0 输出（拆分策略与决策）
├── data-model.md        # Phase 1 输出（State/Continue/Terminal 等实体）
├── quickstart.md        # Phase 1 输出（验证指南）
├── contracts/           # Phase 1 输出（query() 行为契约）
│   └── query-contract.md
└── tasks.md             # Phase 2 输出（/speckit.tasks 创建，本次不生成）
```

### Source Code (repository root)

```text
src/
├── query.ts                    # 重构目标：queryLoop 及其拆分出的 helper
└── query/
    ├── config.ts               # QueryConfig（本次不动）
    ├── deps.ts                 # QueryDeps（本次不动，测试注入点）
    ├── stopHooks.ts            # handleStopHooks（本次不动）
    ├── tokenBudget.ts          # 预算追踪（本次不动）
    └── transitions.ts          # Continue/Terminal 类型（本次不动）
```

**Structure Decision**: 拆分出的 7 个 helper 全部留在 `src/query.ts` 内部（作为模块私有函数，不新增文件、不改 `query/` 子模块），以最小化 diff 与模块图影响。仅当某个 helper 体积过大或需要独立测试时，才在后续批次考虑下沉到 `src/query/` 新文件——但这属于可选的后续演进，不在本 feature 强制范围内。

## Complexity Tracking

> 无 constitution 违反项，本节留空。
