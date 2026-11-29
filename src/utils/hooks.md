# 用户输入命令后 hooks 机制的实现

> 对应源码：`src/utils/hooks.ts`（核心执行器）、`src/utils/processUserInput/processUserInput.ts`（入口）、`src/services/tools/toolHooks.ts`（工具级）、`src/utils/hooks/*`（配置/事件/子执行器）
> 引用格式：`文件路径:行号`

## 1. 总体流程

```
REPL 用户回车
  → processUserInput()                    src/utils/processUserInput/processUserInput.ts:147
    → executeUserPromptSubmitHooks()      src/utils/hooks.ts:3985
      → executeHooks()  核心异步生成器    src/utils/hooks.ts:2088
        → getMatchingHooks()  matcher 匹配 src/utils/hooks.ts:1739
        → execCommandHook()  子进程 spawn  src/utils/hooks.ts:830
        → parseHookOutput / processHookJSONOutput  src/utils/hooks.ts:400 / :569
  → 聚合 AggregatedHookResult 决定：放行 / 阻止 / 注入上下文
```

## 2. Hook 定义来源

`getAllHooks()`（`src/utils/hooks/hooksSettings.ts:92`）汇总多个来源：

| 来源 | 位置 | 说明 |
|------|------|------|
| `userSettings` | `~/.claude/settings.json` | 用户级 |
| `projectSettings` | `.claude/settings.json` | 项目级 |
| `localSettings` | `.claude/settings.local.json` | 本地覆盖 |
| `pluginHook` | 插件 `hooks/hooks.json` | 经 `src/utils/plugins/loadPluginHooks.ts` 加载 |
| `sessionHook` | 内存 | `/hooks` 菜单临时添加 |
| `builtinHook` | 内部注册 | 如 `sessionFileAccessHooks` |

settings 结构为 `hooks: { [event]: [{ matcher, hooks: [HookCommand] }] }`（`src/utils/hooks/hooksSettings.ts:129-140`）。`policySettings.allowManagedHooksOnly === true` 时只允许托管 hook（`hooksSettings.ts:96-101`）。

Hook 类型（`isHookEqual` 判定身份）：`command`（含 `shell: bash|powershell`、`if` 条件、`timeout`）、`prompt`、`agent`、`http`、`function`（`hooksSettings.ts:33-65`）。

## 3. 入口：UserPromptSubmit（用户输入命令触发点）

`src/utils/processUserInput/processUserInput.ts:187-250`：

1. `processUserInputBase` 完成（斜杠命令展开、附件等），确认 `shouldQuery` 后才执行 hooks（`:183-186`）
2. 遍历 `executeUserPromptSubmitHooks(inputMessage, permissionMode, context, requestPrompt)` 产出的每个 `AggregatedHookResult`：
   - `progress` 消息直接跳过（`:199-201`）
   - `blockingError` → 返回系统 warning 消息 + `shouldQuery: false`，原始输入不进模型（`:204-219`，文案由 `getUserPromptSubmitHookBlockingMessage` 生成，`src/utils/hooks.ts:2072`）
   - `preventContinuation` → 停止处理但保留原 prompt（`:223-234`）
   - `additionalContexts` → 包成 `hook_additional_context` 附件消息注入模型上下文（`:237-250`）
   - `hook_success` / `hook_permission_request` 等附件类型按分支处理（`:253` 起）

`executeUserPromptSubmitHooks`（`src/utils/hooks.ts:3985-4014`）：
- 先用 `hasHookForEvent('UserPromptSubmit', ...)` 快速短路（`:3996-3998`）
- 构造 `UserPromptSubmitHookInput = { ...createBaseHookInput(), hook_event_name: 'UserPromptSubmit', prompt }`
- `yield* executeHooks({ hookInput, toolUseID: randomUUID(), ... })`

`createBaseHookInput`（`src/utils/hooks.ts:302-329`）提供所有 hook 共有的上下文字段：`session_id`、`transcript_path`、`cwd`、`permission_mode`、`agent_id`、`agent_type`。

## 4. 核心执行器 executeHooks（`src/utils/hooks.ts:2088`）

1. **守卫**：
   - `shouldDisableAllHooksIncludingManaged()`（`:2114`）
   - `CLAUDE_CODE_SIMPLE=1` 跳过（`:2118`）
   - `shouldSkipHookDueToTrust()`（`:2130`，实现于 `:287-297`）——交互模式下未接受 workspace trust 一律不执行，集中式防 RCE
