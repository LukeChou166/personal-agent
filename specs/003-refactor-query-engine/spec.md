# Feature Specification: query.ts / QueryEngine.ts 可读性重构

**Feature Branch**: `spec/003-refactor-query-engine`（本次未注册 `before_specify` 钩子，未自动建分支；实际在 `spec/lossless-batch-3-capture` 上工作）

**Created**: 2026-11-22

**Status**: Draft

**Input**: User description: "重构 query.ts 和 QueryEngine.ts 这两个文件，代码易读和理解"

## 背景与范围

`src/query.ts`（2076 行）与 `src/QueryEngine.ts`（1365 行）是本仓库 Agent 主循环与 SDK 会话生命周期的两个核心文件，也是新人（人或 AI agent）最先需要读懂、改动风险最高的两个文件。当前的主要阅读障碍：

- `query.ts` 的 `queryLoop`（单个生成器函数约 1600 行）把「输入归一化、自动压缩判定、API 采样、流事件转发、工具执行、恢复重试、预算判定、终止原因归约」全部混在同一个 `while (true)` 循环体里，读者必须一路滚到底才能知道某段代码属于哪个阶段。
- `QueryEngine.ts` 的 `submitMessage`（单个生成器方法约 1000 行）同样把「系统提示组装、输入处理、事件映射成 SDK 消息、结果汇总」串在一个函数内，中间夹着十几处 `if (msg.type === ...)` 的类型分发。
- 存在反编译残留：重复的 `msg.type` 分支、魔法数字、行内英文长注释与中英混排、以数字行号指代代码位置（如 `push at :389`）这种会立刻失效的注释。
- 局部变量命名过短（`msg`、`p`、`d`、`_sel`）或同名遮蔽（多处 `messages`、`model`）。

本次重构的目标是**让这两条主流程可以被线性阅读**：读者从入口函数往下读，每一层只看到「这一步做什么」，需要细节时再跳进命名清晰的阶段函数。**不改变任何可观察行为。**

## Clarifications

### Session 2026-11-22

- Q: 这两份已写好的坏味道清单，在 003 里应当以什么身份存在？ → A: Option B —— 不单独成批，清单仅在 Assumptions 中引用，重构批次内部自行决定先动哪块。
- Q: 死代码是否允许直接删除，行数过大的函数怎么处理？ → A: 删除 + 抽象 —— 行数过大的函数必须抽成较小的具名函数；确认无用的代码（死变量、恒真分支、抽取后的空壳与重复实现、调试残留、失效注释）允许删除，每处附「无行为影响」依据，但不得借此删除暴露缺陷的代码路径。
- Q: 「行数比较大」具体算多少行？ → A: Option A —— 保持现阈值：文件 ≤500 行、单个函数 ≤80 行、`query()` 主循环体单次迭代 ≤150 行（即 FR-004 与 SC-003 的现有口径，不再放宽）。
- Q: 拿什么证明「重构前后行为完全一样」？ → A: Option B —— 不新建回放脚本；以 `bun test` 全绿为自动化基线，配合 dev 模式手工回放四个关键场景（工具调用、用户中断、错误重试、自动压缩触发），核对结论写入批次说明。

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 新人能在 30 分钟内讲清一轮 Agent 主循环 (Priority: P1)

新加入的贡献者（或 AI agent）打开 `src/query.ts`，从 `query()` 入口读起，能够在 30 分钟内说清「一轮对话」的完整路径：进入 → 准备上下文 → 请求模型 → 收到流式事件 → 执行工具 → 判定是否继续下一轮 → 以什么原因结束，并且能指出每段代码对应的文件与函数名。

**Why this priority**: 这是「易读易懂」最直接、最可测的体现。若读者仍需要逐行扫描一个 1600 行的循环体才能建立心智模型，重构目标就没有达成，其他指标都无意义。

