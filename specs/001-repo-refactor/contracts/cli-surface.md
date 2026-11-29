# Contract: CLI 契约面（重构不变量）

**类型**: CLI 应用 → 命令 / 标志 / 退出码 / 输出结构
**约束**: 重构前后**只允许新增或文案差异**；命令、子命令、全局标志、退出码**消失即视为破坏**（spec FR-010、SC-005）。

## 1. 顶层命令清单（须全部保留）

来源：`src/main.tsx` 的 Commander 注册 + `src/entrypoints/cli.tsx` 的快速路径。

| 命令 | 子命令 | 备注 |
|---|---|---|
| （默认，无子命令） | — | 启动 REPL / headless `-p` |
| `mcp` | `add`、`add-json`、`add-from-claude-desktop`、`get`、`list`、`remove` | MCP 服务管理 |
| `plugin` | `install`、`uninstall`、`enable`、`disable`、`marketplace`、`update`、`validate` | 插件与市场 |
| `agents` | — | 子代理管理 |
| `auth` | `login`、`logout`、`setup-token` | 认证 |
| `config` | `get`、`set`、`list`、`defaults` | 配置读写 |
| `doctor` | — | 环境自检 |
| `update` | — | 自更新 |
| `server` / `open` / `ssh` | — | 直连与远程（`DIRECT_CONNECT`、`SSH_REMOTE`） |
| `auto-mode` | — | 自动权限模式 |
| `task` | — | 模板任务（`TEMPLATES`） |
| `remote-control`（别名 `rc`、`bridge`） | — | `BRIDGE_MODE` |
| `daemon` | — | `DAEMON` |
| `ps` / `logs` / `attach` / `kill` | — | `BG_SESSIONS` |
| `completion` | — | shell 补全 |

> 权威清单以 `smoke.sh` 生成的 `--help` 快照为准；上表用于人工评审对照。

## 2. 全局标志（须全部保留）

`--version` / `-v`、`--help` / `-h`、`-p` / `--print`、`--resume`、`--continue`、`--model`、`--permission-mode`、`--add-dir`、`--allowed-tools`、`--disallowed-tools`、`--dangerously-skip-permissions`、`--debug`、`--verbose`、`--output-format`、`--input-format`、`--include-partial-messages`、`--settings`、`--mcp-config`、`--append-system-prompt`、`--system-prompt`、`--tmux`、`--worktree`、`--chrome`、`--ide`。

## 3. 退出码

| 场景 | 退出码 |
|---|---|
| 正常结束 | `0` |
| 用法错误 / 未知命令 | `1` |
| 权限被拒绝 | `1` |
| 用户中断（Ctrl-C） | `130` |
| API 错误且无重试 | `1` |

> 拆分 `src/main.tsx` / `src/cli/print.ts` 时，退出码路径必须逐一走查，不得因异常未被捕获变成 `0`。

## 4. 输出结构

| 场景 | 契约 |
|---|---|
| `--version` | 单行版本号（来自 `MACRO.VERSION`），不打印其他内容 |
| `--help` | 段落：Usage / Commands / Options；子命令数量不得减少 |
| `-p`（text） | 纯文本结果，无 ANSI |
| `-p --output-format json` | 单行 JSON 对象 |
| `-p --output-format stream-json` | NDJSON 事件流，首事件 `system/init`，末尾 `result` |
| TUI | 不纳入自动断言，仅人工冒烟 |

## 5. 快照与比对方法

```bash
# 基线（重构前，在干净分支上采集一次）
bun run typecheck && bun run build
./dist/cli-bun.js --help          > /tmp/cli-help.before.txt 2>&1
./dist/cli-bun.js --version       > /tmp/cli-version.before.txt 2>&1
./dist/cli-bun.js mcp --help      > /tmp/cli-mcp-help.before.txt 2>&1
./dist/cli-bun.js plugin --help   > /tmp/cli-plugin-help.before.txt 2>&1

# 每批次后
./dist/cli-bun.js --help | diff /tmp/cli-help.before.txt - 
```

**判定规则**

- `--version` 输出：除版本号变化外必须完全一致。
- `--help` diff：允许新增行、允许空格/文案调整；**删除任何以 `  <name>` 开头的命令行即为失败**。
- 退出码：用 `echo $?` 逐项校验，`130` 场景用 `timeout` 包装模拟。