2. **匹配**：`getMatchingHooks(appState, sessionId, hookEvent, hookInput, tools)`（`:2140`）
3. **全内部 callback 快速路径**（`:2172-2203`）：内部 hook（sessionFileAccessHooks、attributionHooks）返回 `{}`，直接串行调用 callback，跳过 span/进度/聚合，~6µs → ~1.8µs
4. 否则进入完整流程：进度事件、并行执行、超时、abort、结果聚合

### 4.1 getMatchingHooks（`src/utils/hooks.ts:1739`）

- `getHooksConfig()`（`:1628`）取出该事件的所有 matcher 配置（含 plugin/skill 来源，带 `pluginRoot`/`skillRoot`）
- 按事件决定 `matchQuery`（`:1751-1806`）：
  - 工具类（`PreToolUse`/`PostToolUse`/`PostToolUseFailure`/`PermissionRequest`/`PermissionDenied`）→ `tool_name`
  - `SessionStart` → `source`；`Setup` → `trigger`；`PreCompact`/`PostCompact` → `trigger`；`Notification` → `notification_type`；`SessionEnd` → `reason`；`SubagentStart/Stop` → `agent_type`；`Elicitation(Result)` → `mcp_server_name`；`FileChanged` → `basename(file_path)`
  - `UserPromptSubmit`/`Stop`/`TaskCreated` 等无 matchQuery
- matcher 非空时用 `matchesPattern()`（`:1483`，glob）过滤（`:1817-1822`）
- 去重：`hookDedupKey` 按 pluginRoot/skillRoot 命名空间去重（`:1590`、`:1848-1858`）
- `if` 条件匹配：`prepareIfConditionMatcher`（`:1527`）支持 `if: "Bash(git *)"` 这类工具调用条件

### 4.2 execCommandHook —— 子进程执行（`src/utils/hooks.ts:830`）

- **变量替换**（`hook.command`）：
  - `${CLAUDE_PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_DATA}` → 插件目录（先替换，`:927-932`）
  - `${user_config.X}` → 插件用户配置（后替换，`:938`）
  - 顺序刻意先 plugin 变量后 user_config，避免用户值被二次解释（`:901-905` 注释）
  - 插件目录不存在时直接 throw（缺脚本会 exit 2 = block，会把 UserPromptSubmit/Stop 卡死，`:908-919`）
- **Windows**：bash 路径统一转 POSIX（`windowsPathToPosixPath`），`.sh` 自动补 `bash ` 前缀；PowerShell 路径用原生路径（`:862-948`）
- **环境变量**（`:965-1009`）：
  - `CLAUDE_PROJECT_DIR` = 稳定项目根（worktree 下不变）
  - `CLAUDE_PLUGIN_ROOT` / `CLAUDE_PLUGIN_DATA`
  - 插件选项 → `CLAUDE_PLUGIN_OPTION_<KEY>`
  - `CLAUDE_ENV_FILE`：仅一次性事件（SessionStart/Setup/CwdChanged/FileChanged），hook 写入 env 定义供后续 bash 命令继承
- **spawn 两条路径**（`:1023-1039` 注释）：
  - bash：`spawn(cmd, [], { shell: gitBashPath | true })`，整串交给 shell
  - PowerShell：`spawn(pwsh, ['-NoProfile','-NonInteractive','-Command', cmd])`
- **stdin 传 JSON**：hook 的结构化输入（`hookInput` 序列化）通过子进程 stdin 写入
- **沙箱**（`:1041-1075`）：sandboxing 开启时 hook 命令被 `SandboxManager.wrapWithSandbox` 包一层 **network-only** 沙箱——全部出网默认拒绝（核心威胁是数据外传/载荷下载），文件系统不做额外限制（合法 hook 需要读写项目文件）；需要网络的 hook 应使用 `http` 类型
- **超时**：`hook.timeout * 1000` 或默认 `TOOL_HOOK_EXECUTION_TIMEOUT_MS`（`:960-962`）
- **后台化**：`executeInBackground`（`:185`）——hook 输出 `{"async": true}` 时立即返回继续主流程，后台等待完成（`AsyncHookRegistry` 见 `src/utils/hooks/AsyncHookRegistry.ts`）

### 4.3 结果解析与协议语义