**Independent Test**: 找 3 名未接触过该仓库的读者（至少 1 名是 AI agent），只给 `src/query.ts` 与 `src/query/` 目录，要求在 30 分钟内画出主循环阶段图并按图指出每个阶段的代码位置；3 人全部完成即通过。

**Acceptance Scenarios**:

1. **Given** 读者只打开 `src/query.ts`，**When** 阅读 `query()` 与其直接调用的顶层函数，**Then** 该文件本身不再包含超过 150 行的单个函数，主循环体的每次迭代可以用「准备 → 采样 → 转发/执行工具 → 终止判定」四个阶段概括。
2. **Given** 读者想知道「工具结果是怎么被执行的」，**When** 从主循环体顺着函数名寻找，**Then** 只经过不超过 2 层跳转就到达承载该职责的命名函数。
3. **Given** 读者问「什么情况下会自动压缩上下文」，**When** 在 `src/query.ts` 及其拆分出的阶段函数中搜索，**Then** 该判定集中在一个函数内，而不是散落在循环体多处。

---

### User Story 2 - 改动 SDK/headless 一轮对话时不必读完整个文件 (Priority: P1)

维护者要修改「SDK 模式下每轮消息如何映射为对外的 SDK 消息」或「一轮结束时如何汇总用量与结果」，只需要打开一个聚焦阶段函数所在的文件（≤500 行），在其中完成改动，不需要通读 `submitMessage` 的全部 1000 行。

**Why this priority**: `QueryEngine.submitMessage` 是 SDK / print / agent 三条外部路径的共同入口，改动频率高、回归成本高。它的可维护性直接决定后续迭代速度。

**Independent Test**: 给出两个真实任务（例如「给最终结果消息增加一个字段」「改变被拒绝权限的上报时机」），记录定位到具体函数所需时间与是否被迫通读整个文件；重构后两项任务均能在 10 分钟内定位到唯一函数。

**Acceptance Scenarios**:

1. **Given** 维护者要改「系统提示如何在 headless 模式下组装」，**When** 打开 `src/QueryEngine.ts`，**Then** 能从一个命名清晰的阶段函数进入，该阶段函数读起来是「输入 → 输出」的一条直线，不包含事件转发逻辑。
2. **Given** 维护者要改「把内部消息转成 SDK 消息」的分支，**When** 定位代码，**Then** 所有同类 `if (msg.type === ...)` 分发集中在一个映射函数（或按类型分文件）内，不再散布在 1000 行的生成器主体里。
3. **Given** 维护者阅读 `QueryEngine` 类的公开方法，**When** 只看类声明，**Then** 类的责任边界（会话状态 vs 单轮执行）能用一句话说明。

---

### User Story 3 - 重构过程自身可验证且可回滚 (Priority: P1)

每一次拆分都以「行为完全等价」为前提：现有测试全部通过、类型检查零错误、构建成功，且每个批次都能独立回滚而不影响其他批次。

**Why this priority**: 这是纯重构任务，唯一不可接受的结果是「读起来好了但行为变了」。可验证性是这类任务的前置条件，不是附加项。

**Independent Test**: 在任一批次完成后，用 dev 模式手工跑四个关键场景（工具调用、用户中断、错误重试、自动压缩触发），逐轮比对重构前后的对外消息与终止原因；四个场景全部一致即通过。

**Acceptance Scenarios**:

1. **Given** 某批次只做代码搬移与改名，**When** 该批次完成，**Then** `bun run typecheck` 零错误、`bun test` 全绿、`bun run build` 成功，且四个关键场景的手工回放结论与重构前一致（记录在批次说明中）。
2. **Given** 某批次引入了行为差异，**When** 手工回放对应场景，**Then** 能定位到具体是哪一轮、哪条消息或哪个终止原因不同，并能单独回滚该批次。
3. **Given** 重构触及 `feature()` 条件加载（`REACTIVE_COMPACT`、`HISTORY_SNIP`、`TOKEN_BUDGET` 等），**When** 验证完成，**Then** 生产构建与 dev 运行两种模式下这些开关关闭/开启的行为与重构前一致。

