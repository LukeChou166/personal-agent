# claudemd.ts 说明

## 作用

`src/utils/claudemd.ts` 是 CLAUDE.md 记忆文件的**发现与加载**模块，负责把各类 CLAUDE.md 内容聚合成注入模型上下文的 system/user context。

## 加载优先级（文件头注释）

```1:26:src/utils/claudemd.ts
/**
 * Files are loaded in the following order:
 *
 * 1. Managed memory (eg. /etc/claude-code/CLAUDE.md) - Global instructions for all users
 * 2. User memory (~/.claude/CLAUDE.md) - Private global instructions for all projects
 * 3. Project memory (CLAUDE.md, .claude/CLAUDE.md, and .claude/rules/*.md in project roots)
 * 4. Local memory (CLAUDE.local.md in project roots)
 *
 * Files are loaded in reverse order of priority, i.e. the latest files are highest priority
 */
```

按优先级从低到高加载，越靠后被加载的模型越关注。

## 发现规则

- User memory：从用户 home 目录读取
- Project / Local：从当前目录逐级向上遍历到根目录，越靠近 cwd 优先级越高
- 每层目录检查 `CLAUDE.md`、`.claude/CLAUDE.md`、`.claude/rules/*.md`

## `@include` 指令

- 语法：`@path`、`@./relative/path`、`@~/home/path`、`@/absolute/path`；无前缀等同 `./`
- 只在叶子文本节点生效（代码块 / 代码字符串内不解析）
- 被 include 的文件作为独立条目插在引用文件**之前**
- 通过记录已处理文件防止循环引用；文件不存在静默忽略

## 相关文件

| 文件 | 位置 | 作用 |
|---|---|---|
| `src/utils/claudemd.ts` | `src/utils/claudemd.ts` | 核心加载逻辑 |
| 单测 | `src/utils/__tests__/claudemd.test.ts` | 单元测试 |
| fixture | `tests/mocks/fixtures/sample-claudemd.md` | 测试用 CLAUDE.md 样本 |
| 弹窗组件 | `src/components/ClaudeMdExternalIncludesDialog.tsx` | 外部 `@include` 确认 UI |
| 上下文拼装 | `src/context.ts` | 把加载结果写入 system/user context |

## 术语对照：「对标 CLAUDE.md」的文件

### CodeBuddy 系：CODEBUDDY.md（官方推荐名）

CodeBuddy（IDE / Code CLI）与 Claude Code 一一对应的四层记忆体系：

| Claude Code | CodeBuddy | 作用 |
|---|---|---|
| `~/.claude/CLAUDE.md` | `~/.codebuddy/CODEBUDDY.md` | 用户记忆（跨项目） |
| `./CLAUDE.md`、`.claude/CLAUDE.md` | `./CODEBUDDY.md`、`.codebuddy/CODEBUDDY.md` | 项目记忆（团队共享） |
| `.claude/rules/*.md` | `.codebuddy/rules/*.md` | 模块化项目规则 |
| `CLAUDE.local.md` | `CODEBUDDY.local.md` | 本地私有记忆（自动 gitignore） |
| — | `~/.codebuddy/rules/*.md` | 用户级规则（跨项目） |

关键差异 / 要点：

- 加载顺序：用户级 → 项目级主文件（cwd 向上递归到根）→ 当前工作目录的 `.codebuddy/rules/`（**不加载父目录规则**）→ 子目录 `CODEBUDDY.md`（操作到该目录时才动态加载）→ `CODEBUDDY.local.md`
- 兼容回退：无 `CODEBUDDY.md` 时使用 `AGENTS.md`；两者并存时 `CODEBUDDY.md` 优先（迁移即重命名）
- `@import`：支持 `@path/to/file`，最大递归 5 层，代码块内不解析
- 规则 frontmatter：`enabled`、`alwaysApply`、`paths`（glob，启用 matchBase）；`alwaysApply:false` 且无 `paths` 时规则不加载
- 关闭向上递归：`settings.json` 的 `"memory": {"parentDiscovery": false}` 或环境变量 `CODEBUDDY_DISABLE_PARENT_MEMORY=1`
- 规则目录支持符号链接（可跨项目共享），循环链接会被检测

