# Phase 1 Data Model — 重构决策对象

**Feature**: `001-repo-refactor` | **Date**: 2026-11-03

本特性无运行时数据模型。以下「实体」是**重构过程的可追踪记录对象**，用于让删除/拆分/合并的每一项都可复核、可回滚。实施时以 Markdown 表格或 JSON 记录在批次报告中（不引入数据库、不新增运行时类型）。

---

## E1. ModuleCluster（模块簇）

决策的最小单元。一个簇 = 一组承担单一职责、应同生共死的文件。

| 字段 | 类型 | 说明 | 校验 |
|---|---|---|---|
| `id` | string | 稳定标识，如 `core.messages` | 唯一；kebab/dot 命名 |
| `paths` | string[] | 当前文件路径（相对仓库根） | 每项必须存在 |
| `loc` | number | 行数合计 | 由 `wc -l` 计算，不得手填 |
| `responsibility` | string | 一句话职责 | 必须含动词；不得出现「工具」「其他」等空词 |
| `layer` | enum | `entry \| screen \| component \| service \| core \| util \| type` | 决定目标目录（见 contracts/module-boundaries.md） |
| `io` | enum | `pure \| io \| ui` | `pure` 才允许进 `core/` 或 `utils/` |
| `exportSurface` | string[] | 对外导出名 | 拆分类簇必须声明，且拆分前后集合相等 |
| `consumers` | string[] | 引用方路径 | 数量用于评估拆分优先级 |
| `target` | string \| null | 目标路径或目录 | `delete` 时为 null |
| `status` | enum | 见下方状态机 | — |

**验证规则**

- `io = io` 的簇不得放在 `src/core/` 或 `src/utils/` 顶层。
- `status = split` 时，`exportSurface` 拆前拆后必须完全一致（由 `tsc` 保证）。
- 任一文件属于且仅属于一个簇（拆分后子模块可各自成簇）。

**状态转移**

```
keep ──▶ split ──▶ (子簇 keep)
  │        │
  │        └──▶ merged ──▶ keep
  ├──▶ merge ──▶ merged
  └──▶ delete ──▶ (removed)
```

| 转移 | 触发条件 | 守卫 |
|---|---|---|
| `keep → split` | `loc > 1500` 或 `responsibility` 含 >3 个「并且」 | 先完成 R1 死代码删除（避免白拆） |
| `keep → merge` | 与另一簇 `exportSurface` 重叠或职责同义 | 消费者改为指向保留方 |
| `keep → delete` | knip 未引用 + 三层复核通过 | 见 E2 |
| `split → merged` | 子模块稳定后 `index.ts` re-export 被移除 | 全部调用方已直连 |

**实例：超限簇（`loc > 1500`，均在范围内）**

