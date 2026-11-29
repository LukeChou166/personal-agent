# Quickstart 验证指南: Web Agent UI

本文件描述从零验证本特性端到端可用的可运行场景。不含实现代码，仅验证步骤与预期结果。

## 前置条件

1. 已 `bun install`。
2. 项目可正常启动（`bun run dev` 或构建产物）。
3. 已配置至少一个 provider 的模型（否则模型列表仅展示默认项）。
4. 可选：在 `.claude/agents/` 放置 1–2 个带 `name` + `description` 的自定义 agent markdown，用于验证自动选择。

## 启动

```bash
bun run web-ui          # 或 claude web-ui，具体命令以 tasks.md 为准
```

预期：终端打印本地地址 `http://127.0.0.1:<port>`，服务默认仅绑定本机。

## 场景 1（US1）：启动并对话

1. 浏览器打开打印的地址。
2. 预期：出现极简页面（消息区 + 输入框 + 发送按钮）。
3. 输入「你好」，发送。
4. 预期：消息区实时流式显示 AI 回复；刷新页面后历史仍在。

## 场景 2（US2）：配置模型

1. 打开模型下拉，切换为另一模型。
2. 发消息。
3. 预期：回复由所选模型生成；关闭重开页面后仍沿用该模型。

## 场景 3（US3）：自动选择 agent

1. 输入一条与某自定义 agent `description` 强相关的任务（如「审查代码」）。
2. 预期：页面展示自动选中的 agent 名称，回复由该 agent 产生。
3. 输入一条无关任务。
4. 预期：回退默认对话，不报错。

## 边界场景

- 非法模型：切到非法模型 → 提示错误并回退默认。
- 无自定义 agent：直接走默认对话，不报错。
- 多标签页：分别打开两个标签页，观察会话隔离/共享行为符合 spec Edge Cases 约定。

## 验证命令（开发期）

```bash
bun run typecheck       # 类型零错误
bun test                # 相关单测通过
```

完整契约细节见 [contracts/http-api.md](./contracts/http-api.md)，实体定义见 [data-model.md](./data-model.md)。
