# FileEditTool —— 函数执行顺序在哪决定

> 问题：`FileEditTool` 内部定义了一堆函数（`description`、`prompt`、`validateInput`、`checkPermissions`、`call`、`mapToolResultToToolResultBlockParam`、`renderToolUseMessage`…），它们的执行顺序是谁决定的？

## 核心结论

**执行顺序不在 `FileEditTool.ts` 里，而在「工具执行框架」里。**

`FileEditTool` 本身只是一个「方法集合」——一个传给 `buildTool()` 的对象字面量（`FileEditTool.ts:82`）。它内部每个函数都是一个**生命周期钩子**：什么时候被调用、以什么顺序被调用，完全由框架按固定流程编排。函数在源码里的书写先后顺序无关紧要。

决定顺序的两处关键代码：

| 角色 | 位置 | 作用 |
|---|---|---|
| 类型契约 | `src/Tool.ts:373-706`（`Tool` / `ToolDef` 类型）、`src/Tool.ts:794`（`buildTool`） | 定义工具对象「有哪些钩子、签名长什么样」，`buildTool` 把 def 与 `TOOL_DEFAULTS` 合并成完整 Tool |
| 编排器 | `src/services/tools/toolExecution.ts:641`（`checkPermissionsAndCallTool`） | 按固定顺序逐个调用这些钩子 |

## 一次 tool call 的执行期顺序

由 `checkPermissionsAndCallTool`（`src/services/tools/toolExecution.ts:641`）编排：

1. `tool.inputSchema.safeParse(input)` — `:657`，zod 参数类型校验（触发 `inputSchema` getter）
2. `tool.validateInput(parsedInput.data, ctx)` — `:725`，工具自身语义校验
3. `tool.backfillObservableInput(clone)` — `:833`，回填 legacy/派生字段（如 `expandPath(file_path)`）
4. `runPreToolUseHooks(...)` — `:842`，PreToolUse 钩子（可改写 input / 阻止继续）
5. `resolveHookPermissionDecision(...)` — `:963` → `canUseTool` → `permissions.ts:1141 / 1237` 调 `tool.checkPermissions(...)`
6. `tool.call(...)` — `:1256-1286`，真正执行
7. `tool.mapToolResultToToolResultBlockParam(...)` — `:1367`，把结果映射成 API 的 `tool_result` block
8. `runPostToolUseHooks(...)` — `:1558`，PostToolUse 钩子

> 完整链路（含上游调度）另见 `src/query.md`：模型 tool_use → `query.ts` → `toolOrchestration.ts`（按 `isConcurrencySafe` 并发/串行分批）→ `toolExecution.ts:366 runToolUse`。

## 非执行期的调用（其他阶段触发）

这些钩子不在 `checkPermissionsAndCallTool` 里，而是被其它模块在各自时机调用：

| 钩子 | 调用时机 |
|---|---|
| `description()` / `prompt()` | 组装 tools 列表、生成 system prompt 时（生成给模型看的工具描述） |
| `renderToolUseMessage` / `renderToolResultMessage` / `renderToolUseRejectedMessage` / `renderToolUseErrorMessage` | UI 渲染层（如 `src/components/messages/AssistantToolUseMessage.tsx`） |
| `getToolUseSummary` / `getActivityDescription` | 紧凑视图 / spinner 文案 |
| `toAutoClassifierInput` | auto mode 安全分类器 |
| `getPath` / `preparePermissionMatcher` | 权限规则、hook `if` 条件匹配 |
| `inputsEquivalent` | 判断两个 tool call 是否等价（去重） |
| `isConcurrencySafe` | `toolOrchestration.ts` 决定并发还是串行 |

## FileEditTool 自己定义的顺序：`call()` 内部

`FileEditTool.ts` 唯一「自己决定执行顺序」的地方是 `call()` 的函数体（`FileEditTool.ts:383-563`），由代码自上而下 + 注释 `1-8` 标注：

1. Get current state + 发现/激活 skills（`:396-419`）
2. Load current state，确认自上次读取后文件未被改动（`:438-464`，用 `readFileForEdit`）
3. Find the exact string（`:466-468`，`findActualString`）
4. Generate patch（`:470-477`，`getPatchForEdit`）
5. Write to disk（`:479-480`，`writeTextContent`）
6. Update read timestamp（`:508-514`，`readFileState.set`）
7. Log events（`:516-547`）
8. Yield result（`:549-562`）

## 关键点回顾

- 工具 = 方法集合（钩子集合），框架 = 编排器。
- `validateInput` 失败会短路，`call` 不会被调用（`toolExecution.ts:729-775`）。
- 权限拒绝（`checkPermissions`/`canUseTool` 返回非 `allow`）同样短路，不执行 `call`（`toolExecution.ts:1037-1146`）。
- `renderToolUse*` 系列是纯展示函数，与执行期互不干扰，由 React/Ink 组件按消息渲染时机调用。
