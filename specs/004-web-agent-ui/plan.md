# Implementation Plan: Web Agent UI（网页端启动与交互）

**Branch**: `004-web-agent-ui` | **Date**: 2026-11-25 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-web-agent-ui/spec.md`

**Note**: This template is filled in by the `/speckit.plan` command; its definition describes the execution workflow.

## Summary

本特性提供一个「极简本地网页」用于启动本项目（Claude Code）会话并与之对话交互，对标 openclaw 的本地优先形态，但刻意保持极简：单一对话页 + 模型配置 + 自定义 agent 自动选择。

技术方案：新建一个轻量本地 web 服务（Bun 原生 HTTP + WebSocket），复用项目既有的会话循环（`query` / `QueryEngine`）、agent 定义与切换（`getAgentDefinitionsWithOverrides` + `switchToAgent`）、模型配置（`src/utils/model/*`）。前端为单个静态 HTML + 原生 JS，无构建步骤。默认仅监听 `127.0.0.1`，单用户，对话历史仅落本地。

## Technical Context

**Language/Version**: TypeScript（Bun 运行时，ESM + TSX，`react-jsx` transform）

**Primary Dependencies**: Bun 原生 `Bun.serve`（HTTP + WebSocket）；复用 `src/query.ts` / `QueryEngine.ts`（会话流式循环）；`src/agentMode/switchAgent.ts` + `@claude-code-best/builtin-tools/tools/AgentTool/loadAgentsDir.js`（agent 定义与切换）；`src/utils/model/*`（模型解析/选择/提供方判定）

**Storage**: 本地文件（会话转录 JSONL）；模型选择复用现有 `settings.json`（`modelType` 等字段），agent 定义复用 `.claude/agents/` markdown 与 settings 配置

**Testing**: `bun:test`（就近 `__tests__/`，遵循仓库既有 mock 规范）

**Target Platform**: 本地环境（macOS / Linux），浏览器访问本地 web 服务

**Project Type**: 本地 web 服务 + 单页前端（web-service + static single-page frontend）

**Performance Goals**: 流式首 token < 2s（本地回环）；消息提交到首字节回显 < 100ms；单页面首屏加载 < 500ms（本地静态资源）

**Constraints**: 默认仅监听 `127.0.0.1`（不暴露公网）；单用户；对话历史仅落本地、不上传远端（宪法原则 V）；生产代码禁止 `as any`

**Scale/Scope**: 单用户、单活跃会话（v1）；自定义 agent 数量级 ≤ 100；模型可选项来自既有 provider 支持（firstParty / OpenAI / Gemini / Grok / Bedrock / Vertex）

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| 原则 | 状态 | 说明 |
|------|------|------|
| I. 规格先行 | ✅ PASS | `spec.md` 已存在并含用户故事、验收标准、成功指标 |
| II. 小步可验证交付 | ✅ PASS | 计划拆为 P1/P2/P3 三个可独立验证的增量，每批 ≤ 500 行 |
| III. 实现后自动 CR | ✅ PASS | 复用 `after_implement` → `git-auto-cr` 钩子 |
| IV. 质量门禁 | ✅ PASS | 每批需 `bun run typecheck` 零错误 + 相关 `bun test` 通过；触及 `feature()` 需 `bun build` 验证 |
| V. 本地优先与隐私 | ✅ PASS | 服务默认仅监听本机；对话历史仅本地；不引入任何远端同步 |
| VI. 注释一律中文 | ✅ PASS | 新增/修改代码注释使用中文 |
| VII. 每批函数说明 | ✅ PASS | 每批随附 `specs/004-web-agent-ui/function-specs/batch-<n>-<主题>.md` |

无违规项，无需填写 Complexity Tracking。

## Project Structure

### Documentation (this feature)

```text
specs/004-web-agent-ui/
├── plan.md              # 本文件（/speckit.plan 输出）
├── research.md          # Phase 0 输出（/speckit.plan）
├── data-model.md        # Phase 1 输出（/speckit.plan）
├── quickstart.md        # Phase 1 输出（/speckit.plan）
├── contracts/           # Phase 1 输出（/speckit.plan）
│   └── http-api.md      # REST + WebSocket 接口契约
├── checklists/          # 已有（requirements.md）
└── tasks.md             # Phase 2 输出（/speckit.tasks，非本命令）
```

### Source Code (repository root)

```text
packages/web-agent-ui/                    # 新增 workspace 包（后端 + 静态前端）
├── src/
│   ├── server.ts                         # Bun.serve HTTP + WebSocket 入口
│   ├── api/
│   │   ├── session.ts                    # 会话启动 / 消息流式转发
│   │   ├── models.ts                     # 模型列表 / 切换 / 持久化
│   │   └── agents.ts                     # agent 列表 / 自动选择
│   ├── agentAutoSelect.ts                # 基于 whenToUse 的自动选择逻辑
│   └── modelConfig.ts                    # 复用 utils/model 的模型配置封装
├── web/
│   ├── index.html                        # 单页入口（极简）
│   ├── app.js                            # 原生 JS：连接 WS、渲染、模型/agent 交互
│   └── style.css                         # 极简样式
├── package.json                          # workspace 包声明
├── tsconfig.json
└── __tests__/                            # 就近单测（bun:test）
```

**Structure Decision**: 新建独立 workspace 包 `packages/web-agent-ui/`，后端复用 `src/` 下的既有会话/agent/模型逻辑（monorepo 已支持 `src/...` 跨包引用，见 `loadAgentsDir.ts` 的 import 方式），前端用静态 HTML + 原生 JS 刻意保持「极其简单」，避免引入 `remote-control-server` 的 React/Vite 构建链。入口通过 CLI 快速路径 `claude web-ui`（或独立 `bun run web-ui`）暴露，服务默认绑定 `127.0.0.1`。

## Complexity Tracking

无违规项。
