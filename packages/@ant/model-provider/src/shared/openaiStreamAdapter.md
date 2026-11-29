# adaptOpenAIStreamToAnthropic — OpenAI → Anthropic 流适配

> 目标源文件：`packages/@ant/model-provider/src/shared/openaiStreamAdapter.ts`
> 创建日期：2026-10-28

## 1. 定义与职责

`adaptOpenAIStreamToAnthropic`（`openaiStreamAdapter.ts:36`）把 OpenAI Chat Completions 的 SSE chunk 流转换成 Anthropic `BetaRawMessageStreamEvent` 流，供 Anthropic 路径的下游代码复用。

映射规则（见文件头注释 `:9-14`）：

| OpenAI | Anthropic 事件 |
|---|---|
| 首个 chunk | `message_start` |
| `delta.reasoning_content` | `content_block_start(thinking)` + `thinking_delta` + `content_block_stop` |
| `delta.content` | `content_block_start(text)` + `text_delta` + `content_block_stop` |
| `delta.tool_calls` | `content_block_start(tool_use)` + `input_json_delta` + `content_block_stop` |
| `finish_reason` | `message_delta(stop_reason)` + `message_stop` |

`finish_reason → stop_reason` 映射见 `mapFinishReason`（`:343`）：`stop→end_turn`、`tool_calls→tool_use`、`length→max_tokens`、`content_filter→end_turn`、其余→`end_turn`。

## 2. 调用点

| 调用点 | 说明 |
|---|---|
| `src/services/api/openai/index.ts:390` | OpenAI / OpenAI 兼容端点主路径（`CLAUDE_CODE_USE_OPENAI=1`），非 ChatGPT OAuth 时 |
| `src/services/api/grok/index.ts` | Grok 兼容层（`CLAUDE_CODE_USE_GROK=1`） |

ChatGPT 订阅态 OAuth 走的是另一条路：`adaptResponsesStreamToAnthropic`（`src/services/api/openai/responsesAdapter.ts`），不经本函数。

## 3. 消费方（谁读这些事件）

`src/services/api/openai/index.ts:429` 的 `for await (const event of adaptedStream)` 累积 `contentBlocks` / `usage` / `stopReason`，在 `message_stop`（`:491`）调用 `assembleFinalAssistantOutputs`（`:150`）组装**一条** `AssistantMessage`。

---

# 【实测】非流式 / `body` 包装响应会被静默丢弃

> 实测日期：2026-10-28，用 `bun test` 直接喂响应对象验证

## A. 被测响应

```json
{
  "body": {
    "choices": [
      {
        "finish_reason": "stop",
        "message": {
          "content": "理解大型开源项目确实是个挑战。...",
          "reasoning_content": "用户问的是如何学习大型开源项目的方法论问题。",
          "role": "assistant"
        }
      }
    ]
  },
  "is_complete": true
}
```

## B. 实测结果

| 输入形态 | 产出事件数 | text_delta | message_stop | 结论 |
|---|---|---|---|---|
| 原始（`body` 包装 + `message`） | **1**（仅 `message_start`） | ✗ | ✗ | **内容全丢** |
| 仅解 `body` 包装（仍是 `message`） | **1**（仅 `message_start`） | ✗ | ✗ | **内容全丢** |
| 真正的流式 `delta` 格式 | 10 | ✓ | ✓ | 正常 |

三种形态产出的首个事件都只有 `message_start`，因为 `:109-128` 的 `if (!started)` 在 `if (!delta) continue` **之前**，必然触发。

## C. 根因（三个独立缺陷）

### C1 `body` 包装层未解包

`:74` `const choice = chunk.choices?.[0]` —— 实际数据在 `chunk.body.choices`，adapter 没有做 `.body` 解包，`chunk.choices` 为 `undefined`。

### C2 只认 `delta`，不认非流式的 `message`

`:75` `const delta = choice?.delta`。OpenAI Chat Completions 规范中：
- **流式**：`choices[0].delta`
- **非流式**：`choices[0].message`

本 adapter 按流式设计，但 DeepSeek 等带 `reasoning_content` 的响应在非流式时字段挂在 `message` 下 → 读不到。

### C3 `if (!delta) continue` 连带跳过 `finish_reason`（最致命）

