# Feature Specification: 重构 queryLoop 函数（识别代码坏味道并重构）

**Feature Branch**: `005-refactor-queryloop`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "重构 query.ts模块的queryLoop函数，识别代码坏味道，重构"

## User Scenarios & Testing *(mandatory)*

<!--
  本 feature 是纯内部重构：不改动任何用户可感知的行为，也不改变对外导出接口。
  这里的「用户」是后续维护该模块的开发者/维护者。核心诉求是：在不引入回归的前提下，
  消除 `queryLoop` 中已识别的代码坏味道，降低维护成本与后续改动的回归风险。
-->

### User Story 1 - 拆分 queryLoop 巨型函数（Priority: P1）

`queryLoop` 当前是一个约 1900 行的单一函数，内部 `while(true)` 循环把「上下文压缩（compact/snip/microcompact/context-collapse）」「模型流式调用与 fallback 重试」「工具执行」「附件与队列命令处理」「状态转移与 continue」全部揉在一起。维护者几乎无法在改动某一段逻辑时确认不会影响其他段。

**Why this priority**: 这是最核心的坏味道（God Function / Long Function）。只有先把它拆开，其他坏味道（重复代码、深嵌套、状态转移散落）才有消除的落点；不拆它，任何局部改动都伴随高回归风险。

**Independent Test**: 拆分后运行 `bun run typecheck`、`bun test` 与一次真实对话（含工具调用、压缩触发、fallback 触发），确认行为与重构前完全一致；并确认每个新拆出的函数体长度与圈复杂度显著低于原函数。

**Acceptance Scenarios**:

1. **Given** 一次包含多轮工具调用的完整对话，**When** 用拆分后的实现跑完同一输入，**Then** 产出的消息流、事件序列、工具调用结果与重构前完全一致。
2. **Given** 上下文超过阈值触发 auto-compact / microcompact / snip，**When** 对话继续，**Then** 压缩行为、边界消息（boundary message）与压缩后的上下文与重构前一致。
3. **Given** 模型触发 fallback（FallbackTriggeredError），**When** 切换模型重试，**Then** fallback 的系统提示、孤儿消息 tombstone、重试结果与重构前一致。
4. **Given** 用户中途中断（Ctrl+C / interrupt），**When** 中止流式或工具执行，**Then** 中断消息、`aborted_streaming` / `aborted_tools` 终止原因与重构前一致。

---

### User Story 2 - 统一状态转移，消除 State 重建重复（Priority: P2）

当前 `State` 对象有 10 个字段，循环里有 7 处 `const next: State = { ... }; state = next; continue` 的重复构造（collapse_drain_retry、reactive_compact_retry、max_output_tokens_escalate、max_output_tokens_recovery、stop_hook_blocking、token_budget_continuation、next_turn）。这些块字段几乎相同、只差个别值，新增一个 State 字段就要同步改 7 处，极易漏改。

**Why this priority**: 这是「Shotgun Surgery」坏味道，是后续任何状态扩展的主要错误来源。消除后，状态变更只需改一处，显著降低回归风险。

**Independent Test**: 把状态转移收敛为统一出口后，新增一个假想的 State 字段只需改一处（类型定义 + 单一转移点），并确认 7 种 continue 路径的语义与重构前逐一对应、无字段漏赋值。

**Acceptance Scenarios**:

1. **Given** 任一 continue 路径（如 `token_budget_continuation`），**When** 状态发生转移，**Then** 新 State 的各字段值与重构前该路径构造的 State 完全一致。
2. **Given** 需要对 State 增加一个新字段，**When** 完成扩展，**Then** 只需在类型定义与统一转移逻辑处改动，不再需要逐个修改 7 处构造块。

---

### User Story 3 - 消除工具执行器重建与其他重复逻辑（Priority: P3）

`streamingToolExecutor` 的「discard + 重建」逻辑在流式 fallback 与模型 fallback 两处重复；`deps.autocompact` 的调用在正常路径与 predictive 路径重复且参数几乎相同；大量 feature flag 判断与超长解释性注释散落在循环各处，说明内聚性不足。

**Why this priority**: 这些是次级坏味道（Duplicated Code / Magic Number 分散 / 注释打补丁）。在 P1、P2 完成后处理，能进一步提升可读性；单独处理收益有限。

