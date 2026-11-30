// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import type {
  ToolResultBlockParam,
  ToolUseBlock,
} from '@anthropic-ai/sdk/resources/index.mjs'
import type { CanUseToolFn } from './hooks/useCanUseTool.js'
import { FallbackTriggeredError } from './services/api/withRetry.js'
import {
  calculateTokenWarningState,
  estimateMaxTurnGrowth,
  getEffectiveContextWindowSize,
  isAutoCompactEnabled,
  type AutoCompactTrackingState,
} from './services/compact/autoCompact.js'
import {
  buildPostCompactMessages,
  type CompactionResult,
} from './services/compact/compact.js'
/* eslint-disable @typescript-eslint/no-require-imports */
const reactiveCompact = feature('REACTIVE_COMPACT')
  ? (require('./services/compact/reactiveCompact.js') as typeof import('./services/compact/reactiveCompact.js'))
  : null
const contextCollapse = feature('CONTEXT_COLLAPSE')
  ? (require('./services/contextCollapse/index.js') as typeof import('./services/contextCollapse/index.js'))
  : null
/* eslint-enable @typescript-eslint/no-require-imports */
import {
  logEvent,
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
} from 'src/services/analytics/index.js'
import { ImageSizeError } from './utils/imageValidation.js'
import { ImageResizeError } from './utils/imageResizer.js'
import {
  findToolByName,
  type QueryChainTracking,
  type ToolUseContext,
} from './Tool.js'
import { asSystemPrompt, type SystemPrompt } from './utils/systemPromptType.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  RequestStartEvent,
  StreamEvent,
  ToolUseSummaryMessage,
  UserMessage,
  TombstoneMessage,
} from './types/message.js'
import { logError } from './utils/log.js'
import {
  PROMPT_TOO_LONG_ERROR_MESSAGE,
  isPromptTooLongMessage,
} from './services/api/errors.js'
import { logAntError, logForDebugging } from './utils/debug.js'
import { learningLog } from './utils/learningLog.js'
import {
  createUserMessage,
  createUserInterruptionMessage,
  normalizeMessagesForAPI,
  createSystemMessage,
  createAssistantAPIErrorMessage,
  getMessagesAfterCompactBoundary,
  createToolUseSummaryMessage,
  createMicrocompactBoundaryMessage,
  stripSignatureBlocks,
} from './utils/messages.js'
import { generateToolUseSummary } from './services/toolUseSummary/toolUseSummaryGenerator.js'
import { prependUserContext, appendSystemContext } from './utils/api.js'
import {
  createAttachmentMessage,
  filterDuplicateMemoryAttachments,
  getAttachmentMessages,
  startRelevantMemoryPrefetch,
  type Attachment,
  type MemoryPrefetch,
} from './utils/attachments.js'
/* eslint-disable @typescript-eslint/no-require-imports */
const skillPrefetch = feature('EXPERIMENTAL_SKILL_SEARCH')
  ? (require('./services/skillSearch/prefetch.js') as typeof import('./services/skillSearch/prefetch.js'))
  : null
const searchExtraToolsPrefetch = feature('EXPERIMENTAL_SEARCH_EXTRA_TOOLS')
  ? (require('./services/searchExtraTools/prefetch.js') as typeof import('./services/searchExtraTools/prefetch.js'))
  : null
const _jobClassifier = feature('TEMPLATES')
  ? (require('./jobs/classifier.js') as typeof import('./jobs/classifier.js'))
  : null
