# Docker Desktop 启动崩溃：service command exited with code 1 (io: read/write on closed pipe)

日期：2026-11-07

## 用户 query 原文

> Docker Desktop encountered an unexpected error and needs to close.
>
> Search our troubleshooting documentation to find a solution or workaround. Alternatively, you can gather a diagnostics report and submit a support request or GitHub issue.
>
> service command exited with code 1: command exited with code 1: io: read/write on closed pipe

## 环境

- Docker Desktop 4.62.0（x64）→ 升级到 4.98.0
- macOS 26.5.1（Intel, x86_64）

## 根因分析

日志位于 `~/Library/Containers/com.docker.docker/Data/log/host/`（backend.log）与 `log/vm/console.log`。

崩溃时序（每次启动均复现）：

1. VM（Virtualization.framework）启动正常
2. 宿主侧 `apiproxy` 一直连不上 VM 内 dockerd（`192.168.65.7:2376 no route to host`），引擎状态卡在 `starting`
3. 约 7 秒后 `com.docker.backend.engines` 收到 engine shutdown 请求（伴随 `idlemetrics` 统计 VM CPU 时间），主动向 VM 发 `POST /shutdown`
4. 引擎尚未完全启动即被关闭 → stdio 管道断开 → `service command exited with code 1: io: read/write on closed pipe` → 弹出致命错误框

触发源是 4.62.0 的 auto-pause / Resource Saver 状态机 bug（用户设置 `autoPauseTimeoutSeconds: 300`、`useResourceSaver: true`；对应已知 issue docker/for-win#15044、docker/desktop-feedback#234）。

### 尝试过的缓解（不够）

- pkill 全部 Docker 进程后重启 → 同样崩溃
- 通过 backend IPC socket 关闭 auto-pause（`backend.sock` 支持 `GET/POST /app/settings`，不受 TCC 限制；`~/Library/Group Containers/group.com.docker/settings-store.json` 受 TCC 保护无法直接读写）→ 设置确实生效（VM 内 flat settings 已见 `useResourceSaver:false`、`autoPauseTimeoutSeconds:0`），但仍崩溃

结论：4.62.0 的 bug 无法通过配置绕过，必须升级。

## 修复方案

1. 直连 `desktop.docker.com` 需强制 IPv4（IPv6 TLS 握手被 reset）：`curl -4 -L` 下载最新 `Docker.dmg`（4.98.0，629MB）
2. `osascript quit` + `pkill` 退出全部 Docker 进程
3. `hdiutil attach` 挂载，`rm -rf /Applications/Docker.app && ditto` 替换安装，`hdiutil detach`
4. `open -a Docker` 启动

## 验证结果

```
$ docker version --format 'Server: {{.Server.Version}}'
Server: 29.9.2
$ docker ps
langfuse-langfuse-web-1    Up 12 seconds
langfuse-langfuse-worker-1 Up 12 seconds
langfuse-postgres-1        Up 12 seconds (healthy)
langfuse-redis-7           Up 12 seconds (healthy)
```

引擎正常，原有容器与数据完整保留。

## 附加技巧

- Docker 设置可通过本地 IPC socket 读写（终端无完全磁盘访问权限时的替代方案）：
  `curl -s --unix-socket ~/Library/Containers/com.docker.docker/Data/backend.sock http://localhost/app/settings`（GET 读取，POST 更新）
