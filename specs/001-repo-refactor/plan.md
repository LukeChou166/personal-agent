# Implementation Plan: 仓库重构（结构清晰 / 易读 / 简洁 / 删除多余功能）

**Branch**: `001-repo-refactor` | **Date**: 2026-11-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-repo-refactor/spec.md`

## Summary

目标：把反编译产物整理成「结构可预测、文件可通读、只留可达功能」的仓库。技术路线不是重写，而是**五类外科手术**：

1. **恢复绿色基线**——当前工作区 3 处误改已破坏 `tsc`（`src/services/api/openai/index.ts` 重复 `if` 分支、`src/utils/toolResultStorage.ts` 的 `learninLog('')`、`src/query.ts` 的无意义行尾注释）。没有绿色基线，后续所有「改完仍通过」的判断都不可信。
2. **删死代码**——按 `knip` 证据删除 43 个未引用文件、降 80% 未引用导出（现 1379 + 704）、清 37 + 27 个未使用依赖。
3. **收缩实验分支**——96 个 feature flag 收敛到 ≤45 个（`scripts/defines.ts` 中默认启用的 35 个视为已交付能力保留），37 个「引用 ≤2 次」且默认关闭的 flag 逐个内联或删除。
4. **拆分巨型文件**——55 个 >1500 行的文件（范围内 52，最大 `src/screens/REPL.tsx` 6751 行）按职责切分，导出面保持不变以隔离风险。
5. **收敛重复层**——provider 转换逻辑统一到 `packages/@ant/model-provider`；`src/utils/` 335 个扁平文件按领域归位；`AGENTS.md` / `CLAUDE.md` 合并为单一事实源。

每一批次独立可回滚，且必须通过同一套门禁：`typecheck` → `bun test` → `check:unused` → `build` → CLI 冒烟。

## Technical Context

**Language/Version**: TypeScript 6.0（`tsc --noEmit`，strict），TSX + React 19（`react-jsx`），运行于 Bun ≥1.3.0（非 Node；产物兼容 Node）

**Primary Dependencies**: Bun 内置（`Bun.build` / `bun:test` / `bun:ffi` / `bun:bundle`）、React 19 + `react-compiler-runtime`、`@anthropic-ai/sdk`、`zod` v4、`commander`、自研 Ink fork（`packages/@ant/ink`，包名 `@anthropic/ink`）、Biome（lint/format）、knip（死代码检测）

**Storage**: 本地文件系统 —— `~/.claude/` 下 JSON/JSONL（settings、sessions transcript、history、stats）；无数据库

**Testing**: `bun:test`（452 个测试文件；`src/**/__tests__/` 就近放置 + `tests/integration/` 4 个集成文件 + `tests/mocks/`）

**Target Platform**: macOS / Linux / Windows 终端 TUI + headless `-p` / SDK 模式；产物 `dist/cli-node.js`、`dist/cli-bun.js`

**Project Type**: 单仓库 + Bun workspaces 多包（`packages/*`、`packages/@ant/*`）的 CLI 应用

**Performance Goals**: 启动路径不回归（`--version` 零模块加载快路径、`--help` 不加载主 CLI）；单次 `bun run typecheck` ≤15s（当前基线 11.5s）；`bun run build` 不得因拆分产生循环 chunk

**Constraints**:
- `feature()` 是 Bun 编译期宏，只能直接出现在 `if` / 三元条件位置；`tsc` 与 IDE 诊断无法捕获误用，**任何触及 `feature()` 的改动必须用真实 `bun build` 验证**
- 单文件 ≤1500 行；`src/utils/` 顶层扁平文件 ≤80
- 保留功能的 CLI 契约面（命令 / 环境变量 / 配置字段 / 退出码）零变更
- 生产代码禁止 `as any`，类型收窄用守卫或 `as unknown as T`

**Scale/Scope**: 3,565 个 git 跟踪文件；`src/` 2,374 文件 / 558,020 行，`packages/` 853 文件 / 155,956 行，合计 713,976 行；96 个 feature flag；`src/utils/` 一个目录 775 文件 / 225,065 行

**Baseline（实测，2026-11-03）**:

| 指标 | 当前值 |
|---|---|
| typecheck | **失败**（工作区未提交改动导致 `TS1005`） |
| 单文件 >1500 行 | 55 个（范围内 52；最大 6751） |
| `src/utils/` 扁平文件 | 335 |
| feature flag | 96 个（37 个引用 ≤2 次） |
| knip 未使用文件 / 导出 / 导出类型 | 43 / 1379 / 704 |
| knip 未使用依赖 / devDeps | 37 / 27 |
| 未解析 import | 28（26 个为 skills 内 `.md` 资源，2 个为 `.js` 生成产物） |
| TODO / not implemented 标记 | 85 |

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

`.specify/memory/constitution.md` **仍为未填充模板**（无 ratified 版本、无原则定义）。按「不臆造宪法」原则，本节门禁由**仓库既有强制约定**（`AGENTS.md`）与本 spec 的可测需求共同构成，并标注来源。

| Gate | 来源 | 判定 | 说明 |
|---|---|---|---|
| G1 类型零错误 | AGENTS.md「tsc must pass」 | ✅ PASS（设计层面） | 设计不引入新类型；但**当前基线已红**，批次 0 必须先修复，否则 G1 不可执行 |
| G2 纯结构性变更 | spec FR-010 | ✅ PASS | 所有工作流只做删除 / 内联 / 移动 / 拆分，不改业务逻辑 |
| G3 生产代码无 `as any` | AGENTS.md 类型规范 | ✅ PASS | 拆分沿用既有类型；如需断言用 `as unknown as T` |
| G4 feature flag 标准写法 | AGENTS.md「新增功能的正确做法」 | ✅ PASS | 保留的 flag 维持 `import { feature } from 'bun:bundle'` + 直接条件位置 |
| G5 Bun 运行时约束 | AGENTS.md 架构 | ✅ PASS | 不引入 Node-only API；不替换构建管线 |
| G6 每批次可独立回滚 | spec FR-011 | ✅ PASS | 一个工作流一次提交，各自通过完整门禁 |
| G7 测试不减少 | spec SC-001 | ✅ PASS | 允许随死代码删除其专属测试；净测试文件数不得低于 452 − 已删文件对应测试数，且核心链路覆盖不减 |
| G8 文档可解析 | spec FR-009 | ✅ PASS | 校订后所有路径引用存在 |

**Gate 结论**: 无违反项。唯一阻断是**外部基线红灯（G1 前置）**，归属批次 0 而非设计缺陷，故不触发 `Complexity Tracking`。

**Post-Design 复核（Phase 1 完成后）**:

| Gate | 复核依据 | 结论 |
|---|---|---|
| G1 类型零错误 | `contracts/module-boundaries.md` 只约束依赖方向与命名，`data-model.md` 未引入运行时类型 | ✅ PASS |
| G2 纯结构性变更 | `quickstart.md` 的验收指标全部为「文件数 / 行数 / 引用计数 / 命令存在性」，无行为断言变化 | ✅ PASS |
| G3 无 `as any` | 拆分采用 re-export 过渡，`exportSurface` 前后必须相等（由 `tsc` 强制） | ✅ PASS |
| G4 flag 标准写法 | `contracts/env-and-config.md` 明确保留 `FEATURE_<NAME>` 注入机制，`defines.ts` 仍为权威 | ✅ PASS |
| G5 Bun 约束 | `quickstart.md` 门禁强制 `bun run build`，覆盖 `tsc` 看不到的 `feature()` 位置约束 | ✅ PASS（较 Phase 0 更强） |
| G6 可回滚 | `data-model.md` E5 批次状态机 + 「改名单独提交」 | ✅ PASS |
| G7 测试不减少 | `research.md` 残余风险 2 要求批次报告列出净删除测试数 | ✅ PASS |
| G8 文档可解析 | `research.md` R7 给出路径核验方法 | ✅ PASS |

**结论**：设计阶段未引入新违反项；无 `Complexity Tracking` 条目。

## Project Structure

### Documentation (this feature)

```text
specs/001-repo-refactor/
├── plan.md              # 本文件
├── research.md          # Phase 0：六项关键决策 + 实证依据 + 保留白名单
├── data-model.md        # Phase 1：模块簇 / 删除登记项 / 契约面 / 度量基线
├── quickstart.md        # Phase 1：批次执行与验证指南
├── contracts/
│   ├── cli-surface.md   # CLI 命令 / flag / 退出码契约
│   ├── env-and-config.md# 环境变量与配置文件契约
│   └── module-boundaries.md # 目录职责与依赖方向规则
└── tasks.md             # Phase 2 输出（/speckit.tasks，不在本命令生成）
```

### Source Code (repository root)

现状问题集中在这几处：`src/utils/`（775 文件 / 225k 行，335 个扁平文件）、`src/components/`（418 文件）、`src/commands/`（392 文件）、`src/services/`（301 文件 / 88k 行，含 32 个子域），以及 21 个超 1500 行的文件。

**目标结构（重构后）**:

```text
src/
├── entrypoints/            # 唯一入口层：cli.tsx、main.tsx（拆分后 ≤800 行）、sdk/
├── screens/                # 顶层页面：REPL（拆分为 repl/ 子模块）、Doctor
├── components/             # 纯展示组件，按域分组（messages/ permissions/ prompt/ dialogs/）
├── commands/               # 一个子命令 = 一个目录，目录内 ≤20 文件
├── services/               # 有副作用的领域服务（api/ mcp/ compact/ auth/ telemetry/）
│   ├── api/                # 仅保留编排 + 客户端装配
│   └── ...
├── core/                   # 【新增】无副作用的领域内核：messages、context、attachments、history
├── state/                  # AppState 与 store
├── utils/                  # 只放跨域纯工具；顶层文件 ≤80，其余进子目录
│   ├── bash/  shell/  git/  settings/  permissions/  model/  ...
├── types/                  # 类型定义
└── ...

packages/@ant/model-provider/   # 唯一的 provider 转换层（openai/gemini/grok + shared adapters）
packages/builtin-tools/          # 内置工具实现
packages/@ant/ink/               # TUI 框架
packages/remote-control-server/  # 自托管 RCS（独立部署单元，不参与 src 重构）

tests/
├── integration/   mocks/   fixtures/
```

**Structure Decision**: 沿用「单仓库 + workspaces」形态，不引入新包、不改构建入口。新增一个 `src/core/` 层用于承载从 `src/utils/` 中析出的**无副作用领域内核**（`messages.ts` 6008 行、`attachments.ts` 4078 行、`context.ts` 等），使 `utils/` 回归「工具」语义、`services/` 回归「副作用」语义。所有拆分通过**保留原文件为薄 re-export** 过渡，保证调用方零改动、单批可回滚。

### 实施批次（对应 spec 工作流，非 tasks.md）

| 批次 | 主题 | 主要动作 | 阻断条件 |
|---|---|---|---|
| B0 | 恢复绿色基线 | 撤销/修正工作区 3 处误改；跑通 typecheck + test | 无 |
| B1 | 死代码与依赖 | knip 43 文件 / 2083 导出 / 64 依赖；28 个未解析 import 分类 | B0 |
| B2 | feature flag 收缩 | 37 个 ≤2 引用 flag 内联或删除；96 → ≤45（默认关闭 61 → ≤10） | B1（先清死代码再判 flag 是否仍被引用） |
| B3 | 巨型文件拆分 | 52 个（范围内）>1500 行文件，优先 `REPL.tsx` / `messages.ts` / `print.ts` / `main.tsx` | B1（死分支删完再拆，避免白拆） |
| B4 | utils 归位 + provider 收敛 | 335 → ≤80 扁平文件；`src/services/api/*` 只留编排 | B3（拆分后调用面已清晰） |
| B5 | 文档与仓库卫生 | `CLAUDE.md` 与 `AGENTS.md` 合一；删根目录临时 md；修 knip 配置 | B1–B4（文档描述最终结构） |

## Complexity Tracking

> 无 Constitution 违反项。以下为**有意保留的复杂度**，供评审确认。

| 保留项 | 为什么需要 | 更简单的方案为何被否决 |
|---|---|---|
| `src/core/` 新层 | `utils/` 已承载 225k 行，不引入分层则拆分后仍是无边界垃圾场 | 全部塞进 `services/` 会让「纯函数」与「IO」混层，重演当前问题 |
| 过渡期薄 re-export 文件 | 让「拆分」与「改调用方」解耦，单次提交可回滚 | 一次性改 200+ 导入点会让单次 diff 不可评审 |
| 保留 35 个默认启用的 feature flag | 这些是已交付能力（BRIDGE_MODE、DAEMON、VOICE_MODE 等）的运行时开关，删掉等于删功能 | 全删 flag 会把「裁剪」变成「行为变更」，违反 FR-010 |
| `packages/remote-control-server` 独立保留 | 独立部署单元（含自有 Web UI 与依赖树） | 并入 `src/` 会污染 CLI 依赖面，且其 24.7k 行不参与 CLI 启动 |