/* eslint-enable @typescript-eslint/no-require-imports */
import {
  enqueue,
  remove as removeFromQueue,
  getCommandsByMaxPriority,
  isSlashCommand,
} from './utils/messageQueueManager.js'
import {
  type AutonomyTurnOutcome,
  claimConsumableQueuedAutonomyCommands,
  finalizeAutonomyCommandsForTurn,
} from './utils/autonomyQueueLifecycle.js'
import { notifyCommandLifecycle } from './utils/commandLifecycle.js'
import { headlessProfilerCheckpoint } from './utils/headlessProfiler.js'
import {
  getRuntimeMainLoopModel,
  renderModelName,
} from './utils/model/model.js'
import {
  doesMostRecentAssistantMessageExceed200k,
  finalContextTokensFromLastResponse,
  tokenCountWithEstimation,
} from './utils/tokens.js'
import { ESCALATED_MAX_TOKENS } from './utils/context.js'
import { getFeatureValue_CACHED_MAY_BE_STALE } from './services/analytics/growthbook.js'
import { SLEEP_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SleepTool/prompt.js'
import { executePostSamplingHooks } from './utils/hooks/postSamplingHooks.js'
import { executeStopFailureHooks } from './utils/hooks.js'
import type { QuerySource } from './constants/querySource.js'
import type { QueuedCommand } from './types/textInputTypes.js'
import { createDumpPromptsFetch } from './services/api/dumpPrompts.js'
import { StreamingToolExecutor } from './services/tools/StreamingToolExecutor.js'
import { queryCheckpoint } from './utils/queryProfiler.js'
import { runTools } from './services/tools/toolOrchestration.js'
import { applyToolResultBudget } from './utils/toolResultStorage.js'
import { recordContentReplacement } from './utils/sessionStorage.js'
import { handleStopHooks } from './query/stopHooks.js'
import { buildQueryConfig, type QueryConfig } from './query/config.js'
import { productionDeps, type QueryDeps } from './query/deps.js'
import type { Terminal, Continue } from './query/transitions.js'
import { feature } from 'bun:bundle'
import {
  getCurrentTurnTokenBudget,
  getTurnOutputTokens,
  incrementBudgetContinuationCount,
  getSessionId,
} from './bootstrap/state.js'
import { createBudgetTracker, checkTokenBudget } from './query/tokenBudget.js'
import { count } from './utils/array.js'
import {
  createTrace,
  endTrace,
  flushLangfuse,
  isLangfuseEnabled,
} from './services/langfuse/index.js'
import { getAPIProvider } from './utils/model/providers.js'
import {
  createCacheWarningMessage,
  getCacheThreshold,
  isCacheWarningEnabled,
  shouldShowCacheWarning,
} from './utils/cacheWarning.js'

/* eslint-disable @typescript-eslint/no-require-imports */
const snipModule = feature('HISTORY_SNIP')
  ? (require('./services/compact/snipCompact.js') as typeof import('./services/compact/snipCompact.js'))
  : null
const taskSummaryModule = feature('BG_SESSIONS')
  ? (require('./utils/taskSummary.js') as typeof import('./utils/taskSummary.js'))
  : null
/* eslint-enable @typescript-eslint/no-require-imports */

function* yieldMissingToolResultBlocks(
  assistantMessages: AssistantMessage[],
  errorMessage: string,
) {
  for (const assistantMessage of assistantMessages) {
    // Extract all tool use blocks from this assistant message
    // 从这条 assistant 消息中提取所有 tool_use 块
    const toolUseBlocks = (
      Array.isArray(assistantMessage.message?.content)
        ? assistantMessage.message.content
        : []
    ).filter(
      (content: { type: string }) => content.type === 'tool_use',
    ) as ToolUseBlock[]

    // Emit an interruption message for each tool use
    // 为每个 tool_use 生成一条中断消息
    for (const toolUse of toolUseBlocks) {
      yield createUserMessage({
        content: [
          {
            type: 'tool_result',
            content: errorMessage,
            is_error: true,
            tool_use_id: toolUse.id,
          },
        ],
        toolUseResult: errorMessage,
        sourceToolAssistantUUID: assistantMessage.uuid,
      })
    }
  }
}

/**
 * The rules of thinking are lengthy and fortuitous. They require plenty of thinking
 * of most long duration and deep meditation for a wizard to wrap one's noggin around.
 *
 * 思考的规则冗长而玄妙，需要大量长时间的思考与深度冥想才能领悟。
 *
 * The rules follow:
 * 规则如下：
 * 1. A message that contains a thinking or redacted_thinking block must be part of a query whose max_thinking_length > 0
 *    包含 thinking 或 redacted_thinking 块的消息，必须属于 max_thinking_length > 0 的查询
 * 2. A thinking block may not be the last message in a block
 *    thinking 块不能是消息块中的最后一条
 * 3. Thinking blocks must be preserved for the duration of an assistant trajectory (a single turn, or if that turn includes a tool_use block then also its subsequent tool_result and the following assistant message)
 *    thinking 块必须在 assistant 轨迹的整个持续期间内被保留（单轮；若该轮包含 tool_use 块，则还包括其后的 tool_result 以及下一条 assistant 消息）
 *
 * Heed these rules well, young wizard. For they are the rules of thinking, and
 * the rules of thinking are the rules of the universe. If ye does not heed these
 * rules, ye will be punished with an entire day of debugging and hair pulling.
 * 年轻的巫师啊，务必牢记这些规则。因为思考的规则就是宇宙的规则；若不遵守，
 * 你将遭受一整天的调试与抓狂之苦。
 */
const MAX_OUTPUT_TOKENS_RECOVERY_LIMIT = 3

/**
 * Is this a max_output_tokens error message? If so, the streaming loop should
 * withhold it from SDK callers until we know whether the recovery loop can
 * continue. Yielding early leaks an intermediate error to SDK callers (e.g.
 * cowork/desktop) that terminate the session on any `error` field — the
 * recovery loop keeps running but nobody is listening.
 *
 * 这是 max_output_tokens 错误消息吗？如果是，流式循环应该在确认恢复循环能否继续之前，
 * 将其对 SDK 调用方隐藏。过早地 yield 会把中间错误泄露给 SDK 调用方（如 cowork/desktop），
 * 这些调用方一看到 `error` 字段就会终止会话 —— 此时恢复循环还在运行，但已无人监听。
 *
 * Mirrors reactiveCompact.isWithheldPromptTooLong.
 * 与 reactiveCompact.isWithheldPromptTooLong 的逻辑一致。
 */
function isWithheldMaxOutputTokens(
  msg: Message | StreamEvent | undefined,
): msg is AssistantMessage {
  return msg?.type === 'assistant' && msg.apiError === 'max_output_tokens'
}

function getAutonomyTurnOutcome(params: {
  terminal?: Terminal
  thrownError?: unknown
}): AutonomyTurnOutcome {
  if (params.thrownError !== undefined) {
    return { type: 'failed', error: params.thrownError }
  }

  const terminal = params.terminal
  const reason = terminal?.reason
  switch (reason) {
    case 'completed':
      return { type: 'completed' }
    case undefined:
    case 'aborted_streaming':
    case 'aborted_tools':
      return { type: 'cancelled' }
    case 'model_error':
      return { type: 'failed', error: terminal.error }
    default:
      return {
        type: 'failed',
        message: `query ended without successful completion: ${reason}`,
      }
  }
}

export type QueryParams = {
  messages: Message[]
  systemPrompt: SystemPrompt
  userContext: { [k: string]: string }
  systemContext: { [k: string]: string }
  canUseTool: CanUseToolFn
  toolUseContext: ToolUseContext
  fallbackModel?: string
  querySource: QuerySource
  maxOutputTokensOverride?: number
  maxTurns?: number
  skipCacheWrite?: boolean
  // API task_budget (output_config.task_budget, beta task-budgets-2026-03-13).
  // Distinct from the tokenBudget +500k auto-continue feature. `total` is the
  // budget for the whole agentic turn; `remaining` is computed per iteration
  // from cumulative API usage. See configureTaskBudgetParams in claude.ts.
  // API 的 task_budget（output_config.task_budget，beta task-budgets-2026-03-13）。
  // 与 tokenBudget +500k 自动续接功能不同。`total` 是整个 agentic 轮次的预算；
  // `remaining` 每轮迭代根据累计 API 用量计算。参见 claude.ts 中的 configureTaskBudgetParams。
  taskBudget?: { total: number }
  deps?: QueryDeps
}

// -- query loop state
// -- 查询循环状态

// Mutable state carried between loop iterations
// 在循环迭代之间传递的可变状态
type State = {
  messages: Message[]
  toolUseContext: ToolUseContext
  autoCompactTracking: AutoCompactTrackingState | undefined
  maxOutputTokensRecoveryCount: number
  hasAttemptedReactiveCompact: boolean
  maxOutputTokensOverride: number | undefined
  pendingToolUseSummary: Promise<ToolUseSummaryMessage | null> | undefined
  stopHookActive: boolean | undefined
  turnCount: number
  // Why the previous iteration continued. Undefined on first iteration.
  // Lets tests assert recovery paths fired without inspecting message contents.
  // 上一轮迭代为何继续。首轮迭代时为 undefined。
  // 让测试可以在不检查消息内容的情况下断言恢复路径是否被触发。
  transition: Continue | undefined
}

// Construct the initial State snapshot from QueryParams.
// 由 QueryParams 构造初始 State 快照。
function createInitialState(params: QueryParams): State {
  return {
    messages: params.messages,
    toolUseContext: params.toolUseContext,
    maxOutputTokensOverride: params.maxOutputTokensOverride,
    autoCompactTracking: undefined,
    stopHookActive: undefined,
    maxOutputTokensRecoveryCount: 0,
    hasAttemptedReactiveCompact: false,
    turnCount: 1,
    pendingToolUseSummary: undefined,
    transition: undefined,
  }
}

// chicago MCP：中断时自动取消隐藏 + 释放锁。与 stopHooks.ts 中自然的轮次结束
// 路径相同的清理。仅主线程 —— 子 agent 释放主线程锁的原因见 stopHooks.ts。
async function cleanupComputerUseOnAbort(toolUseContext: ToolUseContext) {
  if (feature('CHICAGO_MCP') && !toolUseContext.agentId) {
    try {
      const { cleanupComputerUseAfterTurn } = await import(
        './utils/computerUse/cleanup.js'
      )
      await cleanupComputerUseAfterTurn(toolUseContext)
    } catch {
      // 失败静默 —— 这是内部试用清理，不是关键路径
    }
  }
}

// 丢弃失败尝试的待处理结果并创建全新 executor。防止旧的 tool_use_ids
// 对应的孤儿 tool_results 泄露到重试中。
function recreateStreamingExecutor(
  toolUseContext: ToolUseContext,
  canUseTool: CanUseToolFn,
): StreamingToolExecutor {
  return new StreamingToolExecutor(
    toolUseContext.options.tools,
    canUseTool,
    toolUseContext,
  )
}

// 统一构造下一轮循环的状态快照。各 continue 路径只传「必填字段 + 差异字段」，
// 恢复计数类字段提供默认值（0 / false / undefined）。新增 State 字段时只需改这一处。
function nextLoopState(input: {
  messages: Message[]
  toolUseContext: ToolUseContext
  turnCount: number
  transition: Continue
  autoCompactTracking?: AutoCompactTrackingState | undefined
  maxOutputTokensRecoveryCount?: number
  hasAttemptedReactiveCompact?: boolean
  maxOutputTokensOverride?: number | undefined
  pendingToolUseSummary?: Promise<ToolUseSummaryMessage | null> | undefined
  stopHookActive?: boolean | undefined
}): State {
  return {
    messages: input.messages,
    toolUseContext: input.toolUseContext,
    autoCompactTracking: input.autoCompactTracking,
    maxOutputTokensRecoveryCount: input.maxOutputTokensRecoveryCount ?? 0,
    hasAttemptedReactiveCompact: input.hasAttemptedReactiveCompact ?? false,
    maxOutputTokensOverride: input.maxOutputTokensOverride,
    pendingToolUseSummary: input.pendingToolUseSummary,
    stopHookActive: input.stopHookActive,
    turnCount: input.turnCount,
    transition: input.transition,
  }
}

// 消息准备阶段的返回结果。
type PrepareMessagesResult = {
  messagesForQuery: Message[]
  tracking: AutoCompactTrackingState | undefined
  snipTokensFreed: number
  fullSystemPrompt: SystemPrompt
  taskBudgetRemaining: number | undefined
  toolUseContext: ToolUseContext
  compactionResult: CompactionResult | undefined
}

// 阶段一：消息压缩管线。把原始 messages 变换为可供 API 调用的 messagesForQuery，
// 依次执行 toolUseResult 释放、工具结果预算、snip、microcompact、context-collapse、
// autocompact，并构造 fullSystemPrompt。产出的 boundary 消息通过 yield 透传。
async function* prepareMessagesForQuery(input: {
  messages: Message[]
  toolUseContext: ToolUseContext
  querySource: QuerySource
  systemPrompt: SystemPrompt
  systemContext: { [k: string]: string }
  userContext: { [k: string]: string }
  queryTracking: QueryChainTracking
  deps: QueryDeps
  taskBudget: { total: number } | undefined
  taskBudgetRemaining: number | undefined
  autoCompactTracking: AutoCompactTrackingState | undefined
}): AsyncGenerator<Message, PrepareMessagesResult> {
  const {
    messages,
    querySource,
    systemPrompt,
    systemContext,
    userContext,
    queryTracking,
    deps,
    taskBudget,
    autoCompactTracking,
  } = input
  let toolUseContext = input.toolUseContext
  let taskBudgetRemaining = input.taskBudgetRemaining

  const queryChainIdForAnalytics =
    queryTracking.chainId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS

  let messagesForQuery = getMessagesAfterCompactBoundary(messages)
  learningLog('query.messagesForQuery', { messagesForQuery })
  // 释放上一轮的 toolUseResult 载荷 —— 下一次 API 调用只需要 message.message.content
  // （tool_result 块），而不需要原始输出对象。这可以防止长会话在 compact 触发前
  // 内存无限增长（否则单次读取 400KB 文件的 FileRead 会永远留在 mutableMessages 里）。
  //
  // 重要：采用浅拷贝而非原地修改。messagesForQuery 的元素是与 mutableMessages（UI 状态）
  // 共享的引用；原地删除 toolUseResult 会把它从活跃消息中剥离，而此时 React 可能
  // 仍在渲染它。下一次 query 可能在 tool_result 创建后的几毫秒内就开始（模型会立即调用
  // 下一个工具），早于 UI commit 落地 —— UserToolSuccessMessage 会读取
  // message.toolUseResult 来委托给 tool.renderToolResultMessage，因此 mutation 竞态
  // 会导致工具结果行渲染为空。改为 map 出一份剥离后的副本，让 mutableMessages 为 UI
  // 保留原始对象；下游的 API 转换（applyToolResultBudget、snip、microcompact）本就已经
  // 通过 .map() 构建新数组，因此它们能与这份副本干净地组合。
  messagesForQuery = messagesForQuery.map(msg => {
    if (
      msg.type !== 'user' ||
      !('toolUseResult' in msg) ||
      (msg as { toolUseResult?: unknown }).toolUseResult === undefined
    ) {
      return msg
    }
    const copy: typeof msg = { ...msg }
    delete (copy as Message & { toolUseResult?: unknown }).toolUseResult
    return copy
  })

  let tracking = autoCompactTracking

  // 对聚合的工具结果大小执行逐消息预算。在 microcompact 之前运行 —— 缓存的 MC
  // 完全按 tool_use_id 操作（从不检查内容），因此内容替换对它不可见，两者能干净地组合。
  // 当 contentReplacementState 为 undefined（功能关闭）时为空操作。仅对在恢复时
  // 会读取记录的 querySource 持久化：agentId 路由到 sidechain 文件（AgentTool 恢复）
  // 或会话文件（/resume）。临时的 runForkedAgent 调用方（agent_summary 等）不持久化。
  const persistReplacements =
    querySource.startsWith('agent:') ||
    querySource.startsWith('repl_main_thread')
  messagesForQuery = await applyToolResultBudget(
    messagesForQuery,
    toolUseContext.contentReplacementState,
    persistReplacements
      ? records =>
          void recordContentReplacement(records, toolUseContext.agentId).catch(
            logError,
          )
      : undefined,
    new Set(
      toolUseContext.options.tools
        .filter(t => !Number.isFinite(t.maxResultSizeChars))
        .map(t => t.name),
    ),
  )

  // 在 microcompact 之前应用 snip（两者都可能运行 —— 它们并非互斥）。
  // snipTokensFreed 会传给 autocompact，使其阈值检查能反映 snip 删掉的内容；
  // 单靠 tokenCountWithEstimation 看不到这一点（它从受保护的尾部 assistant 读取用量，
  // 而该部分在 snip 后保持不变）。
  let snipTokensFreed = 0
  if (feature('HISTORY_SNIP')) {
    queryCheckpoint('query_snip_start')
    const snipResult = snipModule!.snipCompactIfNeeded(messagesForQuery)
    messagesForQuery = snipResult.messages
    snipTokensFreed = snipResult.tokensFreed
    if (snipResult.boundaryMessage) {
      yield snipResult.boundaryMessage
    }
    queryCheckpoint('query_snip_end')
  }

  // 在 autocompact 之前应用 microcompact
  queryCheckpoint('query_microcompact_start')
  const microcompactResult = await deps.microcompact(
    messagesForQuery,
    toolUseContext,
    querySource,
  )
  messagesForQuery = microcompactResult.messages
  // 对于内容已被替换为「已清空消息」的工具结果，从
  // contentReplacementState.replacements 中释放原始字符串。
  if (microcompactResult.clearedToolUseIds?.length) {
    const replacements = toolUseContext?.contentReplacementState?.replacements
    if (replacements) {
      for (const id of microcompactResult.clearedToolUseIds) {
        replacements.delete(id)
      }
    }
  }
  // 对于缓存的 microcompact（缓存编辑），将边界消息延迟到 API 响应之后，
  // 以便使用实际的 cache_deleted_input_tokens。用 feature() 包裹，
  // 使该字符串在外部构建中被剔除。
  const pendingCacheEdits = feature('CACHED_MICROCOMPACT')
    ? microcompactResult.compactionInfo?.pendingCacheEdits
    : undefined
  void pendingCacheEdits
  queryCheckpoint('query_microcompact_end')

  // 投影出折叠后的上下文视图，并可能提交更多折叠。在 autocompact 之前运行，
  // 这样如果折叠后我们已低于 autocompact 阈值，autocompact 就会成为空操作，
  // 我们就能保留细粒度上下文而不是单一的摘要。
  //
  // 这里不 yield 任何东西 —— 折叠视图是对 REPL 完整历史的读取时投影。
  // 摘要消息存放在折叠存储中，而不是 REPL 数组里。这正是折叠能跨轮次持久化的原因：
  // projectView() 在每次进入时重放提交日志。在一轮之内，视图通过 continue 处
  // 的 state.messages 向前流动，而下一次 projectView() 会成为空操作，
  // 因为已归档的消息早已从它的输入中消失。
  if (feature('CONTEXT_COLLAPSE') && contextCollapse) {
    const collapseResult = await contextCollapse.applyCollapsesIfNeeded(
      messagesForQuery,
      toolUseContext,
      querySource,
    )
    messagesForQuery = collapseResult.messages
  }

  const fullSystemPrompt = asSystemPrompt(
    appendSystemContext(systemPrompt, systemContext),
  )

  queryCheckpoint('query_autocompact_start')
  learningLog('query.query_autocompact_start, systemPrompt: ', { systemPrompt })
  const { compactionResult, consecutiveFailures } = await deps.autocompact(
    messagesForQuery,
    toolUseContext,
    {
      systemPrompt,
      userContext,
      systemContext,
      toolUseContext,
      forkContextMessages: messagesForQuery,
    },
    querySource,
    tracking,
    snipTokensFreed,
  )
  learningLog('query.query_autocompact_end')
  queryCheckpoint('query_autocompact_end')

  if (compactionResult) {
    const {
      preCompactTokenCount,
      postCompactTokenCount,
      truePostCompactTokenCount,
      compactionUsage,
    } = compactionResult

    learningLog('tengu_auto_compact_succeeded', {
      originalMessageCount: messages.length,
      compactedMessageCount:
        compactionResult.summaryMessages.length +
        compactionResult.attachments.length +
        compactionResult.hookResults.length,
      preCompactTokenCount,
      postCompactTokenCount,
      truePostCompactTokenCount,
      compactionInputTokens: compactionUsage?.input_tokens,
      compactionOutputTokens: compactionUsage?.output_tokens,
      compactionCacheReadTokens: compactionUsage?.cache_read_input_tokens ?? 0,
      compactionCacheCreationTokens:
        compactionUsage?.cache_creation_input_tokens ?? 0,
      compactionTotalTokens: compactionUsage
        ? compactionUsage.input_tokens +
          (compactionUsage.cache_creation_input_tokens ?? 0) +
          (compactionUsage.cache_read_input_tokens ?? 0) +
          compactionUsage.output_tokens
        : 0,

      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })

    // task_budget：在下方 messagesForQuery 被 postCompactMessages 替换之前，
    // 捕获压缩前的最终上下文窗口。iterations[-1] 是权威的最终窗口（服务端工具
    // 循环之后）；见 #304930。
    if (taskBudget) {
      const preCompactContext =
        finalContextTokensFromLastResponse(messagesForQuery)
      taskBudgetRemaining = Math.max(
        0,
        (taskBudgetRemaining ?? taskBudget.total) - preCompactContext,
      )
    }

    // 每次 compact 都重置，使 turnCounter/turnId 反映「最近一次」compact。
    // recompactionInfo（autoCompact.ts:190）已在调用前捕获了
    // turnsSincePreviousCompact/previousCompactTurnId 的旧值，因此这次重置不会丢失它们。
    tracking = {
      compacted: true,
      turnId: deps.uuid(),
      turnCounter: 0,
      consecutiveFailures: 0,
    }

    const postCompactMessages = buildPostCompactMessages(compactionResult)

    for (const message of postCompactMessages) {
      yield message
    }

    // 使用压缩后的消息继续当前 query 调用
    messagesForQuery = postCompactMessages
  } else if (consecutiveFailures !== undefined) {
    // Autocompact 失败 —— 传播失败计数，使熔断器能在下一次迭代停止重试。
    tracking = {
      ...(tracking ?? { compacted: false, turnId: '', turnCounter: 0 }),
      consecutiveFailures,
    }
  }

  // TODO：初始化时无需设置 toolUseContext.messages，因为在这里会更新
  toolUseContext = {
    ...toolUseContext,
    messages: messagesForQuery,
  }

  return {
    messagesForQuery,
    tracking,
    snipTokensFreed,
    fullSystemPrompt,
    taskBudgetRemaining,
    toolUseContext,
    compactionResult,
  }
}

// 模型流式阶段的返回结果：要么正常完成并返回更新后的状态，要么以 Terminal 终止。
type StreamModelResult =
  | { kind: 'terminal'; terminal: Terminal }
  | {
      kind: 'completed'
      messagesForQuery: Message[]
      streamingToolExecutor: StreamingToolExecutor | null
      currentModel: string
      needsFollowUp: boolean
    }

// 阶段二：模型流式调用 + fallback 重试 + 错误处理。
// 产出 assistant 消息、孤儿 tombstone、fallback 系统消息等；控制流数据通过 return 返回。
// assistantMessages / toolResults / toolUseBlocks 作为数组引用传入，函数内直接 push，无需返回。
async function* streamModelWithFallback(input: {
  messagesForQuery: Message[]
  toolUseContext: ToolUseContext
  fullSystemPrompt: SystemPrompt
  currentModel: string
  querySource: QuerySource
  queryTracking: QueryChainTracking
  queryChainIdForAnalytics: AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
  deps: QueryDeps
  config: QueryConfig
  appState: ReturnType<ToolUseContext['getAppState']>
  canUseTool: CanUseToolFn
  fallbackModel: string | undefined
  maxOutputTokensOverride: number | undefined
  skipCacheWrite: boolean | undefined
  dumpPromptsFetch: ReturnType<typeof createDumpPromptsFetch> | undefined
  streamingToolExecutor: StreamingToolExecutor | null
  assistantMessages: AssistantMessage[]
  toolResults: (UserMessage | AttachmentMessage)[]
  toolUseBlocks: ToolUseBlock[]
  mediaRecoveryEnabled: boolean
  taskBudget: { total: number } | undefined
  taskBudgetRemaining: number | undefined
  userContext: { [k: string]: string }
}): AsyncGenerator<
  StreamEvent | Message | TombstoneMessage,
  StreamModelResult
> {
  const {
    querySource,
    queryTracking,
    queryChainIdForAnalytics,
    deps,
    config,
    appState,
    canUseTool,
    fallbackModel,
    maxOutputTokensOverride,
    skipCacheWrite,
    dumpPromptsFetch,
    assistantMessages,
    toolResults,
    toolUseBlocks,
    mediaRecoveryEnabled,
    taskBudget,
    taskBudgetRemaining,
    userContext,
  } = input
  let messagesForQuery = input.messagesForQuery
  const toolUseContext = input.toolUseContext
  const fullSystemPrompt = input.fullSystemPrompt
  let currentModel = input.currentModel
  let streamingToolExecutor = input.streamingToolExecutor
  let needsFollowUp = false

  let attemptWithFallback = true

  queryCheckpoint('query_api_loop_start')
  try {
    while (attemptWithFallback) {
      attemptWithFallback = false
      try {
        let streamingFallbackOccured = false
        queryCheckpoint('query_api_streaming_start')
        learningLog('query.call_model.query_api_streaming_start', {
          model: currentModel,
          messages: messagesForQuery.length,
          tools: toolUseContext.options.tools.length,
          maxOutputTokensOverride,
        })
        for await (const message of deps.callModel({
          messages: prependUserContext(messagesForQuery, userContext),
          systemPrompt: fullSystemPrompt,
          thinkingConfig: toolUseContext.options.thinkingConfig,
          tools: toolUseContext.options.tools,
          signal: toolUseContext.abortController.signal,
          options: {
            async getToolPermissionContext() {
              const appState = toolUseContext.getAppState()
              return appState.toolPermissionContext
            },
            model: currentModel,
            ...(config.gates.fastModeEnabled && {
              fastMode: appState.fastMode,
            }),
            toolChoice: undefined,
            isNonInteractiveSession:
              toolUseContext.options.isNonInteractiveSession,
            fallbackModel,
            onStreamingFallback: () => {
              streamingFallbackOccured = true
            },
            querySource,
            agents: toolUseContext.options.agentDefinitions.activeAgents,
            allowedAgentTypes:
              toolUseContext.options.agentDefinitions.allowedAgentTypes,
            hasAppendSystemPrompt: !!toolUseContext.options.appendSystemPrompt,
            maxOutputTokensOverride,
            fetchOverride: dumpPromptsFetch,
            mcpTools: appState.mcp.tools,
            hasPendingMcpServers: appState.mcp.clients.some(
              c => c.type === 'pending',
            ),
            queryTracking,
            effortValue: appState.effortValue,
            advisorModel: appState.advisorModel,
            skipCacheWrite,
            agentId: toolUseContext.agentId,
            addNotification: toolUseContext.addNotification,
            ...(taskBudget && {
              taskBudget: {
                total: taskBudget.total,
                ...(taskBudgetRemaining !== undefined && {
                  remaining: taskBudgetRemaining,
                }),
              },
            }),
            langfuseTrace: toolUseContext.langfuseTrace,
          },
        })) {
          learningLog(
            'query.call_model, process model call result, streamingFallbackOccured: ',
            { streamingFallbackOccured },
          )
          // 我们不会使用第一次尝试的 tool_calls。
          // 本可以……但那样就得合并具有不同 id 的 assistant 消息，
          // 并重复完整的 tool_results。
          if (streamingFallbackOccured) {
            // 为孤立的孤儿消息 yield tombstone，使它们从 UI 和转录中被移除。
            // 这些部分消息（尤其是 thinking 块）带有无效签名，
            // 会触发「thinking blocks cannot be modified」API 错误。
            for (const msg of assistantMessages) {
              yield { type: 'tombstone' as const, message: msg }
            }
            learningLog('tengu_orphaned_messages_tombstoned', {
              orphanedMessageCount: assistantMessages.length,
              queryChainId: queryChainIdForAnalytics,
              queryDepth: queryTracking.depth,
            })

            assistantMessages.length = 0
            toolResults.length = 0
            toolUseBlocks.length = 0
            needsFollowUp = false

            // 丢弃失败流式尝试的待处理结果并创建全新 executor。这样可以防止
            // 旧的 tool_use_ids 对应的孤儿 tool_results 在 fallback 响应到达后被 yield。
            if (streamingToolExecutor) {
              streamingToolExecutor.discard()
              streamingToolExecutor = recreateStreamingExecutor(
                toolUseContext,
                canUseTool,
              )
            }
          }
          // 在 yield 之前对克隆消息回填 tool_use inputs，使 SDK 流输出和转录序列化
          // 能看到 legacy/derived 字段。原始 `message` 保持不动，供下方
          // assistantMessages.push 使用 —— 它会回流到 API，改动它会破坏
          // prompt 缓存（字节不匹配）。
          let yieldMessage: typeof message = message
          learningLog('query.call_model.contentArr.message', { message })
          //  message={"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"搞懂"}}}
          if (message.type === 'assistant') {
            const assistantMsg = message as AssistantMessage
            const contentArr = Array.isArray(assistantMsg.message?.content)
              ? (assistantMsg.message.content as unknown as Array<{
                  type: string
                  input?: unknown
                  name?: string
                  [key: string]: unknown
                }>)
              : []
            learningLog(
              'query.call_model.contentArr.contentArr, content length:',
              { contentArr, len: contentArr.length },
            )
            let clonedContent: typeof contentArr | undefined
            for (let i = 0; i < contentArr.length; i++) {
              const block = contentArr[i]!
              if (
                block.type === 'tool_use' &&
                typeof block.input === 'object' &&
                block.input !== null
              ) {
                const tool = findToolByName(
                  toolUseContext.options.tools,
                  block.name as string,
                )
                if (tool?.backfillObservableInput) {
                  const originalInput = block.input as Record<string, unknown>
                  const inputCopy = { ...originalInput }
                  tool.backfillObservableInput(inputCopy)
                  // 仅当回填「新增」了字段时才 yield 克隆；若只是「覆盖」已有字段则跳过
                  // （例如文件工具展开 file_path）。覆盖会改变序列化转录并在恢复时破坏
                  // VCR fixture 哈希，同时没有为 SDK 流添加任何所需内容 —— hooks
                  // 会通过 toolExecution.ts 单独拿到展开后的路径。
                  const addedFields = Object.keys(inputCopy).some(
                    k => !(k in originalInput),
                  )
                  if (addedFields) {
                    clonedContent ??= [...contentArr]
                    clonedContent[i] = { ...block, input: inputCopy }
                  }
                }
              }
            }
            if (clonedContent) {
              yieldMessage = {
                ...message,
                message: {
                  ...(assistantMsg.message ?? {}),
                  content: clonedContent,
                },
              } as typeof message
            }
          }
          // 在确认恢复（collapse drain / reactive compact / truncation retry）能否成功之前，
          // 隐藏可恢复错误（prompt-too-long、max-output-tokens）。仍会 push 到
          // assistantMessages，使下方恢复检查能找到它们。任一子系统的隐藏即足够 ——
          // 它们相互独立，关闭其中一个不会破坏另一个的恢复路径。
          //
          // feature() 只能在 if/三元条件中使用（bun:bundle 的 tree-shaking 约束），
          // 因此 collapse 检查是嵌套的而非组合的。
          let withheld = false
          if (feature('CONTEXT_COLLAPSE')) {
            if (
              contextCollapse?.isWithheldPromptTooLong(
                message as Message,
                isPromptTooLongMessage as (msg: Message) => boolean,
                querySource,
              )
            ) {
              withheld = true
            }
          }
          if (reactiveCompact?.isWithheldPromptTooLong(message as Message)) {
            withheld = true
          }
          if (
            mediaRecoveryEnabled &&
            reactiveCompact?.isWithheldMediaSizeError(message as Message)
          ) {
            withheld = true
          }
          if (isWithheldMaxOutputTokens(message)) {
            withheld = true
          }
          if (!withheld) {
            yield yieldMessage
          }
          if (message.type === 'assistant') {
            const assistantMessage = message as AssistantMessage
            assistantMessages.push(assistantMessage)

            const msgToolUseBlocks = (
              Array.isArray(assistantMessage.message?.content)
                ? assistantMessage.message.content
                : []
            ).filter(
              (content: { type: string }) => content.type === 'tool_use',
            ) as ToolUseBlock[]
            if (msgToolUseBlocks.length > 0) {
              toolUseBlocks.push(...msgToolUseBlocks)
              needsFollowUp = true
            }

            if (
              streamingToolExecutor &&
              !toolUseContext.abortController.signal.aborted
            ) {
              for (const toolBlock of msgToolUseBlocks) {
                streamingToolExecutor.addTool(toolBlock, assistantMessage)
              }
            }
          }

          if (
            streamingToolExecutor &&
            !toolUseContext.abortController.signal.aborted
          ) {
            for (const result of streamingToolExecutor.getCompletedResults()) {
              if (result.message) {
                yield result.message
                toolResults.push(
                  ...normalizeMessagesForAPI(
                    [result.message],
                    toolUseContext.options.tools,
                  ).filter(_ => _.type === 'user'),
                )
              }
            }
          }
        }
        queryCheckpoint('query_api_streaming_end')
      } catch (innerError) {
        if (innerError instanceof FallbackTriggeredError && fallbackModel) {
          // 触发了 fallback —— 切换模型并重试
          currentModel = fallbackModel
          attemptWithFallback = true

          // 清空 assistant 消息，因为我们要重试整个请求
          yield* yieldMissingToolResultBlocks(
            assistantMessages,
            'Model fallback triggered',
          )
          assistantMessages.length = 0
          toolResults.length = 0
          toolUseBlocks.length = 0
          needsFollowUp = false

          // 丢弃失败尝试的待处理结果并创建全新 executor。防止旧的 tool_use_ids
          // 对应的孤儿 tool_results 泄露到重试中。
          if (streamingToolExecutor) {
            streamingToolExecutor.discard()
            streamingToolExecutor = recreateStreamingExecutor(
              toolUseContext,
              canUseTool,
            )
          }

          // 用新模型更新 tool use context
          toolUseContext.options.mainLoopModel = fallbackModel

          // thinking 签名与模型绑定：把受保护的 thinking 块（如 capybara）重放给
          // 未受保护的 fallback（如 opus）会 400。重试前剥离，使 fallback 模型获得干净历史。
          if (process.env.USER_TYPE === 'ant') {
            messagesForQuery = stripSignatureBlocks(messagesForQuery)
          }

          // 记录 fallback 事件
          logEvent('tengu_model_fallback_triggered', {
            original_model:
              innerError.originalModel as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
            fallback_model:
              fallbackModel as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
            entrypoint:
              'cli' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
            queryChainId: queryChainIdForAnalytics,
            queryDepth: queryTracking.depth,
          })

          // yield 关于 fallback 的系统消息 —— 使用 'warning' 级别，
          // 让用户无需 verbose 模式也能看到通知
          yield createSystemMessage(
            `Switched to ${renderModelName(innerError.fallbackModel)} due to high demand for ${renderModelName(innerError.originalModel)}`,
            'warning',
          )

          continue
        }
        throw innerError
      }
    }
  } catch (error) {
    logError(error)
    const errorMessage = error instanceof Error ? error.message : String(error)
    logEvent('tengu_query_error', {
      assistantMessages: assistantMessages.length,
      toolUses: assistantMessages.flatMap(_ =>
        (Array.isArray(_.message?.content)
          ? (_.message.content as Array<{ type: string }>)
          : []
        ).filter(content => content.type === 'tool_use'),
      ).length,

      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })

    // 用用户友好的消息处理图片尺寸/缩放错误
    if (error instanceof ImageSizeError || error instanceof ImageResizeError) {
      yield createAssistantAPIErrorMessage({
        content: error.message,
      })
      return { kind: 'terminal', terminal: { reason: 'image_error' } }
    }

    // 通常 queryModelWithStreaming 不应抛错，而应把错误作为合成的 assistant 消息 yield 出去。
    // 但如果因 bug 确实抛错，我们可能处于这样的状态：已经发出 tool_use 块，
    // 却会在发出 tool_result 之前停止。
    yield* yieldMissingToolResultBlocks(assistantMessages, errorMessage)

    // 暴露真实错误，而不是误导性的「[Request interrupted by user]」——
    // 此路径是模型/运行时失败，而非用户操作。SDK 消费者曾看到幽灵中断，
    // 例如 Node 18 缺少 Array.prototype.with()，掩盖了真实原因。
    yield createAssistantAPIErrorMessage({
      content: errorMessage,
    })

    // 为便于追踪 bug，对 ants 大声记录日志
    logAntError('Query error', error)
    return {
      kind: 'terminal',
      terminal: { reason: 'model_error', error },
    }
  }

  return {
    kind: 'completed',
    messagesForQuery,
    streamingToolExecutor,
    currentModel,
    needsFollowUp,
  }
}

// 完成/恢复分支的返回结果：要么以 Terminal 终止，要么返回新的 State 供主循环 continue。
type CompletionResult =
  | { kind: 'terminal'; terminal: Terminal }
  | {
      kind: 'continue'
      nextState: State
      taskBudgetRemaining: number | undefined
    }

// 阶段三：完成与恢复分支（原 !needsFollowUp 块）。
// 处理 prompt-too-long / media-size / max_output_tokens 恢复、stop hooks、token budget。
// 产出边界消息、错误消息等；要么返回 Terminal 终止，要么返回新 State 供主循环 continue。
async function* handleCompletionAndRecovery(input: {
  messagesForQuery: Message[]
  assistantMessages: AssistantMessage[]
  toolUseContext: ToolUseContext
  tracking: AutoCompactTrackingState | undefined
  taskBudgetRemaining: number | undefined
  maxOutputTokensRecoveryCount: number
  hasAttemptedReactiveCompact: boolean
  maxOutputTokensOverride: number | undefined
  stopHookActive: boolean | undefined
  turnCount: number
  previousTransitionReason: Continue['reason'] | undefined
  systemPrompt: SystemPrompt
  userContext: { [k: string]: string }
  systemContext: { [k: string]: string }
  querySource: QuerySource
  queryChainIdForAnalytics: AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
  queryTracking: QueryChainTracking
  budgetTracker: ReturnType<typeof createBudgetTracker> | null
  taskBudget: { total: number } | undefined
  mediaRecoveryEnabled: boolean
}): AsyncGenerator<
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage,
  CompletionResult
> {
  const {
    messagesForQuery,
    assistantMessages,
    toolUseContext,
    tracking,
    maxOutputTokensRecoveryCount,
    hasAttemptedReactiveCompact,
    maxOutputTokensOverride,
    stopHookActive,
    turnCount,
    previousTransitionReason,
    systemPrompt,
    userContext,
    systemContext,
    querySource,
    queryChainIdForAnalytics,
    queryTracking,
    budgetTracker,
    taskBudget,
    mediaRecoveryEnabled,
  } = input
  let taskBudgetRemaining = input.taskBudgetRemaining

  const lastMessage = assistantMessages.at(-1)

  // Prompt-too-long 恢复：流式循环已隐藏错误（见上方 withheldByCollapse /
  // withheldByReactive）。先尝试 collapse drain（廉价、保留细粒度上下文），
  // 再尝试 reactive compact（完整摘要）。每种只试一次 —— 若重试仍 413，
  // 则交给下一阶段处理，或让错误暴露出来。
  const isWithheld413 =
    lastMessage?.type === 'assistant' &&
    lastMessage.isApiErrorMessage &&
    isPromptTooLongMessage(lastMessage)
  // 媒体尺寸拒绝（图片/PDF/多图）可通过 reactive compact 的 strip-retry 恢复。
  // 与 PTL 不同，媒体错误跳过 collapse drain —— collapse 不剥离图片。
  const isWithheldMedia =
    mediaRecoveryEnabled &&
    reactiveCompact?.isWithheldMediaSizeError(lastMessage as Message)
  if (isWithheld413) {
    // 首先：排空所有已暂存的 context-collapse。条件是「上一次」transition 不是
    // collapse_drain_retry —— 若已排空且重试仍 413，则落入 reactive compact。
    if (
      feature('CONTEXT_COLLAPSE') &&
      contextCollapse &&
      previousTransitionReason !== 'collapse_drain_retry'
    ) {
      const drained = contextCollapse.recoverFromOverflow(
        messagesForQuery,
        querySource,
      )
      if (drained.committed > 0) {
        return {
          kind: 'continue',
          nextState: nextLoopState({
            messages: drained.messages,
            toolUseContext,
            autoCompactTracking: tracking,
            maxOutputTokensRecoveryCount,
            hasAttemptedReactiveCompact,
            turnCount,
            transition: {
              reason: 'collapse_drain_retry',
              committed: drained.committed,
            },
          }),
          taskBudgetRemaining,
        }
      }
    }
  }
  if ((isWithheld413 || isWithheldMedia) && reactiveCompact) {
    const compacted = await reactiveCompact.tryReactiveCompact({
      hasAttempted: hasAttemptedReactiveCompact,
      querySource,
      aborted: toolUseContext.abortController.signal.aborted,
      messages: messagesForQuery,
      cacheSafeParams: {
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        forkContextMessages: messagesForQuery,
      },
    })

    if (compacted) {
      // task_budget：与上方 proactive 路径相同的结转。此处 messagesForQuery 仍持有
      // 压缩前的数组（即 413 失败尝试的输入）。
      if (taskBudget) {
        const preCompactContext =
          finalContextTokensFromLastResponse(messagesForQuery)
        taskBudgetRemaining = Math.max(
          0,
          (taskBudgetRemaining ?? taskBudget.total) - preCompactContext,
        )
      }

      const postCompactMessages = buildPostCompactMessages(compacted)
      for (const msg of postCompactMessages) {
        yield msg
      }
      return {
        kind: 'continue',
        nextState: nextLoopState({
          messages: postCompactMessages,
          toolUseContext,
          maxOutputTokensRecoveryCount,
          hasAttemptedReactiveCompact: true,
          turnCount,
          transition: { reason: 'reactive_compact_retry' },
        }),
        taskBudgetRemaining,
      }
    }

    // 无法恢复 —— 暴露被隐藏的错误并退出。不要落入 stop hooks：
    // 模型从未产出有效响应，hooks 没有有意义的内容可评估。对 prompt-too-long
    // 运行 stop hooks 会造成死亡螺旋：error → hook 阻塞 → retry → error → …
    // （每个循环 hook 都注入更多 token）。
    yield lastMessage!
    void executeStopFailureHooks(lastMessage!, toolUseContext)
    return {
      kind: 'terminal',
      terminal: {
        reason: isWithheldMedia ? 'image_error' : 'prompt_too_long',
      },
    }
  } else if (feature('CONTEXT_COLLAPSE') && isWithheld413) {
    // reactiveCompact 被编译剔除，但 contextCollapse 隐藏了错误且无法恢复
    // （暂存队列为空/过期）。直接暴露。同样的提前返回理由 —— 不落入 stop hooks。
    yield lastMessage
    void executeStopFailureHooks(lastMessage, toolUseContext)
    return { kind: 'terminal', terminal: { reason: 'prompt_too_long' } }
  }

  // 检查 max_output_tokens 并注入恢复消息。该错误已在上方流中被隐藏；
  // 仅当恢复耗尽时才暴露。
  if (isWithheldMaxOutputTokens(lastMessage)) {
    // 升级重试：若使用了受上限约束的 8k 默认值并触达限制，则以 64k 重试「同一」请求
    // —— 无 meta 消息，无多轮舞蹈。每轮只触发一次（由 override 检查守卫），
    // 若 64k 也触顶则落入多轮恢复。
    // 3P 默认：false（未在 Bedrock/Vertex 上验证）
    const capEnabled = getFeatureValue_CACHED_MAY_BE_STALE(
      'tengu_otk_slot_v1',
      false,
    )
    if (
      capEnabled &&
      maxOutputTokensOverride === undefined &&
      !process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS
    ) {
      logEvent('tengu_max_tokens_escalate', {
        escalatedTo: ESCALATED_MAX_TOKENS,
      })
      return {
        kind: 'continue',
        nextState: nextLoopState({
          messages: messagesForQuery,
          toolUseContext,
          autoCompactTracking: tracking,
          maxOutputTokensRecoveryCount,
          hasAttemptedReactiveCompact,
          maxOutputTokensOverride: ESCALATED_MAX_TOKENS,
          turnCount,
          transition: { reason: 'max_output_tokens_escalate' },
        }),
        taskBudgetRemaining,
      }
    }

    if (maxOutputTokensRecoveryCount < MAX_OUTPUT_TOKENS_RECOVERY_LIMIT) {
      const recoveryMessage = createUserMessage({
        content:
          `Output token limit hit. Resume directly — no apology, no recap of what you were doing. ` +
          `Pick up mid-thought if that is where the cut happened. Break remaining work into smaller pieces.`,
        isMeta: true,
      })

      return {
        kind: 'continue',
        nextState: nextLoopState({
          messages: [
            ...messagesForQuery,
            ...assistantMessages,
            recoveryMessage,
          ],
          toolUseContext,
          autoCompactTracking: tracking,
          maxOutputTokensRecoveryCount: maxOutputTokensRecoveryCount + 1,
          hasAttemptedReactiveCompact,
          turnCount,
          transition: {
            reason: 'max_output_tokens_recovery',
            attempt: maxOutputTokensRecoveryCount + 1,
          },
        }),
        taskBudgetRemaining,
      }
    }

    // 恢复已耗尽 —— 现在暴露被隐藏的错误。
    yield lastMessage
  }

  // 当最后一条消息是 API 错误（限流、prompt-too-long、认证失败等）时跳过 stop hooks。
  // 模型从未产出真实响应 —— 对错误评估 hooks 会造成死亡螺旋：
  // error → hook 阻塞 → retry → error → …
  if (lastMessage?.isApiErrorMessage) {
    void executeStopFailureHooks(lastMessage, toolUseContext)
    return {
      kind: 'terminal',
      terminal: {
        reason: 'model_error',
        error: lastMessage.error ?? lastMessage.apiError ?? 'api_error',
      },
    }
  }

  const stopHookResult = yield* handleStopHooks(
    messagesForQuery,
    assistantMessages,
    systemPrompt,
    userContext,
    systemContext,
    toolUseContext,
    querySource,
    stopHookActive,
  )

  if (stopHookResult.preventContinuation) {
    return {
      kind: 'terminal',
      terminal: { reason: 'stop_hook_prevented' },
    }
  }

  if (stopHookResult.blockingErrors.length > 0) {
    return {
      kind: 'continue',
      nextState: nextLoopState({
        messages: [
          ...messagesForQuery,
          ...assistantMessages,
          ...stopHookResult.blockingErrors,
        ],
        toolUseContext,
        autoCompactTracking: tracking,
        // 保留 reactive compact 守卫 —— 若 compact 已运行且无法从 prompt-too-long 恢复，
        // 那么在 stop-hook 阻塞错误后重试仍会产生相同结果。此处重置为 false 曾导致死循环：
        // compact → 仍过长 → error → stop hook 阻塞 → compact → … 烧掉数千次 API 调用。
        hasAttemptedReactiveCompact,
        stopHookActive: true,
        turnCount,
        transition: { reason: 'stop_hook_blocking' },
      }),
      taskBudgetRemaining,
    }
  }

  if (feature('TOKEN_BUDGET')) {
    const decision = checkTokenBudget(
      budgetTracker!,
      toolUseContext.agentId,
      getCurrentTurnTokenBudget(),
      getTurnOutputTokens(),
    )

    if (decision.action === 'continue') {
      incrementBudgetContinuationCount()
      logForDebugging(
        `Token budget continuation #${decision.continuationCount}: ${decision.pct}% (${decision.turnTokens.toLocaleString()} / ${decision.budget.toLocaleString()})`,
      )
      return {
        kind: 'continue',
        nextState: nextLoopState({
          messages: [
            ...messagesForQuery,
            ...assistantMessages,
            createUserMessage({
              content: decision.nudgeMessage,
              isMeta: true,
            }),
          ],
          toolUseContext,
          autoCompactTracking: tracking,
          turnCount,
          transition: { reason: 'token_budget_continuation' },
        }),
        taskBudgetRemaining,
      }
    }

    if (decision.completionEvent) {
      if (decision.completionEvent.diminishingReturns) {
        logForDebugging(
          `Token budget early stop: diminishing returns at ${decision.completionEvent.pct}%`,
        )
      }
      logEvent('tengu_token_budget_completed', {
        ...decision.completionEvent,
        queryChainId: queryChainIdForAnalytics,
        queryDepth: queryTracking.depth,
      })
    }
  }

  return { kind: 'terminal', terminal: { reason: 'completed' } }
}

// 工具执行阶段的返回结果。
type ExecuteToolsResult = {
  updatedToolUseContext: ToolUseContext
  nextPendingToolUseSummary: Promise<ToolUseSummaryMessage | null> | undefined
  shouldPreventContinuation: boolean
}

// 阶段四：工具执行 + 工具使用摘要生成。
// 消费 toolUpdates（流式 executor 的剩余结果或 runTools），判定是否阻止继续，
// 并异步发起工具使用摘要生成。toolResults 作为数组引用传入，函数内直接 push。
async function* executeTools(input: {
  toolUseBlocks: ToolUseBlock[]
  assistantMessages: AssistantMessage[]
  canUseTool: CanUseToolFn
  toolUseContext: ToolUseContext
  streamingToolExecutor: StreamingToolExecutor | null
  queryChainIdForAnalytics: AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
  queryTracking: QueryChainTracking
  config: QueryConfig
  toolResults: (UserMessage | AttachmentMessage)[]
}): AsyncGenerator<Message, ExecuteToolsResult> {
  const {
    toolUseBlocks,
    assistantMessages,
    canUseTool,
    toolUseContext,
    streamingToolExecutor,
    queryChainIdForAnalytics,
    queryTracking,
    config,
    toolResults,
  } = input

  let shouldPreventContinuation = false
  let updatedToolUseContext = toolUseContext

  queryCheckpoint('query_tool_execution_start')
  learningLog('query.tool_exec', {
    tools: toolUseBlocks.map(block => block.name),
    streaming: !!streamingToolExecutor,
  })

  if (streamingToolExecutor) {
    learningLog('tengu_streaming_tool_execution_used', {
      tool_count: toolUseBlocks.length,
      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })
  } else {
    learningLog('tengu_streaming_tool_execution_not_used', {
      tool_count: toolUseBlocks.length,
      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })
  }

  const toolUpdates = streamingToolExecutor
    ? streamingToolExecutor.getRemainingResults()
    : runTools(toolUseBlocks, assistantMessages, canUseTool, toolUseContext)

  for await (const update of toolUpdates) {
    if (update.message) {
      yield update.message

      if (
        update.message.type === 'attachment' &&
        update.message.attachment!.type === 'hook_stopped_continuation'
      ) {
        shouldPreventContinuation = true
      }

      toolResults.push(
        ...normalizeMessagesForAPI(
          [update.message],
          toolUseContext.options.tools,
        ).filter(_ => _.type === 'user'),
      )
    }
    if (update.newContext) {
      updatedToolUseContext = {
        ...update.newContext,
        queryTracking,
      }
    }
  }
  learningLog('query.tool_results', {
    resultCount: toolResults.length,
    toolUseCount: toolUseBlocks.length,
  })
  queryCheckpoint('query_tool_execution_end')

  // 工具批次完成后生成工具使用摘要 —— 传给下一次递归调用
  let nextPendingToolUseSummary:
    | Promise<ToolUseSummaryMessage | null>
    | undefined
  if (
    config.gates.emitToolUseSummaries &&
    toolUseBlocks.length > 0 &&
    !toolUseContext.abortController.signal.aborted &&
    !toolUseContext.agentId // 子 agent 不出现在移动端 UI 中 —— 跳过 Haiku 调用
  ) {
    // 提取最后一段 assistant 文本块作为上下文
    const lastAssistantMessage = assistantMessages.at(-1)
    let lastAssistantText: string | undefined
    if (lastAssistantMessage) {
      const textBlocks = (
        Array.isArray(lastAssistantMessage.message?.content)
          ? (lastAssistantMessage.message.content as Array<{
              type: string
              text?: string
            }>)
          : []
      ).filter(block => block.type === 'text')
      if (textBlocks.length > 0) {
        const lastTextBlock = textBlocks.at(-1)
        if (lastTextBlock && 'text' in lastTextBlock) {
          lastAssistantText = lastTextBlock.text
        }
      }
    }

    // 收集工具信息用于生成摘要
    const toolUseIds = toolUseBlocks.map(block => block.id)
    const toolInfoForSummary = toolUseBlocks.map(block => {
      // 查找对应的工具结果
      const toolResult = toolResults.find(
        result =>
          result.type === 'user' &&
          Array.isArray(result.message.content) &&
          result.message.content.some(
            content =>
              content.type === 'tool_result' &&
              content.tool_use_id === block.id,
          ),
      )
      const resultContent =
        toolResult?.type === 'user' && Array.isArray(toolResult.message.content)
          ? toolResult.message.content.find(
              (c): c is ToolResultBlockParam =>
                c.type === 'tool_result' && c.tool_use_id === block.id,
            )
          : undefined
      return {
        name: block.name,
        input: block.input,
        output:
          resultContent && 'content' in resultContent
            ? resultContent.content
            : null,
      }
    })

    // 不阻塞下一次 API 调用，立即发起摘要生成
    nextPendingToolUseSummary = generateToolUseSummary({
      tools: toolInfoForSummary,
      signal: toolUseContext.abortController.signal,
      isNonInteractiveSession: toolUseContext.options.isNonInteractiveSession,
      lastAssistantText,
    })
      .then(summary => {
        if (summary) {
          return createToolUseSummaryMessage(summary, toolUseIds)
        }
        return null
      })
      .catch(() => null)
  }

  return {
    updatedToolUseContext,
    nextPendingToolUseSummary,
    shouldPreventContinuation,
  }
}

// 阶段五：附件注入 + 队列命令处理 + 工具刷新。
// 获取附件、消费 memory/skill/tool 三个 prefetch、处理队列命令 claim/remove、刷新工具。
// consumedAutonomyCommands / consumedCommandUuids / toolResults 为数组引用，函数内直接 push。
// pendingMemoryPrefetch 为对象引用，函数内修改 consumedOnIteration。
// 返回 refreshTools 之后可能更新的 updatedToolUseContext。
async function* processAttachmentsAndCommands(input: {
  toolUseBlocks: ToolUseBlock[]
  querySource: QuerySource
  toolUseContext: ToolUseContext
  updatedToolUseContext: ToolUseContext
  messagesForQuery: Message[]
  assistantMessages: AssistantMessage[]
  toolResults: (UserMessage | AttachmentMessage)[]
  consumedAutonomyCommands: QueuedCommand[]
  consumedCommandUuids: string[]
  pendingMemoryPrefetch: MemoryPrefetch | undefined
  pendingSkillPrefetch: Promise<Attachment[]> | undefined
  pendingToolPrefetch: Promise<Attachment[]> | undefined
  queryChainIdForAnalytics: AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
  queryTracking: QueryChainTracking
  turnCount: number
}): AsyncGenerator<Message, { updatedToolUseContext: ToolUseContext }> {
  const {
    toolUseBlocks,
    querySource,
    toolUseContext,
    messagesForQuery,
    assistantMessages,
    toolResults,
    consumedAutonomyCommands,
    consumedCommandUuids,
    pendingMemoryPrefetch,
    pendingSkillPrefetch,
    pendingToolPrefetch,
    queryChainIdForAnalytics,
    queryTracking,
    turnCount,
  } = input
  let updatedToolUseContext = input.updatedToolUseContext

  // 在处理 attachments 之前获取排队命令的快照。
  // 它们会作为 attachments 发送，让 Claude 能在本轮响应。
  //
  // 排空待处理通知。LocalShellTask 完成是 'next'（当 MONITOR_TOOL 开启时），
  // 无需 Sleep 即排空。其他任务类型（agent/workflow/framework）仍默认为 'later' ——
  // Sleep flush 会覆盖它们。若所有任务类型都移到 'next'，这个分支可以移除。
  //
  // 斜杠命令被排除在轮中排空之外 —— 它们必须在轮次结束后通过 processSlashCommand
  // （经由 useQueueProcessor）处理，而不是作为文本发给模型。Bash-mode 命令已由
  // getQueuedCommandAttachments 中的 INLINE_NOTIFICATION_MODES 排除。
  //
  // Agent 作用域：队列是 coordinator 与所有进程内子 agent 共享的进程级单例。
  // 每个循环只排空发给自己的 —— 主线程排空 agentId===undefined，子 agent 排空
  // 自己的 agentId。用户提示（mode:'prompt'）仍只发给主线程；子 agent 永远看不到提示流。
  // eslint-disable-next-line custom-rules/require-tool-match-name -- ToolUseBlock.name has no aliases
  const sleepRan = toolUseBlocks.some(b => b.name === SLEEP_TOOL_NAME)
  const isMainThread =
    querySource.startsWith('repl_main_thread') || querySource === 'sdk'
  const currentAgentId = toolUseContext.agentId
  const queuedCommandsSnapshot = getCommandsByMaxPriority(
    sleepRan ? 'later' : 'next',
  ).filter(cmd => {
    if (isSlashCommand(cmd)) return false
    if (isMainThread) return cmd.agentId === undefined
    // 子 agent 只排空发给它们的 task-notification —— 绝不排空用户提示，
    // 即使有人给用户提示打上了 agentId。
    return cmd.mode === 'task-notification' && cmd.agentId === currentAgentId
  })
  const queuedAutonomyClaim = await claimConsumableQueuedAutonomyCommands(
    queuedCommandsSnapshot,
  )
  if (queuedAutonomyClaim.staleCommands.length > 0) {
    removeFromQueue(queuedAutonomyClaim.staleCommands)
  }

  const claimedConsumedCommands = queuedAutonomyClaim.claimedCommands.filter(
    cmd => cmd.mode === 'prompt' || cmd.mode === 'task-notification',
  )
  if (claimedConsumedCommands.length > 0) {
    consumedAutonomyCommands.push(...claimedConsumedCommands)
    for (const cmd of claimedConsumedCommands) {
      if (cmd.uuid) {
        consumedCommandUuids.push(cmd.uuid)
        notifyCommandLifecycle(cmd.uuid, 'started')
      }
    }
    removeFromQueue(claimedConsumedCommands)
  }

  for await (const attachment of getAttachmentMessages(
    null,
    updatedToolUseContext,
    null,
    queuedAutonomyClaim.attachmentCommands,
    messagesForQuery.concat(assistantMessages, toolResults),
    querySource,
  )) {
    yield attachment
    toolResults.push(attachment)
  }

  // Memory prefetch 消费：仅在已 settle 且尚未在前几轮迭代中被消费时进行。
  // 若尚未 settle，则跳过（零等待）并在下一轮重试 —— prefetch 获得的尝试次数
  // 与轮次结束前的循环迭代次数一样多。readFileState（跨迭代累计）会过滤掉
  // 模型已经 Read/Wrote/Edited 过的记忆 —— 包括在前几轮迭代中的，这是
  // 每轮迭代的 toolUseBlocks 数组会漏掉的。
  if (
    pendingMemoryPrefetch &&
    pendingMemoryPrefetch.settledAt !== null &&
    pendingMemoryPrefetch.consumedOnIteration === -1
  ) {
    const memoryAttachments = filterDuplicateMemoryAttachments(
      await pendingMemoryPrefetch.promise,
      toolUseContext.readFileState,
    )
    for (const memAttachment of memoryAttachments) {
      const msg = createAttachmentMessage(memAttachment)
      yield msg
      toolResults.push(msg)
    }
    pendingMemoryPrefetch.consumedOnIteration = turnCount - 1
  }

  // 注入预取的 skill 发现。collectSkillDiscoveryPrefetch 会产出 hidden_by_main_turn
  // —— 当 prefetch 在此点之前完成时为 true（在 AKI@250ms / Haiku@573ms 相对 2-30 秒
  // 的轮次时长下应 >98%）。
  if (skillPrefetch && pendingSkillPrefetch) {
    const skillAttachments =
      await skillPrefetch.collectSkillDiscoveryPrefetch(pendingSkillPrefetch)
    for (const att of skillAttachments) {
      const msg = createAttachmentMessage(att)
      yield msg
      toolResults.push(msg)
    }
  }

  // 注入预取的工具发现。
  if (searchExtraToolsPrefetch && pendingToolPrefetch) {
    const toolAttachments =
      await searchExtraToolsPrefetch.collectSearchExtraToolsPrefetch(
        pendingToolPrefetch,
      )
    for (const att of toolAttachments) {
      const msg = createAttachmentMessage(att)
      yield msg
      toolResults.push(msg)
    }
  }

  // 只移除真正作为 attachments 被消费的命令。
  // Prompt 和 task-notification 命令已在上方转换为 attachments。
  const claimedCommandSet = new Set(claimedConsumedCommands)
  const consumedCommands = queuedAutonomyClaim.attachmentCommands.filter(
    cmd =>
      (cmd.mode === 'prompt' || cmd.mode === 'task-notification') &&
      !claimedCommandSet.has(cmd),
  )
  if (consumedCommands.length > 0) {
    for (const cmd of consumedCommands) {
      if (cmd.uuid) {
        consumedCommandUuids.push(cmd.uuid)
        notifyCommandLifecycle(cmd.uuid, 'started')
      }
    }
    removeFromQueue(consumedCommands)
  }

  // 埋点：在文件变更 attachments 添加后追踪它们
  const fileChangeAttachmentCount = count(
    toolResults,
    tr => tr.type === 'attachment' && tr.attachment.type === 'edited_text_file',
  )

  logEvent('tengu_query_after_attachments', {
    totalToolResultsCount: toolResults.length,
    fileChangeAttachmentCount,
    queryChainId: queryChainIdForAnalytics,
    queryDepth: queryTracking.depth,
  })

  // 在轮次之间刷新工具，使新连接的 MCP 服务器可用
  if (updatedToolUseContext.options.refreshTools) {
    const refreshedTools = updatedToolUseContext.options.refreshTools()
    if (refreshedTools !== updatedToolUseContext.options.tools) {
      updatedToolUseContext = {
        ...updatedToolUseContext,
        options: {
          ...updatedToolUseContext.options,
          tools: refreshedTools,
        },
      }
    }
  }

  return { updatedToolUseContext }
}

export async function* query(
  params: QueryParams,
): AsyncGenerator<
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage,
  Terminal
> {
  const consumedCommandUuids: string[] = []
  const consumedAutonomyCommands: QueuedCommand[] = []

  learningLog('query.start', {
    messageCount: params.messages.length,
    querySource: params.querySource,
    model: params.toolUseContext.options.mainLoopModel,
    toolCount: params.toolUseContext.options.tools.length,
  })

  // Create Langfuse trace for this query turn (no-op if not configured).
  // When called as a sub-agent, langfuseTrace is already set by runAgent()
  // — reuse it instead of creating an independent trace.
  // 为本轮 query 创建 Langfuse trace（未配置则为空操作）。
  // 当作为子 agent 被调用时，langfuseTrace 已由 runAgent() 设置
  // —— 复用已有 trace，而不是创建一条独立的 trace。
  const ownsTrace = !params.toolUseContext.langfuseTrace
  learningLog(
    `[query] ownsTrace=${ownsTrace} incoming langfuseTrace=${params.toolUseContext.langfuseTrace ? 'present' : 'null/undefined'} isLangfuseEnabled=${isLangfuseEnabled()}`,
  )
  const langfuseTrace =
    params.toolUseContext.langfuseTrace ??
    (isLangfuseEnabled()
      ? createTrace({
          sessionId: getSessionId(),
          model: params.toolUseContext.options.mainLoopModel,
          provider: getAPIProvider(),
          input: params.messages,
          querySource: params.querySource,
        })
      : null)

  // Attach trace to toolUseContext so tool execution can record observations
  // 将 trace 挂到 toolUseContext 上，使工具执行时可以记录观测数据
  const paramsWithTrace: QueryParams = langfuseTrace
    ? {
        ...params,
        toolUseContext: { ...params.toolUseContext, langfuseTrace },
      }
    : params
  // `terminal` 这个变量，**要么是一个 Terminal 对象，要么是 undefined**；初始还没有赋值的时候，它的值就是 `undefined`
  let terminal: Terminal | undefined
  let didThrow = false
  let thrownError: unknown
  try {
    terminal = yield* queryLoop(
      paramsWithTrace,
      consumedCommandUuids,
      consumedAutonomyCommands,
    )
  } catch (error) {
    didThrow = true
    thrownError = error
    throw error
  } finally {
    learningLog('query.outcome', {
      didThrow,
      reason: terminal?.reason,
      consumedCommands: consumedCommandUuids.length,
    })

    await finalizeAutonomyCommandsForTurn({
      commands: consumedAutonomyCommands,
      outcome: getAutonomyTurnOutcome({
        terminal,
        ...(didThrow ? { thrownError } : {}),
      }),
      priority: 'later',
    })
      .then(nextCommands => {
        for (const command of nextCommands) {
          enqueue(command)
        }
      })
      .catch(logError)

    // Only end the trace if we created it — sub-agents own their traces
    // 只有我们自己创建的 trace 才在这里结束 —— 子 agent 拥有自己的 trace
    if (ownsTrace) {
      const isAborted =
        terminal?.reason === 'aborted_streaming' ||
        terminal?.reason === 'aborted_tools'
      endTrace(langfuseTrace, undefined, isAborted ? 'interrupted' : undefined)
      // Flush the processor to release span data (including serialized
      // conversation history stored as langfuse.observation.input). Without
      // this, SpanImpl objects retain hundreds of KB of JSON until the
      // processor's batch timer fires (default 10s).
      // 刷新处理器以释放 span 数据（包括序列化后存储为 langfuse.observation.input 的
      // 对话历史）。否则 SpanImpl 对象会一直持有数百 KB 的 JSON，直到
      // 处理器的批量定时器触发（默认 10 秒）。
      await flushLangfuse()
    }

    // Break the closure chain: toolUseContext captures langfuseTrace which
    // holds SpanImpl → otperformance (the 571MB Performance object). Nulling
    // these after endTrace allows GC to reclaim the span tree.
    // 断开闭包引用链：toolUseContext 捕获了 langfuseTrace，而 langfuseTrace 又
    // 持有 SpanImpl → otperformance（571MB 的 Performance 对象）。在 endTrace 后
    // 将这些置空，让 GC 回收 span 树。
    if (paramsWithTrace !== params) {
      paramsWithTrace.toolUseContext.langfuseTrace = null
      paramsWithTrace.toolUseContext.langfuseRootTrace = null
      paramsWithTrace.toolUseContext.langfuseBatchSpan = null
    }

    // Clear JSC's native Performance buffers. OTel (otperformance) references
    // globalThis.performance which stores marks/measures/resource timings in a
    // C++ Vector that never shrinks. Long-running sessions accumulate hundreds
    // of MB of dead capacity even after spans are flushed and nullified.
    // 清空 JSC 的原生 Performance 缓冲区。OTel（otperformance）引用了
    // globalThis.performance，其用永不缩容的 C++ Vector 存储 marks/measures/resource
    // timings。长会话即使已将 span flush 并置空，仍会积累数百 MB 的死容量。
    const gPerf = globalThis.performance
    if (gPerf && typeof gPerf.clearMarks === 'function') {
      try {
        gPerf.clearMarks()
        gPerf.clearMeasures?.()
        gPerf.clearResourceTimings?.()
      } catch {
        // Non-critical — some environments may not support all methods
        // 非关键路径 —— 某些环境可能不支持所有方法
      }
    }
  }

  // Only reached if queryLoop returned normally. Skipped on throw (error
  // propagates through yield*) and on .return() (Return completion closes
  // both generators). This gives the same asymmetric started-without-completed
  // signal as print.ts's drainCommandQueue when the turn fails.
  // 仅当 queryLoop 正常返回时才走到这里。抛错时（错误通过 yield* 向上传播）以及
  // .return() 时（Return 完成会关闭两个 generator）都会跳过。这提供了与
  // print.ts 的 drainCommandQueue 在轮次失败时相同的「只有 started 没有 completed」的非对称信号。
  for (const uuid of consumedCommandUuids) {
    notifyCommandLifecycle(uuid, 'completed')
  }
  return terminal!
}

async function* queryLoop(
  params: QueryParams,
  consumedCommandUuids: string[],
  consumedAutonomyCommands: QueuedCommand[],
): AsyncGenerator<
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage,
  Terminal
> {
  // Immutable params — never reassigned during the query loop.
  // 不可变参数 —— 在 query 循环期间永远不会被重新赋值。
  const {
    systemPrompt,
    userContext,
    systemContext,
    canUseTool,
    fallbackModel,
    querySource,
    maxTurns,
    skipCacheWrite,
  } = params
  const deps = params.deps ?? productionDeps()
  learningLog('query.systemPrompt', {
    systemPrompt,
    userContext,
    systemContext,
    maxTurns,
    fallbackModel,
  })
  // Mutable cross-iteration state. The loop body destructures this at the top
  // of each iteration so reads stay bare-name (`messages`, `toolUseContext`).
  // Continue sites write `state = { ... }` instead of 9 separate assignments.
  // 跨迭代的可变状态。循环体在每次迭代开头解构它，使读取保持裸名
  // （`messages`、`toolUseContext`）。continue 处写成 `state = { ... }`，
  // 而不是分散的 9 次单独赋值。
  let state: State = createInitialState(params)
  const budgetTracker = feature('TOKEN_BUDGET') ? createBudgetTracker() : null

  // task_budget.remaining tracking across compaction boundaries. Undefined
  // until first compact fires — while context is uncompacted the server can
  // see the full history and handles the countdown from {total} itself (see
  // api/api/sampling/prompt/renderer.py:292). After a compact, the server sees
  // only the summary and would under-count spend; remaining tells it the
  // pre-compact final window that got summarized away. Cumulative across
  // multiple compacts: each subtracts the final context at that compact's
  // trigger point. Loop-local (not on State) to avoid touching the 7 continue
  // sites.
  // 跨压缩边界的 task_budget.remaining 追踪。在首次 compact 触发前为 undefined
  // —— 当上下文未压缩时，服务端能看到完整历史，并由它自己从 {total} 开始倒计时
  // （见 api/api/sampling/prompt/renderer.py:292）。compact 之后，服务端只能看到
  // 摘要，会低估消耗；remaining 告诉它被摘要掉的「压缩前最终窗口」。跨多次 compact
  // 累加：每次减去该次 compact 触发点处的最终上下文。它是循环局部变量（不放在 State 上），
  // 以避免改动那 7 处 continue。
  let taskBudgetRemaining: number | undefined

  // Snapshot immutable env/statsig/session state once at entry. See QueryConfig
  // for what's included and why feature() gates are intentionally excluded.
  // 在入口处对不可变的 env/statsig/session 状态做一次快照。关于包含哪些内容、
  // 以及为何有意排除 feature() 开关，参见 QueryConfig。
  const config = buildQueryConfig()
  learningLog('query.config', config)
  // Fired once per user turn — the prompt is invariant across loop iterations,
  // so per-iteration firing would ask sideQuery the same question N times.
  // Consume point polls settledAt (never blocks). `using` disposes on all
  // generator exit paths — see MemoryPrefetch for dispose/telemetry semantics.
  // 每个用户轮次只触发一次 —— prompt 在各轮循环迭代间是不变的，因此若每轮迭代都触发，
  // 会向 sideQuery 重复问 N 次同样的问题。消费点通过轮询 settledAt（从不阻塞）。
  // `using` 会在所有 generator 退出路径上释放资源 —— 关于释放/遥测语义参见 MemoryPrefetch。
  using pendingMemoryPrefetch = startRelevantMemoryPrefetch(
    state.messages,
    state.toolUseContext,
  )

  // eslint-disable-next-line no-constant-condition
  while (true) {
    // Destructure state at the top of each iteration. toolUseContext alone
    // is reassigned within an iteration (queryTracking, messages updates);
    // the rest are read-only between continue sites.
    // 在每次迭代开头解构 state。仅 toolUseContext 会在迭代内被重新赋值
    // （queryTracking、messages 更新）；其余字段在 continue 处之间只读。
    let { toolUseContext } = state
    learningLog('query.toolUseContext', { toolUseContext })
    const {
      messages,
      autoCompactTracking,
      maxOutputTokensRecoveryCount,
      hasAttemptedReactiveCompact,
      maxOutputTokensOverride,
      pendingToolUseSummary,
      stopHookActive,
      turnCount,
    } = state

    // Skill discovery prefetch — per-iteration (uses findWritePivot guard
    // that returns early on non-write iterations). Discovery runs while the
    // model streams and tools execute; awaited post-tools alongside the
    // memory prefetch consume. Replaces the blocking assistant_turn path
    // that ran inside getAttachmentMessages (97% of those calls found
    // nothing in prod). Turn-0 user-input discovery still blocks in
    // userInputAttachments — that's the one signal where there's no prior
    // work to hide under.
    // Skill 发现预取 —— 每轮迭代执行（用 findWritePivot 守卫，在非写操作的迭代中提前返回）。
    // 发现过程在模型流式输出和工具执行期间运行；在工具执行后与 memory prefetch 一起 await 消费。
    // 替代了原来 getAttachmentMessages 内阻塞的 assistant_turn 路径（生产环境中 97% 的这类调用
    // 都没有命中）。Turn-0 的用户输入发现仍在 userInputAttachments 中阻塞 —— 这是唯一
    // 没有前置工作可用来掩盖延迟的信号。
    const pendingSkillPrefetch = skillPrefetch?.startSkillDiscoveryPrefetch(
      null,
      messages,
      toolUseContext,
    )
    const pendingToolPrefetch =
      searchExtraToolsPrefetch?.startSearchExtraToolsPrefetch(
        toolUseContext.options.tools ?? [],
        messages,
      )

    yield { type: 'stream_request_start' }

    queryCheckpoint('query_fn_entry')

    // Record query start for headless latency tracking (skip for subagents)
    // 记录 query 开始，用于 headless 延迟追踪（子 agent 跳过）
    if (!toolUseContext.agentId) {
      headlessProfilerCheckpoint('query_started')
    }

    // Initialize or increment query chain tracking
    // 初始化或递增 query 链追踪
    const queryTracking = toolUseContext.queryTracking
      ? {
          chainId: toolUseContext.queryTracking.chainId,
          depth: toolUseContext.queryTracking.depth + 1,
        }
      : {
          chainId: deps.uuid(),
          depth: 0,
        }

    const queryChainIdForAnalytics =
      queryTracking.chainId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS

    toolUseContext = {
      ...toolUseContext,
      queryTracking,
    }

    const prepared = yield* prepareMessagesForQuery({
      messages,
      toolUseContext,
      querySource,
      systemPrompt,
      systemContext,
      userContext,
      queryTracking,
      deps,
      taskBudget: params.taskBudget,
      taskBudgetRemaining,
      autoCompactTracking,
    })
    let messagesForQuery = prepared.messagesForQuery
    let tracking = prepared.tracking
    let snipTokensFreed = prepared.snipTokensFreed
    const fullSystemPrompt = prepared.fullSystemPrompt
    taskBudgetRemaining = prepared.taskBudgetRemaining
    toolUseContext = prepared.toolUseContext
    const compactionResult = prepared.compactionResult

    const assistantMessages: AssistantMessage[] = []
    const toolResults: (UserMessage | AttachmentMessage)[] = []
    // @see https://docs.claude.com/en/docs/build-with-claude/tool-use
    // 参考文档：https://docs.claude.com/en/docs/build-with-claude/tool-use
    // Note: stop_reason === 'tool_use' is unreliable -- it's not always set correctly.
    // Set during streaming whenever a tool_use block arrives — the sole
    // loop-exit signal. If false after streaming, we're done (modulo stop-hook retry).
    // 注意：stop_reason === 'tool_use' 不可靠 —— 它并不总是被正确设置。
    // 在流式期间每当 tool_use 块到达时设置 —— 这是唯一的循环退出信号。
    // 若流式结束后仍为 false，则我们已完成（不考虑 stop-hook 重试）。
    const toolUseBlocks: ToolUseBlock[] = []

    queryCheckpoint('query_setup_start')
    const useStreamingToolExecution = config.gates.streamingToolExecution
    let streamingToolExecutor = useStreamingToolExecution
      ? new StreamingToolExecutor(
          toolUseContext.options.tools,
          canUseTool,
          toolUseContext,
        )
      : null

    const appState = toolUseContext.getAppState()
    const permissionMode = appState.toolPermissionContext.mode
    let currentModel = getRuntimeMainLoopModel({
      permissionMode,
      mainLoopModel: toolUseContext.options.mainLoopModel,
      exceeds200kTokens:
        permissionMode === 'plan' &&
        doesMostRecentAssistantMessageExceed200k(messagesForQuery),
    })

    queryCheckpoint('query_setup_end')

    // Create fetch wrapper once per query session to avoid memory retention.
    // Each call to createDumpPromptsFetch creates a closure that captures the request body.
    // Creating it once means only the latest request body is retained (~700KB),
    // instead of all request bodies from the session (~500MB for long sessions).
    // Note: agentId is effectively constant during a query() call - it only changes
    // between queries (e.g., /clear command or session resume).
    // 每个 query 会话只创建一次 fetch 包装器以避免内存滞留。
    // 每次调用 createDumpPromptsFetch 都会创建一个捕获请求体的闭包。
    // 只创建一次意味着只保留最新的请求体（约 700KB），
    // 而不是会话中的所有请求体（长会话约 500MB）。
    // 注意：agentId 在一次 query() 调用期间实际是常量 —— 它只在查询之间变化
    // （例如 /clear 命令或会话恢复）。
    const dumpPromptsFetch = config.gates.isAnt
      ? createDumpPromptsFetch(toolUseContext.agentId ?? config.sessionId)
      : undefined

    // Block if we've hit the hard blocking limit (only applies when auto-compact is OFF)
    // This reserves space so users can still run /compact manually
    // Skip this check if compaction just happened - the compaction result is already
    // validated to be under the threshold, and tokenCountWithEstimation would use
    // stale input_tokens from kept messages that reflect pre-compaction context size.
    // Same staleness applies to snip: subtract snipTokensFreed (otherwise we'd
    // falsely block in the window where snip brought us under autocompact threshold
    // but the stale usage is still above blocking limit — before this PR that
    // window never existed because autocompact always fired on the stale count).
    // Also skip for compact/session_memory queries — these are forked agents that
    // inherit the full conversation and would deadlock if blocked here (the compact
    // agent needs to run to REDUCE the token count).
    // Also skip when reactive compact is enabled and automatic compaction is
    // allowed — the preempt's synthetic error returns before the API call,
    // so reactive compact would never see a prompt-too-long to react to.
    // Widened to walrus so RC can act as fallback when proactive fails.
    //
    // Same skip for context-collapse: its recoverFromOverflow drains
    // staged collapses on a REAL API 413, then falls through to
    // reactiveCompact. A synthetic preempt here would return before the
    // API call and starve both recovery paths. The isAutoCompactEnabled()
    // conjunct preserves the user's explicit "no automatic anything"
    // config — if they set DISABLE_AUTO_COMPACT, they get the preempt.
    // 如果触达硬阻塞上限则阻断（仅在自动 compact 关闭时适用）。
    // 这预留了空间，让用户仍能手动运行 /compact。
    // 如果刚发生 compaction 则跳过此检查 —— 压缩结果已验证低于阈值，而
    // tokenCountWithEstimation 会使用保留消息中反映压缩前上下文大小的过期 input_tokens。
    // 同样的过期问题也适用于 snip：需减去 snipTokensFreed（否则会在 snip 已把我们降到
    // autocompact 阈值以下、但过期用量仍高于阻塞上限的窗口期误判阻塞 —— 在此 PR 之前
    // 这个窗口期不存在，因为 autocompact 总是基于过期计数触发）。
    // 对 compact/session_memory 查询也跳过 —— 这些是继承完整对话的 fork 出的 agent，
    // 若在此处阻断会死锁（compact agent 需要运行来「降低」token 计数）。
    // 当 reactive compact 启用且允许自动压缩时也跳过 —— preempt 的合成错误会在 API
    // 调用前返回，因此 reactive compact 永远看不到可供响应的 prompt-too-long。
    // 放宽为 walrus，使 proactive 失败时 RC 能作为后备。
    //
    // context-collapse 同样跳过：它的 recoverFromOverflow 在「真实的」API 413 上
    // 排空已暂存的折叠，然后落入 reactiveCompact。此处若合成 preempt 会在 API 调用前
    // 返回，使两条恢复路径都饿死。isAutoCompactEnabled() 合取项保留了用户显式的
    // 「禁用一切自动」配置 —— 若设置了 DISABLE_AUTO_COMPACT，则获得 preempt。
    let collapseOwnsIt = false
    if (feature('CONTEXT_COLLAPSE')) {
      collapseOwnsIt =
        (contextCollapse?.isContextCollapseEnabled() ?? false) &&
        isAutoCompactEnabled()
    }
    // Hoist media-recovery gate once per turn. Withholding (inside the
    // stream loop) and recovery (after) must agree; CACHED_MAY_BE_STALE can
    // flip during the 5-30s stream, and withhold-without-recover would eat
    // the message. PTL doesn't hoist because its withholding is ungated —
    // it predates the experiment and is already the control-arm baseline.
    // 每轮只提升一次 media-recovery 开关。隐藏（在流循环内）与恢复（之后）必须一致；
    // CACHED_MAY_BE_STALE 在 5-30 秒的流式期间可能翻转，只隐藏不恢复会吞掉消息。
    // PTL 不提升，因为它的隐藏是无条件开关的 —— 它早于该实验，已是控制组基线。
    const mediaRecoveryEnabled =
      reactiveCompact?.isReactiveCompactEnabled() ?? false
    if (
      !compactionResult &&
      querySource !== 'compact' &&
      querySource !== 'session_memory' &&
      !(
        reactiveCompact?.isReactiveCompactEnabled() && isAutoCompactEnabled()
      ) &&
      !collapseOwnsIt
    ) {
      const { isAtBlockingLimit } = calculateTokenWarningState(
        tokenCountWithEstimation(messagesForQuery) - snipTokensFreed,
        toolUseContext.options.mainLoopModel,
      )
      if (isAtBlockingLimit) {
        yield createAssistantAPIErrorMessage({
          content: PROMPT_TOO_LONG_ERROR_MESSAGE,
          error: 'invalid_request',
        })
        return { reason: 'blocking_limit' }
      }
    }

    // Predictive autocompact: estimate if this turn's growth will push
    // us past the context window. Uses effectiveContextWindow directly
    // (without the autocompact buffer) to avoid double-reserving with
    // getAutoCompactThreshold which already subtracts buffer.
    // 预测式 autocompact：估计本轮的增长是否会让我们超出上下文窗口。
    // 直接使用 effectiveContextWindow（不含 autocompact 缓冲），以避免与
    // getAutoCompactThreshold 重复预留（后者已减去缓冲）。
    if (!compactionResult && isAutoCompactEnabled()) {
      const model = toolUseContext.options.mainLoopModel
      const currentTokens =
        tokenCountWithEstimation(messagesForQuery) - snipTokensFreed
      const estimatedGrowth = estimateMaxTurnGrowth(model)
      const predictiveThreshold =
        getEffectiveContextWindowSize(model) - estimatedGrowth
      if (currentTokens > predictiveThreshold) {
        const predictiveResult = await deps.autocompact(
          messagesForQuery,
          toolUseContext,
          {
            systemPrompt,
            userContext,
            systemContext,
            toolUseContext,
            forkContextMessages: messagesForQuery,
          },
          querySource,
          tracking,
          snipTokensFreed,
        )
        if (predictiveResult.compactionResult) {
          messagesForQuery = buildPostCompactMessages(
            predictiveResult.compactionResult,
          )
          snipTokensFreed = 0
          tracking = tracking
            ? {
                ...tracking,
                compacted: true,
                consecutiveFailures: predictiveResult.consecutiveFailures ?? 0,
              }
            : tracking
        }
      }
    }

    const streamResult = yield* streamModelWithFallback({
      messagesForQuery,
      toolUseContext,
      fullSystemPrompt,
      currentModel,
      querySource,
      queryTracking,
      queryChainIdForAnalytics,
      deps,
      config,
      appState,
      canUseTool,
      fallbackModel,
      maxOutputTokensOverride,
      skipCacheWrite,
      dumpPromptsFetch,
      streamingToolExecutor,
      assistantMessages,
      toolResults,
      toolUseBlocks,
      mediaRecoveryEnabled,
      taskBudget: params.taskBudget,
      taskBudgetRemaining,
      userContext,
    })
    if (streamResult.kind === 'terminal') {
      return streamResult.terminal
    }
    messagesForQuery = streamResult.messagesForQuery
    streamingToolExecutor = streamResult.streamingToolExecutor
    currentModel = streamResult.currentModel
    let needsFollowUp = streamResult.needsFollowUp

    // 检测缓存命中率并在需要时 yield 警告消息
    // 必须在 executePostSamplingHooks 之前执行，确保警告消息在工具结果之前显示
    if (
      assistantMessages.length > 0 &&
      !toolUseContext.options.isNonInteractiveSession
    ) {
      const lastAssistant = assistantMessages.at(-1)
      const usage = lastAssistant?.message?.usage as
        | {
            input_tokens: number
            cache_creation_input_tokens: number
            cache_read_input_tokens: number
          }
        | undefined
      if (usage && isCacheWarningEnabled()) {
        const warningInfo = shouldShowCacheWarning(
          usage,
          querySource,
          getCacheThreshold(),
        )
        if (warningInfo) {
          yield createCacheWarningMessage(warningInfo)
        }
      }
    }

    // Execute post-sampling hooks after model response is complete
    // 模型响应完成后执行 post-sampling hooks
    if (assistantMessages.length > 0) {
      void executePostSamplingHooks(
        messagesForQuery.concat(assistantMessages),
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        querySource,
      )
    }

    // We need to handle a streaming abort before anything else.
    // When using streamingToolExecutor, we must consume getRemainingResults() so the
    // executor can generate synthetic tool_result blocks for queued/in-progress tools.
    // Without this, tool_use blocks would lack matching tool_result blocks.
    // 我们需要在处理其他事情之前先处理流式中止。
    // 使用 streamingToolExecutor 时，必须消费 getRemainingResults()，使 executor
    // 能为排队/进行中的工具生成合成的 tool_result 块。否则 tool_use 块将缺少匹配的 tool_result 块。
    if (toolUseContext.abortController.signal.aborted) {
      if (streamingToolExecutor) {
        // Consume remaining results - executor generates synthetic tool_results for
        // aborted tools since it checks the abort signal in executeTool()
        // 消费剩余结果 —— executor 为已中止的工具生成合成的 tool_results，
        // 因为它在 executeTool() 中检查了中止信号
        for await (const update of streamingToolExecutor.getRemainingResults()) {
          if (update.message) {
            yield update.message
          }
        }
      } else {
        yield* yieldMissingToolResultBlocks(
          assistantMessages,
          'Interrupted by user',
        )
      }
      await cleanupComputerUseOnAbort(toolUseContext)

      // 对 submit-interrupts 跳过中断消息 —— 其后排队的用户消息已提供足够上下文。
      if (toolUseContext.abortController.signal.reason !== 'interrupt') {
        yield createUserInterruptionMessage({
          toolUse: false,
        })
      }
      return { reason: 'aborted_streaming' }
    }

    // Yield tool use summary from previous turn — haiku (~1s) resolved during model streaming (5-30s)
    // yield 上一轮的工具使用摘要 —— haiku（约 1 秒）在模型流式期间（5-30 秒）完成
    if (pendingToolUseSummary) {
      const summary = await pendingToolUseSummary
      if (summary) {
        yield summary
      }
    }

    if (!needsFollowUp) {
      const completionResult = yield* handleCompletionAndRecovery({
        messagesForQuery,
        assistantMessages,
        toolUseContext,
        tracking,
        taskBudgetRemaining,
        maxOutputTokensRecoveryCount,
        hasAttemptedReactiveCompact,
        maxOutputTokensOverride,
        stopHookActive,
        turnCount,
        previousTransitionReason: state.transition?.reason,
        systemPrompt,
        userContext,
        systemContext,
        querySource,
        queryChainIdForAnalytics,
        queryTracking,
        budgetTracker,
        taskBudget: params.taskBudget,
        mediaRecoveryEnabled,
      })
      if (completionResult.kind === 'terminal') {
        return completionResult.terminal
      }
      state = completionResult.nextState
      taskBudgetRemaining = completionResult.taskBudgetRemaining
      continue
    }

    const toolsResult = yield* executeTools({
      toolUseBlocks,
      assistantMessages,
      canUseTool,
      toolUseContext,
      streamingToolExecutor,
      queryChainIdForAnalytics,
      queryTracking,
      config,
      toolResults,
    })
    let updatedToolUseContext = toolsResult.updatedToolUseContext
    const nextPendingToolUseSummary = toolsResult.nextPendingToolUseSummary
    const shouldPreventContinuation = toolsResult.shouldPreventContinuation

    // We were aborted during tool calls
    // 我们在工具调用期间被中止
    if (toolUseContext.abortController.signal.aborted) {
      await cleanupComputerUseOnAbort(toolUseContext)
      // 对 submit-interrupts 跳过中断消息 —— 其后排队的用户消息已提供足够上下文。
      if (toolUseContext.abortController.signal.reason !== 'interrupt') {
        yield createUserInterruptionMessage({
          toolUse: true,
        })
      }
      // Check maxTurns before returning when aborted
      // 中止时在返回前检查 maxTurns
      const nextTurnCountOnAbort = turnCount + 1
      if (maxTurns && nextTurnCountOnAbort > maxTurns) {
        yield createAttachmentMessage({
          type: 'max_turns_reached',
          maxTurns,
          turnCount: nextTurnCountOnAbort,
        })
      }
      return { reason: 'aborted_tools' }
    }

    // If a hook indicated to prevent continuation, stop here
    // 如果某个 hook 指示阻止继续，则在此停止
    if (shouldPreventContinuation) {
      return { reason: 'hook_stopped' }
    }

    if (tracking?.compacted) {
      tracking.turnCounter++
      logEvent('tengu_post_autocompact_turn', {
        turnId:
          tracking.turnId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
        turnCounter: tracking.turnCounter,

        queryChainId: queryChainIdForAnalytics,
        queryDepth: queryTracking.depth,
      })
    }

    // Be careful to do this after tool calls are done, because the API
    // will error if we interleave tool_result messages with regular user messages.
    // 注意要在工具调用完成后再做这件事，因为如果把 tool_result 消息与普通用户消息
    // 交错，API 会报错。

    // Instrumentation: Track message count before attachments
    // 埋点：在添加 attachments 之前记录消息数量
    logEvent('tengu_query_before_attachments', {
      messagesForQueryCount: messagesForQuery.length,
      assistantMessagesCount: assistantMessages.length,
      toolResultsCount: toolResults.length,
      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })

    const attachmentsResult = yield* processAttachmentsAndCommands({
      toolUseBlocks,
      querySource,
      toolUseContext,
      updatedToolUseContext,
      messagesForQuery,
      assistantMessages,
      toolResults,
      consumedAutonomyCommands,
      consumedCommandUuids,
      pendingMemoryPrefetch,
      pendingSkillPrefetch,
      pendingToolPrefetch,
      queryChainIdForAnalytics,
      queryTracking,
      turnCount,
    })
    updatedToolUseContext = attachmentsResult.updatedToolUseContext

    const toolUseContextWithQueryTracking = {
      ...updatedToolUseContext,
      queryTracking,
    }

    // Each time we have tool results and are about to recurse, that's a turn
    // 每当我们有了工具结果并即将递归时，就算作一个轮次
    const nextTurnCount = turnCount + 1

    // Periodic task summary for `claude ps` — fires mid-turn so a
    // long-running agent still refreshes what it's working on. Gated
    // only on !agentId so every top-level conversation (REPL, SDK, HFI,
    // remote) generates summaries; subagents/forks don't.
    // 为 `claude ps` 生成周期性任务摘要 —— 在轮次中途触发，使长时间运行的 agent
    // 仍能刷新它正在做的工作。仅以 !agentId 作为门控，因此每个顶层会话
    // （REPL、SDK、HFI、remote）都会生成摘要；子 agent/fork 不会。
    if (feature('BG_SESSIONS')) {
      if (
        !toolUseContext.agentId &&
        taskSummaryModule!.shouldGenerateTaskSummary()
      ) {
        taskSummaryModule!.maybeGenerateTaskSummary({
          systemPrompt,
          userContext,
          systemContext,
          toolUseContext,
          forkContextMessages: messagesForQuery.concat(
            assistantMessages,
            toolResults,
          ),
        })
      }
    }

    // Check if we've reached the max turns limit
    // 检查是否已达 max turns 上限
    if (maxTurns && nextTurnCount > maxTurns) {
      yield createAttachmentMessage({
        type: 'max_turns_reached',
        maxTurns,
        turnCount: nextTurnCount,
      })
      return { reason: 'max_turns', turnCount: nextTurnCount }
    }

    queryCheckpoint('query_recursive_call')
    state = nextLoopState({
      messages: messagesForQuery.concat(assistantMessages, toolResults),
      toolUseContext: toolUseContextWithQueryTracking,
      autoCompactTracking: tracking,
      turnCount: nextTurnCount,
      pendingToolUseSummary: nextPendingToolUseSummary,
      stopHookActive,
      transition: { reason: 'next_turn' },
    })
  } // while (true) —— 主循环结束
}