**Independent Test**: 重构后两处 fallback 路径共用同一执行器重建逻辑；autocompact 调用收敛为单一入口；确认预测式与常规压缩、两种 fallback 的行为与重构前一致。

**Acceptance Scenarios**:

1. **Given** 流式 fallback 与模型 fallback 任一触发，**When** 需要重建工具执行器，**Then** 走同一段重建逻辑，行为与重构前一致。
2. **Given** 触发 predictive autocompact，**When** 执行压缩，**Then** 与常规 autocompact 共用同一调用入口，结果与重构前一致。

---

### Edge Cases

- 重构过程中若某条 continue 路径的字段被遗漏赋值，如何被静态/测试捕获？（应通过类型检查与针对各 continue 路径的回归测试兜底）
- 拆函数时如何保证异步 generator 的 `yield` 顺序不变？（所有 `yield` 语义必须原样保留，不得因提取 helper 而改变产出顺序或丢失 yield）
- 深层嵌套被摊平后，`try/catch` / `finally` 的清理逻辑（Langfuse trace、闭包链断开、Performance 缓冲清理）是否仍覆盖所有退出路径？
- 涉及 `feature()` 宏的改动，如何验证其「只能出现在 if/三元条件」的位置限制未被破坏？（见 constitution 原则 IV）

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: 重构 MUST 保持 `query()` 与 `queryLoop()` 对外可观察行为完全不变，包括：产出的消息流与事件序列、工具调用与结果、所有压缩/恢复路径、fallback 行为、中断与终止原因。
- **FR-002**: 重构 MUST 不改变任何对外导出的类型与函数签名（`QueryParams`、`State`、`query`、`queryLoop` 的调用契约）。
- **FR-003**: 重构 MUST 将 `queryLoop` 拆分为多个职责单一、可独立理解的函数；每个拆分出的函数体行数与圈复杂度相较原函数显著下降，且不引入新的 `as any`。
- **FR-004**: 重构 MUST 将循环内 7 处重复的 `State` 重建收敛为统一的状态转移出口，保证各 continue 路径字段语义逐一等价。
- **FR-005**: 重构 MUST 消除工具执行器重建、autocompact 调用等重复逻辑，收敛为单一实现。
- **FR-006**: 重构 MUST 保留既有注释所传达的语义（统一为中文注释），尤其是解释「为什么」的关键注释与 `feature()` 位置约束说明。
- **FR-007**: 重构 MUST 满足质量门禁：`bun run typecheck` 零错误、相关 `bun test` 通过、Biome 检查通过；任何触及 `feature()` 的改动额外用 `bun build --target=bun --production src/main.tsx` 验证。

### Key Entities

- **State**: queryLoop 跨迭代的可变状态快照（messages、toolUseContext、压缩追踪、恢复计数、turnCount、transition 等）。重构后字段语义不变，仅改变其被赋值/转移的方式。
- **queryLoop 拆分的子模块/函数**: 按「压缩阶段」「模型流式与重试阶段」「工具执行阶段」「附件/队列处理阶段」「状态转移」切分的职责单元，作为新边界承载原逻辑。

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 重构后 `queryLoop` 主函数从约 1900 行降至每个单一职责函数不超过 200 行（可度量，逐函数验证）。
- **SC-002**: 循环内重复的 State 重建块从 7 处降至 1 处统一出口。
- **SC-003**: 重构后既有测试（`bun test`）全部通过，`bun run typecheck` 零错误，`bun build` 成功。
- **SC-004**: 通过 VCR fixture / 集成测试 / 真实对话回归，确认「消息流与事件序列、压缩与恢复、fallback、中断」四类行为零回归。
- **SC-005**: 新增一个 State 字段所需的代码改动点由「类型 + 7 处构造」降为「类型 + 1 处转移」，作为可维护性提升的可验证指标。
- **SC-006**: 圈复杂度（Cyclomatic Complexity）指标相较重构前整体下降，且无单个函数超过预设阈值。

## Assumptions