| 簇 id | 主路径 | loc | layer | 目标 |
|---|---|---|---|---|
| `screen.repl` | `src/screens/REPL.tsx` | 6751 | screen | `src/screens/repl/` |
| `core.messages` | `src/utils/messages.ts` | 6008 | core | `src/core/messages/` |
| `cli.print` | `src/cli/print.ts` | 5843 | entry | `src/cli/print/` |
| `entry.main` | `src/main.tsx` | 5685 | entry | `src/entrypoints/cli/` |
| `core.session-storage` | `src/utils/sessionStorage.ts` | 5247 | core | `src/core/session/` |
| `util.hooks` | `src/utils/hooks.ts` | 5190 | service | `src/services/hooks/` |
| `tool.computer-use` | `packages/@ant/computer-use-mcp/src/toolCalls.ts` | 4474 | service | 同包内 `toolCalls/` |
| `util.bash-parser` | `src/utils/bash/bashParser.ts` | 4432 | util | `src/utils/bash/parser/` |
| `core.attachments` | `src/utils/attachments.ts` | 4078 | core | `src/core/attachments/` |
| `service.api-anthropic` | `src/services/api/claude.ts` | 3585 | service | `src/services/api/anthropic/` |
| `service.mcp-client` | `src/services/mcp/client.ts` | 3453 | service | `src/services/mcp/client/` |
| `util.plugin-loader` | `src/utils/plugins/pluginLoader.ts` | 3305 | service | `src/services/plugins/loader/` |
| `command.insights` | `src/commands/insights.ts` | 3113 | component | `src/commands/insights/` |
| `bridge.main` | `src/bridge/bridgeMain.ts` | 2996 | service | `src/bridge/main/` |
| `util.bash-ast` | `src/utils/bash/ast.ts` | 2679 | util | `src/utils/bash/ast/` |
| `component.prompt-input` | `src/components/PromptInput/PromptInput.tsx` | 2650 | component | 同目录子组件 |
| `util.marketplace` | `src/utils/plugins/marketplaceManager.ts` | 2643 | service | `src/services/plugins/marketplace/` |
| `tool.bash-security` | `packages/builtin-tools/src/tools/BashTool/bashSecurity.ts` | 2629 | service | 同目录 `security/` |
| `tool.bash-permissions` | `packages/builtin-tools/src/tools/BashTool/bashPermissions.ts` | 2621 | service | 同目录 `permissions/` |
| `command.plugin-ui` | `src/commands/plugin/ManagePlugins.tsx` | 2504 | component | `src/commands/plugin/manage/` |
| `bridge.repl` | `src/bridge/replBridge.ts` | 2477 | service | `src/bridge/repl/` |
| `service.mcp-auth` | `src/services/mcp/auth.ts` | 2465 | service | `src/services/mcp/auth/` |
| `component.settings-config` | `src/components/Settings/Config.tsx` | 2108 | component | 同目录子组件 |
| `core.query` | `src/query.ts` | 2076 | core | `src/core/query/` |
| `tool.powershell-path` | `packages/builtin-tools/src/tools/PowerShellTool/pathValidation.ts` | 2058 | service | 同目录 |
| `util.auth` | `src/utils/auth.ts` | 2012 | service | `src/services/auth/` |
| `tool.bash-readonly` | `packages/builtin-tools/src/tools/BashTool/readOnlyValidation.ts` | 1990 | service | 同目录 |
| `entry.sdk-schemas` | `src/entrypoints/sdk/coreSchemas.ts` | 1898 | type | `src/entrypoints/sdk/schemas/` |
| `util.shell-readonly` | `src/utils/shell/readOnlyCommandValidation.ts` | 1893 | util | `src/utils/shell/readonly/` |
| `ink.core` | `packages/@ant/ink/src/core/ink.tsx` | 1885 | service | 同包内 |
| `service.tool-execution` | `src/services/tools/toolExecution.ts` | 1831 | service | `src/services/tools/execution/` |
| `util.config` | `src/utils/config.ts` | 1829 | service | `src/services/config/` |
| `tool.powershell-readonly` | `packages/builtin-tools/src/tools/PowerShellTool/readOnlyValidation.ts` | 1823 | service | 同目录 |
| `util.powershell-parser` | `src/utils/powershell/parser.ts` | 1805 | util | `src/utils/powershell/parser/` |
| `util.permissions-fs` | `src/utils/permissions/filesystem.ts` | 1782 | service | `src/services/permissions/fs/` |
| `service.compact` | `src/services/compact/compact.ts` | 1757 | service | `src/services/compact/` |
| `bootstrap.state` | `src/bootstrap/state.ts` | 1737 | service | `src/state/bootstrap/` |
| `component.oauth-flow` | `src/components/ConsoleOAuthFlow.tsx` | 1713 | component | 同目录子组件 |
| `util.native-installer` | `src/utils/nativeInstaller/installer.ts` | 1705 | service | `src/services/installer/` |
| `util.plugin-schemas` | `src/utils/plugins/schemas.ts` | 1683 | type | `src/services/plugins/schemas/` |
| `util.swarm-runner` | `src/utils/swarm/inProcessRunner.ts` | 1650 | service | `src/services/swarm/` |
| `tool.powershell-perms` | `packages/builtin-tools/src/tools/PowerShellTool/powershellPermissions.ts` | 1648 | service | 同目录 |
| `tool.agent` | `packages/builtin-tools/src/tools/AgentTool/AgentTool.tsx` | 1608 | service | 同目录 |
| `service.mcp-config` | `src/services/mcp/config.ts` | 1584 | service | `src/services/mcp/config/` |
| `hook.typeahead` | `src/hooks/useTypeahead.tsx` | 1582 | component | `src/hooks/typeahead/` |
| `ink.screen` | `packages/@ant/ink/src/core/screen.ts` | 1525 | service | 同包内 |
| `util.permission-setup` | `src/utils/permissions/permissionSetup.ts` | 1521 | service | `src/services/permissions/setup/` |
| `util.worktree` | `src/utils/worktree.ts` | 1518 | service | `src/services/worktree/` |
| `util.yolo-classifier` | `src/utils/permissions/yoloClassifier.ts` | 1510 | service | `src/services/permissions/` |
| `util.permissions` | `src/utils/permissions/permissions.ts` | 1507 | service | `src/services/permissions/` |
| `util.cursor` | `src/utils/Cursor.ts` | 1505 | component | `src/components/cursor/` |

