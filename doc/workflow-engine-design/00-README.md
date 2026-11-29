# Workflow 引擎 · 从 0 到 1 实现

> 面向读者：**算法出身的同学** 与 **只会 Python 的新手工程师**。
> 目标：读完这套文档，你能**用 TypeScript（或照思路用 Python）把整个引擎复现出来**，并理解背后的软件设计思想，复用到其他项目。

---

## 这套文档解决什么问题

Claude Code 里有一个叫 **Workflow** 的引擎，它解决的是这样一件事：

> 让"多个智能体协同完成一个复杂任务"这件事，从"每次靠大模型临场发挥"，变成**一段普通人能读懂的普通脚本**。

你写一段脚本（比如 `.claude/workflows/deepsearch.js`），引擎就照着脚本，自动帮你调度一堆子智能体——谁先谁后、哪些并行、预算多少、失败怎么办——全程自动，还能中断后接着跑。

这套文档就是**把这个引擎从零复现出来**，讲清楚每一行代码在干什么。

具体来说，它要带你解决下面 **10 个问题**——每个问题都"逼"出了一个设计（完整因果链见 [09-故事篇](./09-故事篇：从零推导整个引擎.md)）：

| # | 要解决的问题 | 解决方案 |
|---|-------------|---------|
| 1 | 脚本里 `agent`/`parallel` 这些词没定义，怎么让脚本跑起来？ | 翻译器：把脚本包成函数，原语当参数注入 |
| 2 | 不想把某个大模型写死在引擎里 | 端口：只依赖接口，实现从外面塞 |
| 3 | 几十个智能体并发会把 API 打爆 | 信号量限流（默认同时最多 3 个） |
| 4 | 跑一次要花很多 token，怕超支 | 记账本：每笔记账、超支即停 |
| 5 | 跑到一半断了，重跑不想重复花钱 | 内容寻址缓存：输入哈希当钥匙，命中回放 |
| 6 | 模型可能返回垃圾（不符合 schema / 抛错） | 边界校验 + 有限重试（1 次） |
| 7 | 后台跑，用户看不到进度 | 事件总线：发事件、谁想听谁订阅 |
| 8 | 脚本若能用时间/随机，就无法"重放" | 沙箱：禁掉 `Date.now` / `Math.random` |
| 9 | 用户要能中途停止、退出不留孤儿 | 中止信号：`AbortSignal` 贯穿全程 |
| 10 | 长任务不能卡住主循环，跑完要通知 | 协程后台跑 + 消息队列通知 |

---

## 阅读路线（按顺序，别跳）

| 文档 | 一句话内容 | 你学到什么 | 对应的问题 | 解决方案 |
|------|-----------|-----------|-----------|---------|
| [01-总览与输入示例](./01-总览与输入示例.md) | deepsearch.js 长什么样 | 输入、输出、整体长啥样 | 引擎的"输入"是什么，从哪入手 | 先定 6 个核心数据类型 |
| [02-脚本引擎](./02-脚本引擎.md) | 如何"执行"一段脚本 | 引擎最核心的技巧：把文字变成程序 | 脚本里 `agent`/`parallel` 没定义、没 import，怎么跑 | 翻译器 `parseScript`：包成函数、原语作参数注入 |
| [03-端口与后端](./03-端口与后端.md) | 引擎如何调用智能体 | 最关键的架构思想：换后端不改引擎 | 不想把模型写死在引擎里，怎么解耦 | 端口 `Ports`：只依赖接口，实现从外面塞 |
| [04-并发与预算](./04-并发与预算.md) | 并行、流水线、限流、记账 | 调度与成本控制 | 大量并发会打爆 API；跑一次很贵会超支 | 信号量 `Semaphore` 限流 + 记账本 `Budget` 防超支 |
| [05-确定性日志](./05-确定性日志.md) | 断点续跑的秘诀 | 引擎的"灵魂"：怎么做到可重放 | 跑到一半断了，重跑不想重复花钱 | 内容寻址缓存：`sha256(输入)` 当钥匙，命中就回放 |
| [06-结构化输出与容错](./06-结构化输出与容错.md) | 校验结果、失败重试 | 让 AI 的输出"靠谱" | 模型可能返回垃圾（不符合 schema、抛错） | 边界校验 + 有限重试（1 次）+ 失败降级 `null` |
| [07-进度事件与设计思想升华](./07-进度事件与设计思想升华.md) | 可观测 + 设计模式提炼 | 把套路抽出来，复用到别的项目 | 后台跑看不到进度；设计思想要能复用 | 事件总线发事件 + 提炼 7 个可复用模式 |
| [08-CLI 联动](./08-CLI联动：后台运行与完成通知.md) | 后台运行与完成通知 | 引擎怎么接进 CLI、怎么后台跑、怎么通知用户 | 长任务不能阻塞主循环；跑完要通知用户 | 协程后台跑（`void` 不 await）+ 消息队列通知 |
| [09-故事篇](./09-故事篇：从零推导整个引擎.md) | 一个需求引出下一个设计 | 理解每个设计"为什么存在"，读完能自己实现 | 功能零散，不懂每个设计被什么"逼"出来 | 因果链串讲 10 个设计的"问题→方案→落地" |

