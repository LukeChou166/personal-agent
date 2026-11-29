# 一个终端 AI 编程助手是怎么长出来的 —— 从零讲一遍每个功能的"为什么"

> 讲故事式架构导读：每个功能按「遇到的问题 → 想出的方案 → 代码落地」展开
> 引用格式：`文件路径:行号`
> 各机制的技术细节见：`src/utils/hooks.md`、`src/utils/suggestions/commandSuggestions.md`、`src/utils/processUserInput/processSlashCommand.md`、`src/skills/loadSkillsDir.md`

## 第 1 章 起点：一个跑在终端里的聊天程序

**问题**：终端里怎么做一个能持续对话、还能执行操作的应用？

**方案**：REPL（读-求值-打印循环）+ React。

**落地**：终端 UI 用 Ink（React 的终端渲染器）实现。`src/screens/REPL.tsx` 是主界面组件，管理输入框、消息列表、权限弹窗；用户每敲一句话就进入一轮处理。这一层只管"看到什么、听到什么键盘事件"，不管业务。

## 第 2 章 斜杠命令：有些事不该让模型"猜"

**问题**：像退出、清屏、切换模型这种动作，需要 100% 确定的本地逻辑，一次都不能错。

**方案**：约定 `/` 开头的输入是命令，走注册表直接分发到本地函数，完全不经过模型。

**落地**：
- 每个命令是一个 `Command` 对象，`getCommands()` 汇总（`src/commands.ts:567`）
- 输入 `/` 出提示：`useTypeahead` 检测斜杠开头，Fuse.js 模糊匹配（`src/hooks/useTypeahead.tsx:852`）
- 回车后 `processSlashCommand` 按 `command.type` 分发（`src/utils/processUserInput/processSlashCommand.tsx:732/857/938`）：
  - `local`：纯本地函数，不进模型
  - `local-jsx`：返回 React 界面（如 `/hooks` 菜单）
  - `prompt`：展开成消息发给模型
- 设计精髓：`SuggestionItem.metadata` 直接携带 `Command` 对象——提示与执行是同一个对象，选择即执行

## 第 3 章 Skill：把"工作方法"存成 Markdown

**问题**：每次口头教模型工作流程太浪费，需要可复用、可分享的说明书。

**方案**：Markdown 即程序。`SKILL.md` + YAML 头声明参数/权限/触发时机，调用时展开成模型消息。

**落地**：
- `getSkillDirCommands` 扫描 `~/.claude/skills`、项目 `.claude/skills`，解析成 `type: 'prompt'` 命令（`src/skills/loadSkillsDir.ts:640`）
- `createSkillCommand` 的 `getPromptForCommand` 闭包（`:346`）：注入目录、替换 `$ARGUMENTS`、替换 `${CLAUDE_SKILL_DIR}`、执行内联 shell（`` !`cmd` ``）
- `allowed-tools` 变成本轮额外工具授权；`context: fork` 起独立 subagent
- 本质：prompt 命令的语法糖 + 参数/权限/目录约定

## 第 4 章 工具系统：模型只会"说"，得有人"做"

**问题**：模型输出文字说"我要读文件"，谁去真的读？且可执行的动作必须可控。

**方案**：统一 Tool 接口——名字、参数 schema、执行逻辑、权限声明。模型只"点菜"（tool_use），本地"做菜"。

**落地**：
- 接口 `src/Tool.ts`；60+ 工具在 `packages/builtin-tools/src/tools/`；注册表 `src/tools.ts`
- `src/services/tools/toolExecution.ts` 接住 tool_use：解析参数 → 查权限 → 执行 → 回传 tool_result
- 主循环 `src/query.ts`：发消息 → 收流式响应 → 有 tool_use 就执行再回传 → 直到纯文本回复

## 第 5 章 权限系统：AI 会犯错，得有围栏

**问题**：工具能改文件、跑 shell，AI 可能误删文件或被提示词攻击诱导。

**方案**：每次执行前过权限检查，三档规则 `allow` / `ask` / `deny`；来源包括用户记忆、settings.json、policy。

**落地**：
- 入口 `canUseTool`，规则匹配 `checkRuleBasedPermissions`（`src/utils/permissions/permissions.ts`）
- 决策是结构体 `PermissionResult`（behavior + decisionReason），UI 可解释"为什么弹窗/拒绝"
- 权限是独立层：工具只声明 `checkPermissions`，放行逻辑统一在管道里

