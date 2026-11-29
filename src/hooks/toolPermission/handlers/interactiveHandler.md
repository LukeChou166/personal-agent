# 工具权限弹窗：用户点击后发生了什么

> 问题：工具请求权限弹窗（Permission Prompt）出现后，用户点击「允许 / 永久允许 / 拒绝 / Esc」时，代码链路怎么走？

## 0. 前置：弹窗是怎么出现的

1. 工具执行到权限阶段，`canUseTool`（`src/hooks/useCanUseTool.tsx:46`）被调用，内部 `new Promise(resolve => {...})`，**resolve 被挂起**，等待用户点击。
2. `hasPermissionsToUseTool(...)` 返回 `{ behavior: 'ask' }`（`useCanUseTool.tsx:68`）。
3. 走 `case 'ask'` → `handleInteractivePermission(...)`（`useCanUseTool.tsx:256` → `src/hooks/toolPermission/handlers/interactiveHandler.ts:133`）。
4. `handleInteractivePermission` 构造 `toolUseConfirm` 对象（内含 `onAllow` / `onReject` / `onAbort` 等回调），然后 `ctx.pushToQueue(toolUseConfirm)`（`interactiveHandler.ts:316`）把弹窗塞进 React 队列。
5. React 渲染队列 → `PermissionRequest`（`src/components/permissions/PermissionRequest.tsx:187`）→ `permissionComponentForTool` 按工具选组件（`PermissionRequest.tsx:75`，FileEditTool → `FileEditPermissionRequest`）→ 最终渲染 `PermissionPrompt` 的选项按钮。

> 关键机制：`createResolveOnce`（`src/hooks/toolPermission/PermissionContext.ts:75`）提供原子 `claim()`。一次权限请求可能有**多个响应源**在竞争：本地用户点击、bridge 远程（CCR/claude.ai）、channel（Telegram/iMessage）、PermissionRequest hook、bash classifier。谁先 `claim()` 成功谁生效，其余全部失效（先到先得）。

## 1. 点击「Yes」（本次允许）

UI 层（以 `FallbackPermissionRequest.tsx:54` 为例）调用：

```ts
toolUseConfirm.onAllow(toolUseConfirm.input, [], feedback)
```

- `onAllow`（`interactiveHandler.ts:233`）：
  - `claim()` 原子抢占（失败直接 return）。
  - 若走 bridge/channel，发送远程响应并 `cancelRequest`。
  - `resolveOnce(await ctx.handleUserAllow(...))`。
- `ctx.handleUserAllow`（`PermissionContext.ts:292`）：
  - `persistPermissions(permissionUpdates)` —— 空数组则跳过（不写规则）。
  - `logDecision({ decision: 'accept', source: 'user' })` 记录日志。
  - `userModified = tool.inputsEquivalent ? !tool.inputsEquivalent(input, updatedInput) : false`（判断用户是否改过输入）。
  - `buildAllow(updatedInput, { userModified, acceptFeedback, contentBlocks })` → 返回 `{ behavior: 'allow', updatedInput, userModified, ... }`。
- `resolveOnce` 触发 `canUseTool` 的 Promise resolve，返回 allow 决策。
- 回到 `toolExecution.ts` 的 `checkPermissionsAndCallTool`：`permissionDecision.behavior === 'allow'`，**继续执行 `tool.call(...)`**（`toolExecution.ts:1256`）。

## 2. 点击「Yes, and don't ask again」（永久允许）

UI 层（`FallbackPermissionRequest.tsx:68`）多传了一个 `PermissionUpdate[]`：

```ts
toolUseConfirm.onAllow(input, [{
  type: 'addRules',
  rules: [{ toolName: toolUseConfirm.tool.name }],
  behavior: 'allow',
  destination: 'localSettings',
}])
```

流程同「Yes」，但 `permissionUpdates` 非空：

- `handleUserAllow` → `persistPermissions`（`PermissionContext.ts:139-147`）：
  - `persistPermissionUpdates(updates)` 把规则**写入 settings.json**（持久化）。
  - `setToolPermissionContext(applyPermissionUpdates(...))` **更新运行时权限上下文**（立即生效）。
- 之后同一工具再次调用时，`hasPermissionsToUseTool` 直接返回 `allow`，不再弹窗。

## 3. 点击「No」（拒绝）

UI 层（`FallbackPermissionRequest.tsx:93`）调用：

```ts
toolUseConfirm.onReject(feedback)
```

- `onReject`（`interactiveHandler.ts:263`）：
  - `claim()` 抢占。
  - `logDecision({ decision: 'reject', source: 'user_reject', hasFeedback })`。
  - `resolveOnce(ctx.cancelAndAbort(feedback, undefined, contentBlocks))`。
- `ctx.cancelAndAbort`（`PermissionContext.ts:154`）：
  - 构造文案：有 feedback → `REJECT_MESSAGE_WITH_REASON_PREFIX + feedback`；无 feedback → `REJECT_MESSAGE`（`src/utils/messages.ts:213-216`，内容即「tool use was rejected… STOP and wait for the user」）。
  - 若无 feedback 且非 subagent → `toolUseContext.abortController.abort()`（**中断整个请求**）。
  - 返回 `{ behavior: 'ask', message, contentBlocks }`。
    - 注意：reject 返回的 `behavior` 是 `'ask'` 而非 `'deny'`——这是「借用」`ask` 分支让 `toolExecution.ts:1037` 的 `permissionDecision.behavior !== 'allow'` 判定命中，从而生成 `is_error: true` 的 `tool_result`，内容就是上面的 reject 文案，回传给模型让它 STOP。
- 回到 `checkPermissionsAndCallTool`（`toolExecution.ts:1037-1146`）：走拒绝分支，产出 `is_error: true` 的 `tool_result`（内容为 reject 文案），不再执行 `tool.call`。

## 4. 按 Esc / Ctrl+C（中断）

- `PermissionRequest.tsx:197-205` 用 `useKeybinding('app:interrupt')` 绑定：`onDone(); onReject(); toolUseConfirm.onReject()`。
- 效果等价于 `onReject()`（无 feedback）→ 走 `cancelAndAbort` → `abortController.abort()` 中断。

## 5. 其他响应源（不点按钮也会 resolve）

`handleInteractivePermission` 里除了本地点击，还有这些异步 racer（`interactiveHandler.ts`）：

| Racer | 位置 | 行为 |
|---|---|---|
| bridge（CCR） | `:327-384` | `bridgeCallbacks.onResponse` → allow/deny |
| channel（Telegram 等） | `:402-508` | `channelCallbacks.onResponse` → allow/deny |
| PermissionRequest hook | `:511-534` | `ctx.runHooks(...)` → 返回决策则生效 |
| bash classifier | `:537-636` | `executeAsyncClassifierCheck` 自动放行/拒绝 |

所有 racer 都通过 `claim()` 竞争，只有一个能 `resolveOnce`。

## 6. 一句话总结

弹窗的本质是「把 `canUseTool` 的 Promise resolve 延后到用户点击」。点击后：

- **允许** → `handleUserAllow` 持久化（可选）规则 + 记录日志 + 算 `userModified` → `buildAllow` → `resolve({behavior:'allow', updatedInput, userModified})` → 框架继续 `tool.call`。
- **拒绝** → `cancelAndAbort` 构造 reject 文案（可能 `abort()`）→ `resolve({behavior:'ask', message:reject文案})` → 框架走 `!== 'allow'` 分支产出 `is_error` 的 `tool_result`，模型 STOP。
