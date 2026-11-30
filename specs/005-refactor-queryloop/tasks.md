# Tasks: 重构 queryLoop 函数

**Input**: Design documents from `/specs/005-refactor-queryloop/`

**Prerequisites**: plan.md、spec.md、research.md、data-model.md、contracts/query-contract.md、quickstart.md

**Tests**: 本 feature 为行为保持型重构，spec 未要求新增独立单测；唯一新增测试聚焦「7 种 continue 路径的状态字段等价性」（T009 附带）。其余以既有测试全量回归为准。

**Organization**: 任务按 user story 分组。因所有批次都修改同一个 `src/query.ts`，故 US 内各批次**串行执行**，每批完成后由用户确认再进入下一批（constitution 原则 II）。

## 格式约定

- `[P]`：可与他人并行（本 feature 同文件重构，几乎无并行项，仅文档类任务可并行）
- `[Story]`：所属 user story（US1/US2/US3）
- 每批 = 一个 `git` 提交点 + 一个 `function-specs/batch-<序号>-<主题>.md`（constitution 原则 VII）
- 每批完成门禁：`bun run typecheck` 零错误 + `bun test` 通过 + 触及 `feature()` 时额外 `bun build --target=bun --production src/main.tsx`

---

## Phase 1: Setup（回归安全网）

**Purpose**: 建立「零回归」基线，确认当前实现全绿后再动手。

- [ ] T001 记录重构基线：依次跑 `bun run typecheck`、`bun test`、`bun run lint`，确认三项全绿；将结果快照写入 `specs/005-refactor-queryloop/baseline.md`（记录各命令退出码与测试数量），作为后续每批的对照基准
- [ ] T002 [P] 通读 `contracts/query-contract.md` 的 7 类不可变边界与 `data-model.md` 的 5 个阶段返回契约，在 `baseline.md` 中勾选确认已理解

---

## Phase 2: US1 — 拆分 queryLoop 巨型函数（P1）

**Purpose**: 把约 1900 行的 `queryLoop` 按数据流阶段切分。每批提取一个阶段函数，主循环用 `yield*` 委托，`yield` 顺序与内容原样保留。批次按「代码块在文件中的物理顺序」推进，每批 ≤500 行、独立可验证。

- [ ] T003 [US1] 提取 `createInitialState(params)` 纯函数（`src/query.ts` 原 `485-496` 的 `let state: State = {...}`）。主循环改为 `let state = createInitialState(params)`。验证：`bun run typecheck` + `bun test src/__tests__/queryAutonomyProviderBoundary.test.ts`
- [ ] T004 [US1] 提取 `prepareMessagesForQuery(...)` 阶段 generator（`src/query.ts` 原 `608-1052`：释放 `toolUseResult` 载荷 → `applyToolResultBudget` → snip → microcompact → context-collapse → autocompact 常规 + predictive → blocking limit）。用 `yield*` 委托，返回 `{ messagesForQuery, tracking, snipTokensFreed }`。验证：typecheck + 全量 `bun test`
- [ ] T005 [US1] 提取 `streamModelWithFallback(...)` 阶段 generator（`src/query.ts` 原 `1057-1451`：`while(attemptWithFallback)` + backfill + withhold + 两种 fallback + `catch` 错误处理）。返回 `{ assistantMessages, toolUseBlocks, needsFollowUp }`。验证：typecheck + 全量 `bun test`
- [ ] T006 [US1] 提取 `handleCompletionAndRecovery(...)` 阶段 generator（`src/query.ts` 原 `1554-1884`：prompt-too-long/media-size/max_output_tokens 恢复 + stop hooks + token budget）。返回 `{ terminal?, continueState? }`（二选一）。验证：typecheck + 全量 `bun test`
- [ ] T007 [US1] 提取 `executeTools(...)` 阶段 generator（`src/query.ts` 原 `1886-2026`：`toolUpdates` 循环 + `shouldPreventContinuation` + `generateToolUseSummary`）。返回 `{ updatedToolUseContext, nextPendingToolUseSummary, shouldPreventContinuation }`。验证：typecheck + 全量 `bun test`
- [ ] T008 [US1] 提取 `processAttachmentsAndCommands(...)` 阶段 generator（`src/query.ts` 原 `2086-2291`：`getAttachmentMessages` + memory/skill/tool prefetch 消费 + 队列命令 claim/remove + `refreshTools`）。返回 `{ toolResults, updatedToolUseContext }`。验证：typecheck + 全量 `bun test` + `bun run lint`