**stdout 解析** `parseHookOutput`（`src/utils/hooks.ts:400-452`）：
- 不以 `{` 开头 → 纯文本（作为 hook 成功输出展示）
- 是 JSON → `hookJSONOutputSchema`（zod，`src/types/hooks.ts:50-176`）校验，失败时把期望 schema 附在错误里
- 同步输出 schema 支持：`continue`、`suppressOutput`、`stopReason`、`decision: approve|block`、`reason`、`systemMessage`、`hookSpecificOutput`（按事件名区分：PreToolUse 的 `permissionDecision`/`updatedInput`；UserPromptSubmit/PostToolUse/SessionStart 的 `additionalContext`；PermissionRequest 的 allow/deny 决策等）

**`processHookJSONOutput`**（`src/utils/hooks.ts:569`）把 JSON 输出映射为 `HookResult` 字段（`additionalContext`、`permissionBehavior`、`updatedInput`、`preventContinuation` 等，见 `AggregatedHookResult` 注释 `:360-377`）。

**退出码协议**：
- exit `2` → blocking（`:2784-2786`、`:3475`）
- exit `0` → 成功，用 stdout；其他非零 → 非阻塞错误，用 stderr（`:3477-3479`）
- HTTP hook 同理按 body/状态判定（`parseHttpHookOutput`，`:454`）

## 5. 工具级 hooks（PreToolUse / PostToolUse）

执行链：工具执行由 `src/services/tools/toolExecution.ts` 编排，hooks 包装在 `src/services/tools/toolHooks.ts`：

- `runPreToolUseHooks`（`toolHooks.ts:443`）：遍历 `executePreToolHooks`，把结果转成 type-discriminated yield：`hookPermissionResult`（allow/deny/ask + `updatedInput` + `decisionReason: { type: 'hook', hookName }`）、`hookUpdatedInput`（无权限决策但改参，正常权限流程继续，`:573-578`）、`preventContinuation`、`additionalContext`、`stop`
- `resolveHookPermissionDecision`（`toolHooks.ts:340`）：**hook 的 allow 不绕过 settings 的 deny/ask 规则**——allow 后仍跑 `checkRuleBasedPermissions`（`:381-413`）；deny 直接拒绝（`:416-419`）；ask 作为 `forceDecision` 传入 `canUseTool` 弹窗（`:423-440`）
- `runPostToolUseHooks`（`toolHooks.ts:39`）：处理 blocking（yield `hook_blocking_error` 附件）、`preventContinuation`（yield `hook_stopped_continuation` 并 return，`:122-134`）、`additionalContexts`、MCP 工具的 `updatedMCPToolOutput` 输出替换（`:150-155`）
- `runPostToolUseFailureHooks`（`toolHooks.ts:197`）：工具失败后同类处理

## 6. 进度与事件广播

- `HookProgress` 类型（`src/types/hooks.ts:227-234`）→ UI 组件 `src/components/messages/HookProgressMessage.tsx`
- `src/utils/hooks/hookEvents.ts`：通用事件系统，`emitHookStarted` / `emitHookProgress`（`startHookProgressInterval` 每 1s 拉增量输出）/ `emitHookResponse`；默认只广播低噪 `SessionStart`/`Setup`，SDK `includeHookEvents` 或远程模式下 `setAllHookEventsEnabled(true)` 放开全部（`hookEvents.ts:18`、`:184`）
- `registerHookEventHandler` 有 pending 队列（上限 100）缓存 handler 注册前的事件（`:57-81`）

## 7. 其他执行形态

| 类型 | 实现 | 说明 |
|------|------|------|
| `prompt` | `src/utils/hooks/execPromptHook.ts` | 用小模型对 hookInput 做判定，返回 JSON 决策 |
| `agent` | `src/utils/hooks/execAgentHook.ts` | 起一个 subagent 跑 prompt |
| `http` | `src/utils/hooks/execHttpHook.ts` | POST JSON 到 url，body 解析同 stdin 协议 |
| `function`/`callback` | `executeHookCallback`（`src/utils/hooks.ts:5008`）| 内部注册的 TS 回调，带 `HookCallbackContext`（getAppState / updateAttributionState，`src/types/hooks.ts:196-219`）|

## 8. 其他事件入口（同一 executeHooks 核心）

- `executeStopHooks` / `executeStopFailureHooks`（`:3738`）—— 主循环每轮结束时
- `executePreCompactHooks` / `executePostCompactHooks`（`:4120` / `:4193`）
- `executeSessionEndHooks`（`:4256`，超时上限 `getSessionEndHookTimeoutMs` `:177`）
- `executeSessionStartHooks` / `executeSetupHooks` / `executeSubagentStartHooks`（`:4026` / `:4061` / `:4091`）
- `executeNotificationHooks`（`:3714`）、`executeConfigChangeHooks`（`:4373`）、`executeCwdChangedHooks` / `executeFileChangedHooks`（`:4419` / `:4437`）
- `executeElicitationHooks` / `executeElicitationResultHooks`（`:4638` / `:4693`）—— MCP elicitation 交互
- `executeWorktreeCreateHook` / `executeWorktreeRemoveHook`（`:5096` / `:5135`）
- 特殊：`executeStatusLineCommand`（`:4752`）、`executeFileSuggestionCommand`（`:4843`）—— 高频 UI 钩子，独立轻量路径

