# Feature Specification: 仓库重构（结构清晰 / 易读 / 简洁 / 删除多余功能）

**Feature Branch**: `001-repo-refactor`

**Created**: 2026-11-03

**Status**: Draft

**Input**: User description: "重构这个代码仓库，目标：代码结构清晰、易阅读、简洁、多余功能删除"

**说明**: 本仓库由反编译产物演进而来，原 spec 为空模板。以下需求由上述一句话目标 + 仓库实测数据（见 `research.md`）派生，用来给重构划定可验收边界。

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 贡献者能在 5 分钟内定位一个功能 (Priority: P1)

新贡献者（人或 AI agent）拿到任务「修改 X 功能」时，能只靠目录结构与文件名定位到唯一实现点，不再面对 `src/utils/` 下 335 个扁平文件、同名多份 provider 实现、或三处 `sideQuery` 类入口的猜测。

**Why this priority**: 「结构清晰、易阅读」是本需求的直接诉求，也是后续所有删除/合并动作的收益前提。定位成本不降，删除再多代码也不解决可读性。

**Independent Test**: 抽取 10 个真实任务（如「改 MCP 认证超时」「改 compaction 阈值」），记录从收到任务到打开目标文件的时间；重构前基线 vs 重构后对比。

**Acceptance Scenarios**:

1. **Given** 任务是修改某个 CLI 子命令的行为，**When** 贡献者只浏览目录树，**Then** 能在 `src/commands/<name>/` 下找到唯一入口，且该目录内不超过 20 个文件。
2. **Given** 任务是修改某个 provider 的请求转换，**When** 贡献者搜索实现，**Then** 只命中一处（`packages/@ant/model-provider`），`src/services/api/` 下不再有第二份转换逻辑。
3. **Given** 一个超过 1500 行的文件，**When** 重构完成后，**Then** 它已被按职责拆分，单个文件均不超过 1500 行。

---

### User Story 2 - 死代码与伪功能不再误导读者 (Priority: P1)

读者打开任意文件时，看到的代码都是可达的。未被任何入口引用的文件、仅 1~2 处引用的实验 flag 分支、以及只有一行 `export {}` 的占位文件，都被删除或明确标注。

**Why this priority**: 反编译产物中大量「看起来存在但永不执行」的代码是最大阅读噪音，且会误导 AI agent 生成错误修改。

**Independent Test**: 运行 `bun run check:unused`，未使用文件数为 0；`grep` 统计的 feature flag 中没有引用数 ≤2 且不在白名单中的条目。

**Acceptance Scenarios**:

1. **Given** knip 报告 43 个未被引用的文件，**When** 逐个确认后删除，**Then** 剩余报告为 0 个未使用文件（保留项需在 `research.md` 白名单中给出理由）。
2. **Given** 某个 flag 全仓库只有 1 处 `feature('X')` 引用，**When** 该功能不属于保留白名单，**Then** 分支被内联为确定行为（保留或删除），flag 从代码中消失。
3. **Given** 某文件仅做 `export { X } from '@anthropic/ink'` 的一行转手，**When** 调用方改为直接导入，**Then** 该文件被删除。

---

### User Story 3 - 保留功能行为零回归 (Priority: P1)

重构是纯结构性变更：保留下来的 CLI 命令、环境变量、配置项、协议行为与重构前完全一致。

**Why this priority**: 这是重构而非重写。任何行为漂移都会让「简洁」变成「破坏」。

**Independent Test**: 用 `quickstart.md` 中的 CLI 冒烟矩阵 + 全量 `bun test` 在重构前后各跑一遍并比对结果。

**Acceptance Scenarios**:

1. **Given** 重构前 `bun run typecheck` 零错误、`bun test` 通过，**When** 完成任一重构批次，**Then** 两者仍零错误/全通过。
2. **Given** `--version`、`--help`、`-p` 管道模式、`mcp list`、`doctor` 等入口，**When** 重构后执行，**Then** 输出结构与退出码与基线一致（允许文案/排序差异，不允许命令消失）。
3. **Given** 某个被删除的 flag 对应的功能，**When** 该功能原本在默认构建中处于关闭状态，**Then** 删除后用户可见行为不变。

---

### User Story 4 - 依赖与文档不再自相矛盾 (Priority: P2)

`package.json` 只声明真正被使用的依赖；`AGENTS.md` / `CLAUDE.md` 描述的目录、模块与代码实际一致。

**Why this priority**: 错误文档比没有文档更贵——它会让后续每一次 agent 修改都基于幻觉路径。

**Independent Test**: `bun run check:unused` 中 unused dependencies 为 0；文档中提到的路径 100% 存在于仓库。

**Acceptance Scenarios**:

1. **Given** knip 报告 37 个未使用依赖 + 27 个未使用 devDependencies，**When** 清理后重新安装，**Then** `bun run typecheck` + `bun test` 仍通过。
2. **Given** `AGENTS.md` 提到 `src/ink.ts`、`src/tools/shared/`、`packages/swarm`（实际均不存在），**When** 文档校订完成，**Then** 所有路径引用均可解析。
3. **Given** 根目录同时存在 `CLAUDE.md`(421 行) 与 `AGENTS.md`(357 行) 且内容分叉，**When** 定稿，**Then** 只保留单一事实源，另一份为指向它的薄链接。

---

### Edge Cases

