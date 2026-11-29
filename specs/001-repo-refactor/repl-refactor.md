# REPL.tsx 重构专项计划（B3 深挖）

**Branch**: `001-repo-refactor` | **Date**: 2026-11-03 | **Parent**: [plan.md](./plan.md) B3

**范围**: 仅 `src/screens/REPL.tsx`（6751 行，全仓库最大文件）。本文件是把 `plan.md` B3 中「优先 REPL.tsx」一项展开为可直接执行的拆分设计。

---

## 1. 现状诊断（实测）

### 1.1 规模与构成

| 区域 | 行号区间 | 行数（估） | 内容 |
|---|---|---|---|
| import 块 | 1–510 | ~510 | 静态 import + 5 个 feature-gated 条件 require |
| 条件导入钩子 | 174–205 | ~30 | `useVoiceIntegration` / `VoiceKeybindingHandler` / `useFrustrationDetection` / `useAntOrgWarningNotification` / `getCoordinatorUserContext` |
| 后台/协作 hooks | 350–377 | ~28 | `useProactive` / `useScheduledTasks` / `useGoalContinuation` / `useMasterMonitor` / `useSlaveNotifications` / `usePipeIpc` / `usePipeRelay` / `usePipePermissionForward` / `usePipeMuteSync` / `usePipeRouter` |
| 模块级 UI 子组件 | 412–815 | ~403 | `AntModelSwitchCallout` / `shouldShowAntModelSwitch` / `UndercoverAutoCallout` / `TranscriptModeFooter` / `TranscriptSearchBar` / `AnimatedTerminalTitle` / `Screen` / `isForkBoilerplateTextBlock` / `isForkBoilerplateMessage` |
| 纯函数 | 836–861 | ~26 | `logLearningQueryEvent` |
| **`REPL` 组件本体** | 863–6751 | **~5900** | 约 200 个 state、约 50 个 handler、约 40 个 useEffect、`mainReturn` JSX（5918 起） |

### 1.2 反模式

1. **God Component**：`REPL` 一个函数同时承担「输入管理 / 查询编排 / 权限 / 消息渲染 / 滚动 / transcript / 会话恢复 / 本地 JSX 命令 / 语音 / spinner / 渲染树」11 类职责。
2. **隐式耦合**：内部 200+ 局部变量被 50 个 handler 交叉引用，任何拆分都必须保持这些闭包变量的「共享可见性」，这是拆分最难、最易出错之处。
3. **模块级代码与组件混放**：`TranscriptSearchBar`、`AnimatedTerminalTitle` 等本应是独立文件的组件，却和 `REPL` 的 import 混在同一个文件里。
4. **条件 require 的 `feature()`**：顶部 5 处 `feature('X') ? require(...) : fallback` 是合法三元位置，但拆分时**必须原样保留这个位置约束**（见 §5 门禁）。

### 1.3 拆分的核心矛盾

`REPL` 的 200 个局部变量本质是一个**没有显式边界的隐式「组件上下文」**。直接把它们分到不同 hook 会导致大量 prop/返回值双向传参，反而更难读。因此策略必须是：

> **先抽「有明确输入输出边界的叶子」**（模块级组件、纯函数、可独立成 hook 的副作用簇），**最后再动 `REPL` 的共享状态骨架**。

### 1.4 无用代码诊断（拆分前置，实测）

REPL.tsx 内有两类「无用代码」，必须在拆分前清理，否则会把死分支拆进新文件再删一遍。

**A. 默认关闭的 feature flag 分支（`feature('X')` 返回 false 的死分支）**

对照 `scripts/defines.ts` 的 `DEFAULT_BUILD_FEATURES`，REPL.tsx 内以下 flag 在默认构建中恒为 `false`：

