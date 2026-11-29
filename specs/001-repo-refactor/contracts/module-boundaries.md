# Contract: 模块边界与依赖方向

**类型**: 内部架构约束（可被 lint / 人工评审 / `check:bundle` 验证）
**约束**: 任何拆分/归位/合并都必须满足下列规则，否则批次不通过。

## 1. 分层与允许的依赖方向

```text
entrypoints  →  screens / commands  →  components  →  core  →  utils
      │                │                 │            │
      └─────────────── services ─────────┘            │
                       │                             │
                       └──────────→ types  ←─────────┘
```

| 层 | 目录 | 允许依赖 | 禁止 |
|---|---|---|---|
| `entrypoints` | `src/entrypoints/` | 下层全部 | 被下层 import |
| `screens` | `src/screens/` | components / services / core / utils | 被 components import |
| `commands` | `src/commands/` | components / services / core / utils | 被 core import |
| `components` | `src/components/` | core / utils / types / `packages/@ant/ink` | 直接访问 `~/.claude/` 文件系统、直接发起 API 请求 |
| `services` | `src/services/` | core / utils / types | 被 `core` import |
| `core` | `src/core/`（新增） | utils / types | 任何 IO（fs / net / child_process / `process.env` 读取业务配置） |
| `utils` | `src/utils/` | types / 其他 utils | 被 `utils` 反向依赖到 services |
| `types` | `src/types/` | 仅类型 | 运行时代码、副作用 import |

**关键不变量**

1. `core/` 与 `utils/` 中出现 `fs`、`net`、`child_process`、`Bun.spawn`、`execa`、`axios`/`fetch` → 该文件属于 `services/`，必须移动。
2. `components/` 不得出现 `await readFile(` / `~/.claude` 路径拼接；通过 props 或 hooks 注入。
3. `types/` 不得 import 任何带副作用的模块（`bootstrap/state.ts` 是已知违反项，随批次修正调用方）。

## 2. 命名规则

| 对象 | 规则 | 示例 |
|---|---|---|
| 目录 | kebab-case | `session-memory/`，不是 `SessionMemory/` |
| 工具函数文件 | kebab-case 或 camelCase 单文件（与现有主流一致） | `bashParser.ts` 允许保留；新目录用 kebab |
| React 组件文件 | PascalCase `.tsx` | `MessageRow.tsx` |
| 测试 | `__tests__/<module>.test.ts` | 就近放置 |
| 一个子命令 | 一个目录，目录内 ≤20 文件 | `src/commands/plugin/`（当前 20，已临界） |

**必须改名的目录（PascalCase → kebab-case）**: `src/services/SessionMemory/`、`src/services/AgentSummary/`、`src/services/MagicDocs/`、`src/services/PromptSuggestion/`、`src/services/searchExtraTools/`（驼峰）、`src/components/LogoV2/`、`src/components/PromptInput/`、`src/components/FeedbackSurvey/`、`src/components/EffortPanel/`、`src/components/CustomSelect/`、`src/utils/nativeInstaller/`、`src/utils/computerUse/`、`src/utils/secureStorage/`、`src/utils/claudeInChrome/`、`src/utils/processUserInput/`。

> 改名必须单独一次提交（仅路径变更），与逻辑改动分离，便于 `git log --follow` 追溯。

## 3. 文件规模规则

| 规则 | 阈值 | 验证 |
|---|---|---|
| 单文件行数 | ≤1500 | `find ... \| xargs wc -l` |
| `src/utils/` 顶层文件数 | ≤80 | `ls src/utils/*.ts \| wc -l` |
| 单命令目录文件数 | ≤20 | 目录列举 |
| 单文件导出数 | ≤25（超出说明职责不单一） | `grep -c '^export '` |
| 空壳文件（≤2 行且仅 re-export） | 0（re-export 过渡期除外，须标 `// TODO(batch-B3)`） | 人工 + 脚本 |

## 4. provider 层边界（R5）

| 允许在 `src/services/api/{openai,gemini,grok}/` | 必须移到 `packages/@ant/model-provider/` |
|---|---|
| 客户端构造、认证、baseURL 解析 | 消息格式转换（Anthropic ↔ 各家） |
| 请求编排、重试、错误映射 | 工具/工具选择转换 |
| provider 特有开关（如 thinking 模式判定） | 流式事件适配为 Anthropic event |
| usage 计数上报 | 模型名映射、上下文窗口查询 |

**判定方法**: 若一段逻辑「输入 Anthropic 类型、输出 provider 类型（或反向）」→ 属于转换层，必须在包内。

## 5. 验证方式

```bash
bun run typecheck            # 导出面与依赖闭环
bun run check:bundle         # chunk 完整性 / 循环依赖
bun run lint                 # 目录与命名（Biome 不覆盖，需人工）
grep -rn "child_process\|Bun.spawn\|execSync" src/core src/utils   # 应为空（白名单除外）
```

**白名单**: `src/utils/bash/*`、`src/utils/shell/*` 允许出现进程调用（其职责即进程执行），但必须在文件头注释声明 `// layer: service-in-utils (pending B4 move)`。
