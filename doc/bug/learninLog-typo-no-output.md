# Bug: 主查询无输出（learninLog 拼写错误导致 ReferenceError）

## 用户原始 Query

> 这个项目测试没有输出了，日志在这个 /Users/zhouli/.claude/debug/learning-latest.log

## 问题现象

用户运行 CLI（OpenAI 兼容层，`qwen3.7-max` 模型），输入内容后界面没有任何 AI 回复输出。日志 `learning-latest.log` 中，主查询（`repl_main_thread`）在打印完 `query.messagesForQuery` 之后，直接跳到 `query.outcome didThrow=true`，中间没有任何后续步骤（`query.query_autocompact_start`、模型调用、流式事件等）。

关键日志片段：

```
[learning] +15970ms repl.context_ready systemPromptChars=26953 toolCount=38
[learning] +15971ms query.start messageCount=2 querySource=repl_main_thread ...
[learning] +15999ms query.systemPrompt ...
[learning] +16000ms query.config ...
[learning] +16001ms query.toolUseContext toolUseContext=[unserializable]
[learning] +16015ms query.messagesForQuery messagesForQuery=[object Object],[object Object]
[learning] +16025ms query.outcome didThrow=true consumedCommands=0   ← 异常发生在这里
```

注意：首次提交时标题生成（`generate_session_title` 的 `queryHaiku`）走的是独立的 `queryModelOpenAI` 路径，不受影响，所以仍能产生少量输出；后续提交因标题已生成，主查询继续抛异常，因此完全无输出。

## 问题根因

`src/utils/toolResultStorage.ts` 的 `applyToolResultBudget` 函数体第一行有一处调试残留的拼写错误：

```ts
export async function applyToolResultBudget(
  messages: Message[],
  state: ContentReplacementState | undefined,
  writeToTranscript?: (records: ToolResultReplacementRecord[]) => void,
  skipToolNames?: ReadonlySet<string>,
): Promise<Message[]> {
  learninLog('')   // ← 拼写错误：应为 learningLog，且该符号未导入/未定义
  if (!state) return messages
  ...
```

- `learninLog` 是 `learningLog` 的拼写错误，文件顶部也未 `import` 任何名为 `learninLog` 的符号。
- 因此每次调用 `applyToolResultBudget` 都会抛出 `ReferenceError: learninLog is not defined`。

调用链：

1. `src/query.ts:588` 主查询 `queryLoop` 中 `await applyToolResultBudget(...)`。
2. `applyToolResultBudget` 第一行即抛出 `ReferenceError`。
3. 异常沿 `queryLoop` → `query()` 传播，被 `src/query.ts:333` 的 `catch` 捕获，设置 `didThrow = true` 并 rethrow。
4. 主查询从未到达模型调用（`deps.callModel`），因此没有任何输出。

这就是日志中 `query.messagesForQuery`（`query.ts:545`）之后直接出现 `query.outcome didThrow=true`、中间步骤全部缺失的原因。

## 涉及文件与行号

- `src/utils/toolResultStorage.ts:931` — `learninLog('')` 调试残留（根因）。
- `src/query.ts:588` — 调用 `applyToolResultBudget`，异常发生点。
- `src/query.ts:333-336` — `catch` 捕获并 rethrow，`didThrow=true`。

## 修复方案

删除 `applyToolResultBudget` 函数体中无用的调试残留 `learninLog('')` 一行：

```ts
): Promise<Message[]> {
  if (!state) return messages
```

## 验证结果

- `bunx tsc --noEmit` 零错误通过。
- `read_lints` 对 `src/utils/toolResultStorage.ts` 无诊断。
- 该行删除后，`applyToolResultBudget` 恢复正常：`state` 为 `undefined` 时直接返回 `messages`，否则正常执行预算 enforcement，主查询可继续走到模型调用并产出输出。