| flag | 行号 | 判定 |
|---|---|---|
| `UDS_INBOX` | 361–375（5 处 pipe/monitor hooks） | defines.ts 已注释「构建后 nodejs 环境卡住」，死 flag → 整簇删除 |
| `PROACTIVE` | 350/356/2608/3223 等（`feature('PROACTIVE') \|\| feature('KAIROS')`） | 未进默认列表；且与默认开启的 `KAIROS` 并或，`feature('PROACTIVE')` 恒被短路 → 删除并简化为 `feature('KAIROS')` |
| `MESSAGE_ACTIONS` | 901 / 5952 / 6580 | 未进默认列表 → 死分支 |
| `HOOK_PROMPTS` | 3064 | 未进默认列表 → 死分支（`requestPrompt` 参数恒为 `undefined`） |
| `CONTEXT_COLLAPSE` | 4655 | defines.ts 已注释「实现是空壳 stub」→ 删除分支 |

> 这些 flag 的删除属于**死代码清理**而非行为变更：它们在默认构建中本就关闭（spec FR-003 / FR-004、Edge Cases 第 5 条）。删除后必须跑 `bun run build` 验证 `feature()` 位置约束未被破坏。

**B. 残留注释 / 已删功能的痕迹**

| 位置 | 内容 | 处置 |
|---|---|---|
| 481、6018 | `// WebBrowserPanel removed — browser-lite, no panel` | 删除注释与空占位 |
| 490 | `// Session manager removed - using AppState now` | 删除 |
| 5689 | `// fall through to the legacy render` | 确认 legacy 分支是否仍可达，可达则删注释、不可达则删分支 |
| 3987、4004 | `TODO: Simplify ...` / `TODO: Once onSubmit supports ...` | 评估后内联或转 issue |

**C. 未使用 import（import 块 510 行）**

`bun run check:unused`（knip）与 Biome `noUnusedImports` 对 REPL.tsx 单文件跑一遍。删除死分支后必然暴露一批不再被引用的 import；**先删死代码、再清 import**，避免删了 import 又被死分支引用。

---

## 2. 目标架构

```text
src/screens/repl/
├── REPL.tsx                    # 薄编排器：只保留共享 state + 组合 hooks + 拼装 mainReturn（目标 ≤800 行）
├── components/                 # 纯展示子组件（无状态或 props-only）
│   ├── AnimatedTerminalTitle.tsx
│   ├── TranscriptSearchBar.tsx
│   ├── TranscriptModeFooter.tsx
│   ├── AntModelSwitchCallout.tsx
│   ├── UndercoverAutoCallout.tsx
│   └── ForkBoilerplate.tsx      # isForkBoilerplateTextBlock / isForkBoilerplateMessage
├── hooks/                      # 可复用自定义 hooks（组合式）
│   ├── conditional-imports.ts    # 5 个 feature-gated require（原样迁移，不动位置约束）
│   ├── useProactive.tsx
│   ├── usePipeSync.tsx           # usePipeIpc/Relay/PermissionForward/MuteSync/Router
│   ├── useMonitors.tsx           # useMasterMonitor / useSlaveNotifications
│   ├── useVoice.tsx              # voice + voiceIntegrationResult + VoiceKeybindingHandler
│   └── useSpinner.tsx            # pickNewSpinnerTip / stopHookSpinnerSuffix / showSpinner 派生
├── submission/                 # 查询/提交编排（有副作用，依赖 onQuery/onSubmit 闭包）
│   ├── useSubmit.tsx
│   ├── useQuery.tsx             # onQuery + onQueryImpl + onQueryEvent
│   └── useBackgroundQuery.tsx
├── permissions/                # 权限与工具确认
│   ├── useToolPermission.tsx    # canUseTool / getToolUseContext / setToolPermissionContext / setToolUseConfirmQueue
│   └── useSandboxAsk.tsx        # sandboxAskCallback / requestPrompt
├── messages/                   # 消息显示与管理
│   ├── useMessageDisplay.tsx    # displayedMessages / displayedAgentMessages / cappedMessages / deferredMessages
│   └── useMessageActions.tsx    # messageActionCaps / messageActionHandlers / restoreMessageSync / rewindConversationTo
├── transcript/                 # transcript 与搜索
│   ├── useTranscript.tsx        # inTranscript / handleEnterTranscript / handleExitTranscript / transcriptMessages / transcriptReturn
│   └── useSearch.tsx            # searchOpen/Query/Count/Current + onSearchMatchesChange
├── session/                    # 会话恢复与远程
│   ├── useSessionResume.tsx     # resume / handleRemoteInit / handleRestoreMessage
│   └── useRemoteSession.tsx     # remoteSession / directConnect / sshRemote / assistantHistoryResult
├── scroll/                     # 滚动与 divider
│   └── useScroll.tsx            # composedOnScroll / repinScroll / jumpToNew / unseenDivider / maybeLoadOlder
└── local-jsx/                  # 本地 JSX 命令
    └── useLocalJsxCommand.tsx   # toolJSX / setToolJSX / localJSXCommandRef / isLocalJSXCommand
```