**US1 完成校验**：主循环体应已收敛到约 100 行；跑 quickstart.md 第 3 节（pipe 模式端到端）核对消息流。

---

## Phase 3: US2 — 统一状态转移（P2）

**Purpose**: 消除 7 处 `const next: State = {...}` 重复（Shotgun Surgery），收敛为 `nextLoopState(overrides)`。

- [ ] T009 [US2] 引入 `nextLoopState(overrides)` 纯函数并替换 7 处 State 重建（原 `1602` `collapse_drain_retry` / `1657` `reactive_compact_retry` / `1724` `max_output_tokens_escalate` / `1748` `max_output_tokens_recovery` / `1807` `stop_hook_blocking` / `1847` `token_budget_continuation` / `2335` `next_turn`）。`transition` 作为显式必填参数，各路径只传差异字段。附带补一个「7 种 continue 路径 State 字段等价性」断言测试（用 fake `callModel` 触发各路径）。验证：typecheck + 全量 `bun test`

**US2 完成校验**：新增一个假想 State 字段时，仅需改「类型定义 + `nextLoopState` 单一转移点」。

---

## Phase 4: US3 — 消除重复逻辑（P3）

**Purpose**: 收敛两处重复代码。

- [ ] T010 [US3] 提取 abort 清理 helper（`chicago MCP cleanup + interruption message`，原 `1521-1540` 与 `2036-2054` 两处重复），共用单一实现。验证：typecheck + 全量 `bun test`
- [ ] T011 [US3] 提取 fallback executor 重建 helper（`discard + new StreamingToolExecutor`，原 `1156-1162` 与 `1349-1355` 两处重复），共用单一实现。验证：typecheck + 全量 `bun test` + `bun run lint`

---

## Phase 5: 最终验证与文档收尾

- [ ] T012 全量门禁：`bun run typecheck` + `bun test` + `bun run lint`；触及 `feature()` 的批次补 `bun build --target=bun --production src/main.tsx`
- [ ] T013 按 quickstart.md 第 3-4 节跑端到端 + 关键路径人工清单（压缩/中断/fallback/空对话），核对 `contracts/query-contract.md` 七类边界零回归
- [ ] T014 核对 quickstart.md 第 5 节：`queryLoop` 主循环约 100 行、7 个拆分函数每个 ≤200 行、无新增 `as any`、`feature()` 仍在 if/三元条件内
- [ ] T015 [P] 汇总每批的 `function-specs/batch-*.md`，确认每个新增/实质修改的函数（含 7 个阶段函数 + 2 个 helper）五项说明齐全（constitution 原则 VII）

---

## 实施策略

### MVP First（US1 完成后即为可交付的增量）

1. 完成 Phase 1（基线）+ Phase 2（US1 拆分）→ 主循环已瘦身，行为零回归即可作为第一个可验证里程碑
2. 完成 Phase 3（US2 状态转移统一）→ 消除 Shotgun Surgery
3. 完成 Phase 4（US3 重复消除）→ 收尾
4. Phase 5 最终门禁 + 文档

### 每批提交纪律（constitution 原则 II / III / VII）

- 每批完成后：跑门禁 → 写对应 `function-specs/batch-<序号>-<主题>.md` → 由用户确认提交
- 严禁在同一批内跨越多个阶段函数、或顺手修复非本次范围的 bug
- 每批净新增代码 ≤500 行

## Notes

- 所有批次只改 `src/query.ts`（+ 一处测试文件），不新建源文件、不改 `src/query/` 子模块（见 plan.md Structure Decision 与 research.md 决策 6）
- `feature()` 调用原样留在 if/三元条件内，不提取成变量（research.md 决策 5）
- 行号以重构前 `src/query.ts`（已含中文注释的版本）为准；实际实现时以代码内容定位为准