范围外（不要求拆分）：`packages/remote-control-server/src/__tests__/routes.test.ts`(2230)、`src/services/acp/__tests__/bridge.test.ts`(1873)、`packages/@ant/ink/src/core/yoga-layout/index.ts`(2581，移植代码)。

---

## E2. RemovalRecord（删除登记项）

| 字段 | 类型 | 说明 | 校验 |
|---|---|---|---|
| `id` | string | `R-<batch>-<seq>` | 唯一 |
| `artifactType` | enum | `file \| export \| exported-type \| flag \| dependency \| doc` | — |
| `locator` | string | 路径 或 `path:line` | 必须存在（删除前） |
| `evidence` | object | `{ knipCategory?: string, refCount: number, grepHits: string[] }` | `refCount` 必须实测 |
| `decision` | enum | `delete \| keep \| inline` | `keep` 必须填 `keepReason` |
| `keepReason` | string \| null | 白名单理由（动态加载 / 构建入口 / 独立构建） | `decision=keep` 时必填 |
| `verification` | string[] | 执行过的验证命令 | 至少含 `typecheck`；`flag` 类型必须含 `build` |
| `batch` | string | `B1`…`B5` | 必须是 plan 中的批次 |

**验证规则**

- `artifactType=flag` 且该 flag 在 `DEFAULT_BUILD_FEATURES` 中 → 禁止 `delete`（只能 `keep`）。
- `decision=delete` 且 `artifactType=file` → `verification` 必须包含全量 `bun test` 与 `bun run build`。
- 链式删除（A 只被 B 引用，B 也删）→ 记录为同一 `id` 组，避免「删了 A 留下悬空 B」。

**实例（B1 首批，来自 knip）**

| id | artifactType | locator | evidence | decision |
|---|---|---|---|---|
| `R-B1-01` | file | `src/components/AutoUpdater.tsx` | refCount=0 | delete |
| `R-B1-02` | file | `src/components/AutoUpdaterWrapper.tsx` | refCount=0 | delete |
| `R-B1-03` | file | `src/components/NativeAutoUpdater.tsx` | refCount=0 | delete |
| `R-B1-04` | file | `src/components/PackageManagerAutoUpdater.tsx` | refCount=0 | delete |
| `R-B1-05` | file | `src/hooks/useUpdateNotification.ts` | refCount=0 | delete |
| `R-B1-06` | file | `src/commands/stats/stats.tsx` + `src/components/Stats.tsx` | 链式：前者无引用，后者仅被前者引用 | delete（整链） |
| `R-B1-07` | file | `src/utils/statsCache.ts` / `src/utils/stats.ts` / `src/utils/heatmap.ts` | refCount=0 | delete |
| `R-B1-08` | file | `src/utils/screenshotClipboard.ts` / `src/utils/ansiToPng.ts` / `src/utils/ansiToSvg.ts` | refCount=0 | delete |
| `R-B1-09` | file | `src/entrypoints/cli.tsx` | refCount=0（knip），但被 `build.ts`/`scripts/dev.ts` 引用 | **keep**（假阳性） |
| `R-B1-10` | dependency | `@claude-code-best/mcp-chrome-bridge`（root） | knip unused | delete（先确认 `--chrome` 路径） |
| `R-B1-11` | dependency | `asciichart` / `bidi-js` / `emoji-regex` / `wrap-ansi` / `auto-bind` | knip unused devDeps | delete |