---

## 三分钟速览：整个引擎就三件事

**① 一个"翻译器"（脚本引擎）**
把 `deepsearch.js` 这段文字，变成一个能跑的程序。脚本里写的 `agent(...)`、`parallel(...)` 这些词，由引擎提前"塞"进去。

**② 一群"插座"（端口 Ports）**
引擎本身**不认识任何大模型**。它只认识几个"插座"：`agentRunner`（帮我调模型）、`journalStore`（帮我存日志）、`progressEmitter`（帮我报进度）……你插哪个模型、存哪个硬盘，引擎不关心。

**③ 一本"账本"（确定性日志 Journal）**
每调一次子智能体，就把"这次调用 + 返回结果"记一笔账（用内容算一个指纹当钥匙）。下次重跑，**钥匙对上了就直接用账本里的旧结果**，不重复花钱、不重复等模型。

把这三件事想通，整个引擎你就懂了 80%。

---

## 一个贯穿全程的例子：deepsearch.js

后面所有文档，都用下面这个 `deepsearch.js` 当"输入"，看引擎怎么一步步把它"跑"起来：

```javascript
// .claude/workflows/deepsearch.js  —— 深度研究工作流（真实源码，此处为浓缩版）
export const meta = {
  name: 'deep-research',
  description: 'Deep research harness — fan-out web searches, fetch sources, adversarially verify claims, synthesize a cited report.',
  phases: [
    { title: 'Scope',     detail: 'Decompose question (from args) into 5 search angles' },
    { title: 'Search',    detail: '5 parallel WebSearch agents, one per angle' },
    { title: 'Fetch',     detail: 'URL-dedup, fetch top 15 sources, extract falsifiable claims' },
    { title: 'Verify',    detail: '3-vote adversarial verification per claim (need 2/3 refutes to kill)' },
    { title: 'Synthesize', detail: 'Merge semantic dupes, rank by confidence, cite sources' },
  ],
}

const QUESTION = (typeof args === 'string' && args.trim()) || ''   // 用户的问题（来自 args）
if (!QUESTION) return { error: 'No research question provided.' }

phase('Scope')                                     // 阶段 0：把问题拆成 5 个搜索角度
const scope = await agent('Decompose this question into search angles...', { label: 'scope', schema: SCOPE_SCHEMA })

// 阶段 1+2：pipeline 无屏障 —— 每个角度「搜索 → 去重 → 抓取」独立跑完，互不等待
const searchResults = await pipeline(
  scope.angles,
  angle => agent(SEARCH_PROMPT(angle), { label: 'search:' + angle.label, phase: 'Search', schema: SEARCH_SCHEMA })
    .then(r => r ? { angle: angle.label, results: r.results } : null),
  searchResult => parallel(searchResult.results.map(source => () =>      // stage 内还能再并行抓取
    agent(FETCH_PROMPT(source), { label: 'fetch:' + host, phase: 'Fetch', schema: EXTRACT_SCHEMA }))),
)

const allClaims = searchResults.flat().filter(Boolean).flatMap(s => s.claims)
  .sort(rank).slice(0, 25)                          // 去重 + 排序 + 取前 25 条

phase('Verify')                                     // 阶段 3：每条 claim 3 票对抗式验证（parallel 里套 parallel）
const voted = await parallel(allClaims.map(claim => () =>
  parallel(Array.from({ length: 3 }, (_, v) => () =>
    agent(VERIFY_PROMPT(claim, v), { label: 'v' + v + ':' + claim.claim.slice(0, 40), phase: 'Verify', schema: VERDICT_SCHEMA })))
    .then(verdicts => { /* 统计 refuted 票数：≥2 票否决则 kill */ })
))

phase('Synthesize')                                 // 阶段 4：综合成带引用的报告
const report = await agent('Synthesize a cited report...', { label: 'synthesize', schema: REPORT_SCHEMA })

return { question: QUESTION, ...report, stats: { /* 统计 */ } }
```

> 完整源码见 `.claude/workflows/deepsearch.js`（393 行），本文档 01 篇逐段拆解。

> 完整版见 [01-总览与输入示例](./01-总览与输入示例.md)。

---

## 约定：每个函数都标注"输入 / 输出"

为了让你（和领导）一眼看懂每个函数，本文档统一用这个格式：

```
### 函数：parseScript(source)

【输入】
  source : string   —— 工作流脚本的原始文字

【输出】
  { meta, execute } —— meta 是脚本元信息；execute 是可执行函数

【一句话】把"文字"变成"能跑的程序"。
```

---

## 关于 Python

你不需要先学 TypeScript。每篇文档都会在关键处给一句 **Python 对照**，比如：

> Python 对照：TS 的 `new AsyncFunction(...)` ≈ Python 的 `exec("async def ...")`。

看完思路，你可以完全用 Python（`asyncio` + `exec` + `jsonl`）照着写一遍。

---

*开始阅读 [01-总览与输入示例](./01-总览与输入示例.md)。*
