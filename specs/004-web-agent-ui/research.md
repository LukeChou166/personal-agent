# Research: Web Agent UI（网页端启动与交互）

本文件记录 Phase 0 的技术决策、理由与备选方案。所有「NEEDS CLARIFICATION」均在此收敛为具体决策。

## R1. Web 服务形态：新建极简包 vs 复用 remote-control-server

- **Decision**: 新建独立 workspace 包 `packages/web-agent-ui/`，用 Bun 原生 `Bun.serve`（HTTP + WebSocket）实现，不复用 `remote-control-server`。
- **Rationale**:
  - 规格明确要求「极其简单的页面」「对标 openclaw」的本地优先形态；`remote-control-server` 是为「自托管 Remote Control Server + 多客户端/ACP 接入」设计的重方案（React 19 + Vite + Radix UI，92 个前端文件），复用会显著超出「极简」边界。
  - Bun 原生服务零额外依赖、启动即用，契合「本地单用户」定位与宪法原则 II（小步交付）、V（本地优先）。
- **Alternatives considered**:
  - 复用 `remote-control-server` Web UI：功能过剩、构建链重，否决。
  - 直接嵌进 `src/`：静态资源与后端混杂，包边界不清晰，否决。

## R2. 前端技术选型：原生 JS 单页 vs React/Vite

- **Decision**: 单个 `index.html` + 原生 `app.js` + `style.css`，无构建步骤。
- **Rationale**: 「极简」是硬约束；原生 JS 即可覆盖「消息区 + 输入框 + 模型下拉 + agent 提示」四个 UI 元素，无需框架与打包。
- **Alternatives considered**: React + Vite（引入构建链，超出极简要求）；模板字符串拼接（可维护性差，但仍属原生 JS 范畴）。

## R3. 会话流式传输：WebSocket vs SSE

- **Decision**: 用 WebSocket 承载双向消息（上行用户输入、下行流式 token、agent 选择事件、模型切换事件）。
- **Rationale**: 会话是长连接、双向（用户发消息 + 服务端主动推送流式 token / 事件），WebSocket 天然匹配；Bun 原生支持 `Bun.serve` 的 `websocket` 处理器，无需额外依赖。
- **Alternatives considered**: SSE（仅单向，需另配 POST 上行，双向语义割裂）；HTTP 轮询（延迟高、浪费）。

## R4. 会话循环复用：直接调 query vs 重写

- **Decision**: 复用 `src/query.ts` 的 `query()` 与 `QueryEngine` 作为会话引擎，web 层只做「HTTP/WS 适配 + 事件转发」。
- **Rationale**: 会话循环、工具调用、权限、流式事件是项目核心资产，重写风险极高且违背宪法原则 II；`query()` 本身已输出流式事件，web 层仅需把事件序列化到 WebSocket。
- **Alternatives considered**: 重写一套简化会话（丢失工具/权限/流式能力，否决）。

## R5. 模型配置复用方式

- **Decision**: 复用 `src/utils/model/*`：`getAPIProvider()`（提供方判定）、`parseUserSpecifiedModel()`（模型解析）、`MODEL_ALIASES`（可选模型别名）。web 层提供「列出可选项 + 写入 `settings.json` 的 `modelType`/模型字段」两个操作，切换后通过清缓存让下一轮 query 生效。
- **Rationale**: 模型解析/别名/跨 provider 前缀（Bedrock region 等）逻辑复杂，复用是唯一稳妥选择。
- **Alternatives considered**: 自行维护模型列表（易与既有 `/model` 命令产生分歧，否决）。

## R6. 自定义 agent 自动选择机制

- **Decision**: 两段式轻量方案——
  1. **候选收集**：复用 `getAgentDefinitionsWithOverrides(cwd)` 得到 `activeAgents`（含内置/插件/用户/项目 agent），读取每个 agent 的 `whenToUse`（触发描述）作为匹配素材；
  2. **匹配**：优先用轻量关键词/描述相似度匹配（对 `whenToUse` 与用户任务文本做 token 重合 + 关键词命中打分），命中唯一最高分则自动选中并调用 `switchToAgent(agentType)`；无命中或分数过低则回退默认对话。
- **Rationale**: 关键词匹配确定性高、可单测、零额外 token，契合「极简 + 本地优先」；`whenToUse` 是现成的、由 agent 作者撰写的触发语义，天然适合做匹配。后续如需更高准确率（SC-003 的 80%），可在匹配层之上叠加一次主模型判定作为可开关的增强，但 v1 以确定性匹配为主。
- **Alternatives considered**: 每次发消息都让 LLM 选择（额外 token、非确定性、难单测，作为后续增强而非 v1 默认）；纯人工指定（不满足「自动选择」需求）。

## R7. 启动与入口

- **Decision**: 在 `src/entrypoints/cli.tsx` 的快速路径中新增 `web-ui`（或 `web`）子命令，或提供独立 `bun run web-ui` 脚本；服务默认绑定 `127.0.0.1`，端口可配。
- **Rationale**: 与既有「`claude` 快速路径 + 独立模式」风格一致（参考 `--computer-use-mcp`、`remote-control` 等）；默认仅本机监听符合宪法原则 V。
- **Alternatives considered**: 常驻后台服务（超出「启动本项目」的即时语义，否决）。

## R8. 数据持久化与隐私

- **Decision**: 会话转录写本地 JSONL（仅当前用户可读，权限 0600）；模型选择复用 `settings.json`；不上传任何内容。无 token 时服务不发起任何远端请求（关闭特性零请求）。
- **Rationale**: 宪法原则 V（本地优先与隐私）。
- **Alternatives considered**: 内存态不持久化（无法满足 spec 的「刷新/关闭后恢复」，否决）。
