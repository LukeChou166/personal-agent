# src/QueryEngine.ts —— 结构说明与坏味道清单

> 配套文档：`src/query.md`（主循环侧的坏味道见该文件附录）。
> 本文件记录 2026-11-22 的坏味道识别结果，服务于 `specs/003-refactor-query-engine`。

## 1. 这个文件在做什么

`QueryEngine` = 「一个会话」；`submitMessage()` = 「会话里的一轮」。它把 REPL/SDK/print 三方的差异抹平成一个 stream：

```text
submitMessage(prompt)
  ├─ 组装 systemPrompt / userContext / systemContext        (QueryEngine.ts:294-335)
  ├─ 构造 ProcessUserInputContext（两遍）                    (:345-405, :503-538)
  ├─ processUserInput → messagesFromUserInput               (:426-438)
  ├─ 落盘 transcript + 刷盘                                  (:460-473)
  ├─ 加载 skills / plugins → yield system:init              (:545-565)
  ├─ 非查询命令（/xxx）→ 直接 yield 输出 + result 并 return   (:567-651)
  ├─ for await (query(...))                                  (:688-699)
  │    ├─ 持久化 assistant/user/compact_boundary             (:700-747)
  │    ├─ switch(message.type) 映射成 SDK 消息                (:772-1020)
  │    ├─ 预算 / 结构化输出重试 判定                          (:1022-1101)
  │    └─ yield result(success|error_*)                      (:1138-1214)
  └─ 结束
```

## 2. 坏味道清单

### A. 结构

1. **`submitMessage` 1000 行一个生成器**：`QueryEngine.ts:217` 至 `QueryEngine.ts:1215`。里面同时做「配置解构、system prompt 组装、hook 注册、transcript 持久化、skills 加载、SDK 事件映射、用量累计、预算判定、6 种 result 组装」。
2. **同一轮里 3 种终止方式混用**：`return`（:650、:917、:1054、:1100、:1173）、`break`（:989）、自然结束（:1214）。「result 必须且只能发一次」这个不变量没有任何编译期或运行期保护。
3. **巨型 `switch` 内联状态机**：`QueryEngine.ts:772-1020`。每个 case 都要手动完成三件事——`this.mutableMessages.push` / `messages.push + recordTranscript` / `yield* normalizeMessage`，顺序错一位就产生 resume 断链（注释 :795-799 就在解释这个坑）。
4. **两个消息数组并行维护**：`messages`（局部，发给 SDK/存储）与 `this.mutableMessages`（跨轮），差别只写在注释里（:347-353）。`splice(0, idx)` 原地裁剪出现在 :964-971，直接破坏外部持有的引用。

### B. 重复

5. **`ProcessUserInputContext` 字面量写两遍**：`QueryEngine.ts:345-405` 与 `:503-538`。第二份是「重建以拾取 slash command 的改动」，但 20 个字段里只有 `messages`/`setMessages`/`mainLoopModel` 不同，其余靠人肉照抄 → 迟早漂移。
6. **result 消息构造重复 6 次**：`:630-649`、`:895-917`、`:1032-1053`、`:1077-1099`、`:1139-1172`、`:1194-1214`。每个都是 12~16 字段的对象，其中 `modelUsage` / `permission_denials` / `fast_mode_state` / `uuid: randomUUID()` / `getTotalCost()` / `getTotalAPIDuration()` 六项逐字重复。新增一个 result 字段要改 6 处。
7. **「条件刷盘」样板重复 6 次**：`:466-471`、`:620-628`、`:887-894`、`:1024-1031`、`:1069-1076`、`:1129-1136`，内容都是 `isEnvTruthy(CLAUDE_CODE_EAGER_FLUSH) || isEnvTruthy(CLAUDE_CODE_IS_COWORK)` → `flushSessionStorage()`。
8. **`as unknown as SDKUserMessageReplay` 手工映射 3 遍**：`:579-591`、`:754-762`、`:921-932`。说明内部 Message 与 SDK 消息之间缺一层转换函数，三处字段略有出入（一处带 `isSynthetic`，另两处没有）。
9. **`messageSelector()` 懒加载调 2 次**：`:476`、`:654`，后者又包一层 `_sel`/`_filter` 才用。

### C. 死代码 / 可疑

10. **`num_turns` 两套口径并存**：`:636` 用 `messages.length - 1`，其余 5 处用 `turnCount`（`:1038`、`:1083`、`:1145`、`:1200`）。同一字段两条计算路径，数值可能不一致。
11. **`localBoundaryIdx > 0` 的裁剪**：`:964-971`，若 boundary 正好是第 0 条则不裁剪，属于隐式假设而非显式规则。
12. **`structuredOutputFromTool` 是 `let` + 隐式初始化**：`:675` 声明为 `unknown` 未赋值，只有 attachment 分支（`:882-884`）可能赋值，最终无条件写进 result（`:1208`）。

### D. 注释与命名

13. **注释指向行号，已失效**：`:350-351` `push at :389, snapshot at :392`（实际已是 :441 与 :444）。
14. **注释引用外部 issue/文件，无法核对**：`:1105` `#23537`、`:835` `claude.ts message_delta handler`。
15. **短名遮蔽**：`_selector`(:476)、`_sel`(:654)、`_filter`(:655)、`msg`、`m`、`_` 随处可见。
16. **同名函数并存**：类方法 `getSessionId()`（`:1240-1242`）内部再调用模块级 `getSessionId()`，同名不同作用域，读起来像递归。
17. **顶层三元 `require` 与文件内「懒加载」策略不一致**：`messageSelector()` 写成函数（`:89-97`），而 `getCoordinatorUserContext`（`:120-125`）、`snipModule`/`snipProjection`（`:130-135`）是模块顶层三元。

## 3. 跨文件坏味道

18. **「终止原因」两套词表无映射单点**：`query.ts` 产出 `Terminal.reason`（`completed` / `aborted_streaming` / `aborted_tools` / `model_error` / `max_turns` / `prompt_too_long` / `blocking_limit` / `image_error` / `stop_hook_prevented` / `hook_stopped`），`QueryEngine.ts` 产出 SDK `result.subtype`（`success` / `error_max_turns` / `error_max_budget_usd` / `error_max_structured_output_retries` / `error_during_execution`）。中间没有显式映射表，靠 `isResultSuccessful()` + 散落判定拼接。
19. **埋点两套体系并存**：`query.ts` 同时用 `learningLog`（18 次）、`logEvent('tengu_*')`（8 次）、`queryCheckpoint`（15 次）、`headlessProfilerCheckpoint`。同一个事件在不同层用不同通道，无法统一开关。
