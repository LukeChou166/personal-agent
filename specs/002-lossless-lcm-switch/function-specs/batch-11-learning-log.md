# 批次 11 函数说明：无损链路 learning log 打点

**对应代码**：`src/services/lossless/*`、`src/services/compact/{autoCompact,compact}.ts`、`src/commands/lossless/lossless.ts`

## 为什么是这套打点

`learningLog(stage, fields)` 是本仓库既有的链路日志：默认开启、写 `<config>/debug/learning-<ts>.log`、`learning-latest.log` 软链、`NODE_ENV=test` 静默。它只接受标量/小对象，字符串超 200 字符自动截断，因此适合记录「计数、耗时、来源、状态」，不适合记录消息正文。

设计原则：

1. **只记元数据**：消息条数、token 估算、节点层级、耗时、命中数；绝不写消息正文或摘要正文。
2. **每条链路可还原**：stage 统一 `lossless.*`，按时间顺序即可还原「配置 → 捕获 → 摘要 → 装配 → 压缩接管 → 检索」。
3. **不改变控制流**：所有 `learningLog` 调用都在 `if` 之外、无返回值依赖；测试环境自动静默，因此不影响既有单测。

查看方式：

```bash
tail -f ~/.claude/debug/learning-latest.log
# 只看无损链路
grep lossless ~/.claude/debug/learning-latest.log
```

## 打点清单

| 位置 | stage | 字段 | 为什么放在这里 |
|---|---|---|---|
| `settings.getLosslessConfig` | `lossless.config_resolved` | `enabled/source/clamped/freshTail/threshold` | 配置是后续所有行为的开关；只在缓存构建时写一次，避免每轮刷屏 |
| `settings.setSessionOverride` | `lossless.session_override` | `enabled` | 会话内切换可能不落盘，必须留痕，否则「为什么这轮没生效」无法排查 |
| `capture.createCapture` | `lossless.capture_skipped` | `reason/sessionId` | 排除策略命中时会「静默不记录」，打点后才能区分「没消息」与「被排除」 |
| `capture.registerLosslessCapture` | `lossless.capture` | `sessionId/added` | 每轮新增条数是写入链路的核心指标；为 0 时不写，避免噪音 |
| `engine.run` 入口 | `lossless.engine_start` | `coveredThrough/candidates/nodes/freshTail` | 判断「为什么这轮没摘要」：候选不足、都已覆盖、还是全在新鲜尾巴里 |
| `engine.run` 叶子失败 | `lossless.summary_failed` | `phase/firstSeq/lastSeq/failures` | 失败只影响一个块；记录覆盖范围才能复现是哪一段出的问题 |
| `engine.run` 出口 | `lossless.engine_done` | `leaves/condensed/pendingMessages/failures/tripped` | 一次压缩的最终账本，和 `engine_start` 配对看增量 |
| `summarizer` 调用 | `lossless.summary` | `ok/sourceChars/summaryChars/targetTokens/ms/error?` | 唯一的外部花费点；耗时与压缩比是成本评估依据 |
| `runtime.runLosslessCompaction` 入口 | `lossless.compaction_start` | `trigger/messages/model` | 区分自动压缩与手动 `/compact` 的入口 |
| `runtime` 护栏拒绝 | `lossless.guard_blocked` | `reason=window｜backoff` | 护栏触发时对话仍在继续，必须能解释「为什么没有新摘要」；一次运行只记一次 |
| `runtime` 出口 | `lossless.compaction_done` | `trigger/nodes/summaryMessages/keptMessages/ms` | 装配结果与耗时，用于验证「摘要 + 尾巴」是否成立 |
| `assembler.buildLosslessCompaction` | `lossless.assembled` | `trigger/roots/summaryChars/keptMessages` | 装配是纯函数，单独打点便于和 engine 结果对账 |
| `retrieval.grepHistory` | `lossless.grep` | `hits/scanned/limit/role/scoped` | 检索是模型主动行为；`scanned` 能判断「没命中」还是「没扫描」 |
| `retrieval.describeNode` | `lossless.describe` | `nodeId/depth/children/expandableTokens` | 模型决定是否展开的依据，记录后能复盘它的检索策略 |
| `retrieval.expandNode` | `lossless.expand` | `nodeId/messages/tokens/truncated` | 展开会占用上下文，打点用于评估「是否展开过头」 |
| `autoCompactIfNeeded` | `lossless.compact_takeover` / `lossless.compact_fallback` | `trigger/messages/ms` / `error` | 接管与降级是两条完全不同的路径，必须区分 |
| `compactConversation` | `lossless.compact_takeover` | `trigger/messages` | 手动 `/compact` 走同一套装配，入口单独留痕 |
| `/lossless` 命令 | `lossless.command` | `subcommand/save` | 用户操作入口，便于把日志和人为操作对齐 |

## 输出示例

```text
[learning] +0ms lossless.command subcommand=status save=false
[learning] +51ms lossless.config_resolved enabled=true source=env clamped=false freshTail=64 threshold=0.75
[learning] +53ms lossless.session_override enabled=true
[learning] +120ms lossless.capture sessionId=5f3a9c added=2
[learning] +260ms lossless.engine_start coveredThrough=0 candidates=8 nodes=0 freshTail=2
[learning] +410ms lossless.summary ok=true sourceChars=4821 summaryChars=612 targetTokens=2400 ms=148
[learning] +520ms lossless.engine_done leaves=2 condensed=1 pendingMessages=0 failures=0 tripped=false
[learning] +560ms lossless.assembled trigger=auto roots=1 summaryChars=612 keptMessages=2
[learning] +575ms lossless.compaction_done trigger=auto nodes=3 summaryMessages=1 keptMessages=2 ms=315
[learning] +900ms lossless.grep hits=1 scanned=10 limit=20 role=any scoped=false
```

## 隐私与容量

- 不上报任何消息/摘要正文；只记录长度与计数。
- 单行字段上限 200 字符（库内建截断）。
- 写文件失败被库吞掉，不影响主流程。
- `NODE_ENV=test` 全静默；`CLAUDE_CODE_LEARNING_LOG=off` 可整体关闭。