---

### User Story 4 - 注释与命名不再制造额外噪音 (Priority: P2)

读者不会被误导性注释带偏：不存在指向具体行号的注释；同一文件内不出现中英混排；魔法数字改为具名常量；变量名能自解释；不复述代码字面。

**Why this priority**: 影响阅读体验但不动主流程结构，因此在结构拆分之后做；但它是「易读」的直接组成部分。

**Independent Test**: 对两个目标文件及其拆分产物执行三项机械检查：无 `:\d+` 形式的行号引用注释；无同一文件内中英注释混排；无未命名魔法数字（阈值/次数/超时）出现在判定逻辑中。

**Acceptance Scenarios**:

1. **Given** 某注释写着「push at :389」这类行号，**When** 重构完成，**Then** 该注释已改为描述意图，或已删除。
2. **Given** 判定逻辑里出现 `3`、`200_000`、`500_000` 之类的字面量，**When** 重构完成，**Then** 它们都有具名常量，常量名说明业务含义。
3. **Given** 某文件原有英文注释，**When** 该文件在本批次被修改，**Then** 该文件注释全部为中文（标识符、错误字符串、日志键名、外部链接保持原文）。

---

### User Story 5 - 对外契约零破坏 (Priority: P1)

所有现有调用方（`REPL.tsx`、`LocalMainSessionTask.ts`、`forkedAgent.ts`、`execAgentHook.ts`、`ask()`、SDK 入口）的 import 与调用方式保持可用，无需同步改动。

**Why this priority**: 这是「纯重构」的边界定义。若为了拆分而要求所有调用方迁移路径，改动面会膨胀数倍，且引入非预期回归。

**Independent Test**: 重构结束后 `git diff` 中两个目标文件之外的文件无 import 变更需求；`bun run typecheck` 与 `bun run build` 通过。

**Acceptance Scenarios**:

1. **Given** 调用方写 `import { query, type QueryParams } from '../query.js'`，**When** 重构完成，**Then** 该语句依然有效，解析到同一实现。
2. **Given** 调用方写 `import { QueryEngine, ask } from './QueryEngine.js'`，**When** 重构完成，**Then** `QueryEngine` 类的构造签名、公开方法签名与 `ask()` 签名保持不变。
3. **Given** 生成器 `query()` 与 `submitMessage()` 的 `yield` 顺序与 `return` 值的类型，**When** 重构完成，**Then** 与重构前一致。

---

### Edge Cases