**约束**：不新增 workspace 包；不改 `src/screens/REPL.tsx` 对外导出面（`REPL`、`Screen`、`Props` 等被外部 import 的符号保持可解析，用 re-export 过渡）。

---

## 3. 拆分方案（批次，每批可独立回滚）

### 批次 R0 —— 删除无用代码（拆分前置，必须先做）

在 R1–R4 拆分之前，先按 §1.4 清单清理 REPL.tsx 内部死代码，理由同父计划 B1→B3 依赖（**先清死分支，否则会把死代码拆进新文件再删一遍**）：

1. 删除默认关闭的死 flag 分支：`UDS_INBOX`（整簇）、`MESSAGE_ACTIONS`、`HOOK_PROMPTS`、`CONTEXT_COLLAPSE`，并将 `feature('PROACTIVE') || feature('KAIROS')` 简化为 `feature('KAIROS')`。
2. 删除残留注释与空占位（§1.4-B）。
3. 清理随之暴露的未使用 import（§1.4-C）。
4. 每删一个 flag 分支后立即 `bun run build` 验证（`feature()` 位置约束 tsc 不可见）。

**门禁**：`bun run typecheck` + `bun run build` + `bun test` + `bun run check:unused`（unused 文件/导出不增）。

> R0 与父计划的 B1/B2（全仓库死代码与 flag 收缩）共享判定口径，但本批只落在 `src/screens/REPL.tsx` 单文件范围内，先于拆分执行。

### 批次 R1 —— 抽出模块级叶子（零风险，不改 `REPL` 本体）

把与 `REPL` 无闭包依赖的模块级代码移到 `repl/components/` 与 `repl/hooks/`：

| 目标文件 | 源行号 | 内容 |
|---|---|---|
| `components/AnimatedTerminalTitle.tsx` | 731–768 | `TITLE_*` 常量 + `AnimatedTerminalTitle` |
| `components/TranscriptSearchBar.tsx` | 614–730 | `TranscriptSearchBar` |
| `components/TranscriptModeFooter.tsx` | 538–613 | `TranscriptModeFooter` |
| `components/AntModelSwitchCallout.tsx` | 412–417 | `AntModelSwitchCallout` + `shouldShowAntModelSwitch` |
| `components/UndercoverAutoCallout.tsx` | 418–~425 | `UndercoverAutoCallout` |
| `components/ForkBoilerplate.tsx` | 821–835 | `isForkBoilerplateTextBlock` / `isForkBoilerplateMessage` / `FORK_BOILERPLATE_OPEN_TAG` |
| `hooks/conditional-imports.ts` | 174–205 | 5 个 feature-gated require + 类型 |
| `hooks/useProactive.tsx` | 350–356 | `proactiveModule` + `useProactive` + `useScheduledTasks` + `useGoalContinuation` + `PROACTIVE_*` |
| `hooks/usePipeSync.tsx` | 367–377 | 5 个 pipe hooks |
| `hooks/useMonitors.tsx` | 361–364 | `useMasterMonitor` / `useSlaveNotifications` |

`REPL.tsx` 顶部改为 `export { X } from './repl/components/X.js'` 等 re-export，保证外部调用方零改动。

