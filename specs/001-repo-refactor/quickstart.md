# Quickstart — 重构批次执行与验证指南

用于证明重构「真的生效且没破坏」。本文件只给可运行命令与判定标准，实现细节见 `plan.md`、`research.md`、`contracts/`。

## 0. 前置条件

| 项 | 要求 |
|---|---|
| 运行时 | Bun ≥1.3.0（`bun --version`） |
| 依赖 | 已执行 `bun install` |
| 分支 | `001-repo-refactor`（从 `greenspace`/main 切出，工作区干净） |
| 基线 | **`bun run typecheck` 必须零错误**；否则先做 B0 |

## 1. B0 — 恢复绿色基线（必须先做）

当前工作区存在 3 处未提交改动，其中 2 处破坏构建：

| 文件 | 问题 |
|---|---|
| `src/services/api/openai/index.ts` | 第 200 行附近出现重复的 `if (stopReason === 'max_tokens') {`，导致 `TS1005` |
| `src/utils/toolResultStorage.ts` | `applyToolResultBudget` 内出现 `learninLog('')`（拼写错误 + 空调用） |
| `src/query.ts` | `learningLog(...)` 行尾追加了无意义注释 |

```bash
# 逐项核对后修正（推荐直接丢弃这 3 处调试残留）
git checkout -- src/services/api/openai/index.ts src/utils/toolResultStorage.ts src/query.ts

bun run typecheck   # 期望：无输出，退出码 0
bun test            # 期望：全绿；记录通过/失败/跳过数作为基线
```

**通过标准**: typecheck 退出码 0；测试结果为「删除死代码前的基线」，后续批次不得出现新增失败。

## 2. 采集基线度量

```bash
# 代码规模
find src \( -name '*.ts' -o -name '*.tsx' \) | xargs wc -l | tail -1
find packages \( -name '*.ts' -o -name '*.tsx' \) | xargs wc -l | tail -1

# 超限文件
find src packages \( -name '*.ts' -o -name '*.tsx' \) | xargs wc -l | awk '$1>1500 && $2!="total"'

# utils 扁平化程度
ls src/utils/*.ts | wc -l

# feature flag
grep -rhoE "feature\(['\"][A-Z0-9_]+['\"]\)" src packages | sed -E "s/feature\(['\"]([A-Z0-9_]+)['\"]\)/\1/" | sort -u | wc -l

# 死代码
bun run check:unused > /tmp/knip.before.txt 2>&1; grep -E "^Unused" /tmp/knip.before.txt

# CLI 快照
bun run build
./dist/cli-bun.js --help    > /tmp/cli-help.before.txt 2>&1
./dist/cli-bun.js --version > /tmp/cli-version.before.txt 2>&1
```

预期基线（2026-11-03 实测）：`src` 558,020 行 / `packages` 155,956 行；超限文件 55；`src/utils/*.ts` 335；flag 96；knip 未使用文件 43 / 导出 1,379 / 类型 704 / 依赖 37+27。

## 3. 每批次的五道门禁

```bash
bun run typecheck        # 1. 类型零错误
bun test                 # 2. 测试全绿
bun run check:unused     # 3. 死代码计数只降不升
bun run build            # 4. feature() 宏位置合法 + chunk 完整
bash specs/001-repo-refactor/scripts/smoke.sh   # 5. CLI 契约面（见下）
```

> **为什么必须第 4 道**：`feature()` 是 Bun 编译期宏，`tsc` 的 ambient 声明把它当普通函数，位置误用只能被真实构建发现。任何触及 `feature()` 的提交，只有 `bun build` 通过才算验证过。

## 4. CLI 冒烟断言（`smoke.sh` 应覆盖的最小集合）

| 断言 | 命令 | 期望 |
|---|---|---|
| 版本快路径 | `./dist/cli-bun.js --version` | 单行版本号，退出码 0 |
| 帮助未缩水 | `./dist/cli-bun.js --help` | diff 基线仅新增，无命令行消失 |
| 管道模式 | `echo hi \| ./dist/cli-bun.js -p --output-format text` | 非空文本；无 ANSI |
| JSON 模式 | `echo hi \| ./dist/cli-bun.js -p --output-format json` | 单行合法 JSON |
| 子命令可达 | `mcp --help`、`plugin --help`、`doctor --help` | 退出码 0，子命令列表非空 |
| 未配置 provider 报错可读 | `CLAUDE_CODE_USE_OPENAI=1 OPENAI_API_KEY=x OPENAI_BASE_URL=http://127.0.0.1:1 ./dist/cli-bun.js -p hi` | 非零退出 + 含 `API Error` 的可读信息 |
| 冷启动未退化 | `time ./dist/cli-bun.js --version` | 与基线同量级（允许 ±20%） |

判定：任一命令**消失**或退出码由 0 变为非 0 → 批次失败；文案差异记录但不算失败。

## 5. 批次专属验证

| 批次 | 追加验证 |
|---|---|
| B1 死代码 | 每个 `RemovalRecord` 的 `grep` 复核；删依赖后重跑 `bun install && bun run build`；`check:unused` 中 `Unused files` 应为 0 |
| B2 flag | 逐个 flag：`git grep "feature('<FLAG>')"` 归零；`bun run build` 通过；`grep -rn "FEATURE_<FLAG>" scripts/ build.ts` 无残留 |
| B3 拆分 | 拆前 `grep -c '^export ' <file>` 记录导出数；拆后 `bun run typecheck` 保证导出面等价；`bun run check:bundle` 无循环 chunk |
| B4 归位 | `ls src/utils/*.ts \| wc -l` ≤80；`grep -rn "child_process\|Bun.spawn\|execSync" src/core` 为空；改名的 `git mv` 单独提交 |
| B5 文档 | 文档中每个路径用脚本校验存在性；`CLAUDE.md` 只剩 `@AGENTS.md` 导入 |

## 6. 验收（对应 spec Success Criteria）

```bash
# SC-001 规模
find src packages \( -name '*.ts' -o -name '*.tsx' \) | xargs wc -l | tail -1   # ≤500,000

# SC-002 超限与扁平
find src packages \( -name '*.ts' -o -name '*.tsx' \) | xargs wc -l | awk '$1>1500 && $2!="total"' | wc -l  # 0（范围外 3 个除外）
ls src/utils/*.ts | wc -l                                                        # ≤80

# SC-003 flag
grep -rhoE "feature\(['\"][A-Z0-9_]+['\"]\)" src packages | sed -E "s/.*\('([A-Z0-9_]+)'\).*/\1/" | sort -u | wc -l  # ≤45

# SC-004 knip
bun run check:unused > /tmp/knip.after.txt 2>&1; grep -E "^Unused" /tmp/knip.after.txt

# SC-005 CLI
bash specs/001-repo-refactor/scripts/smoke.sh

# 回归
bun run typecheck && bun test
```

| 指标 | 目标 |
|---|---|
| LOC | ≤500,000（−30%） |
| 超限文件 | 0（范围外 3 个除外） |
| `src/utils` 顶层文件 | ≤80 |
| flag 总数 / 默认关闭 | ≤45 / ≤10 |
| knip 未使用文件 / 导出 / 依赖 | 0 / ≤100 / 0 |
| CLI 命令消失数 | 0 |

## 7. 回滚

- 每批次一次提交（或一个 PR），提交信息 `refactor(bN): <主题>`。
- 回滚即 `git revert <sha>`，无需手工修复——这正是「薄 re-export 过渡」与「改名单独提交」的目的。
- 若某批次卡在门禁，标记 `blocked` 并记录失败门禁，**不得**带病进入下一批次（见 `data-model.md` E5 状态机）。
