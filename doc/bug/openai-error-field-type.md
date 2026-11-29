# Bug 修复记录：OpenAI 路径 catch 块 error 字段类型错误

**日期**: 2026-11-03

## 用户 Query

> 报这个错的时候，在CLI的终端输出的消息把错误显示
> （选中 `src/services/api/openai/index.ts:575-584`）

## 根因

`src/services/api/openai/index.ts` 的 `queryModelOpenAI` 异常兜底 `catch` 块中，
把 **`Error` 对象** 通过 `as unknown as SDKAssistantMessageError` 强转塞进了
`createAssistantAPIErrorMessage` 的 `error` 字段。

- `error` 字段的类型是 `SDKAssistantMessageError`，一个**字符串字面量联合类型**：
  `'authentication_failed' | 'billing_error' | 'rate_limit' | 'invalid_request' | 'server_error' | 'unknown' | 'max_output_tokens'`
- 强转后运行时 `lastMessage.error` 是 `Error` 对象（`[object Object]`），而不是合法字符串。

**下游影响**（`src/query.ts:1564`）：

```ts
error: lastMessage.error ?? lastMessage.apiError ?? 'api_error',
```

由于 `lastMessage.error` 是 truthy 的 `Error` 对象，`??` 会取它（而非回退到
`apiError` 字符串），导致 `terminal.error` 变成 `Error` 对象，与主路径
（`claude.ts` 经 `getAssistantMessageFromError` 返回的字符串）行为不一致，
污染错误传播链，错误信息无法以可读文本正确显示。

## 修复方案

对齐主路径 `getAssistantMessageFromError` 的兜底行为，将 `error` 字段改为合法
字符串 `'unknown'`，并删除因不再使用而冗余的 `SDKAssistantMessageError` 导入。

### 改动前

```ts
} catch (error) {
  const errorMessage = error instanceof Error ? error.message : String(error)
  learningLog(`[OpenAI] Error: ${errorMessage}`, { level: 'error' })
  yield createAssistantAPIErrorMessage({
    content: `API Error: ${errorMessage}`,
    apiError: 'api_error',
    error: (error instanceof Error
      ? error
      : new Error(String(error))) as unknown as SDKAssistantMessageError,
  })
}
```

### 改动后

```ts
} catch (error) {
  const errorMessage = error instanceof Error ? error.message : String(error)
  learningLog(`[OpenAI] Error: ${errorMessage}`, { level: 'error' })
  yield createAssistantAPIErrorMessage({
    content: `API Error: ${errorMessage}`,
    apiError: 'api_error',
    error: 'unknown',
  })
}
```

同时删除 `import type { SDKAssistantMessageError } from '../../../entrypoints/agentSdkTypes.js'`。

## 涉及文件与行号

- `src/services/api/openai/index.ts:574-582`（catch 块）
- `src/services/api/openai/index.ts:70`（删除的 import）

## 验证

- `read_lints` → 0 diagnostics

## 第二轮修复（2026-11-03）：错误输出到终端 stderr

用户反馈：`learningLog` 文件里能看到 `[OpenAI] Error: 403 Free quota exhausted...`，
但 CLI 终端没有显示任何错误。

修复：在 catch 块中，`yield` 错误消息之外，额外用 `process.stderr.write` 把错误
直接输出到终端，确保 headless / 非交互模式下用户也能看到具体错误。

最终 catch 块：

```ts
} catch (error) {
  const errorMessage = error instanceof Error ? error.message : String(error)
  learningLog(`[OpenAI] Error: ${errorMessage}`, { level: 'error' })
  // 把错误直接输出到终端 stderr，确保 headless / 非交互模式下用户也能看到具体错误
  process.stderr.write(`API Error: ${errorMessage}\n`)
  yield createAssistantAPIErrorMessage({
    content: `API Error: ${errorMessage}`,
    apiError: 'api_error',
    error: 'unknown',
  })
}
```

验证：`read_lints` → 0 diagnostics。

## 备注

- `grok/index.ts` 与 `gemini/index.ts` 存在相同的反模式（`error` 字段塞 `Error` 对象），
  本次按最小改动原则未一并修改，后续可同样修复。
- 若错误在 headless `-p` 模式下仍只显示笼统的 `Execution error`，根因在
  `src/cli/print.ts` 的 `error_during_execution` 分支（只输出固定文案），不在本文件范围。
- 已追踪消息管道链路（openai catch → query.ts yield → QueryEngine result → print），
  理论上 yield 的错误消息应能渲染，但用户反馈终端未见；stderr 直出是最直接的兜底。
