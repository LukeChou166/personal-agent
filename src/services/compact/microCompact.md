# microCompact.ts 源码解读

## microcompactMessages — 微压缩总入口（分发器）

位置：`src/services/compact/microCompact.ts:257-297`

在真正发起 API 请求前，尝试用轻量方式缩减对话上下文体积。本身不直接清理消息，而是按优先级走三条路径：

### 执行流程

1. **重置压缩警告抑制状态**（`src/services/compact/microCompact.ts:263`）
   调用 `clearCompactWarningSuppression()`，让本轮新的压缩尝试可正常触发上下文告警。

2. **时间触发路径（最高优先级，短路返回）**（`src/services/compact/microCompact.ts:271-274`）
   调用 `maybeTimeBasedMicrocompact()`：若距上一条 assistant 消息的时间间隔超过阈值（服务端 prompt cache 已过期，反正要全量重写前缀），直接把旧的可压缩工具结果内容替换为 `[Old tool result content cleared]`（`TIME_BASED_MC_CLEARED_MESSAGE`），只保留最近 N 个。命中则直接返回，**跳过** cached MC——缓存编辑前提是热缓存，此处已确认是冷的。

3. **Cached MC 路径（缓存编辑）**（`src/services/compact/microCompact.ts:280-290`）
   需同时满足：
   - feature flag `CACHED_MICROCOMPACT` 开启
   - `isCachedMicrocompactEnabled()` 且模型支持 cache editing（模型取 `toolUseContext.options.mainLoopModel`，否则 `getMainLoopModel()`）
   - **仅主线程**：`querySource` 以 `repl_main_thread` 开头（前缀匹配见 `src/services/compact/microCompact.ts:253-255`，兼容 `repl_main_thread:outputStyle:<style>`）——防止子 agent（session_memory、prompt_suggestion 等）把 tool_result 注册进全局 `cachedMCState`，导致主线程去删自己会话里不存在的工具

   走此路径时调用 `cachedMicrocompactPath()`（`src/services/compact/microCompact.ts:309-403`）：不改本地消息内容，而是通过 cache editing API 生成 `cache_edits` 块交给 API 层删除旧工具结果，不破坏已缓存前缀。

4. **兜底：什么都不做**（`src/services/compact/microCompact.ts:296`）
   Legacy 路径已删除。不支持 cached MC 的场景（外部构建、非 ant 用户、不支持的模型、子 agent）原样返回 `{ messages }`，上下文压力交由 autocompact 处理。

### 返回值 MicrocompactResult

定义于 `src/services/compact/microCompact.ts:215-224`：

- `messages`: 消息数组
- `compactionInfo.pendingCacheEdits`: cached MC 待应用的缓存编辑（含 `deletedToolIds`、`baselineCacheDeletedTokens`）
- `clearedToolUseIds`: 时间路径被清空内容的工具 ID，调用方需据此从 `contentReplacementState.replacements` 释放原始字符串内存

### 可压缩工具集合 COMPACTABLE_TOOLS

`src/services/compact/microCompact.ts:41-50`：Read、Shell、Grep、Glob、WebSearch、WebFetch、Edit、Write。

### 调用方

- `src/query/deps.ts:36` — 主查询循环（callModel 上游）
- `src/commands/compact/compact.ts:103` — `/compact` 命令
- `src/commands/context/context.tsx:40`、`src/commands/context/context-noninteractive.ts:58` — `/context`（分析用途，不传 querySource，不会触发时间路径）
- `src/utils/analyzeContext.ts:872` — 上下文分析
