# 斜杠命令的执行分发（processSlashCommand）

> 对应源码：`src/utils/processUserInput/processSlashCommand.tsx`、`src/types/command.ts`、`src/utils/processUserInput/processUserInput.ts`
> 引用格式：`文件路径:行号`
> 前置链路（建议列表与选择）见 `src/utils/suggestions/commandSuggestions.md`

## 链路位置

```
输入框 onSubmit → REPL onQuery → processUserInput
  → 检测 inputString.startsWith('/')（processUserInput.ts:557-570）
    → 动态 import('./processSlashCommand.js')（减少主包体积）
      → processSlashCommand()（processSlashCommand.tsx:427）
        → parseSlashCommand() 拆出命令名与参数（src/utils/slashCommandParsing.ts）
        → findCommand(commandName, context.options.commands)（src/commands.ts:788）
        → 按 command.type 三路分发
```

## Command 类型（判别联合）

`src/types/command.ts:219-220`：

```ts
export type Command = CommandBase & (PromptCommand | LocalCommand | LocalJSXCommand)
```

- `CommandBase`：name、description、isEnabled、availability、argumentHint、aliases 等
- `PromptCommand`（`:25`）：`progressMessage`、`contentLength`、`argNames`、`allowedTools`、`source`、`context: 'inline' | 'fork'`、可带 `hooks`（skill 调用时注册 hook）
- `LocalCommand`（`:74`）：`load: () => Promise<{ call: LocalCommandCall }>` 懒加载，`call` 返回 `LocalCommandResult`（`:16-23`）
- `LocalJSXCommand`（`:146`）：`load: () => Promise<{ call: LocalJSXCommandCall }>`，`call(onDone, context, args)` 返回 React 节点

## 三路分发（processSlashCommand.tsx）

### `case 'local-jsx'`（`:732`）—— 交互式 UI 命令

1. `command.load()` 懒加载实现模块（如 `/hooks` → `src/commands/hooks/`）
2. `call(onDone, context, args)` 返回 React 节点
3. 节点通过 `setToolJSX` 渲染到终端（Ink），命令内部呈现 Dialog/菜单（如 `HooksConfigMenu`）
4. 命令完成时调用 `onDone(result, { display, shouldQuery, metaMessages, nextInput, ... })`（类型见 `src/types/command.ts:117-128`）resolve 外层 Promise

### `case 'local'`（`:857`）—— 本地纯函数命令

1. `call(args, context)` 执行，返回 `{ type: 'text', value }` 等结果
2. 敏感命令（`isSensitive`）参数显示为 `***`（`:858`）
3. 输出包装成 `<local-command-stdout>` 消息展示，**不发给模型**；`shouldQuery: false`

### `case 'prompt'`（`:938`）—— 展开为模型输入

1. `context === 'fork'` 时走 `executeForkedSlashCommand` 起独立 subagent（`:941-946`）
2. 否则取命令的 markdown content，做参数替换：`$ARGUMENTS` / 位置参数 `$1`（配合 `argNames`）
3. 展开内容作为用户消息进入对话（附 `allowedTools`、`model` 等），继续走正常 query 流程
4. skills（`loadSkillsDir` 加载的 SKILL.md）就是 prompt 命令的典型来源

## 其他要点

- **bridge/远程模式**：`skipSlashCommands` 时仍解析命令做安全检查，`getBridgeCommandSafety` 决定是否放行（`processUserInput.ts:444-467`）
- **ultraplan 关键字**：非斜杠输入命中关键词时重写为 `/ultraplan ...` 走同一分发（`processUserInput.ts:492-514`）
- 命令名合法性：`looksLikeCommand` 只允许 `[a-zA-Z0-9:_-]`（`processSlashCommand.tsx:421-425`），避免把文件路径当命令
- `processPromptSlashCommand`（`:1065`）是 prompt 类型的独立入口，供 SkillTool 等复用
