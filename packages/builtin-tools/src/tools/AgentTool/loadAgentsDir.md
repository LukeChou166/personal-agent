# Agent（subagent）的加载与解析

> 对应源码：`packages/builtin-tools/src/tools/AgentTool/loadAgentsDir.ts`（加载/解析）
> 引用格式：`文件路径:行号`
> 公共底层（真正的目录遍历与 markdown 读取）：`src/utils/markdownConfigLoader.ts`
> 前置 Skill 加载见 `src/skills/loadSkillsDir.md`

## 0. `.claude/agents/*.md` 文件是什么（作用与结构）

每个 `.md` 文件定义一个 **subagent（子代理）**：主 agent 可通过 `Agent`（别名 `Task`）工具，把子任务委派给这些有独立 system prompt、独立上下文、受限工具集的子代理去执行。

### 文件结构：frontmatter + 正文

- **YAML frontmatter**：定义 agent 的元数据（类型名、何时用、工具/模型/权限等）。
- **正文**：该 agent 的 system prompt。解析时 `systemPrompt = content.trim()`（`loadAgentsDir.ts:714`），由 `getSystemPrompt` 闭包持有并返回（`loadAgentsDir.ts:727-733`），spawn 子代理时注入。

### frontmatter 字段语义

| 字段 | 必填 | 含义 |
|---|---|---|
| `name` | ✅ | agent 类型名（= `agentType`），即 spawn 时 `subagent_type` 参数的值 |
| `description` | ✅ | 何时使用（= `whenToUse`），注入 Agent 工具描述，供模型判断何时委派 |
| `tools` | | 工具白名单（缺省 = 全部工具，空 = 无工具） |
| `disallowedTools` | | 工具黑名单 |
| `model` | | 指定模型，`inherit` 继承主会话模型 |
| `color` | | UI 分组颜色 |
| `effort` | | 努力程度（`low/medium/high` 或整数） |
| `permissionMode` | | 权限模式 |
| `maxTurns` | | 最大 agentic 轮数 |
| `skills` | | 预加载的 skill 名列表 |
| `initialPrompt` | | prepend 到首个用户轮（可用斜杠命令） |
| `background` | | 总是作为后台任务运行 |
| `memory` | | 持久记忆 scope：`user/project/local` |
| `isolation` | | 隔离运行：`worktree`（临时 git worktree）/ `remote`（仅 ant） |
| `mcpServers` | | agent 专属 MCP server（引用名或内联定义） |
| `hooks` | | agent 启动时注册的会话级 hooks |

解析入口：`parseAgentFromMarkdown`（`loadAgentsDir.ts:542-756`），必填 `name`/`description` 缺失则静默跳过（视为同目录参考文档）。

### 从文件到被执行子代理的完整链路

1. **加载**：`getAgentDefinitionsWithOverrides`（`loadAgentsDir.ts:296`）→ `loadMarkdownFilesForSubdir('agents', cwd)` 读所有 `.claude/agents/**/*.md` → `parseAgentFromMarkdown` 得到 `AgentDefinition[]`。
2. **注入工具描述**：`AgentTool.prompt`（`AgentTool.tsx:284`）→ `getPrompt`（`prompt.ts:65`）把 agent 列表按 `formatAgentLine`（`prompt.ts:42-45`）格式化成 `- type: whenToUse (Tools: ...)`，写进 `Agent` 工具描述（或 `agent_listing_delta` 附件），让模型知道「有哪些子代理、各自何时用、能碰哪些工具」。
3. **模型委派**：模型调用 `Agent` 工具，传 `subagent_type`（= frontmatter `name`）+ `prompt`（任务描述）。
4. **spawn 执行**：`AgentTool.call`（`AgentTool.tsx:322`）按 `subagent_type` 找到定义，用其正文作 system prompt、按 `tools`/`disallowedTools` 限制工具集，起一个独立 subprocess/subagent 完成任务并回传结果给主 agent。

## 1. `.claude/agents` 目录是从哪里读到的

真正的「遍历 `.claude/<subdir>` 并读 `.md` 文件」这一公共底层在 `src/utils/markdownConfigLoader.ts`，skill 和 agent 共用：

