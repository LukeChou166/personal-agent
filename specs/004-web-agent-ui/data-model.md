# Data Model: Web Agent UI（网页端启动与交互）

本文件描述本特性涉及的实体、字段、校验规则与状态流转。仅描述「用户可感知的数据形态」，不涉及具体实现语言/框架。

## 实体总览

```mermaid
%%{init: {'theme':'base','themeCSS':'svg { background-color: #ffffff !important; }','themeVariables':{'background':'#ffffff','primaryColor':'#ffffff','actorBkg':'#ffffff','noteBkgColor':'#ffffff','labelBoxBkgColor':'#ffffff','activationBkgColor':'#ffffff','clusterBkg':'#ffffff','clusterBorder':'#334155','lineColor':'#334155','textColor':'#0f172a','fontSize':'13px'}}}%%
erDiagram
    SESSION ||--o{ MESSAGE : contains
    SESSION }o--|| MODEL_CONFIG : uses
    SESSION }o--o| CUSTOM_AGENT : selects
    CUSTOM_AGENT ||--o| MODEL_CONFIG : may_override
```

## 1. Session（会话）

一次网页交互的上下文。

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | string | 唯一，服务端生成 | 会话标识（UUID） |
| createdAt | timestamp | 不可变 | 创建时间 |
| modelConfig | ModelConfig | 必填，可更新 | 当前会话使用的模型配置 |
| agentType | string \| null | 可更新 | 当前选中的自定义 agent 类型；null 表示默认对话 |
| messages | Message[] | 有序，可追加 | 会话消息记录 |

**状态流转**：

```mermaid
%%{init: {'theme':'base','themeCSS':'svg { background-color: #ffffff !important; }','themeVariables':{'background':'#ffffff','primaryColor':'#ffffff','actorBkg':'#ffffff','noteBkgColor':'#ffffff','labelBoxBkgColor':'#ffffff','activationBkgColor':'#ffffff','clusterBkg':'#ffffff','clusterBorder':'#334155','lineColor':'#334155','textColor':'#0f172a','fontSize':'13px'}}}%%
stateDiagram-v2
    [*] --> Created: 启动会话
    Created --> Active: 首次消息发送
    Active --> Active: 追加消息 / 切换模型 / 切换 agent
    Active --> Recovered: 刷新/重开页面
    Recovered --> Active: 继续对话
    Active --> [*]: 关闭（转录落本地）
```

## 2. Message（消息）

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | string | 唯一 | 消息标识 |
| role | enum | `user` \| `assistant` | 角色 |
| content | string | 非空 | 消息正文（用户输入或 AI 回复） |
| createdAt | timestamp | 不可变 | 产生时间 |
| agentType | string \| null | 可选 | 该条回复由哪个 agent 产生（用于展示） |

## 3. ModelConfig（模型配置）

复用项目既有模型体系，本实体是对「用户可配置项」的规约。

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| provider | enum | `firstParty` \| `openai` \| `gemini` \| `grok` \| `bedrock` \| `vertex` \| `foundry` | 提供方，由 `modelType`/环境变量判定 |
| model | string | 非空 | 模型别名（如 `sonnet`/`opus`/`haiku`）或完整模型 ID，需通过模型解析校验 |
| persisted | boolean | 只读 | 是否已持久化到 `settings.json` |

**校验规则**：`model` 必须能通过模型解析（非法值给出错误并回退默认，对应 spec FR-008）。

## 4. CustomAgent（自定义 agent）

复用既有 agent 定义（`AgentDefinition`），此处只列出自动选择所需的可读字段。

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| agentType | string | 唯一 | agent 名称 |
| whenToUse | string | 非空 | 触发描述，用于自动选择匹配 |
| tools | string[] \| null | 可选 | 允许工具列表；null/`*` 表示全部 |
| disallowedTools | string[] \| null | 可选 | 禁用工具列表 |
| model | string \| null | 可选 | agent 级模型覆盖（`inherit` 表示继承会话） |
| source | enum | `built-in` \| `plugin` \| `userSettings` \| `projectSettings` \| `policySettings` \| `flagSettings` | 来源 |
| getSystemPrompt | () => string | 必填 | 生成该 agent 的 system prompt |

**匹配规则**（自动选择，对应 spec FR-005）：对 `whenToUse` 与用户任务文本做 token 重合 + 关键词命中打分；唯一最高分且高于阈值 → 选中；否则回退默认（对应 spec FR-007）。