- **`feature()` 条件 `require`**：拆分时这些懒加载块必须完整留在条件表达式内；不得为了「文件更短」把 `require` 提到模块顶层，否则关闭开关时仍会打包/加载被排除的模块。
- **生成器时序**：搬移代码时若把「先 `yield` 后写状态」改为「先写状态后 `yield`」，外部观察到的消息顺序会变化；所有 `yield` 位置必须保持相对顺序不变。
- **中断语义**：用户中断（`aborted_streaming` / `aborted_tools`）时，`finally` 块中的 trace 收尾、命令生命周期通知、自治命令收尾必须仍能执行，且执行顺序不变。
- **压缩边界**：自动压缩、反应式压缩、snip、microcompact 的触发判定彼此有先后依赖，拆分时必须保留原有判定顺序与短路关系。
- **错误重试**：`max_output_tokens` 恢复、prompt too long、fallback model 三类恢复路径的计数上限与「是否已尝试」标记必须在拆分后仍跨迭代持续（不能变成每次迭代重置）。
- **测试可 mock 性**：现有测试通过 `mock.module` 拦截 `src/utils/log.ts`、`src/utils/debug.ts`、`bun:bundle` 等模块；拆分新增文件不得改变这些 mock 路径的生效范围，否则测试会静默失效。
- **懒加载 UI 依赖**：`MessageSelector` 这类会拉入 React/Ink 的模块必须保持懒加载，否则 headless 启动成本上升。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: 重构 MUST 保持行为完全等价——一轮对话产生的消息序列、消息内容、终止原因、返回值、副作用顺序均与重构前一致。
- **FR-002**: `src/query.ts` MUST 继续导出 `query`、`QueryParams`（以及现有其他对外导出），作为不可破坏的入口；内部实现 MAY 拆分到 `src/query/` 下的多个模块。
- **FR-003**: `src/QueryEngine.ts` MUST 继续导出 `QueryEngine`、`QueryEngineConfig`、`ask`，且构造签名、公开方法签名、`submitMessage` 的生成器类型不变。
- **FR-004**: 拆分后任何一个源码文件 SHOULD 不超过 500 行；任何单个函数 SHOULD 不超过 80 行；`query()` 主循环体单次迭代的代码 SHOULD 不超过 150 行，且其内部 MUST 只由命名阶段函数调用构成。
- **FR-005**: `queryLoop` 的每个阶段（上下文准备、压缩/预算判定、模型采样、流事件转发、工具执行、终止归约）MUST 各由独立命名函数承载，阶段之间的调用顺序 MUST 与原代码执行顺序一致。
- **FR-006**: `submitMessage` 的每个阶段（系统提示与上下文组装、用户输入处理、查询执行与事件转发、SDK 消息映射、结果与用量汇总）MUST 各由独立命名函数承载，`submitMessage` 本身 MUST 只负责编排与 `yield`。
- **FR-007**: 所有 `feature()` 条件加载 MUST 保持在条件表达式内，且关闭状态下不得引入新的模块加载或副作用（零新增文件写盘、零新增网络请求）。
- **FR-008**: 所有 `yield` 语句 MUST 保持重构前的相对顺序；不得合并、延后或提前任何对外可见事件。
- **FR-009**: 拆分后 MUST 保留原有的状态跨迭代语义（重试计数、压缩标记、预算累计、已消费命令列表）。
- **FR-010**: 目标文件及其拆分产物内的注释 MUST 为中文，且不得包含指向具体行号的引用；标识符、错误字符串、日志键名、协议字段、外部链接保持原文。
- **FR-011**: 判定逻辑中的魔法数字 MUST 提取为具名常量，常量名表达业务含义。
- **FR-012**: 重构 MUST NOT 引入新依赖，MUST NOT 修改这两个文件之外的调用方代码（`REPL.tsx`、`LocalMainSessionTask.ts`、`forkedAgent.ts`、`execAgentHook.ts` 等）。
- **FR-013**: 每个批次 MUST 通过 `bun run typecheck`、相关 `bun test`、Biome 检查；触及 `feature()` 的批次 MUST 额外通过 `bun build --target=bun --production src/main.tsx`。
- **FR-014**: 每个批次 MUST 附带函数说明文档（`specs/003-refactor-query-engine/function-specs/batch-<n>-<主题>.md`），覆盖该批次新增或实质修改的每个函数。
- **FR-015**: 重构 MUST NOT 顺带修复发现的既有缺陷；发现的疑点 MUST 记录在批次说明中另行处理，以免行为比对失真。
- **FR-016**: 行数过大的函数 MUST 被抽象为较小的具名函数，而非整段搬移；「抽象」的判据是拆分后每个函数只做一件事，且调用方能从函数名读懂其职责。
- **FR-017**: 允许删除的代码范围限定为：无读取的局部变量/计算结果、恒真或恒假分支中的冗余写法、抽取后留下的空壳与重复实现、调试残留注释与打印语句、指向行号或不存在路径的失效注释。每处删除 MUST 在批次说明中给出「为何无行为影响」的依据。
- **FR-018**: 删除 MUST NOT 越过 FR-015 的边界：暴露既有缺陷的代码路径不得为了「看起来干净」而删除，只能记录。

