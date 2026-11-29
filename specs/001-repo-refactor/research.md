# Phase 0 Research — 仓库重构决策记录

**Feature**: `001-repo-refactor` | **Date**: 2026-11-03

Technical Context 中无 `NEEDS CLARIFICATION` 项：语言、运行时、测试、构建、平台均由仓库既有配置确定。以下 7 项为「怎么做」层面的关键决策，全部基于 2026-11-03 的实测数据。

---

## R1. 死代码判定：knip 候选池 + 三层复核

**Decision**: 以 `bun run check:unused`（knip）输出为**候选池**，删除前必须通过三层复核：①静态引用搜索（含 `scripts/`、`build.ts`、`package.json`）；②动态加载点检查（`Bun.build` 入口/chunk、`mock.module` 路径、`bun:bundle` 条件导入、skills 资源 `?raw`/`import.meta`）；③删除后 `typecheck + test + build` 三绿。任一复核失败则该文件进入「保留白名单」。

**Rationale**: knip 对 Bun 宏、动态 import、构建入口的识别不完整，直接自动删除会打断构建。实测已发现假阳性：`src/entrypoints/cli.tsx` 被 knip 标为 unused，但它是 `scripts/dev.ts` 与 `Bun.build()` 的真实入口。

**Alternatives considered**:
- *纯 knip 自动删除*：会删掉构建入口与 `scripts/postinstall.cjs`，直接产出不可运行仓库。
- *纯手工 `grep` 审阅*：2,374 个源文件下不可行，且无法发现「仅被自身测试引用」的孤立模块。

**实测证据**:

| 类别 | 数量 | 典型项 |
|---|---|---|
| 未引用文件 | 43 | `src/components/AutoUpdater.tsx`、`src/commands/cost/cost.ts`、`src/utils/statsCache.ts` |
| 未引用导出 | 1,379 | `src/utils/teammateMailbox.ts` 中 8 个 message 类型、`src/utils/telemetry/*` 多个类型 |
| 未引用导出类型 | 704 | 同上 |
| 未使用依赖 | 37 | 主要集中在 `packages/remote-control-server`（前端依赖被误判，需单独确认） |
| 未使用 devDeps | 27 | `asciichart`、`bidi-js`、`emoji-regex`、`wrap-ansi` 等 |
| 未解析 import | 28 | 26 个为 `src/skills/bundled/claude-api/**/*.md`（需确认是否随构建打包）、2 个为 `./hunter.js`、`./runSkillGenerator.js`（生成产物） |

**已知假阳性（必须排除）**:
- `src/entrypoints/cli.tsx` — 真实入口（`scripts/dev.ts`、`build.ts`）
- `scripts/postinstall.cjs`、`scripts/setup-chrome-mcp.mjs` — `package.json` 的 `files` 与 `postinstall` 引用
- `tests/mocks/*.ts` — 通过 `mock.module()` 字符串路径加载
- `packages/remote-control-server` 的 React/Radix 依赖 — 该包有独立 Vite 构建，knip 未纳入其 workspace 配置
- `src/components/Stats.tsx` — 唯一消费者 `src/commands/stats/stats.tsx` 本身也未使用 → 属于**链式删除**，须整链一起删

---

## R2. feature flag 收缩：以 `DEFAULT_BUILD_FEATURES` 为保留基线

**Decision**: 保留 `scripts/defines.ts` 中 `DEFAULT_BUILD_FEATURES` 的全部条目（实测 **35 个**），作为「已交付能力」不裁剪。对**不在该数组**且全仓库引用 ≤2 处的 flag，逐个内联（保留分支为确定行为）或删除（保留 false 分支）；默认关闭但被用户命令 / 环境变量显式触发的 flag（如 `SKILL_LEARNING`、`TEAMMEM`）保留并在定义处注释触发方式。

**Rationale**: 这些 flag 是产品能力的运行时开关，不是死代码。把 35 个默认启用项当死代码删掉，会把「整理」变成「删除功能」，违反 FR-010。真正的冗余在于**默认关闭、几乎无人引用的实验分支**——它们既不可达又不表达意图。

