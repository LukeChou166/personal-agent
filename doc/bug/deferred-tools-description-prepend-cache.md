# 修复：工具 description（available-deferred-tools）被 append 到末尾导致 prompt cache 失效

## 用户原始 query

> 修复bug， tools 的message 没有在 <system-reminder> The following skills are available for use with the Skill tool: 之后，被 用户输入插入了，导致缓存失效
>
> 是 用户输入或者工具返回结果在message中，插入到工具 desciption前面了，导致不变的desciption，被变化的结果干扰

## 问题根因

`src/services/api/claude.ts` 中，当 tool search 启用但 delta 附件未启用时（`useSearchExtraTools && !isDeferredToolsDeltaEnabled()`），会向 `messagesForAPI` 注入一条 `<system-reminder><available-deferred-tools>...</available-deferred-tools></system-reminder>` 消息，用来向模型公告可用的 deferred 工具（即「工具 description」）。

原代码把这条消息 **append 到了 `messagesForAPI` 末尾**：

```js
messagesForAPI = [
  ...messagesForAPI,
  createUserMessage({ content: `<system-reminder>...<available-deferred-tools>...`, isMeta: true }),
]
```

这样「工具 description」（相对稳定的内容）就被排在了所有**用户输入 / 工具返回结果（tool_result）之后**。由于用户输入和 tool_result 每次都会变化，稳定的 description 被变化的内容推到后面，破坏了 prompt cache 的前缀稳定性，导致缓存失效。

代码附近注释本身写的就是「ephemeral **prepend**」，说明本意是 prepend，实现却写成了 append（`claude.ts:1042` 处注释也误写为 "appended"）。对照 `src/services/api/openai/index.ts:129-135` 的同名逻辑 `prependDeferredToolListIfNeeded`，它用的是 prepend：

```js
return [
  createUserMessage({ content: `<available-deferred-tools>...`, isMeta: true }),
  ...messages,
]
```

## 涉及文件与行号

- `src/services/api/claude.ts`
  - 注入点：`messagesForAPI = [...messagesForAPI, createUserMessage(...)]`（原 append）
  - 相关注释：`claude.ts:1040-1047`（误写 "appended"）、`claude.ts:1295-1301`、`claude.ts:1329-1332`
- 对照实现（正确）：`src/services/api/openai/index.ts:113-136`

## 修复方案

将注入方式由 **append 改为 prepend**，让「工具 description」紧跟在 system prompt 之后、所有用户输入 / tool_result 之前，进入稳定的缓存前缀：

```js
messagesForAPI = [
  createUserMessage({ content: `...`, isMeta: true }),
  ...messagesForAPI,
]
```

同时把相关注释改为中文，并修正 `claude.ts:1042` 处 "appended" → "prepended" 的措辞。

## 验证命令与结果

```bash
bunx tsc --noEmit   # 通过，0 错误
```

（`read_lints` 对 `src/services/api/claude.ts` 返回 0 诊断）