`:131` 的 `if (!delta) continue` 位于 `:274` 的 `if (choice?.finish_reason)` **之前**。delta 缺失时直接 `continue`，`finish_reason: "stop"` 永远不会进入处理分支 → `pendingFinishReason` 保持 `null` → `:317` `if (pendingFinishReason !== null)` 为 false → **`message_delta` 与 `message_stop` 均不 emit**。

## D. 后果链：静默产出 0 条 assistant message

1. `src/services/api/openai/index.ts:491` 的 `message_stop` case 从不触发 → 不 yield `AssistantMessage`
2. `:558` 的后备 `if (partialMessage)`：`partialMessage` 非 null（`message_start` 已 yield），但 `contentBlocks` 为空 `{}` → `assembleFinalAssistantOutputs` 的 `:180` `allBlocks.length > 0` 不满足 → 不 push
3. `stopReason` 为 `null` → `:200` 的 `max_tokens` 错误也不 push
4. **净产出：0 条 assistant message，且无任何错误**

上层 `src/query.ts` 收到空 assistant 消息集合，表现为「回复凭空消失 / 截断」，且不报任何错——这与 `src/services/api/claude.md` 中记录的「异常截断」现象一致，是本条 OpenAI 路径的实锤成因。

## E. 已实施的修复（2026-10-28）

改动全部集中在 `openaiStreamAdapter.ts`，共 4 处：

| # | 位置 | 改动 | 对应根因 |
|---|---|---|---|
| 1 | `toCompatChunk()`（新增，`:76`）+ `CompatDelta` / `CompatChunk` 类型（新增，`:37`、`:48`） | 循环开头 `const chunk = toCompatChunk(rawChunk)`，解包 `{ body, is_complete }` 信封；`usage` 内层缺失时回退到外层 | C1 |
| 2 | `:130` | `const delta = choice?.delta ?? choice?.message` | C2 |
| 3 | `:190` | `if (!delta && !choice?.finish_reason) continue`，并引入 `const payload = delta ?? EMPTY_DELTA` 供后续字段读取 | C3 |
| 4 | `:394` | 收尾条件从 `pendingFinishReason !== null` 改为 `if (started)`，`pendingFinishReason` 为空时 `stop_reason` 默认 `end_turn` | D 节静默空产出 |

附带修正：

- `:277` 非流式 `tool_calls` 无 `index` 字段，改用 `tc.index ?? toolBlocks.size` 生成 key，避免多个 tool call 塌缩到同一 map key
- `:203` 用 `CompatDelta` 类型取代原来的 `(delta as any).reasoning_content`，消除生产代码中的 `as any`

`is_complete` 字段仍未被消费（对解析结果无影响，未纳入）。

### 选择方案 3 而非「把 finish_reason 提到 continue 之前」的原因

若把 `finish_reason` 处理整体前移，当某个 chunk 同时携带 `delta.content` 与 `finish_reason`（部分兼容端点如此）时，会先 close 当前 text block、再因后续 content 新开一个 block，把一段完整文本拆成两个 content block。保持原位、仅放宽 `continue` 条件可避免该副作用，且不改变任何流式场景的既有行为。

---

# 【第二轮】流式内容错位：text 被写进 thinking block

> 排查日期：2026-10-29

## G. 现象

日志（`src/query.ts:1019` `learningLog('query.call_model.contentArr.message')`、`:1031` `contentArr`）显示：

- 大量 `stream_event`，其中出现 `{"type":"content_block_delta","index":2,"delta":{"type":"text_delta",...}}`
- 最终只有 **1 条** assistant message，其 `content` 有 **3 个 block**

「一条 message 含多个 block」是 OpenAI 路径的固有行为：**`src/services/api/openai/index.ts:496` 在 `message_stop` 时调用 `assembleFinalAssistantOutputs`，把所有 block 合并成一条**。Anthropic 路径（`src/services/api/claude.ts:2394`）则是每个 `content_block_stop` yield 一条、每条一个 block。所以「多条 stream_event → 一条 message」本身正常，**异常的是 `index: 2`**。

## H. 根因：单一游标 + 两个独立布尔标志

原实现（修复前）：

```ts
let currentContentIndex = -1      // 单一游标
let thinkingBlockOpen = false
let textBlockOpen = false
```

