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

## 4. assistant 工具与写审批

当前状态（2026-12-11，`#339` 已上线并验收）：

- 只读工具 `search_my_sessions`、`search_project_records`：自动放行，按用户/项目 ACL 过滤；
- 写工具只有 `propose_log_entry`：只写 `assistant_tool_calls(status=pending_approval)`，
  不产生业务数据；
- 人工审批：`maintainer`/`admin` 在会话内批准（按原始申请人身份调用 `logs.CreateLog`）
  或拒绝；批准结果写 `result_digest`，重复审批返回 400；
- 设备控制、命令执行、任意 SQL 一律不注册；其他写动作仍走 agent 候选审批链路。

验收步骤（生产，admin 会话）：

```bash
# 1) 建会话 + 一次 run（拿到 run_id）
# 2) 内部登记待审批（SERVICE_TOKEN）
curl -s -X POST http://127.0.0.1:8000/api/v1/assistant/tools/propose-log \
  -H "Authorization: Bearer $(cat deploy/secrets/service_token.txt)" \
  -H 'Content-Type: application/json' \
  -d '{"user_id":"<admin uuid>","project_id":"<project uuid>","content":"...","run_id":"<run id>"}'
# 3) 会话内查看/批准
curl -s "http://127.0.0.1:8000/api/v1/assistant/sessions/<sid>/tool-calls" -H "Authorization: Bearer <jwt>"
curl -s -X POST "http://127.0.0.1:8000/api/v1/assistant/sessions/<sid>/tool-calls/<tcid>/approve" \
  -H "Authorization: Bearer <jwt>" -H "X-CSRF-Token: <t>" -H "Cookie: csrf_token=<t>" \
  -H "Idempotency-Key: $(uuidgen)"
```

- 用户通道写接口需要 CSRF（cookie + header 同值）与 `Idempotency-Key`；
- 服务令牌不能用于审批端点（会被 CSRF/鉴权链拒绝）；
- 长期未处理的 pending 记录可批量 reject，或按 `assistant_tool_calls.status` 查询。

## 5. 扫描源直挂（已决定暂缓）

> **2026-12-11 决定：先不做。** 维持现有链路（Windows 计划任务镜像 + Rocky `gc-scan-pull.timer`
> 每 15 分钟 SSH 拉取）。原因见下面「凭据探测结果」：拿不到 NAS 密码，NAS 也没有免凭据入口。
> 凭据到位或需要时再按本节执行；本节的步骤、验收与回滚保持可用。

现状：GC 扫描文件在 NAS `\\10.51.12.202\data\DJ\GC\test`。当前链路是
Windows 计划任务（`HIAF GC Scan Mirror`，每 5 分钟）复制到 Windows 本地，
Rocky 再通过 `gc-scan-pull.timer`（每 15 分钟，SSH 拉取）同步到
`/srv/gc-scans/gc-scans`。Windows 关机/断网期间源数据不会更新。

目标：Rocky 只读直挂 SMB 共享，删除 Windows 镜像任务与 `gc-scan-pull`。

前置（阻塞项）：需要 NAS 侧只读账号或现有账号的只读凭据——目前没有，
所以本步骤停在这里，其余步骤不受影响。

### 2026-12-11 凭据探测结果（仍未解除）

按用户授权尝试读取 Windows 已保存凭据并直挂，结论是**拿不到密码**：

| 探测项 | 结果 |
|---|---|
| Windows `cmdkey /list` | 有 `Domain:target=10.51.12.202`，用户名 `impmtof` |
| DPAPI `CredRead`（Domain 类型） | 凭据存在，但 `CredentialBlobSize = 0`——只存了用户名，没存密码 |
| Rocky `/etc/lab-cifs.cred`、`/etc/fstab` | 都不存在（从未配置过 SMB 挂载） |
| NAS 端口 | 仅 445 开放；22/21/443/8080 关闭 |
| NFS | `showmount`/`rpcinfo` 均 `Connection refused`（未开 NFS） |
| 匿名 SMB | 会话可建立（Anonymous login successful），`tree connect` 仍 `NT_STATUS_ACCESS_DENIED` |
| `guest%` 空密码 | `NT_STATUS_LOGON_FAILURE` |

