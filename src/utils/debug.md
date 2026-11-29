# logForDebugging 默认级别与日志位置

## 问题
`logForDebugging` 默认开启的是 debug 还是 error？日志存在哪里？

## 结论

### 1. 默认级别是 `debug`（不是 error）

- 函数签名默认参数：`{ level }: { level: DebugLogLevel } = { level: 'debug' }` —— `src/utils/debug.ts:214-219`
- 级别等级表：`verbose(0) < debug(1) < info(2) < warn(3) < error(4)` —— `src/utils/debug.ts:18-26`
- 最小输出级别 `getMinDebugLogLevel()` 默认返回 `'debug'` —— `src/utils/debug.ts:34-40`

因此默认行为是：**debug 及以上（debug/info/warn/error）全部通过级别过滤，只有 verbose 被丢弃**。
不是"只输出 error"，也不是"只输出 debug"这一档。

可通过 `CLAUDE_CODE_DEBUG_LOG_LEVEL` 调整最小级别：
- `CLAUDE_CODE_DEBUG_LOG_LEVEL=verbose` → 连 verbose 也输出
- `CLAUDE_CODE_DEBUG_LOG_LEVEL=error` → 只保留 error
- 非法值回落到 `debug`

### 2. 级别过滤 ≠ 是否写盘（关键区别）

级别通过后还要过 `shouldLogDebugMessage()`（`src/utils/debug.ts:102-123`）：

1. `NODE_ENV === 'test'` 且未加 `--debug-to-stderr` → 丢弃（`:103-105`）
2. `USER_TYPE !== 'ant'`（普通用户）且未处于 debug 模式 → **完全丢弃**（`:109-111`）
3. 非 Node 运行时（无 `process.versions.node`）→ 丢弃（`:113-119`）
4. 还要通过 `--debug=<pattern>` 过滤器（`:121-122`）

即：**普通用户默认一条都不写**（debug、error 都不写），必须先进入 debug 模式。
`error` 级别只是"优先级高、不会被 minLevel 拦"，并不会绕过 debug 开关。
（特例：`logAntError()` 仅 ant 内部用户，`src/utils/debug.ts:271-281`）

### 3. 开启 debug 写盘的方式

`isDebugMode()` 判定条件 —— `src/utils/debug.ts:44-57`：

- 环境变量 `DEBUG` / `DEBUG_SDK` 为真值
- 命令行 `--debug` / `-d` / `--debug=<pattern>`
- `--debug-file=<path>`（隐含开启 debug 模式）
- `--debug-to-stderr`（改写到 stderr，不落盘）
- 会话内 `/debug` 调用 `enableDebugLogging()` 动态开启（`src/utils/debug.ts:64-69`）

### 4. 日志存放位置

`getDebugLogPath()` —— `src/utils/debug.ts:241-249`，优先级从高到低：

1. `--debug-file=<path>` 指定的路径（`resolve` 后绝对路径，`:89-100`）
2. 环境变量 `CLAUDE_CODE_DEBUG_LOGS_DIR` 指定目录
3. 默认：`<getClaudeConfigHomeDir()>/debug/<sessionId>.txt`

其中 `getClaudeConfigHomeDir()` = `process.env.CLAUDE_CONFIG_DIR ?? ~/.claude`（`src/utils/envUtils.ts:7-14`），
`sessionId` 来自 `src/bootstrap/state.ts` 的 `getSessionId()`。

**所以默认路径是：`~/.claude/debug/<session-id>.txt`**

另外会维护一个软链接 `~/.claude/debug/latest` 指向当前会话日志文件 —— `src/utils/debug.ts:255-266`。

### 5. 输出格式与写盘策略

- 每行格式：`<ISO 时间戳> [LEVEL] 消息` —— `src/utils/debug.ts:231-232`
- 含换行的消息会被 `jsonStringify` 压成单行，避免破坏 jsonl —— `:227-230`
- `--debug-to-stderr` 时写 stderr 且不落盘 —— `:233-236`
- debug 模式：同步 `appendFileSync`（immediateMode，防止 `process.exit()` 丢日志）—— `:162-189`
- ant 用户未开 `--debug`：走 buffered writer，约 1 秒 / 100 条批量刷盘 —— `:190-200`

### 6. 顺带确认日志路径的其他入口

- 启动 Logo 在 debug 模式会打印 `Logging to: <path>` —— `src/components/LogoV2/LogoV2.tsx:154-158`
- `/debug` skill 会 `enableDebugLogging()` 并 tail 最后 20 行给模型 —— `src/skills/bundled/debug.ts:26-49`

## 一句话总结

默认级别是 **debug**（debug/info/warn/error 都过级别过滤，verbose 被过滤）；但普通用户默认**不写任何日志**，需 `--debug` 或 `/debug` 开启；开启后默认落在 **`~/.claude/debug/<sessionId>.txt`**（软链 `~/.claude/debug/latest`），可用 `--debug-file` 或 `CLAUDE_CODE_DEBUG_LOGS_DIR` 覆盖。
