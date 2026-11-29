---
name: merge-01-02-agent-architecture
overview: 将 claude-code-book 的第1章（架构总览）与第2章（启动与初始化）合并为一篇只聚焦 agent 相关机制的新第1章（01-agent-architecture.md），删除无关技术内容（MDM/Keychain/GrowthBook/遥测等），并将后续章节 03~16 全部重排编号为 02~14，同步修正 README 目录与章内交叉引用。
todos:
  - id: create-merged-chapter
    content: 新建 claude-code-book/01-agent-architecture.md，按 1.1~1.7 布局合并两章，仅保留 agent 相关内容并统一小节编号
    status: completed
  - id: delete-old-chapters
    content: 删除 01-architecture-overview.md 与 02-startup-and-init.md 两个旧文件
    status: completed
  - id: rename-renumber-chapters
    content: 重命名后续章节文件（03→02 … 16→14，含 05-tool-system-code→04-tool-system-code），并更新各章标题与小节编号 N.M
    status: completed
  - id: update-cross-refs
    content: 更新各章「前置知识」交叉引用（03/04/05/09/10/13 行3）及 README.md 章节目录表指向新文件与新章号
    status: completed
  - id: fix-code-companion
    content: 重命名 01-architecture-overview-code.md → 01-agent-architecture-code.md，更新头部引用，精简 Q2 中 MDM/Keychain/打点等非 agent 内容
    status: completed
  - id: verify-consistency
    content: 全目录检索校验：无旧文件名、旧章号残留，章号 1~14 连续，目录链接可解析
    status: completed
---

## 需求概述

将 `claude-code-book/01-architecture-overview.md`（第1章 整体架构总览）与 `02-startup-and-init.md`（第2章 启动流程与初始化）合并为一章，内容只保留与 Agent 相关的机制，删除无关技术（MDM 策略读取、Keychain 预取、GrowthBook A/B、遥测、启动性能打点、身份验证细节等）。已确认：新建 `01-agent-architecture.md` 并删除原两篇；后续章节全部重排为连续编号（原书缺第12章，重排后为第1~14章）；同步更新 README 目录与章内交叉引用。

## 合并后章节布局（第1章 整体架构与启动）

- **1.1 解决什么问题**：编程智能体的目标（源自原 1.1，保留）
- **1.2 业界的做法**：补全派 / 对话助手派 / 早期 Agent / 竞争者对比（源自原 1.2，保留）
- **1.3 整体架构：四层结构**：用户界面 / 会话管理 / 工具与智能体 / 基础设施（源自原 1.3，保留）
- **1.4 信息流：一次输入如何变成代码修改**：高层链路 + 八对象时序图（源自原 1.4，保留）
- **1.5 Agent 的流式事件管道与工具输入校验容错**：上篇 AsyncGenerator——流式事件驱动、背压控制、统一 REPL/SDK 消费；下篇 Zod Schema——Agent 工具输入的运行时校验与容错（类型推断、`.describe()` 即提示词、semanticNumber 等宽容解析）。（源自原 1.5，标题按用户要求改为专业术语表述）
- **1.6 启动流程：Agent 系统如何就绪**（重写，融合原 2.3~2.7）：只保留 CLAUDE.md 记忆文件加载、getTools 工具装配（含 feature flag 控制工具加载与去重）、MCP 服务器连接与 MCP 工具接入、子 Agent 相关注册；删除 MDM/Keychain/打点/身份验证/预取等无关内容
- **1.7 优势与不足**：合并原 1.6/1.7 与原 2.8 中 agent 相关部分（如 MCP 连接阻塞影响工具可用性），删除冷启动/Keychain 等性能项

## 重排映射

01+02 → 第1章（新文件）；03→02、04→03、05→04（含 05-tool-system-code→04）、06→05、07→06、08→07、09→08、10→09、11→10、13→11、14→12、15→13、16→14；各章标题、小节编号（N.M）、「前置知识」交叉引用、README 目录表同步更新。