因此必须由人提供凭据：重置 `impmtof` 密码（NAS Web 后台），或让管理员新建只读账号，
或把 `/data/DJ/GC/test` 以只读方式单独导出给某账号。拿到用户名+密码后按下面步骤执行即可。

凭据到位后的执行顺序：

```bash
# 1) 凭据文件（root 600，只读挂载）
sudo install -m600 /dev/null /etc/lab-cifs.cred
sudo tee /etc/lab-cifs.cred >/dev/null <<'EOF'
username=<readonly-user>
password=<password>
domain=<domain-or-workgroup>
EOF

# 2) 试挂（先挂到临时点核对内容，再切正式路径）
sudo mkdir -p /mnt/nas-gc-test
sudo mount -t cifs //10.51.12.202/data/DJ/GC/test /mnt/nas-gc-test \
  -o credentials=/etc/lab-cifs.cred,ro,vers=3.0,uid=1000,gid=1000,iocharset=utf8
ls /mnt/nas-gc-test | head        # 应看到 gc*.txt 与 *.txt.png
sudo umount /mnt/nas-gc-test

# 3) 正式挂载点 = 现有 watcher 目录
sudo umount /srv/gc-scans/gc-scans 2>/dev/null || true
sudo mount -t cifs //10.51.12.202/data/DJ/GC/test /srv/gc-scans/gc-scans \
  -o credentials=/etc/lab-cifs.cred,ro,vers=3.0,uid=1000,gid=1000,iocharset=utf8,_netdev
# 写入 /etc/fstab（同上参数，末列 0 0），并用 systemd 生成 mount unit：
sudo systemctl daemon-reload

# 4) 停掉临时链路
sudo systemctl disable --now gc-scan-pull.timer
# Windows 侧停用计划任务 HIAF GC Scan Mirror

# 5) 验收
systemctl status lab-scan-ingest
ls /srv/gc-scans/gc-scans | wc -l        # 与 NAS 实际文件数一致
journalctl -u lab-scan-ingest -n 20      # 无 ENOENT/权限错误
curl -s http://127.0.0.1:8000/api/v1/scans?per_page=1 -H "Authorization: Bearer <jwt>"
```

回滚：`sudo umount /srv/gc-scans/gc-scans`、恢复 `gc-scan-pull.timer` 与 Windows 计划任务；
`scan_ingest.py` 按 hash 去重，重复扫描不会重复入库。

## 6. 前端历史哈希资源归档与旧标签页 404 处理

### 6.1 机制

- 每次前端构建后，Vite 会为大部分懒加载 chunk 生成新的内容哈希；如果新版本部署直接移除旧
  `go-server/static/assets`，已打开的旧标签页点击路由时按旧哈希请求 chunk 会得到 404，表现为
  “点击其它页面没有反应”。`index.html` 若无缓存控制还会被浏览器启发式缓存。
- `server` 通过环境变量 `FRONTEND_ASSET_ARCHIVE_DIR`（`deploy/docker-compose.host-update.yml`
  注入为 `${REPO_ROOT:-/opt/hiaf-lab-system}/.hermes/frontend-assets`，仓库根已只读挂载进容器）
  启用历史 `/assets/` 回退：当前嵌入产物优先；仅当 `/assets/<带扩展名>` 当前缺失且归档中存在时由归档
  返回（`Cache-Control: public, max-age=31536000, immutable`）。当前 `index.html` / SPA fallback
  始终返回嵌入版本并带 `Cache-Control: no-cache, no-store, must-revalidate`；缺失资源 404 带
  `Cache-Control: no-store`，避免 404 被缓存。
- 前端路由兜底（`src/router/chunkError.ts` + `router.onError`）：若懒加载路由 chunk 仍获取失败
  （`Failed to fetch dynamically imported module` / `Importing a module script failed` /
  `Loading chunk ... failed` / `Unable to preload CSS`），自动整页导航到目标路由一次以重新拉取最新
  `index.html` 与当前 chunk；同一目标 10 秒内重复失败不再自动刷新，避免断网或产物损坏时刷新循环。
  隐私模式/受限 iframe 下 `window.sessionStorage` getter 或读写抛 `SecurityError` 时不会中断流程，
  仍尝试一次整页恢复导航。