**门禁**：`bun run typecheck` + `bun run build`（因触及 `feature()` require）。

### 批次 R2 —— 抽出可独立 hook 的副作用簇（中风险）

这些簇的输入输出可显式定义，抽出后 `REPL` 调用 `const { ... } = useXxx(...)`：

| 目标文件 | 源函数（行号） | 抽出的「输入/输出」边界 |
|---|---|---|
| `hooks/useSpinner.tsx` | `pickNewSpinnerTip`(1903)、`stopHookSpinnerSuffix`(5318) | in: `theme`/`bashTools`/`messages`/`readFileState`；out: `spinnerTip`/`stopHookSpinnerSuffix` |
| `local-jsx/useLocalJsxCommand.tsx` | `toolJSX`(1350)、`setToolJSX`(1378)、`localJSXCommandRef`(1361) | in: `setAppState`/`setMessages`；out: `toolJSX`/`setToolJSX`/`isLocalJSXCommand` |
| `scroll/useScroll.tsx` | `composedOnScroll`(1622)、`repinScroll`(1592)、`jumpToNew`(1575)、`unseenDivider`(1584)、`maybeLoadOlder`(1620) | in: `scrollRef`/`messages`/`setCursor`；out: 滚动回调 |
| `transcript/useSearch.tsx` | `searchOpen`(5397) 等 + `onSearchMatchesChange`(5401) | in/out 均为局部 state，边界清晰 |
| `messages/useMessageDisplay.tsx` | `displayedMessages`(5678)、`displayedAgentMessages`(5618)、`cappedMessages`(1654) | in: `messages`/`agentDefinitions`；out: 派生数组 |

**门禁**：同上 + 对应测试。

### 批次 R3 —— 抽出查询编排与权限（高风险，最内层）

`onSubmit`/`onQuery`/`onQueryImpl`/`onQueryEvent` 与 `canUseTool`/`getToolUseContext` 交叉最重，**必须作为「参数对象 + 返回值对象」整体搬运**，不能只搬函数体：

| 目标文件 | 源函数（行号） |
|---|---|
| `submission/useQuery.tsx` | `onQuery`(3676) + `onQueryImpl`(3367) + `onQueryEvent`(3185) |
| `submission/useSubmit.tsx` | `onSubmit`(4030) + `executeQueuedInput`(4857) + `handleIncomingPrompt`(5044) |
| `submission/useBackgroundQuery.tsx` | `handleBackgroundQuery`(3094) + `handleBackgroundSession`(3177) |
| `permissions/useToolPermission.tsx` | `canUseTool`(2918) + `getToolUseContext`(2929) + `setToolPermissionContext`(2879) + `setToolUseConfirmQueue`(1421) |
| `permissions/useSandboxAsk.tsx` | `sandboxAskCallback`(2728) + `requestPrompt`(2920) |
| `session/useSessionResume.tsx` | `resume`(2156) + `handleRestoreMessage`(4734) |
| `session/useRemoteSession.tsx` | `remoteSession`(1746) + `directConnect`(1759) + `sshRemote`(1770) + `handleRemoteInit`(1733) |

**建议顺序**：先 R3-a（权限，相对独立）→ R3-b（session）→ R3-c（submission，最深）。

### 批次 R4 —— 收敛 `REPL` 为薄编排器

前三批完成后 `REPL` 本体只剩：共享 state 声明 + hook 组合 + `mainReturn`（5918）渲染树 + 剩余 useEffect。此批将 `mainReturn` 拆成 `render/` 下若干子组件（`PermissionOverlay`、`TranscriptPane`、`PromptPane`、`BottomBar`），并把 `REPL.tsx` 压到 ≤800 行。

**不拆的**：`mainReturn` 顶层那些 `feature()` 条件分支（VOICE_MODE / MESSAGE_ACTIONS / BUDDY）保持原位，避免触发编译期宏位置约束。

---

## 4. 迁移策略（关键规则）

