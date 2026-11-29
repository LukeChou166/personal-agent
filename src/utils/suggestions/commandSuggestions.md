# 斜杠命令建议（补全提示）的实现

> 对应源码：`src/utils/suggestions/commandSuggestions.ts`、`src/hooks/useTypeahead.tsx`、`src/components/PromptInput/PromptInputFooterSuggestions.tsx`
> 引用格式：`文件路径:行号`
> 完整链路（含执行分发）见同目录说明与 `src/utils/processUserInput/processSlashCommand.md`

## 链路总览

```
PromptInput.tsx:1281  挂载 useTypeahead
  → 输入变化（useTypeahead.tsx:797-858）
    → isCommandInput() 且无实参 → generateCommandSuggestions()
  → 渲染 PromptInputFooterSuggestions.tsx（最多 5 条）
  → 上下键移动 selectedSuggestion
  → Enter → applyCommandSuggestion()（useTypeahead.tsx:1293-1310）
    → 填回输入框 "/cmd "，无需参数时直接 onSubmit 执行
```

## 1. 触发条件（useTypeahead）

- 只取光标前文本做匹配：`value.substring(0, effectiveCursorOffset)`（`useTypeahead.tsx:797`）
- 需满足：`mode === 'prompt'`、`isCommandInput(commandInput)`（以 `/` 开头）、无实参（`hasCommandWithArguments`，`:798-803`）
- 命令后已带空格且是精确匹配时，改为显示**参数提示**（静态 `argumentHint` 或 `argNames` 渐进提示，`:821-846`），不再显示命令列表
- `@` 文件、shell、`#` 频道等走各自的 suggestionType 分支（`:894` 起）

## 2. 命令数据源

- `getCommands(cwd)`（`src/commands.ts:567`）聚合：内置命令（`src/commands/*/index.ts`，静态 import + `feature()` 门控 require）、skills（`src/skills/loadSkillsDir.ts`）、插件命令（`loadPluginCommands`）、MCP 命令
- REPL 中经 `useMergedCommands` memoize 合并（`src/hooks/useMergedCommands.ts:5-15`），commands 数组身份稳定 → Fuse 索引只重建一次

## 3. 匹配算法（commandSuggestions.ts）

- **空 query（只输入 `/`）**（`:318-388`）：
  1. 最近使用的 prompt 命令（`getSkillUsageScore` 排序，取前 5）
  2. builtin（`local`/`local-jsx`）
  3. userSettings / projectSettings / policySettings / 其他，各类内按字母序
- **非空 query**：Fuse.js 模糊索引（`getCommandFuse`，`:30-80`），按 commands 数组身份缓存；keys 权重：commandName 3 > 命令分段 partKey 2 ≈ alias 2 > description 0.5
- 排序优先级（`:433-482`）：精确名 > 精确别名 > 前缀名（短的优先）> 前缀别名 > fuzzy 分数（相近时使用频次 tiebreaker）
- 隐藏命令的精确输入仍可命中（prepending `hiddenExact`，`:400-410`、`:500-505`）
- 有实参的输入不显示建议（`hasCommandArgs`，`:311-313`）

## 4. SuggestionItem 与 metadata

`createCommandSuggestionItem`（`:265-296`）产出：

```ts
{ id, displayText: '/name (alias)', tag, description, metadata: Command }
```

**`metadata` 携带完整 `Command` 对象**——这是选择后能执行对应逻辑的载体。类型定义（`src/components/PromptInput/PromptInputFooterSuggestions.tsx:7-24`）。

## 5. 应用与执行

- `applyCommandSuggestion`（`commandSuggestions.ts:512-548`）：`onInputChange('/cmd ')` + 光标移到末尾；`shouldExecute=true` 且命令无 `argNames` 时直接 `onSubmit(newInput, /* isSubmittingSlashCommand */ true)`（`:540-547`）
- Enter：`handleEnter`（`useTypeahead.tsx:1293-1310`）；Tab：只补全不执行
- 之后进入执行分发，见 `src/utils/processUserInput/processSlashCommand.md`

## 6. 附加能力

- **句子中间的斜杠命令** ghost 补全：`findMidInputSlashCommand`（`:114-154`，找光标前空白后跟 `/` 的 token）、`getBestCommandMatch`（`:164-195`）
- **高亮已输入文本中的命令**：`findSlashCommandPositions`（`:561-576`）
- 重复命令不去重：不同来源（user/project/plugin）同名命令都保留（`:484-487` 注释）
