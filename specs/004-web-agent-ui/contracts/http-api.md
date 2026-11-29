# 接口契约: Web Agent UI

本文件定义浏览器前端与本地 web 服务之间的 HTTP REST 与 WebSocket 消息契约。字段名与消息结构为稳定契约，实现必须遵守。

## 基础约定

- 服务默认绑定 `http://127.0.0.1:<port>`。
- 所有 JSON 字段使用 camelCase。
- 错误统一返回：`{ "error": { "code": string, "message": string } }`，HTTP 状态码 4xx/5xx。

## REST 端点

### GET /api/health

服务存活探针。

- **响应** `200`: `{ "ok": true }`

### GET /api/models

列出当前可用模型选项。

- **响应** `200`:

```json
{
  "provider": "firstParty",
  "current": "sonnet",
  "options": [
    { "value": "sonnet", "label": "Sonnet" },
    { "value": "opus", "label": "Opus" },
    { "value": "haiku", "label": "Haiku" }
  ]
}
```

### POST /api/model

切换当前会话模型。

- **请求体**: `{ "model": "opus" }`
- **响应** `200`: `{ "model": "opus", "persisted": true }`
- **错误**: `400` 模型非法（`code: "INVALID_MODEL"`）；`500` 持久化失败（`code: "PERSIST_FAILED"`）

### GET /api/agents

列出可被自动选择的 agent 及其触发描述。

- **响应** `200`:

```json
{
  "agents": [
    { "agentType": "code-reviewer", "whenToUse": "代码审查相关任务", "source": "projectSettings" }
  ],
  "current": null
}
```

### POST /api/agent/select

对给定任务文本做 agent 自动选择（幂等、无副作用，仅返回选择结果，不切换）。

- **请求体**: `{ "task": "帮我审查这段代码" }`
- **响应** `200`:

```json
{ "agentType": "code-reviewer", "matched": true, "score": 0.86 }
```

无命中时：`{ "agentType": null, "matched": false, "score": 0 }`（前端据此回退默认对话）。

### POST /api/agent/switch

显式切换会话当前 agent。

- **请求体**: `{ "agentType": "code-reviewer" }` 或 `{ "agentType": null }`（回到默认）
- **响应** `200`: `{ "agentType": "code-reviewer" }`
- **错误**: `404` agent 不存在（`code: "AGENT_NOT_FOUND"`）

## WebSocket /ws

### 上行（客户端 → 服务端）

#### send_message

```json
{ "type": "send_message", "content": "用户输入文本" }
```

#### switch_model

```json
{ "type": "switch_model", "model": "opus" }
```

### 下行（服务端 → 客户端）

#### stream_delta（流式 token）

```json
{ "type": "stream_delta", "sessionId": "...", "content": "部分回复文本" }
```

#### message_start / message_end

```json
{ "type": "message_start", "sessionId": "...", "agentType": "code-reviewer" }
{ "type": "message_end", "sessionId": "...", "agentType": "code-reviewer" }
```

#### agent_selected（自动选择结果，随 send_message 响应异步返回）

```json
{ "type": "agent_selected", "agentType": "code-reviewer", "matched": true, "score": 0.86 }
```

#### error

```json
{ "type": "error", "code": "INVALID_MODEL", "message": "模型非法，已回退默认" }
```

## 契约 → 用户故事映射

| 契约 | 用户故事 | 规格对应 |
|------|----------|----------|
| GET /api/health | US1 启动 | FR-001 |
| WS send_message / stream_delta | US1 对话 | FR-002 |
| GET /api/models + POST /api/model | US2 配置模型 | FR-003 / FR-004 |
| GET /api/agents + POST /api/agent/select + agent_selected | US3 自动选择 | FR-005 / FR-006 |
| POST /api/agent/switch + error 回退 | US3 改选/回退 | FR-006 / FR-007 |
| error(INVALID_MODEL) 回退 | US2 边界 | FR-008 |
