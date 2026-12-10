# 剩余生产操作 Runbook

> 代码侧已完成、等待生产窗口的三项：AR-05 切 `lab_app`、AR-06b 宿主更新演练、存量扫描 backfill。
> 本文只写操作步骤与验收/回滚，不改默认部署。

## 1. AR-05：切换应用账号到 `lab_app`

### 前置

- 已备份：`bash deploy/scripts/backup.sh`
- 数据库迁移已到最新（54）
- 维护窗口内暂停写入

### 步骤

```bash
cd /opt/hiaf-lab-system
docker compose -f deploy/docker-compose.yml up -d postgres
bash deploy/scripts/init_db_roles.sh          # 生成 deploy/secrets/db_app_password.txt（脚本会 chmod 644）
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.lab-app.yml up -d server
```

> **2026-12-04 实测阻塞（已解决）**：`lab_app` 无 DDL，应用内审计分区维护报
> `permission denied for schema public`。现改为：`lab_app` 下 server 跳过应用内维护，
> 由宿主 `lab-audit-partitions.timer` 以 `lab` 预建未来 13 个月分区；timer 每日 03:30。
> 同日实测第二个问题：`init_db_roles.sh` 生成的密码文件默认 600 root，容器内 uid 1000
> 读不到，server 报 `secret not found`；脚本已改为 `chmod 644`。
>
> **2026-12-04 已切**：`DB_USER=lab_app`，server healthy，日志
> `audit partition maintenance delegated to host timer`，当前/未来分区已预建。

### 验收

- `/health` 200
- 登录、日志新增/编辑、审计列表、附件上传/下载、scans 列表、ask 查询
- 审计链校验：`GET /api/v1/audit/verify`
- 日志无 `permission denied`、无 `role "lab_app" does not exist`
- `psql` 以 lab_app 连接后：
  - `INSERT/SELECT` 业务表成功
  - `CREATE TABLE` 失败
  - `UPDATE audit_log` / `DELETE` / `TRUNCATE` 失败

### 回滚

```bash
docker compose -f deploy/docker-compose.yml up -d server   # DB_USER 回到 lab
```

`lab_app` 角色和密码文件保留，不影响回滚。

## 2. AR-06b：宿主侧更新执行器演练

> **2026-12-04 实机状态**：`lab-update` 用户/二进制、dispatcher、systemd 单元、HMAC key 已安装；
> `lab-update.path` 已 enable，server 已用 host-update override 切到 `UPDATE_ENGINE=host`
> （无 docker.sock，DB_USER=lab_app）。dry-run 请求经 path 自动触发的 dispatcher 成功（rc=0，done 已写）。
> 尚未做真实（非 dry-run）重建演练，建议维护窗口补一次。
>
> **2026-12-10 真实演练成功**：用 `--force` 经 systemd path 触发全量重建，
> `b601051 → b601051`，postgres/influxdb/grafana/ntfy/epics/ioc/server/py-agent 全部健康，
> schema 54，更新后仍为 `DB_USER=lab_app`、`UPDATE_ENGINE=host`、无 docker.sock，
> `UPDATE_COMPOSE_FILES` 三文件生效，`scans=424` 未丢。
>
> 演练中修复：`.hermes/backups` 需 lab-update 组写；`.git` 需 ACL + 默认 ACL 才能 fetch；
> `deployed-sha` 需组写。
>
> 注意：`--force` 在“有文件变更但无受影响服务”（例如仅 docs）时仍会走“无服务需要更新”，
> 不会全量重建；本次通过“当前 HEAD 无 diff + --force”触发。
>
> 实机额外修复：`/opt/hiaf-lab-system` 是 `/home/gascell/...` 符号链接且 home 为 700，需要
> `setfacl -m u:lab-update:x /home/gascell`；`.git` 需给 lab-update ACL 才能 fetch；unit 需
> `DOCKER_CONFIG`、`GIT_CONFIG_GLOBAL`、`GIT_SSH_COMMAND` 三个环境变量；`lab-update.lock` 需组写；
> 详见 `deploy/systemd/README.md` §6。
>
> 非阻塞警告：`prometheus` 不在更新器硬编码服务列表，健康检查可能漏掉它。