**Alternatives considered**:
- *全删 flag、硬编码当前默认值*：代码最短，但会让 operator 失去灰度能力，且 `build.ts` / `scripts/dev.ts` 的 `FEATURE_*` 机制失效。
- *全留 flag*：96 个开关、37 个仅 1~2 处引用，读者无法判断哪条路径才是真实行为。

**实测证据**:

| 指标 | 数值 |
|---|---|
| 全仓库 distinct flag | 96 |
| `DEFAULT_BUILD_FEATURES` 启用 | 35 |
| 默认关闭 | 61 |
| 引用 ≤2 次 | 37（其中 `AUTOFIX_PR`、`ACP`、`AGENT_TRIGGERS_REMOTE` 属默认启用，不裁） |
| 引用最多的 flag | `KAIROS` 152、`TRANSCRIPT_CLASSIFIER` 95、`TEAMMEM` 51、`VOICE_MODE` 49、`BASH_CLASSIFIER` 49 |
| 典型删除候选 | `TORCH`(1)、`ABLATION_BASELINE`(1)、`SLOW_OPERATION_LOGGING`(1)、`PERFETTO_TRACING`(1)、`HOOK_PROMPTS`(1)、`OVERFLOW_TEST_TOOL`(2)、`POWERSHELL_AUTO_MODE`(2)、`NATIVE_CLIPBOARD_IMAGE`(2) |

**风险与缓解**: `feature()` 是 Bun 编译期宏，只能直接出现在 `if` 条件或三元条件位置；`tsc` 的 ambient 声明（`src/types/internal-modules.d.ts` 把它当作普通函数）**无法**捕获位置违规。因此 R2 的每一项改动都必须跑真实构建：

```bash
bun build --target=bun --production src/main.tsx   # 快速验证
bun run build                                       # 批次验收
```

---

## R3. 巨型文件拆分：导出面不变的 strangler 模式

**Decision**: 按「**先定导出面 → 内部按职责切分 → 原文件退化为 re-export**」的顺序拆分。每个超限文件产出 `foo/` 目录（`foo/index.ts` 保留原导出），调用方零改动；后续批次再逐步把调用方指向具体子模块并删除 re-export。批次内单文件上限 1500 行。

**Rationale**: `src/screens/REPL.tsx` 有 6,751 行、被大量组件/测试引用；一次性改所有 import 点会产生不可评审的巨型 diff，且无法单批回滚（违反 FR-011）。re-export 过渡让「拆分」与「改调用方」成为两个独立可验证的提交。

**Alternatives considered**:
- *一次性重写并全量改 import*：diff 数千行，评审无法发现行为漂移。
- *按行数机械对半切*：产生无职责边界的 `part1.ts` / `part2.ts`，可读性反而下降。

**拆分优先级**（行数 × 职责混杂度）:

| 优先级 | 文件 | 行数 | 拆分方向 |
|---|---|---|---|
| P0 | `src/screens/REPL.tsx` | 6,751 | `repl/`（输入、消息渲染、权限交互、快捷键、生命周期） |
| P0 | `src/utils/messages.ts` | 6,008 | `core/messages/`（归一化、构造、查询、token 估算） |
| P0 | `src/cli/print.ts` | 5,843 | `cli/print/`（headless 输出、SDK 流、格式化） |
| P0 | `src/main.tsx` | 5,685 | `entrypoints/cli/`（commander 定义、subcommand 注册、action 分发） |
| P1 | `src/utils/sessionStorage.ts` | 5,247 | `core/session/`（读写、迁移、锁、transcript） |
| P1 | `src/utils/hooks.ts` | 5,190 | `hooks/`（按 hook 类型分文件） |
| P1 | `src/utils/bash/bashParser.ts` + `ast.ts` | 4,432 + 2,679 | `utils/bash/parser/`（lexer、grammar、ast） |
| P1 | `src/utils/attachments.ts` | 4,078 | `core/attachments/`（来源、压缩、编码） |
| P2 | `src/services/api/claude.ts` | 3,585 | `services/api/anthropic/`（参数构建、流处理、重试） |
| P2 | `src/services/mcp/client.ts` | 3,453 | `services/mcp/client/`（连接、传输、工具发现） |
| P2 | 其余 43 个（范围内）>1500 行文件 | 1.5k–3.3k | 见 `data-model.md` 的模块簇表 |

