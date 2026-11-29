/**
 * hello-world-event-stream.ts
 *
 * 教学示例：复刻 Claude Code 里「API 事件流 → query → 前端显示」的完整管道。
 * 自包含、无任何真实模块依赖，用 Bun 直接运行：
 *
 *     bun hello-world-event-stream.ts
 *
 * 每个环节都标注了对应的真实源码位置，帮助理解：
 *   1. 事件定义   —— 对应 packages/@ant/model-provider/src/types/message.ts
 *   2. 事件捕捉   —— 对应 src/services/api/claude.ts 的 stream() 生成器
 *   3. 事件透传   —— 对应 query.ts（AsyncGenerator）的 yield
 *   4. 事件消费   —— 对应 src/utils/messages.ts 的 handleMessageFromStream
 *   5. 状态与渲染 —— 对应 src/screens/REPL.tsx 的 setMessages + <Messages>
 */

// ===================================================================
// 1. 事件定义（对应 packages/@ant/model-provider/src/types/message.ts）
// ===================================================================

// 底层 API 事件：Anthropic BetaRawMessageStreamEvent 的极简子集。
// 真实定义来自 @anthropic-ai/sdk，这里只保留本示例用到的几种。
type RawStreamEvent =
  | { type: 'message_start'; message: { model: string } }
  | {
      type: 'content_block_start'
      index: number
      content_block: { type: 'text'; text: string }
    }
  | {
      type: 'content_block_delta'
      index: number
      delta: { type: 'text_delta'; text: string }
    }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_stop' }

// StreamEvent：把底层事件「透传」给上层的包装。
// 真实定义是宽松的 { type: string; [key: string]: unknown }，
// 运行时 type === 'stream_event'，并携带 event 字段（见 claude.ts:2387）。
type StreamEvent = {
  type: 'stream_event'
  event: RawStreamEvent
  ttftMs?: number
}

// 完整消息：对应 AssistantMessage / UserMessage 等（这里只保留 text 字段）。
type Message =
  | { type: 'assistant'; text: string }
  | { type: 'user'; text: string }

// query() 产出的联合类型（对应 query.ts:279-285 的 AsyncGenerator 泛型）
type QueryEvent = Message | StreamEvent

// ===================================================================
// 2. 事件捕捉：模拟 claude.ts 的 stream() 生成器
//    （对应 src/services/api/claude.ts:788，AsyncGenerator）
// ===================================================================

// 模拟一次 API 流式响应：底层 SDK 逐块吐出 RawStreamEvent。
async function* streamFromAPI(): AsyncGenerator<QueryEvent> {
  // 模拟底层 SDK 吐出的原始事件序列
  const rawEvents: RawStreamEvent[] = [
    { type: 'message_start', message: { model: 'claude-sonnet' } },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'Hello' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: ', ' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'world' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: '!' },
    },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_stop' },
  ]

  let text = '' // 累积 text_delta，对应 claude.ts 的 textDeltas Map

  for (const event of rawEvents) {
    // 关键点 1：每个底层事件都「透传」为 stream_event（对应 claude.ts:2387）
    yield { type: 'stream_event', event }

    // 关键点 2：本地累积，content_block_stop 时组装完整消息（对应 claude.ts:2254-2290）
    if (
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    ) {
      text += event.delta.text
    }
    if (event.type === 'content_block_stop') {
      yield { type: 'assistant', text } // 完整消息
    }
  }
}

// ===================================================================
// 3. 状态层：模拟 REPL 的 messages state + setMessages
//    （对应 src/screens/REPL.tsx:1519 与 :1535 的 Zustand 模式）
// ===================================================================

let messages: Message[] = [] // messagesRef 是真相源

function setMessages(updater: (old: Message[]) => Message[]): void {
  messages = updater(messages)
  render() // 模拟 React 因 state 变化而重渲染
}

// 模拟 <Messages> 组件（对应 src/components/Messages.tsx）
function render(): void {
  console.log('\n[Messages 渲染] 当前', messages.length, '条完整消息:')
  for (const m of messages) {
    console.log(`  · ${m.type}: "${m.text}"`)
  }
}

// ===================================================================
// 4. 消费层：模拟 handleMessageFromStream
//    （对应 src/utils/messages.ts:3288）
// ===================================================================

function handleMessageFromStream(event: QueryEvent): void {
  if (event.type === 'stream_event') {
    const e = event.event
    // 增量事件 → 打字机式流式输出（真实代码走 onStreamingText）
    if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
      process.stdout.write(e.delta.text) // 不换行，模拟打字机
    }
    return
  }

  // 完整消息 → append 到 messages state（对应 REPL.tsx:3259）
  if (event.type === 'assistant') {
    setMessages(old => [...old, event])
  }
}

// ===================================================================
// 5. 主流程：for await 消费（对应 src/screens/REPL.tsx:3569）
// ===================================================================

async function main(): Promise<void> {
  process.stdout.write('打字机流式输出: ')
  for await (const event of streamFromAPI()) {
    handleMessageFromStream(event)
  }
  console.log() // 流式结束后换行
}

await main()