`currentContentIndex` 被 thinking / text / tool_use 三类 block 共用，而开关状态由两个独立布尔量维护。当**模型在回答开始后又输出 reasoning**（或 text 与 reasoning 交错）时：

1. reasoning 分支看到 `!thinkingBlockOpen` → `currentContentIndex++` 开一个新 thinking block
2. **但没有先 close 已 open 的 text block**（`content` 分支会 close thinking、`tool_calls` 分支会 close 两者，唯独 reasoning 分支什么都不 close）
3. 后续 `text_delta` 用 `currentContentIndex` emit → **写到了刚开的 thinking block 的 index 上**

复现（`bun test` 实测）：

```
B. text 后又有 reasoning
   start(0:thinking) delta(0) stop(0) start(1:text) delta(1:text)
   start(2:thinking) delta(2:thinking) delta(2:text_delta)   ← T2 落到 index 2
   → [1] text    text="T1"           ← 真正的 text 只剩 T1
   → [2] thinking thinking="R2" text="T2"   ← thinking block 多了 text 字段
```

下游 `src/services/api/openai/index.ts:462` 的 `block.text = (block.text ?? '') + delta.text` 会把 T2 累加进 thinking block，真正的 text block 被截断——**这就是「看着哪块解析给丢了」**。

另一个独立成因：**端点在非最终 chunk 上发了非空 `finish_reason`**。原代码在该分支立即 close 所有 block，导致后续内容被迫新开第二个 text block（即日志里的 `index: 2`）。实测复现为 3 个 block `[thinking, text "T1T2", text "T3"]`。

## I. 修复（2026-10-29）

| # | 改动 | 解决 |
|---|---|---|
| 1 | 用 `thinkingBlockIndex` / `textBlockIndex`（-1 表示未开）取代 `thinkingBlockOpen` / `textBlockOpen`；`currentContentIndex` 退化为纯粹的 index 分配器 | text_delta 永远写到 text block 自己的 index |
| 2 | 新增 `closeThinking()` / `closeText()` / `closeAllContent()` 内部 generator，通过 `yield*` 复用 close 逻辑，emit 顺序不变 | 消除三处重复的 close 代码 |
| 3 | reasoning 分支开新 thinking block 前先 `yield* closeText()` | 交错场景下不再串 index |
| 4 | `finish_reason` 分支**不再 close 任何 block**，只记录 `pendingFinishReason` / `pendingHasToolCalls`；所有 close 统一交给循环后的 `openBlockIndices` 扫描 | 非最终 chunk 上的 finish_reason 不再把回答拆成两个 text block |

修复后实测：

| 场景 | 修复前 | 修复后 |
|---|---|---|
| A. 正常 reasoning → text | 2 block ✓ | 2 block ✓（不变） |
| B. text 后又有 reasoning | T2 串进 thinking block | `[0]thinking "R1"` `[1]text "T1"` `[2]thinking "R2"` `[3]text "T2"`，无串扰 |
| C. 先 text 后 reasoning | T2 串进 thinking block | `[0]text "T1"` `[1]thinking "R1"` `[2]text "T2"` |
| D. 非最终 finish_reason | **3 block** `[thinking, text "T1T2", text "T3"]` | **2 block** `[thinking "R1", text "T1T2T3"]` |
| E. 空 reasoning_content | 2 block ✓ | 2 block ✓（不变） |

## F. 验证结果

| 项目 | 结果 |
|---|---|
| `bun run typecheck`（`tsc --noEmit`） | 0 错误 |
| `bunx biome check --write` | 0 问题 |
| `packages/@ant/model-provider/src/shared/__tests__/openaiStreamAdapter.test.ts` | 32 pass（原有 27 + 新增 5） |
| `bun test packages/@ant/model-provider src/services/api` | 207 pass / 0 fail（16 个文件） |

修复后同一响应的实测：`message_start` → thinking block → text block → `content_block_stop` ×2 → `message_delta(stop_reason=end_turn)` → `message_stop`，共 9 个事件，正文与 reasoning 均完整。

新增的 5 个回归测试位于 `__tests__/openaiStreamAdapter.test.ts` 的 `describe('non-streaming and envelope payloads')`，覆盖：`body` 信封解包、裸非流式 `message`、无 `index` 的非流式 `tool_calls`、finish-only chunk 收尾、空流不产出事件。