---

## R4. `src/utils/` 归位：先删后分，按「有无 IO / 是否跨域」二分

**Decision**: 顺序不可颠倒——**先完成 R1 删除**，再归位（否则会给待删文件搬家）。归位规则：

1. 有副作用 / IO / 进程 / 网络 → `src/services/<domain>/`
2. 无副作用且跨域复用（message、attachment、context 处理）→ `src/core/<domain>/`
3. 无副作用且单一领域 → `src/utils/<domain>/`
4. 只在 `utils/` 顶层保留真正的「无处归类的小工具」，上限 80 个文件

目录名统一 kebab-case（`session-memory/`，不是 `SessionMemory/`）；已有 PascalCase 目录（`src/services/SessionMemory/`、`src/services/AgentSummary/`、`src/services/MagicDocs/`、`src/services/PromptSuggestion/`）在批次 B4 一次改名。

**Rationale**: `utils/` 现状是 775 文件 / 225,065 行，其中 335 个是顶层扁平 `.ts`。它不是「工具目录」，而是「没想好放哪的目录」。仅按领域分子目录而不做 IO/纯函数二分，会把 6,008 行的 `messages.ts` 和 10 行的 `userAgent.ts` 并列，问题原样保留。

**Alternatives considered**:
- *只加子目录、不改语义*：改动最小，但读者仍无法判断一个模块能否在纯环境调用。
- *按文件名字母序分组*：无信息量。

**实测证据**: `src/utils/` 775 文件 / 225,065 行；顶层扁平 `.ts` 335 个；子目录最大者为 `__tests__/`(109)、`plugins/`(44)、`computerUse/`(34)、`permissions/`(32)、`swarm/`(28)、`model/`(26)、`bash/`(23)、`settings/`(21)、`hooks/`(18)、`shell/`(12)。

---

## R5. provider 兼容层收敛：`@ant/model-provider` 为唯一转换层

**Decision**: 请求/响应格式转换（消息转换、工具转换、流适配、模型映射、usage 归一）只允许存在于 `packages/@ant/model-provider`。`src/services/api/{openai,gemini,grok}` 只保留：客户端构造与认证、请求编排、错误映射、provider 特有开关。发现第二份转换实现即视为缺陷，迁移到包内并删除。

**Rationale**: 该包已经是实际复用点——`src/services/api/openai/index.ts` 从 `@ant/model-provider` 导入 `anthropicMessagesToOpenAI` / `adaptOpenAIStreamToAnthropic` / `anthropicToolsToOpenAI` / `resolveOpenAIModel`，`grok/index.ts` 复用同一流适配器，`openaiShared.ts` 的注释也自述「复用同一批 adapters」。残留的重复实现会让「改一处、漏一处」成为常态。

**Alternatives considered**:
- *反向合并：全部放回 `src/services/api`*：会让 3 个 provider 与 Anthropic 主客户端挤在同一层，且已有包边界被废弃。
- *保留双份、仅加注释*：注释不能阻止漂移。

**实测证据**: `src/services/api/` 38 文件 / 14,592 行（含 `openai/`、`gemini/`、`grok/` 三个子层 + `claude.ts` 3,585 行）；`packages/@ant/model-provider/src/` 已有 `providers/{openai,gemini,grok}` + `shared/{openaiStreamAdapter,openaiConvertMessages,openaiConvertTools,openaiUsage}.ts` 及各自测试。

---

## R6. 门禁：`typecheck` 不够，必须加 `build` + CLI 冒烟

**Decision**: 每批次固定五道门禁，顺序执行并全部留痕：

```bash
bun run typecheck                                    # 1. 类型
bun test                                             # 2. 452 个测试文件
bun run check:unused                                 # 3. 死代码计数不回升
bun run build                                        # 4. feature() 宏与 chunk 完整性
bash specs/001-repo-refactor/scripts/smoke.sh        # 5. CLI 契约面冒烟（见 quickstart.md）
```