1. **re-export 过渡**：每拆出一个符号，在原 `REPL.tsx` 顶部加 `export { X } from './repl/.../X.js'`，调用方（约 40+ 处 `import { REPL, Screen } from '../screens/REPL.js'`）零改动。
2. **改名单独提交**：任何目录/文件名变更与「移动代码」分两个 commit，保证 `git diff` 可评审、可回滚（FR-011）。
3. **共享状态骨架最后动**：R1–R3 期间 `REPL` 仍持有全部 state，只有 R4 才把它降为纯组合。
4. **禁止并行改多处**：每批只迁移一个领域簇，跑完门禁再进下一批。
5. **`feature()` 位置不变式**：拆分 `conditional-imports.ts` 时，5 个 `feature('X') ? require(...) : fallback` 必须**原样平移到新文件**，不改成 `if`/独立变量——`feature()` 是 Bun 编译期宏，位置受限（见 AGENTS.md）。

---

## 5. 门禁与验证

每批完成必须依次通过（与父 plan 一致）：

```bash
bun run typecheck          # 零错误
bun run build              # 真实构建，覆盖 tsc 看不见的 feature() 位置约束（必跑，typecheck 通过≠通过）
bun test                   # 全量 452 测试文件不回归
bun run check:unused       # 未产生新的 unused 文件/导出
```

**R0 单文件检查**：`bunx biome lint src/screens/REPL.tsx`（含 `noUnusedImports`）+ `bun run check:unused`，确认死代码删除后 unused 计数下降、不新增。

**专项冒烟**（REPL 行为不变，对应 spec SC-005）：

```bash
echo "say hello" | bun run src/entrypoints/cli.tsx -p     # headless 管道
bun run dev                                                # 交互 TUI 正常渲染
```

**度量**（spec FR-014 / SC-002）：拆分前后对比 `src/screens/REPL.tsx` 行数（6751 → ≤800），`src/screens/repl/` 单文件 ≤1500 行、单目录文件数 ≤20（US1）。

---

## 6. Constitution Check（本专项）

沿用父 plan 的 Gate 结论（`.specify/memory/constitution.md` 为空模板，门禁来自 AGENTS.md + spec 可测需求）：

| Gate | 判定 | 本专项依据 |
|---|---|---|
| G1 类型零错误 | ✅ | 拆分纯移动，re-export 保导出面，tsc 强制 |
| G2 纯结构性变更 | ✅ | 只移动/拆分，不改业务逻辑 |
| G3 无 `as any` | ✅ | 沿用既有类型；hook 参数对象用显式 interface |
| G4 flag 标准写法 | ✅ | `conditional-imports.ts` 原样保留三元 require |
| G5 Bun 约束 | ✅ | 不引入 Node-only API；`bun run build` 门禁 |
| G6 每批可回滚 | ✅ | R1–R4 各批独立提交 |
| G7 测试不减少 | ✅ | 无测试随 REPL 拆分被删（REPL 无专属测试文件，靠全量测试 + 冒烟覆盖） |
| G8 死代码可证明 | ✅ | R0 删除的 flag 均在 `defines.ts` 默认关闭或已注释禁用（FR-002/FR-003/FR-004、Edge Case 5），删除属死代码清理非行为变更 |

**结论**：无新增违反项；无 `Complexity Tracking` 条目。R0 死代码删除受 FR-002（未引用删除）/ FR-003（未引用导出删除）/ FR-004（flag 收敛）约束，判定口径与父计划 B1/B2 一致。

---

## 7. 已知风险与对策

| 风险 | 对策 |
|---|---|
| `REPL` 闭包变量交叉引用导致拆分后传参爆炸 | 采用「参数对象 + 返回值对象」整体搬运（R3），不逐个 prop 传 |
| 触及 `feature()` 误改位置导致 `tsc` 假通过 | 每批强制 `bun run build`，不看 typecheck 就下结论 |
| 40+ 调用方 import 面漂移 | re-export 过渡，`exportSurface` 前后相等（tsc 强制） |
| 拆分后出现循环 import | 子模块只允许「依赖 `REPL.tsx` 的公共类型」单向引用，禁止回指 |
