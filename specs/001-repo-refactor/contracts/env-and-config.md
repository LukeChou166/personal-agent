# Contract: 环境变量与配置文件

**类型**: 环境变量 / 用户配置 schema
**约束**: 重构不得删除或重命名下列键；删除 flag 时**不得**连带删除其环境变量入口（除非该 flag 一并删除且已在 `RemovalRecord` 登记）。

## 1. 环境变量矩阵（按引用次数，实测）

| 分组 | 变量 | 用途 | 重构后 |
|---|---|---|---|
| 入口/运行 | `CLAUDE_CODE_ENTRYPOINT`、`CLAUDE_CODE_REMOTE`、`CLAUDE_CODE_SIMPLE`、`CLAUDE_CODE_REMOTE_SESSION_ID`、`CLAUDE_CODE_MESSAGING_SOCKET`、`CLAUDE_CODE_URL_EVENT` | 运行时上下文标记 | 保留 |
| 认证 | `ANTHROPIC_API_KEY`、`ANTHROPIC_BASE_URL`、`ANTHROPIC_MODEL`、`CLAUDE_CODE_OAUTH_TOKEN` | 主通道 | 保留 |
| Provider 选择 | `CLAUDE_CODE_USE_BEDROCK`、`CLAUDE_CODE_USE_VERTEX`、`CLAUDE_CODE_USE_FOUNDRY`、`CLAUDE_CODE_USE_OPENAI`、`CLAUDE_CODE_USE_GEMINI`、`CLAUDE_CODE_USE_GROK` | 7 provider 切换 | 保留（优先级顺序不变） |
| Provider 模型映射 | `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL`、`OPENAI_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL`、`OPENAI_MODEL`、`GEMINI_MODEL`、`GEMINI_DEFAULT_*_MODEL` | 模型映射 | 保留；收敛到 `@ant/model-provider` 后行为不变 |
| OpenAI 细节 | `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_AUTH_MODE`、`OPENAI_ENABLE_THINKING` | 兼容层 | 保留 |
| 行为开关 | `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`、`CLAUDE_CODE_DISABLE_ATTACHMENTS`、`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`、`CLAUDE_CODE_NO_FLICKER`、`CLAUDE_CODE_LEGACY_CONSOLE` | 用户可感知行为 | 保留 |
| Shell / 平台 | `CLAUDE_CODE_SHELL_PREFIX`、`CLAUDE_CODE_GIT_BASH_PATH`、`CLAUDE_CODE_TMUX_PREFIX` | 平台适配 | 保留 |
| 特性开关 | `FEATURE_<FLAG_NAME>`（如 `FEATURE_BUDDY=1`） | 构建/开发期注入 | 机制保留；随 flag 收缩而减少条目 |

**校验规则**

- 上表任一变量在重构后 `grep` 命中数必须 > 0（除明确登记删除者）。
- provider 优先级（`modelType` > 环境变量 > 默认 `firstParty`）不得改变。

## 2. 配置文件

| 文件 | 位置 | 关键字段（须保留） |
|---|---|---|
| `settings.json` | `~/.claude/settings.json`、项目 `.claude/settings.json`、`.claude/settings.local.json` | `permissions`、`model`、`env`、`hooks`、`enabledPlugins`、`statusLine`、`poorMode` |
| `~/.claude.json` | home | 全局配置与 onboarding 状态 |
| `.claude/` 目录 | 项目 | `agents/`、`commands/`、`skills/`、`workflows/`、`mcp.json` |
| transcript | `~/.claude/projects/<slug>/*.jsonl` | 会话历史格式（字段增删需迁移） |

**校验规则**

- 拆分 `src/utils/config.ts`（1,829 行）与 `src/utils/settings/` 时，**读取路径与字段名保持不变**；只允许内部实现移动。
- `settings.json` 的未知字段必须仍被容忍（不因重构新增严格校验而报错）。

## 3. 与 feature flag 的关系

| 情形 | 处理 |
|---|---|
| flag 保留 | `FEATURE_<NAME>` 环境变量与 `scripts/defines.ts` 条目同时保留 |
| flag 内联为 true | 删除 flag 判断；**不得**删除对应功能的环境变量（如 `CLAUDE_CODE_USE_OPENAI`） |
| flag 内联为 false | 删除分支与 flag；若该分支独占某些环境变量，一并登记删除 |
| flag 删除但文档曾承诺默认开启 | 先更新 `docs/`，再删代码 |

## 4. 冒烟断言

```bash
# 环境变量入口仍可达（示例：三家兼容层）
CLAUDE_CODE_USE_OPENAI=1 OPENAI_API_KEY=x OPENAI_BASE_URL=http://127.0.0.1:1 ./dist/cli-bun.js -p "hi" ; echo "exit=$?"
CLAUDE_CODE_USE_GEMINI=1 GEMINI_API_KEY=x ./dist/cli-bun.js -p "hi" ; echo "exit=$?"
CLAUDE_CODE_USE_GROK=1 GROK_API_KEY=x ./dist/cli-bun.js -p "hi" ; echo "exit=$?"
```

期望：均以非零退出并打印可读的 API 错误（证明 provider 分支仍被走到，而非「命令不存在」）。
