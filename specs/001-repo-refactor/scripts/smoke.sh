#!/usr/bin/env bash
# CLI 契约面冒烟 —— 重构批次门禁第 5 道
# 用法: bash specs/001-repo-refactor/scripts/smoke.sh [--baseline]
#   --baseline  采集快照到 /tmp 供后续 diff（重构前执行一次）
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT" || exit 1

CLI="dist/cli-bun.js"
[[ -f "$CLI" ]] || CLI="dist/cli.js"
if [[ ! -f "$CLI" ]]; then
  echo "FAIL: 未找到构建产物（先执行 bun run build）" >&2
  exit 1
fi

FAIL=0
ok()   { printf 'PASS  %s\n' "$1"; }
bad()  { printf 'FAIL  %s\n' "$1"; FAIL=1; }

run() { node "$CLI" "$@" 2>&1; }

# 1. --version：单行版本号
ver="$(run --version)"
if [[ -n "$ver" && "$(printf '%s' "$ver" | wc -l)" -eq 0 ]]; then ok "--version 单行"; else bad "--version 输出异常: $ver"; fi

# 2. --help：含 Commands / Options 段
help="$(run --help)"
grep -q "Commands" <<<"$help" && grep -q "Options" <<<"$help" \
  && ok "--help 结构完整" || bad "--help 缺少 Commands/Options 段"

# 3. 子命令可达
for c in mcp plugin doctor; do
  out="$(run "$c" --help)"
  if [[ $? -eq 0 && -n "$out" ]]; then ok "$c --help 可达"; else bad "$c --help 失败"; fi
done

# 4. 管道模式（text）
out="$(printf 'hi' | node "$CLI" -p --output-format text 2>&1)"
[[ -n "$out" ]] && ok "-p text 有输出" || bad "-p text 无输出"

# 5. 管道模式（json）必须是合法单行 JSON
jout="$(printf 'hi' | node "$CLI" -p --output-format json 2>&1)"
if printf '%s' "$jout" | tail -1 | grep -qE '^\{.*\}$'; then
  ok "-p json 单行 JSON"
else
  bad "-p json 输出非 JSON（可能是 API 未配置，人工确认）"
fi

# 6. provider 分支仍可达（期望非零退出 + 可读错误）
if CLAUDE_CODE_USE_OPENAI=1 OPENAI_API_KEY=x OPENAI_BASE_URL=http://127.0.0.1:1 \
   node "$CLI" -p hi >/tmp/smoke-openai.txt 2>&1; then
  bad "openai 分支未报错（期望连接失败）"
else
  grep -qi "error" /tmp/smoke-openai.txt && ok "openai 分支可达（报错可读）" || bad "openai 分支错误不可读"
fi

# 7. 基线模式：落盘供 diff
if [[ "${1:-}" == "--baseline" ]]; then
  run --help    > /tmp/cli-help.before.txt    2>&1
  run --version > /tmp/cli-version.before.txt 2>&1
  echo "已写入 /tmp/cli-help.before.txt、/tmp/cli-version.before.txt"
else
  if [[ -f /tmp/cli-help.before.txt ]]; then
    removed="$(diff /tmp/cli-help.before.txt <(run --help) | grep -E '^< ' | grep -E '^<   [a-z]' || true)"
    [[ -z "$removed" ]] && ok "无命令消失" || bad "命令消失:\n$removed"
  fi
fi

exit "$FAIL"
