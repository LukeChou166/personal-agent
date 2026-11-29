# Skill 命令的加载与执行

> 对应源码：`src/skills/loadSkillsDir.ts`（加载与 prompt 生成）、`src/utils/processUserInput/processSlashCommand.tsx`（执行分发）
> 引用格式：`文件路径:行号`
> 前置链路（斜杠建议/选择）见 `src/utils/suggestions/commandSuggestions.md` 与 `src/utils/processUserInput/processSlashCommand.md`

## 1. 加载：SKILL.md → Command

`getSkillDirCommands`（memoize，`loadSkillsDir.ts:640-644`）扫描：

- `~/.claude/skills`（用户级）
- 托管目录 `<managed>/.claude/skills`
- 项目 `.claude/skills`（`getProjectDirsUpToHome`）
- 及 `.claude/commands`（旧式自定义命令）

对每个 `skill-name/SKILL.md`（`loadSkillsFromSkillsDir`，`:409-471`）：

1. `parseFrontmatter` 拆 YAML 头与正文
2. `parseSkillFrontmatterFields`（`:187`）解析字段：`description`、`allowed-tools`、`argument-hint`、`arguments`/`argNames`、`when-to-use`、`model`、`context: inline|fork`、`agent`、`hooks`、`paths`、`disable-model-invocation`、`user-invocable`、`effort`、`shell`
3. `createSkillCommand`（`:272-403`）包装成 `type: 'prompt'` 的 `Command`：
   - `isHidden: !userInvocable`（`:337`）——model-only skill 不进用户建议列表
   - `contentLength` 用于 token 估算
   - **`getPromptForCommand` 闭包持有 SKILL.md 正文**（`:346`）
4. 命令并入 `getCommands()`（`src/commands.ts:567`），参与斜杠补全

动态 skill：`addSkillDirectories` / `getDynamicSkills`（`:925` / `:983`）；`paths` 条件激活：`activateConditionalSkillsForPaths`（`:999`）；缓存清理 `clearSkillCaches`（`:808`）。

## 2. 执行：输入 `/my-skill args` 后

链路：`processSlashCommand` → `case 'prompt'`（`processSlashCommand.tsx:938`），skill 专属逻辑：

1. **fork 检查**（`:941-950`）：`context: fork` → `executeForkedSlashCommand` 起独立 subagent（独立上下文/token 预算），主对话只收结果
2. **coordinator 模式捷径**（`:1101-1128`）：主线程 coordinator 模式不加载全文，只发"让 worker 用此 skill"的摘要（`isMeta`）
3. **`getPromptForCommand(args, context)`**（`:1130` → `loadSkillsDir.ts:346-401`）：
   - 首部注入 `Base directory for this skill: <skillDir>`（`:347-349`）
   - `substituteArguments`：`$ARGUMENTS` / `$1` / 具名 `argNames` 参数替换（`:351-356`）
   - 替换 `${CLAUDE_SKILL_DIR}`（Windows 反斜杠归一，`:361-365`）、`${CLAUDE_SESSION_ID}`（`:368-371`）
   - `executeShellCommandsInPrompt` 执行正文内联 shell（`` !`cmd` `` 语法，`:377-398`）：
     - 执行时临时把 frontmatter `allowed-tools` 注入 `alwaysAllowRules.command` 免权限弹窗
     - **MCP skill（远程不可信）跳过内联 shell**（`:373-376`）
4. **注册 skill hooks**（`processSlashCommand.tsx:1132-1145`）：frontmatter `hooks` → `registerSkillHooks` 变 session hooks，skill 目录作为 `CLAUDE_PLUGIN_ROOT`；受 `isRestrictedToPluginOnly('hooks')` 门控
5. **记录调用**（`:1149-1155`）：`addInvokedSkill(name, path, content, agentId)`，compaction 时按 agentId 恢复已加载 skill（防跨 agent 泄漏）
6. **组装消息**（`:1187-1202`）：
   - 元数据消息：`formatCommandLoadingMetadata`（`:1050-1063`）——user-invocable 用斜杠格式（`<command-name>/my-skill</command-name>`），model-only 用 skill 格式（"The X skill is running"，`formatSkillLoadingMetadata` `:1023-1030`）
   - **skill 正文作为 `isMeta: true` 用户消息**（用户不可见、模型可见）
   - 附件：对 skill 内容跑 `getAttachmentMessages`，`skipSkillDiscovery: true` 防 SKILL.md 内容再触发 skill 发现（`:1167-1185`）
   - `command_permissions` 附件：携带 `allowedTools` 与 `model`
7. **返回**（`:1204-1211`）：`shouldQuery: true`、`allowedTools`（本轮额外工具授权）、`model`、`effort` 覆盖
8. 回 `processUserInput` 主流程：消息继续走 UserPromptSubmit hooks → `query()` 发给模型

## 3. 其他触发路径

- **模型主动调用**：SkillTool → `processPromptSlashCommand`（`processSlashCommand.tsx:1065-1082`），同一 `getMessagesForPromptSlashCommand`
- **model-only skill**：`userInvocable: false` / `disable-model-invocation`，用户输入不触发，仅模型经 SkillTool 调用
- 命令名冲突时 suggestion 不去重，不同来源同名 skill 都保留（`commandSuggestions.ts:484-487`）