### 前置

- 只在一台非关键节点先演练，或维护窗口
- 已安装 `deploy/systemd/lab-update.path`、`lab-update-dispatch.service`、`lab-update-dispatch.sh`
- `lab-update` 二进制可执行，`UPDATE_ENGINE=host`

### 步骤

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now lab-update.path

# 触发一次更新请求（由 server 生成 request JSON 时同路径）
ls -l /opt/hiaf-lab-system/.hermes/update-requests/

# 观察
journalctl -u lab-update-dispatch -f
ls -l /opt/hiaf-lab-system/.hermes/update-requests/processed/
cat /opt/hiaf-lab-system/.hermes/updates/lab-update-*.done 2>/dev/null || true
ls -l /opt/hiaf-lab-system/.hermes/updates/
```

### 验收

- request 被消费并移入 `processed/`
- `done` 文件写入，`exit_code=0`
- server `/health` 200，新版本号正确
- 取消路径：写 `.cancel` 后 request 归档但不执行

### 回滚

```bash
sudo systemctl disable --now lab-update.path
export UPDATE_ENGINE=go
docker compose -f deploy/docker-compose.yml up -d server
```

## 3. 存量扫描 backfill（369 对）

> **2026-12-09 已完成**：GC 源实际在本机 Windows `H:` → `\\10.51.12.202\data\DJ\GC\test`，
> 共 **424** 个 `gc*.txt` + 424 个同名 `.txt.png`；NFS `10.51.12.231` 的 `raid5/daq_data`
> 不含 GC 数据。主机无该 SMB 共享凭据，本次用 Windows 侧只读复制到 staging 后 backfill：
> 424 条全部 `success`，0 缺失 PNG，DB `scans=424`，`lab-uploads/scans` 约 18M；重复 dry-run
> 显示 424 条 `already_ingested`。staging 与临时 NAS 挂载已清理，manifest/state 保留在
> `/home/gascell/gc-*.json`。
>
> 另外修复：LabVIEW PNG 实际命名为 `<name>.txt.png`，原脚本只找 `<name>.png`；PR #329 已修正。
>
> 持续 watcher 仍需把 `\\10.51.12.202\data\DJ\GC\test` 以只读方式挂到主机
> （需要 SMB 凭据），或由 Windows 侧同步到主机只读目录。

### 前置

- NAS 已挂载，`SCAN_WATCH_DIR` 指向导出目录
- `SCAN_PROJECT_ID`、`SERVICE_TOKEN_FILE` 已配置
- 先跑 dry-run，禁止直接全量

### 步骤

```bash
sudo -u labscan /usr/bin/python3 /opt/lab-scan-ingest/scan_ingest.py --backfill --dry-run \
  > /opt/lab-backups/scan-backfill-manifest-$(date +%F).json

# 核对：count、has_png、format、already_ingested
jq '{count, missing_png: [.files[] | select(.has_png|not)] | length}' \
  /opt/lab-backups/scan-backfill-manifest-$(date +%F).json

# 确认后执行；state 断点续跑
sudo -u labscan /usr/bin/python3 /opt/lab-scan-ingest/scan_ingest.py --backfill
```

### 验收

- manifest count 与 NAS 实际 txt 数一致
- 预期 369 对中有 png 的比例符合导出规范；orphan 单独记录
- 重复执行不会重复入库（`already_ingested=true`）
- 抽样 `GET /api/v1/scans/{id}` 与文件下载

### 回滚

- 不删库：作废错误 scan（`status=voided`），保留审计
- 需要重跑：删除对应 state 条目或调整 `SCAN_STATE_FILE`，服务端按 hash 去重

## 4. assistant tool call / 审批中断

当前状态：未实现。原因：

- LightAgent 0.9.4 支持工具循环与 `tool_guardrails`，但没有内置“暂停-人工审批-恢复”协议；
- 需要先确定工具清单（只读检索/写候选）、审批人、超时与审计字段；
- 现有写动作已由 agent 候选审批链路覆盖，assistant 仍保持“无工具、无写动作”。

决策前不接工具，避免绕过候选审批和审计边界。