### 其它工具

| 工具 | 入口文件 |
|---|---|
| Claude Code | `CLAUDE.md`（`.claude/`） |
| Codex CLI | `AGENTS.md`（`.codex/`） |
| CodeBuddy | `CODEBUDDY.md`（`.codebuddy/`） |

### 本仓库现状

根目录只有 `AGENTS.md`，没有 `CODEBUDDY.md`。CodeBuddy 能正常读取 `AGENTS.md`，官方建议统一为 `CODEBUDDY.md`。

注意：`src/services/api/claude.md` 是 API 层文档，与 CLAUDE.md 记忆文件无关。

## rules 文件（`.claude/rules/*.md`）的作用

`.claude/rules/` 是 CLAUDE.md 记忆体系的**模块化规则目录**，把原本写在一个大 `CLAUDE.md` 里的指令拆成若干小块 `.md` 文件，核心价值是**按文件范围条件加载**，避免把所有规则一次性塞进上下文。

### 三种来源目录

| 级别 | 目录 | 函数 |
|---|---|---|
| Managed（策略） | `getManagedClaudeRulesDir()` | `config.ts` |
| User（用户） | `getUserClaudeRulesDir()` → `~/.claude/rules/` | `config.ts` |
| Project（项目） | `<dir>/.claude/rules/`（cwd 向上遍历） | `getMemoryFiles` 内联 |

### 两类规则：按 `paths` frontmatter 区分

规则文件用 frontmatter 的 `paths` 字段（glob 模式）声明「只对哪些文件生效」：

- **无条件规则（unconditional）**：无 `paths`，或 `paths` 全为 `**`。启动时随 `getMemoryFiles`（`claudemd.ts:789`）全量加载。
- **条件规则（conditional）**：有 `paths`。仅在触及匹配文件时按需加载，不提前进上下文。

`paths` 解析：`parseFrontmatterPaths`（`claudemd.ts:253-274`）→ 用 `splitPathInFrontmatter` 拆成 glob，去掉 `/**` 后缀，全 `**` 视为无 globs；结果挂在 `MemoryFileInfo.globs`（`claudemd.ts:390-394`）。

`processMdRules`（`claudemd.ts:696-787`）递归读 `.claude/rules/` 及所有子目录下的 `.md`，靠 `conditionalRule` 参数二分：

```772:773:src/utils/claudemd.ts
...files.filter(f => (conditionalRule ? f.globs : !f.globs)),
```

即 `conditionalRule:false` 只取无 `globs` 的无条件规则，`conditionalRule:true` 只取有 `globs` 的条件规则。

### 条件规则的匹配与触发时机

`processConditionedMdRules`（`claudemd.ts:1353-1396`）：对目标路径 `targetPath`，用 `ignore().add(file.globs).ignores(relativePath)` 做 gitignore 风格匹配。基准目录：Project 规则相对「`.claude` 的父目录」，Managed/User 规则相对原始 CWD。

触发入口（都围绕「操作到某文件」的嵌套 memory 加载）：

- `getManagedAndUserConditionalRules`（`claudemd.ts:1204`）：managed + user 条件规则（嵌套加载第一阶段）
- `getMemoryFilesForNestedDirectory`（`claudemd.ts:1248`）：读某目录的 `CLAUDE.md` + 无条件规则 + 条件规则
- `getConditionalRulesForCwdLevelDirectory`（`claudemd.ts:1328`）：cwd 级只补条件规则（无条件已提前加载）

`isMemoryFilePath`（`claudemd.ts:1434-1449`）判断某路径是否为 memory 文件（`CLAUDE.md` / `CLAUDE.local.md` / `.claude/rules/*.md`）。

### 与 agent 的关系

rules 不是 agent 专属配置，而是全局项目指令。subagent 会**继承**主会话的 CLAUDE.md/rules 上下文；但只读型内置 agent（Explore、Plan）通过 `omitClaudeMd: true`（`AgentTool/built-in/exploreAgent.ts:79-81`）主动跳过，`runAgent.ts:394-396` 据此不注入 commit/PR/lint 类规则以省 token（主 agent 已解读规则并解释结果）。
