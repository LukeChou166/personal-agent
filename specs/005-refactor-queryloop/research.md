# Research: 重构 queryLoop 函数

**Feature**: 005-refactor-queryloop
**Phase**: 0（Outline & Research）
**Status**: 完成，无遗留 NEEDS CLARIFICATION

本文档记录拆分策略的关键决策与依据，作为 Phase 1 设计与后续实现（tasks/implement）的技术输入。

## 决策 1：拆分维度 —— 按「数据流阶段」而非「state reducer」

**Decision**: 将 `queryLoop` 的 `while(true)` 循环体按数据流阶段切成 7 个函数，而不是抽象成纯 reducer（`(state, event) => state`）。

**Rationale**:
- `queryLoop` 是一个 `AsyncGenerator`，核心复杂度在于 `yield` 的**顺序与内容**对外可观察。纯 reducer 会把 `yield` 从处理逻辑中剥离，破坏时序，需要额外引入事件队列去重放产出，增加心智负担与回归风险。
- 循环体天然存在清晰的阶段边界：消息准备 → 模型流式 → 恢复/终止 → 工具执行 → 附件/队列 → 状态转移。这些阶段之间只通过少量返回值（`messagesForQuery`、`tracking`、`assistantMessages` 等）交接，适合切成 `async function*` 并用 `yield*` 委托。
- 已有的 `query/config.ts` 注释（"a pure reducer can take (state, event, config)"）暗示未来可能朝 reducer 演进，但那是更远期的目标；本次重构以「消除 God Function + 重复代码」为边界，不一步到位抽象 reducer，避免过度设计。

**Alternatives considered**:
- **纯 reducer 抽象**：被否。`yield` 时序被破坏，需事件队列重放，复杂度过高。
- **按 feature flag 分组切分**：被否。会导致同一阶段逻辑被切碎、跨 flag 共享的变量传递复杂化。
- **保持单函数仅提取内联 helper**：部分采纳（两个共享 helper），但不作为主策略，因为不能解决 1900 行巨型函数的根本问题。

## 决策 2：状态转移统一出口 —— `nextLoopState(overrides)` 纯函数

**Decision**: 用单一纯函数 `nextLoopState(overrides)` 统一 7 处 `const next: State = {...}; state = next` 的构造。

**Rationale**:
- 7 处构造块字段几乎相同，只差 `transition`、`messages`、个别恢复计数。这是典型的 Shotgun Surgery 坏味道。
- 收敛后新增 `State` 字段只需改「类型定义 + 单一转移点」，直接满足 spec 的 SC-002 / SC-005。

**设计要点**（Phase 1 细化）:
- 用 `overrides` 对象表达「相对默认值的差异」，默认值覆盖公共字段（`toolUseContext`、`tracking`、`turnCount`、各恢复计数清零），7 条路径只传差异字段。
- `transition` 作为显式必填参数（每条路径必须声明自己为何 continue），避免遗漏导致语义漂移。

**Alternatives considered**:
- **保留 7 处构造仅做格式化**：被否，无法消除坏味道。
- **每个 continue 路径写独立 builder 函数**：过度设计，7 个 builder 本身就是重复。

## 决策 3：`yield` 语义保持 —— 用 `yield*` 委托阶段 generator

**Decision**: 阶段函数写成 `async function*`，主循环用 `yield*` 委托；需要产出多段消息（boundary、assistant、tombstone、attachment）的阶段直接 `yield`，主循环透传。

**Rationale**:
- `yield*` 让阶段 generator 的 `yield` 顺序与内容完全透传到 `queryLoop` 的调用方，时序零变化。
- 阶段函数通过 `return` 返回「非消息」的结果（如 `messagesForQuery`、`needsFollowUp`），主循环据此编排控制流，职责清晰。

**约束**（已写入 spec.md）:
- 阶段函数内部 `yield` 的顺序必须与原代码逐一对应，重构时用「逐段搬移 + 回归测试」保证，不做跨阶段重排。
- 阶段函数需要接收原循环内的多个局部变量作为参数（如 `assistantMessages`、`toolUseBlocks` 由流式阶段产出后传给工具阶段），参数用对象打包，避免 10+ 个裸参数。

## 决策 4：测试与回归策略

**Decision**: 依赖既有 `queryAutonomyProviderBoundary.test.ts` 的 `deps` 注入模式，重构不新增大范围测试，但补充「每阶段边界」的针对性回归用例。

**Rationale**:
- `QueryDeps`（`query/deps.ts`）已支持注入 `callModel`/`microcompact`/`autocompact`/`uuid` fake，测试无需 mock 整个模块图。
- 重构是行为保持型，最高性价比的回归手段是：既有的 `bun test` 全量 + 关键路径（含工具调用、压缩、fallback、中断）的手工/集成验证。
- 新增测试聚焦「7 种 continue 路径的状态字段等价性」（对应 FR-004），用 fake `callModel` 触发各路径并断言 `State` 字段。

**Alternatives considered**:
- **为每个阶段函数写独立单测**：被否，阶段函数是模块私有且强耦合 `queryLoop` 上下文，独立单测需大量脚手架，收益低于「全量回归 + 状态等价断言」。

## 决策 5：`feature()` 宏处理

**Decision**: 拆分时 `feature('FLAG')` 调用**原样留在它保护的 if/三元条件内**，不提取成变量或包进函数。

**Rationale**:
- `feature()` 是 `bun:bundle` 编译期宏，受「只能直接出现在 if/三元条件」的位置限制（见 constitution 原则 IV 与 memory）。
- 提取到变量会破坏 tree-shaking 与位置校验，`tsc` 无法捕获，只有 `bun build` 能发现。

**约束**: 每个涉及 `feature()` 的批次必须额外用 `bun build --target=bun --production src/main.tsx` 验证。

## 决策 6：拆分出的 helper 的落点

**Decision**: 7 个 helper 全部保留在 `src/query.ts` 模块内作为私有函数，不新建文件、不改动 `src/query/` 子模块。

**Rationale**:
- 最小化 diff 与模块图影响，降低审查成本。
- `src/query/` 子模块（config/deps/transitions/stopHooks/tokenBudget）已按职责抽离，本次不触碰。
- 若未来某 helper 膨胀或需独立测试，再下沉到 `src/query/`，属于后续可选演进。

**Alternatives considered**:
- **立即下沉到 `src/query/loop/` 新目录**：被否，本次目标是消除坏味道而非重排模块结构，一步到位会增加不必要的新文件与 import 变更。
