# 本地 Langfuse 不落日志：Docker VM 磁盘满导致 Redis 拒写

日期：2026-11-14

## 用户 query 原文

> 这个项目运行后，怎么我本地langfuse没有落日志了，自从上次我更新docker后，/Users/zhouli/langfuse-local/langfuse，帮忙排查修复

## 环境

- 本地自部署 Langfuse v4（`docker.langfuse.com/langfuse/langfuse:4`，docker-compose 位于 `/Users/zhouli/langfuse-local/langfuse`）
- Docker Desktop（macOS，虚拟机磁盘 `/dev/vda1` 24G）
- 项目侧 SDK：`@langfuse/otel@5.1.0`、`@langfuse/tracing@5.1.0`
- 项目侧配置：`~/.claude/settings.json` 的 `env` 中 `LANGFUSE_BASE_URL=http://localhost:3000` 等

## 根因分析

不是 Langfuse 代码/配置问题，而是 Docker Desktop 虚拟机磁盘 100% 满，连锁导致日志无法入库：

```
/dev/vda1  24G  23G  13M  100%  /data   ← Docker VM 虚拟磁盘已满
```

链路：

1. Redis 容器内 RDB 快照写盘失败：
   ```
   # Write error while saving DB to the disk(rdbSaveRio): No space left on device
   ```
2. Redis 默认开启 `stop-writes-on-bgsave-error`，写盘失败后进入 `MISCONF` 状态，拒绝一切写命令。
3. Langfuse 的 OTEL 采集链路依赖 Redis（BullMQ 队列）。web 容器 `publishToOtelIngestionQueue` 写入队列失败：
   ```
   Failed to mark project ingestion failure {"source":"public_otel_api","reason":"publish_failed"}
   ```
4. trace 请求能到达 OTEL 接口，但无法入队列 → 不落库。

## 磁盘占用明细（docker system df -v）

| 占用 | 大小 | 说明 |
|------|------|------|
| ClickHouse 数据卷 | 9.49 GB | Langfuse 真实 trace 数据（勿动） |
| Build Cache | 4.47 GB | 可回收 1.67 GB |
| mem0-dev-mem0 镜像 | 2.49 GB | 容器已 Exited 2 周，未运行 |
| mem0-dashboard + pgvector 镜像 | ~0.9 GB | 同上，已停止 |
| ClickHouse 日志卷 | 1.69 GB | — |

## 修复方案

1. 回收构建缓存释放空间：`docker builder prune -f`（释放 1.667 GB）
2. Redis 磁盘从 100% 降到 95%，下一次 BGSAVE 成功（`DB saved on disk`），自动退出 `MISCONF` 状态，恢复写命令。
3. 重启 web + worker 让 BullMQ 干净重连已恢复的 Redis：
   ```bash
   cd /Users/zhouli/langfuse-local/langfuse
   docker compose restart langfuse-web langfuse-worker
   ```

## 验证结果

```
# Redis 恢复
2342:C 14 Nov 2026 13:47:20.370 * DB saved on disk
1:M 14 Nov 2026 13:47:20.402 * Background saving terminated with success

# 磁盘
/dev/vda1  24G  22G  1.3G  95%  /data

# worker 重启后无 MISCONF 报错，ClickHouse 连接正常
2026-11-14T13:50:55.293Z info  Finished upserting Langfuse dashboards and widgets
```

## 后续建议（防复发）

磁盘仍处于 95% 高位，ClickHouse 数据会持续增长，建议：

1. 清理已停用 2 周的 mem0 容器/镜像（约 3.4 GB）：
   ```bash
   docker rm mem0-dev-mem0-1 mem0-dev-mem0-dashboard-1 mem0-dev-postgres-1
   docker rmi mem0-dev-mem0 mem0-dev-mem0-dashboard pgvector/pgvector:pg17
   ```
2. 增大 Docker Desktop 磁盘：Settings → Resources → Disk image size（默认偏小，建议 ≥ 64 GB）。

## 彻底清理记录（2026-11-14 后续）

用户要求清空历史日志 + 其他项目磁盘占用。关键发现：ClickHouse 里 `traces`/`observations`/`scores` 表实际都是 0 行，9.49 GB 数据卷里绝大部分是**孤儿 part 垃圾**（`/var/lib/clickhouse/store/648` 占 8.6 G，是历史 DROP/TRUNCATE 后未物理清理的残留），删卷重建不损失有效数据。

执行：

1. 删卷重建 ClickHouse（释放数据卷 9.49 GB + 日志卷 1.69 GB）：
   ```bash
   docker compose stop clickhouse
   docker compose rm -f clickhouse
   docker volume rm langfuse_langfuse_clickhouse_data langfuse_langfuse_clickhouse_logs
   docker compose up -d clickhouse
   ```
2. 重启 web + worker（注意：Langfuse v4 的 ClickHouse 建表 migration 由 **web** 容器执行，worker 只跑 `[Background Migration]`，所以必须重启 web）：
   ```bash
   docker compose restart langfuse-web langfuse-worker
   ```
3. 清理 mem0：`docker rm -f` 3 容器 + `docker rmi` 3 镜像（2.49G+308M+637M）+ `docker volume rm mem0-dev_postgres_db`。
4. `docker builder prune -f` 再回收 2.798 GB。

最终结果：

```
/dev/vda1  24G  6.4G  16G  29%  /data    ← 从 95% 降到 29%
```

- 17 张表重建，核心表（traces/observations/scores/events_core）均为 0 行
- 6 个 langfuse 容器全部 healthy/running，web/worker 无报错
- mem0 相关容器/镜像/卷全部移除