## 第 6 章 Hook：给用户一个"翻译器"，把意图变成行为

**问题**：核心流程固定，但用户想插自己的逻辑（改完 .ts 自动 lint、禁止动 legacy/ 等）。核心循环不可能内置所有人的需求。

**方案**：切出 28 个生命周期事件（`src/entrypoints/sdk/coreTypes.ts:25`），在这些点位执行用户配置的动作；"配置的文字"不会自己跑，所以需要翻译器。

**落地**（`src/utils/hooks.ts`）：
1. 四种翻译器（`src/schemas/hooks.ts:32-161`）：
   - `command`：spawn 子进程，事件上下文序列化成 JSON 从 stdin 喂入（`src/utils/hooks.ts:830`）
   - `prompt`：小模型判定；`agent`：subagent 验证；`http`：POST
2. 说话协议：exit 2 = 阻止（`:2784`）；stdout JSON（decision/reason/additionalContext）zod 校验（`src/types/hooks.ts:50`）
3. 回注流程：PreToolUse 参与权限裁决（但 allow 不绕过 settings deny，`src/services/tools/toolHooks.ts:340`）；UserPromptSubmit block 吞掉输入（`processUserInput.ts:204`）；additionalContext 注入模型

设计精髓：倒置的控制权——核心流程定"何时"，用户定"何事"，JSON 协议解耦。同 git hooks / webpack plugin。

## 第 7 章 信号：用户按 Esc 了，正在跑的东西怎么办？

**问题**：AI 可能跑 10 分钟的测试、hook 可能卡死、subagent 可能跑飞，必须能从上到下叫停一切。

**方案**：AbortController 信号树。每轮创建（`src/QueryEngine.ts:46` `createAbortController`），signal 随 ToolUseContext 传遍每个异步执行点——API 流、工具子进程、hook 子进程、subagent。

**落地**：
- Esc → `useCancelRequest` → `abort()` → signal aborted
- 各执行点自行监听：hook 中止返回 `hook_cancelled`（`toolHooks.ts:597-618`）、API 流断开、子进程 kill
- 两道保险：超时（hook timeout）、后台化（`{"async": true}` 立即返回，`AsyncHookRegistry`）
- 精髓：协作式取消——每环节自己优雅收尾，会话状态不坏

## 第 8 章 Compaction：上下文是有限的

**问题**：历史消息越滚越多，上下文窗口会爆，token 越来越贵。

**方案**：接近上限时压缩旧对话为摘要，替换历史并插入 `compact_boundary` 标记。

**落地**：`src/QueryEngine.ts`：每轮查 token → 触发 compaction → 记录边界（`:706-725`）→ 释放边界前消息供 GC（`:960-964`）；skill 调用经 `addInvokedSkill` 记账（`processSlashCommand.tsx:1155`）以便压缩时保留必要内容。

## 第 9 章 收尾：把所有章节串回一轮对话

```
用户敲下 "/review 这个 PR" 回车
 ├─ ① useTypeahead 匹配建议，Enter 选中                 (第2章)
 ├─ ② processSlashCommand 认出 skill，展开正文+参数      (第3章)
 ├─ ③ UserPromptSubmit hook：放行/拦截/补充上下文        (第6章)
 ├─ ④ QueryEngine 创建 AbortController，发 API 请求      (第7章)
 │    模型：我要用 Bash 跑 `npm test`（tool_use）
 ├─ ⑤ PreToolUse hook → 权限规则 → 弹窗或放行            (第5、6章)
 ├─ ⑥ 执行工具，PostToolUse hook 收尾                    (第4、6章)
 ├─ ⑦ 结果回传模型，循环 ④-⑦ 直到纯文本回复
 ├─ ⑧ 任何时刻按 Esc → abort 信号贯穿取消                (第7章)
 └─ ⑨ 上下文快满 → compaction 压缩                       (第8章)
```

**三条贯穿全文的设计原则**：

1. **分层解耦靠"协议"**：命令用 type 判别联合、hook 用 stdin JSON + 退出码、工具用 tool_use/tool_result——层与层只认协议不认实现
2. **确定性与智能性分工**：不该模型猜的（命令）走注册表，该模型发挥的（skill、工具调用）走 prompt
3. **一切异步都带信号和超时**：abort signal + timeout + async 后台化，是"随时叫停且状态不坏"的底气