- 重构范围为 `src/query.ts` 的 `queryLoop` 及其可安全下放的私有 helper，不改变 `query()` 的对外行为与导出签名；依赖的 `query/config.ts`、`query/deps.ts`、`query/transitions.ts` 等子模块如非必要不改动。
- 这是纯行为保持型重构，不顺手修复既有 bug、不新增功能；若重构中暴露 bug，单独记录而不在本次改动范围内解决。
- 拆分会保留 `AsyncGenerator` 的 `yield` 语义与顺序，`using` / `try-finally` 的清理语义在所有退出路径上等价。
- 遵循 constitution 原则 II（每批 ≤500 行、可独立验证）与原则 VI（注释统一中文）。

## Refactoring Decomposition (拆分方案)

> 本节为 `/speckit.plan` 的实现输入，记录 `queryLoop`（当前 447→2348 共约 1900 行）拟拆分的职责边界。按循环体数据流阶段切分，每个阶段是独立的 `async function*`（需要 `yield`）或纯函数（不 `yield`）。瘦身后主循环预计收敛到约 100 行。

```mermaid
flowchart TB
    subgraph S0["queryLoop（瘦身后的主循环）"]
        direction TB
        A["createInitialState(params)<br/>纯函数 · 构造初始 State"]
        B["prepareMessagesForQuery<br/>async generator · 消息压缩管线"]
        C["streamModelWithFallback<br/>async generator · 模型流式 + 重试"]
        D["handleCompletionAndRecovery<br/>async generator · 恢复/终止分支"]
        E["executeTools<br/>async generator · 工具执行"]
        F["processAttachmentsAndCommands<br/>async generator · 附件 + 队列"]
        G["nextLoopState(overrides)<br/>纯函数 · 统一状态转移"]
    end
    A --> B --> C --> D
    D -->|需要继续| E --> F --> G --> B
    D -->|终止| Z["return Terminal"]
```

### 拟拆出的 7 个函数

| # | 函数 | 类型 | 对应原代码 | 职责 |
|---|------|------|-----------|------|
| 1 | `createInitialState(params)` | 纯函数 | `485-496` | 把 `params` 转成初始 `State` 快照，无副作用 |
| 2 | `prepareMessagesForQuery(...)` | async generator | `608-1052` | `getMessagesAfterCompactBoundary` → 释放 `toolUseResult` 载荷 → `applyToolResultBudget` → `snip` → `microcompact` → `context-collapse` → `autocompact`（常规 + predictive）→ blocking limit 检查；产出 boundary 消息 |
| 3 | `streamModelWithFallback(...)` | async generator | `1057-1451` | `while(attemptWithFallback)`、backfill tool_use inputs、withhold 可恢复错误、两种 fallback 的 tombstone/executor 重建、`catch` 分支错误处理；产出 assistant 消息、tombstone、fallback 系统消息 |
| 4 | `handleCompletionAndRecovery(...)` | async generator | `1554-1884` | prompt-too-long / media-size / max_output_tokens 恢复、stop hooks、token budget；返回终止或 continue 指示 |
| 5 | `executeTools(...)` | async generator | `1886-2026` | `toolUpdates` 的 `for await`、`shouldPreventContinuation` 判定、`generateToolUseSummary` 发起 |
| 6 | `processAttachmentsAndCommands(...)` | async generator | `2086-2291` | `getAttachmentMessages`、memory/skill/tool 三个 prefetch 消费、队列命令 claim/remove、`refreshTools`；产出 attachment |
| 7 | `nextLoopState(overrides)` | 纯函数 | 7 处 `const next: State` | 统一状态转移出口，参数化 messages/toolUseContext/tracking/transition/各恢复计数，消除 Shotgun Surgery |

### 额外的小提取

- **abort 清理 helper**：`chicago MCP cleanup + interruption message` 在「流式中止」（`1521-1540`）与「工具调用中止」（`2036-2054`）两处重复，抽共享 helper。
- **fallback executor 重建 helper**：`discard + new StreamingToolExecutor` 在流式 fallback 与模型 fallback 两处重复，收敛为单一逻辑（User Story 3）。

### 拆分时必须守住的三条约束

1. 每个 generator 的 `yield` 顺序与内容必须原样保留（消息流顺序对外可观察）。
2. `toolUseContext` 是迭代内唯一会被重新赋值的变量（queryTracking、messages 更新），跨阶段传递需显式声明，不得靠闭包隐式共享。
3. `feature()` 宏只能出现在 if/三元条件里，拆分时不得包进普通函数调用（否则 `bun build` 过不了）。