**Rationale**: ①`tsc` 无法验证 `feature()` 的位置约束（ambient 声明把它当普通函数），只有真实 `bun build` 会失败；②`knip` 的计数是「删除是否真的生效」的唯一客观信号；③纯结构性重构最危险的失败模式是「CLI 命令悄悄消失」，类型系统不覆盖。

**Alternatives considered**: 只跑 `typecheck + test`——会把 `feature()` 误用与命令注册丢失一起漏到发布。

**实测证据**: 当前工作区 `bun run typecheck` 已失败（`src/services/api/openai/index.ts(584,1): error TS1005: '}' expected.`，由未提交的重复 `if` 行引起），耗时 11.5s。这直接证明「基线不可信时门禁无意义」，故 B0 必须先修复。

---

## R7. 文档单一事实源

**Decision**: `AGENTS.md` 为唯一内容源；`CLAUDE.md` 改为 2 行导入（`@AGENTS.md`），不再各自维护。校订时逐条核验路径存在性；删除与工程无关的根目录 Markdown（`Friends.md`、`progress.md`、`DEV-LOG.md` 归档到 `docs/` 或删除）。`src/**/*.md` 的 Q&A 文档（16 个）保留但需在 `AGENTS.md` 中登记命名约定。

**Rationale**: 两份文档已经分叉（421 行 vs 357 行，第 7 行、第 50 行表述不同），且 `AGENTS.md` 提到三个**不存在的路径**：`src/ink.ts`、`src/tools/shared/`、`packages/swarm`。对 AI agent 而言，错误路径会导致每次修改都基于幻觉，成本高于文档缺失。

**Alternatives considered**:
- *两份都保留、手工同步*：已证明会分叉。
- *只删 `AGENTS.md`*：CodeBuddy/其他 agent 依赖该文件名。

**实测证据**: `CLAUDE.md` 421 行、`AGENTS.md` 357 行且内容分叉；`src/ink.ts` 不存在（Ink 在 `packages/@ant/ink`，包名 `@anthropic/ink`）；`src/tools/` 不存在（工具在 `packages/builtin-tools`）；`packages/swarm` 不存在（swarm 在 `src/utils/swarm`）。

---

## 保留白名单（不删除，需在实施中逐项确认）

| 项 | 类型 | 保留理由 |
|---|---|---|
| `src/entrypoints/cli.tsx` | 文件 | `build.ts` / `scripts/dev.ts` 的真实入口（knip 假阳性） |
| `scripts/postinstall.cjs`、`scripts/setup-chrome-mcp.mjs` | 文件 | `package.json` `files` / `postinstall` 引用 |
| `tests/mocks/*` | 文件 | 经 `mock.module()` 字符串路径加载 |
| `src/skills/bundled/claude-api/**/*.md` | 资源 | 随 skills 打包的内置文档，import 由打包器解析 |
| `packages/remote-control-server` 前端依赖 | 依赖 | 该包有独立 Vite 构建，knip 未覆盖 |
| `DEFAULT_BUILD_FEATURES` 35 项 | flag | 已交付能力的运行时开关 |
| `packages/@ant/model-provider` | 包 | 唯一的 provider 转换层（R5 的收敛目标） |
| `packages/remote-control-server` | 包 | 独立部署单元，不参与 CLI 重构 |

## 残余风险

1. **不可达但被 PR 引用的代码**：如果删除的 flag 分支有上游设计文档承诺（如 `docs/jira/AUTOFIX-PR-001.md` 承诺 `AUTOFIX_PR` 默认开启），删除会与文档冲突 → 处理方式：先改文档再删代码，或保留并补注释。
2. **测试随死代码一起消失**：允许删除「仅测试被删模块」的用例，但净删除测试数需在批次报告中列出，防止用删测试凑指标。
3. **拆分后循环依赖**：`messages.ts` 这类枢纽文件拆分若引入 `core ↔ services` 环，`Bun.build` 会出现循环 chunk → 以 `contracts/module-boundaries.md` 的依赖方向规则约束，并在批次 4 用 `bun run check:bundle` 验证。
4. **性能回归**：入口层拆分可能增加模块加载数，影响 `--version` 快路径 → 冒烟脚本需测量 `--version` 与 `--help` 的冷启动耗时。