- `deploy/scripts/archive-frontend-assets.sh` 把当前 `go-server/static/assets` 用 `cp -an` 追加到
  `.hermes/frontend-assets/assets`：只新增不覆盖同名文件、权限 `a+rX`；`FRONTEND_ASSET_ARCHIVE_KEEP_DAYS`
  默认 14 天（0 不清理）清理过期归档。复制后会对当前构建仍引用的每个 asset 名 `touch` 归档副本，
  使其 mtime 刷新为本次部署时刻（避免 git 检出继承的旧 mtime 让当前 vendor/chunk 被 `-mtime +N`
  立即误删）；只存在于历史归档、当前构建已不再引用的旧哈希文件保持原 mtime 并按年龄淘汰。
  `.hermes/update.sh` 已在 `git pull` 前调用该脚本；手工部署也必须先执行它再替换 static。

### 6.2 症状与快速诊断

```bash
# 旧标签页点击路由无响应时：查看是否大量旧哈希 /assets 404（排除 172.18 容器网段内部调用）
docker logs lab-server --since 30m 2>&1 | grep '"status":404' | grep -v 'remote_ip":"172.18' | tail -20

# 核对入口与缓存头
curl -sS -D - -o /dev/null http://127.0.0.1:8000/ | grep -iE '^(HTTP/|cache-control)'
curl -s http://127.0.0.1:8000/ | grep -o 'assets/index-[A-Za-z0-9_-]*\.js' | head -1
curl -sS -o /dev/null -w 'missing=%{http_code}\n' http://127.0.0.1:8000/assets/not-exist-xyz.js

# 核对容器已读取归档目录
docker logs lab-server --since 60m 2>&1 | grep -E 'frontend legacy asset archive (enabled|unavailable)'
ls /opt/hiaf-lab-system/.hermes/frontend-assets/assets | wc -l
```

预期：`/` 为 `no-cache, no-store, must-revalidate`；旧哈希 chunk 为 200；未知 asset 为
`404 + Cache-Control: no-store`；日志含 `frontend legacy asset archive enabled`。

### 6.3 恢复步骤（历史 chunk 被替换后）

```bash
cd /opt/hiaf-lab-system
# 1) 如现场存在历史构建压缩包（如 /tmp/webui-dist-*.tar.gz），并入归档；已归档的直接跳过
mkdir -p .hermes/frontend-assets/assets /tmp/hiaf-archive-recover
for f in /tmp/webui-dist-*.tar.gz; do [ -f "$f" ] && tar -xzf "$f" -C /tmp/hiaf-archive-recover; done
cp -an /tmp/hiaf-archive-recover/assets/. .hermes/frontend-assets/assets/
rm -rf /tmp/hiaf-archive-recover

# 2) 把当前 static 也归档（幂等）
./deploy/scripts/archive-frontend-assets.sh

# 3) 若 server 尚未读取归档：确认 compose 使用 host-update override（含 FRONTEND_ASSET_ARCHIVE_DIR）
docker inspect lab-server --format '{{range .Config.Env}}{{println .}}{{end}}' | grep FRONTEND_ASSET_ARCHIVE_DIR
# 缺失时按正常流程重建/重启 server（会先重建镜像，server 入口嵌入最新 static）
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.lab-app.yml \
  -f deploy/docker-compose.host-update.yml up -d server
sleep 25

# 4) 验收：旧哈希 200、当前 index 200/no-cache、未知 asset 404/no-store
curl -sS -o /dev/null -w 'old=%{http_code}\n' http://127.0.0.1:8000/assets/InstrumentMeasureView-pg26FwUD.js
curl -sS -D - -o /dev/null http://127.0.0.1:8000/ | grep -i '^cache-control'
```

已打开的旧标签页无需刷新即可恢复懒加载；如浏览器此前已缓存旧资源的 404，让用户 `Ctrl+F5`
强制刷新一次。归档仅追加/按保留期清理，不影响数据库与静态嵌入构建；回退风险低。