### Key Entities

- **对话轮次（Turn）**：一次 `query()` / `submitMessage()` 调用所覆盖的完整生命周期，包含若干次模型采样与工具执行，最终以一个终止原因结束。
- **循环状态（Loop State）**：跨迭代保留的可变状态集合，含消息列表、工具上下文、压缩跟踪、重试计数、预算累计、上一次继续原因。
- **阶段函数（Phase Function）**：承载单一职责、以业务含义命名的函数，是本次重构的核心产物与阅读锚点。
- **对外事件（Outbound Event）**：生成器 `yield` 出去的流事件、请求开始事件、消息、墓碑消息、工具摘要、SDK 消息；其顺序构成对外契约。

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 3 名首次接触该仓库的读者中至少 3 名能在 30 分钟内独立画出 Agent 主循环阶段图并正确指出每个阶段的代码位置（基线：当前需要 90 分钟以上且常出错）。
- **SC-002**: 两个目标文件中最大的单个函数体不超过 150 行（基线：`queryLoop` 约 1600 行、`submitMessage` 约 1000 行）。
- **SC-003**: 拆分后所有源码文件均不超过 500 行，单个函数不超过 80 行（个别无法拆分的类型声明除外，需在批次说明中列出理由）。
- **SC-004**: 四个关键场景（工具调用、用户中断、错误重试、自动压缩触发）在 dev 模式下的手工回放结论与重构前一致，差异条目数为 0，且每个批次的说明中都记录了回放了哪些场景、结论是什么。
- **SC-005**: 两个真实维护任务（改系统提示组装、改 SDK 消息映射）的定位耗时从平均 40 分钟降至 10 分钟以内。
- **SC-006**: 机械化检查三项全部为 0：行号引用注释数、同文件中英注释混排文件数、判定逻辑中的未命名魔法数字出现次数。
- **SC-007**: 重构后 `bun run typecheck` 错误数 0，`bun test` 失败数 0，`bun run build` 成功，且无调用方文件因导入路径被迫修改。

## Assumptions

- 「易读」以**人类维护者与 AI agent 的共同阅读成本**为衡量对象，而非压缩代码体积；允许总行数因拆分与注释小幅增加（上浮不超过 20%）。
- 允许在已有 `src/query/` 目录下新增子模块文件；`QueryEngine` 的拆分产物放在 `src/queryEngine/`（新建目录）或 `src/QueryEngine.ts` 同目录，具体在 plan 阶段确定，不影响本 spec 的验收标准。
- 单文件 500 行、单函数 80 行的阈值沿用仓库既有约定（`specs/001-repo-refactor` 定下的「单文件不超过 1500 行」的更严格版本）；无法满足时需在批次说明中说明原因。
- 行为等价的证据来源为两层：`bun test` 全绿（自动化基线）+ dev 模式手工回放四个关键场景（端到端补充）。本特性**不新建回放脚本**，人工核对结论写入批次说明。若某分支既无测试覆盖又无法手工触达，则先补单测再重构，不把「无测试」当作跳过验证的理由。
- `feature()` 宏在 `bun test` 下恒为 `false`，因此涉及开关开启路径的验证依赖 dev 运行或生产构建，而非单元测试。
- 本次重构不涉及 REPL 的 UI 层（`src/screens/REPL.tsx`）与 `ask()` 之外的 SDK 适配层。
- 重构按批次交付，每批新增/改动代码不超过 500 行，每批完成后由用户确认再继续（遵循项目宪法 II）。
- 坏味道清单不作为本特性的独立交付物或验收项，仅在本文档引用：`src/query.md`（附录，query.ts 侧 17 条）与 `src/QueryEngine.md`（QueryEngine 侧 20 条 + 调用链总览）。清单内容不单独过审，各重构批次在自身范围内自行决定先动哪一块。