---

## E3. CliSurface（CLI 契约面）

重构必须保持不变的用户可见集合。

| 字段 | 类型 | 说明 |
|---|---|---|
| `commands` | `{ name, subcommands[], aliases[] }[]` | 顶层命令与子命令 |
| `globalFlags` | string[] | `--version` `-v` `--help` `-p` `--resume` `--model` … |
| `envVars` | string[] | `CLAUDE_CODE_USE_OPENAI` `OPENAI_*` `GEMINI_*` `FEATURE_*` … |
| `configKeys` | string[] | `settings.json` 顶层键 |
| `exitCodes` | record | 成功 0、权限拒绝、用法错误 … |
| `stdoutShape` | string | `--help` 段落结构、`--version` 单行版本号 |

**验证规则**: 重构前后快照 diff，只允许**新增**或**文案差异**，禁止命令/flag/env 键消失（详见 `contracts/cli-surface.md`）。

---

## E4. BaselineMetrics（度量基线）

每批次前后各采一次。

| 字段 | 采集命令 |
|---|---|
| `srcLoc` / `packagesLoc` | `find src \( -name '*.ts' -o -name '*.tsx' \) \| xargs wc -l \| tail -1` |
| `fileCount` | `find src packages -name '*.ts' -o -name '*.tsx' \| wc -l` |
| `oversizedCount` | 上条 + `awk '$1>1500'` |
| `flatUtilsCount` | `ls src/utils/*.ts \| wc -l` |
| `flagTotal` / `flagDefaultOff` | `grep -rhoE "feature\\(['\"][A-Z0-9_]+['\"]\\)" src packages \| sort -u \| wc -l` 减去 `defines.ts` 启用项 |
| `knipUnusedFiles/Exports/Types/Deps` | `bun run check:unused` 各段落计数 |
| `typecheckOk` / `testPass` / `buildOk` | 对应命令退出码 |

**当前基线实例（2026-11-03，重构前）**

| 指标 | 值 |
|---|---|
| `srcLoc` | 558,020 |
| `packagesLoc` | 155,956 |
| `fileCount` | 3,227（src 2,374 + packages 853） |
| `oversizedCount` | 55（范围内 52） |
| `flatUtilsCount` | 335 |
| `flagTotal` | 96 |
| `flagDefaultOff` | 61 |
| `knipUnusedFiles` | 43 |
| `knipUnusedExports` | 1,379 |
| `knipUnusedTypes` | 704 |
| `knipUnusedDeps` | 37 + 27 dev |
| `typecheckOk` | **false**（`TS1005`，工作区未提交改动） |
| `testPass` | 未采集（基线红，B0 后补采） |
| `buildOk` | 未采集（同上） |

---

## E5. Batch（批次）

| 字段 | 说明 |
|---|---|
| `id` | `B0`…`B5` |
| `theme` | 基线 / 死代码 / flag / 拆分 / 归位 / 文档 |
| `prerequisites` | 前置批次 id 列表 |
| `before` / `after` | 各一份 `BaselineMetrics` |
| `removals` | `RemovalRecord[]` |
| `gates` | `{typecheck, test, knip, build, smoke}` 五项布尔 + 证据路径 |
| `rollback` | 单次 revert 即可回滚的范围说明 |

**批次状态机**

```
planned ──▶ in-progress ──▶ gated ──▶ merged
                 │              │
                 └──▶ blocked ◀─┘（任一门禁失败，回到 in-progress）
```

规则：`gated` 要求五项全 true；`merged` 前必须与 `before` 对比并写入 `after`；`blocked` 必须记录失败门禁与修复计划，禁止带病进入下一批次。