- **工作区有未提交改动且已破坏 typecheck**（当前 `src/services/api/openai/index.ts` 重复 `if` 行、`src/utils/toolResultStorage.ts` 的 `learninLog('')` 拼写错误）：重构必须先恢复绿色基线，否则任何「改完仍通过」的判断都无意义。
- **被 knip 判定未使用但实际被动态加载的模块**（如 skills 目录下的 `.md`、`src/commands/ctx_viz/index.js`、Bun build 的 chunk 入口）：删除前必须做运行时验证，不能只看静态分析。
- **删除 flag 时该 flag 在 `build.ts` 默认启用**：删除等价于行为变更，必须转入「行为变更」评估而不是「死代码清理」。
- **`src/utils/messages.ts` 这类被 200+ 文件引用的枢纽文件**：拆分必须保持导出面不变，用 re-export 过渡，禁止一次性改名。
- **`bun build` 与 `tsc` 的判定差异**：`feature()` 是 Bun 编译期宏，位置受限，`tsc` 无法捕获误用；任何触及 `feature()` 的改动必须用真实构建验证。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: 重构 MUST 先恢复绿色基线：`bun run typecheck` 零错误、`bun test` 通过，作为所有后续批次的前置条件。
- **FR-002**: 未被任何入口引用的文件 MUST 被删除，或列入 `research.md` 的「保留白名单」并注明动态加载原因。
- **FR-003**: 未被引用的导出（当前 1379 个 export + 704 个 exported type）MUST 被删除；删除后 `knip` 的 unused exports 数量 MUST 下降 80% 以上。
- **FR-004**: 引用次数 ≤2 且不在保留白名单中的 feature flag MUST 被移除（分支内联为确定行为）；flag 总数 MUST 从 96 收敛到 ≤45，其中**默认关闭**的实验 flag MUST 从 61 收敛到 ≤10（`scripts/defines.ts` 中默认启用的 35 个属于已交付能力，不计入裁剪目标）。
- **FR-005**: 单文件行数 MUST 不超过 1500 行（当前 55 个文件超限，剔除 2 个测试文件与 1 个 yoga 移植文件后为 52 个，最大 6751 行）。
- **FR-006**: `src/utils/` 顶层扁平文件 MUST 从 335 个降到 ≤80 个，其余按领域归入子目录。
- **FR-007**: provider 兼容层的请求/响应转换逻辑 MUST 只有一份实现（位于 `packages/@ant/model-provider`），`src/services/api/{openai,gemini,grok}` 只允许保留客户端装配与编排。
- **FR-008**: `package.json` 中未被引用的依赖 MUST 被删除（当前 37 dependencies + 27 devDependencies）。
- **FR-009**: 仓库文档 MUST 只有一个事实源，且其中所有路径引用 MUST 可解析。
- **FR-010**: 重构 MUST NOT 改变保留功能的用户可见行为：CLI 命令集合、环境变量、配置文件字段、退出码。
- **FR-011**: 每一批次 MUST 可独立回滚（单次提交只覆盖一个工作流，且通过全量校验）。
- **FR-012**: 类型规范 MUST 保持：生产代码禁止 `as any`；`feature()` MUST 保持 `import { feature } from 'bun:bundle'` 的标准写法（若该 flag 保留）。
- **FR-013**: 目录命名 MUST 统一：目录用 kebab-case 或既有惯例，禁止同层出现 `SessionMemory` / `sessionMemory` / `session-memory` 三种写法（当前存在）。
- **FR-014**: 重构产物 MUST 提供度量脚本或命令，可重复测量 LOC、超限文件数、flag 数、knip 报告数。

### Key Entities *(include if feature involves data)*

- **模块簇（Module Cluster）**: 一组承担单一职责的文件，含路径、行数、对外导出面、消费者数量。是「拆分 / 合并 / 删除」的最小决策单元。
- **删除登记项（Removal Record）**: 被删除或保留的文件/导出/flag，含类型、证据（引用计数、knip 报告）、决策（delete / keep / inline）、验证方式。
- **CLI 契约面（CLI Surface）**: 命令、子命令、flag、环境变量、退出码、stdout 结构。重构的不变量集合。
- **度量基线（Baseline Metrics）**: LOC、文件数、超限文件数、flag 数、knip 各计数，用于每批次前后对比。

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `src/` + `packages/` 总行数从 713,976 降到 ≤500,000（降幅 ≥30%），且 452 个测试文件仍全通过。
- **SC-002**: 单文件 >1500 行的数量从 55（在范围内 52）降到 0；`src/utils/` 顶层扁平文件从 335 降到 ≤80。
- **SC-003**: feature flag 从 96 个降到 ≤45 个（默认关闭的实验 flag 从 61 个降到 ≤10 个），且剩余每个 flag 的引用点均有注释说明启用条件。
- **SC-004**: `bun run check:unused` 报告：未使用文件 0、未使用导出 ≤100、未使用依赖 0。
- **SC-005**: CLI 冒烟矩阵（`quickstart.md`）在重构前后的命令存在性与退出码完全一致，行为差异项为 0。
- **SC-006**: 新人定位实验（US1 独立测试）的平均定位时间较基线下降 ≥50%。
- **SC-007**: 文档路径校验通过率 100%（文档中出现的仓库路径全部存在）。

## Assumptions

- 本项目是「恢复核心功能、裁剪次要能力」的反编译产物，因此「删除多余功能」被解释为：删除**不可达代码**与**默认关闭的实验分支**，而不是删除已交付给用户的稳定功能。
- 用户认可「保留功能行为不变」优先于「代码更短」；当二者冲突时以行为不变为准，并在计划中显式记录取舍。
- 重构以分支 `001-repo-refactor` 为载体，分批提交；不要求一次性完成。
- 存在可用的自动校验基线（`bun run typecheck`、`bun test`、`bun run check:unused`、`bun run build`），否则以人工冒烟代替。
- `docs/` 与 `packages/cc-knowledge`、`packages/langfuse-dashboard` 等非运行时目录不参与代码重构，仅参与文档去重。