## 9. 安全设计小结

1. **trust 门禁**：交互模式所有 hook 必须先接受 workspace trust（`shouldSkipHookDueToTrust`，`:287-297`）
2. **network-only 沙箱**：hook 命令默认禁止出网，防数据外传（`:1041-1075`）
3. **allow 不越权**：PreToolUse hook 的 allow 仍受 settings deny/ask 规则约束（`toolHooks.ts:330-339` 注释明确 inc-4788 类比）
4. **policy 锁定**：`allowManagedHooksOnly` 只跑托管 hook；`disableAllHooks` 全禁
5. **插件缺失预检**：避免"缺脚本 exit 2 = block"卡死交互（`:908-919`）

## 10. 如何新增一个 hook

### 方式一：写 settings.json（推荐、可持久化）

`hooks` 字段为 `事件 → matcher → hooks 列表` 三层结构（schema：`src/schemas/hooks.ts:192-211`）：

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "python3 check.py", "timeout": 30 }]
      }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "echo '{\"hookSpecificOutput\":{\"hookEventName\":\"UserPromptSubmit\",\"additionalContext\":\"...\"}}'" }] }
    ]
  }
}
```

存放位置（加载逻辑 `src/utils/hooks/hooksSettings.ts:92-161`）：

| 文件 | 级别 |
|------|------|
| `~/.claude/settings.json` | 用户级 |
| `.claude/settings.json` | 项目级（可提交 git） |
| `.claude/settings.local.json` | 本地覆盖，不入库 |

关键点：

- 事件名必须为 `HOOK_EVENTS` 枚举之一（28 个，`src/entrypoints/sdk/coreTypes.ts:25-53`）
- matcher：工具类事件填工具名（支持 glob，如 `"Write|Edit"`）；`UserPromptSubmit`/`Stop` 等留空匹配全部（`src/utils/hooks.ts:1751-1806`）
- 四种 hook 类型（`src/schemas/hooks.ts:32-161`）：
  - `command`：shell 命令，stdin 收 JSON，exit 2 = block；可选 `shell`/`timeout`/`async`/`asyncRewake`/`once`/`if`（权限规则语法如 `"Bash(git *)"`，不匹配则不 spawn）
  - `prompt`：LLM 判定，`$ARGUMENTS` 引用 hook 输入 JSON
  - `agent`：agentic 校验器
  - `http`：POST JSON 到 url；headers 的 `$VAR` 插值需 `allowedEnvVars` 白名单
- 共有可选字段：`timeout`（秒）、`statusMessage`（spinner 文案）、`once`（跑一次即移除）

### 方式二：`/hooks` 命令（交互式菜单）

`/hooks`（`src/commands/hooks/index.ts:3-9`）→ 选事件 → 选配置来源 → 添加/编辑 hook，UI 为 `src/components/hooks/HooksConfigMenu.tsx`。

### 方式三：session hook（仅当前会话，内存态）

`addSessionHook(setAppState, sessionId, event, matcher, hook)`（`src/utils/hooks/sessionHooks.ts:68`），不落盘；`addFunctionHook`（`:93`）注册内部回调 hook；`clearSessionHooks`（`:437`）清空。

### 方式四：插件 / Skill 分发

插件在 `hooks/hooks.json` 声明（`src/utils/plugins/loadPluginHooks.ts` 加载），命令可用 `${CLAUDE_PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_DATA}` / `${user_config.X}` 占位符（`src/utils/hooks.ts:901-939`）；skill 同理（`SkillHookMatcher`，`src/utils/settings/types.ts:1193`）。

### 验证方式

1. 重启会话（settings hooks 启动时加载）
2. 触发对应事件，观察 spinner 的 `HookProgressMessage` 或 `claude --debug` 日志
3. 输出非法 JSON 时错误信息附带期望 schema（`src/utils/hooks.ts:417-445`），照改即可

> 安全提醒：首次使用需 workspace trust；sandboxing 开启时 command hook 默认禁出网，需要网络用 `http` 类型（`src/utils/hooks.ts:287-297`、`:1041-1075`）。