- `CLAUDE_CONFIG_DIRECTORIES`（`markdownConfigLoader.ts:29-36`）定义可遍历子目录：`commands`、`agents`、`output-styles`、`skills`、`workflows`、`templates`。
- `getProjectDirsUpToHome(subdir, cwd)`（`markdownConfigLoader.ts:234-289`）：从 `cwd` 逐级向上遍历到 **git root**（无 git 则到 home），收集每个存在的 `<dir>/.claude/<subdir>`，返回「最近 → 最远」顺序的目录列表。
- `loadMarkdownFilesForSubdir(subdir, cwd)`（`markdownConfigLoader.ts:297-430`）：memoize（缓存 key 为 `${subdir}:${cwd}`），并行加载三处来源：
  - 托管目录 `<managed>/.claude/<subdir>`（`policySettings`）
  - 用户目录 `~/.claude/<subdir>`（`userSettings`，受 `isSettingSourceEnabled` + `isRestrictedToPluginOnly` 门控）
  - 项目目录（`projectSettings`，即 `getProjectDirsUpToHome` 的结果，含 git worktree 回退主仓库逻辑 `:320-335`）
  - 合并优先级：managed > user > project；按 inode 去重（`getFileIdentity`，`:384-407`）。
  - 文件搜索用 ripgrep `--files --glob '*.md'`（`loadMarkdownFiles`，`:546-600`），或 `CLAUDE_CODE_USE_NATIVE_FILE_SEARCH=1` 时用原生递归。

## 2. agent 入口：`getAgentDefinitionsWithOverrides`

`getAgentDefinitionsWithOverrides(cwd)`（memoize，`loadAgentsDir.ts:296-393`）：

1. 简单模式：`CLAUDE_CODE_SIMPLE` 时只返回内置 agent（`:299-305`）。
2. `loadMarkdownFilesForSubdir('agents', cwd)`（`:308`）拿到所有 `.claude/agents/**/*.md`。
3. 逐文件 `parseAgentFromMarkdown`（`:312-342`）；解析失败且 frontmatter 无 `name` 字段则静默跳过（视为同目录参考文档），有 `name` 则记入 `failedFiles` 并上报 `tengu_agent_parse_error`。
4. 并行加载 plugin agents（`loadPluginAgents`）与内存快照初始化（`:347-355`）。
5. 合并 `builtInAgents + pluginAgents + customAgents`（`:359-363`），`getActiveAgentsFromList`（`:193-221`）按来源分组去重（后写覆盖先写）得到生效 agent。
6. 返回 `{ activeAgents, allAgents, failedFiles }`。

## 3. 解析：`parseAgentFromMarkdown`

`parseAgentFromMarkdown(filePath, baseDir, frontmatter, content, source)`（`loadAgentsDir.ts:542-756`）：

- 必填 frontmatter：`name`（= `agentType`）、`description`（= `whenToUse`，会 `\n` 反转义）。
- 可选字段：`tools`/`disallowedTools`（`parseAgentToolsFromFrontmatter`，缺省=全工具、空=无工具）、`model`（`inherit` 归一）、`color`、`effort`、`permissionMode`、`maxTurns`、`skills`、`initialPrompt`、`background`、`memory`（`user|project|local`）、`isolation`（`worktree|remote`，`remote` 仅 ant）、`mcpServers`、`hooks`。
- `filename = basename(filePath, '.md')`（`:658`）。
- `getSystemPrompt` 闭包持有正文 `content.trim()`（`:714-733`），若启用 memory 则追加 `loadAgentMemoryPrompt`。
- JSON 形式的 agent（flag 配置）走 `parseAgentFromJson` / `parseAgentsFromJson`（`:446-537`），Zod 校验 `AgentJsonSchema`。

## 4. 调用点

- `src/cli/handlers/agents.ts`：`claude agents` 子命令，调用 `getAgentDefinitionsWithOverrides` + `getActiveAgentsFromList` + `resolveAgentOverrides` 打印 agent 列表。
- `src/tools.ts` / AgentTool 注册：内置 `AgentTool` 通过 `getAgentDefinitionsWithOverrides` 提供 agent 列表给模型。
- 缓存清理：`clearAgentDefinitionsCache`（`loadAgentsDir.ts:395-399`）同时清 `loadMarkdownFilesForSubdir.cache` 与 plugin cache。
