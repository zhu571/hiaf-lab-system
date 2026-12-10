# 安装（gascell 宿主机，root）：
#   useradd --system --home /var/lib/lab-scan-ingest --shell /usr/sbin/nologin labscan
#   install -d -m 700 -o labscan -g labscan /var/lib/lab-scan-ingest /etc/lab-scan-ingest
#   install -d -m 755 /opt/lab-scan-ingest
#   install -m 755 deploy/scan-ingest/scan_ingest.py /opt/lab-scan-ingest/
#   install -m 644 deploy/scan-ingest/requirements.txt /opt/lab-scan-ingest/
#   /usr/bin/python3 -m pip install -r /opt/lab-scan-ingest/requirements.txt
#   install -m 600 -o labscan -g labscan deploy/scan-ingest/config.env.example /etc/lab-scan-ingest/config.env
#   # 编辑 /etc/lab-scan-ingest/config.env：SCAN_PROJECT_ID、SCAN_WATCH_DIR、token 路径
#   install -m 600 -o labscan -g labscan deploy/secrets/service_token.txt /etc/lab-scan-ingest/service_token
#   install -m 644 deploy/scan-ingest/lab-scan-ingest.service /etc/systemd/system/
#   systemctl daemon-reload && systemctl enable --now lab-scan-ingest
#
# 只读验证：确认 NAS 挂载为 ro，且 unit 仅 ReadOnlyPaths=/mnt/mtof。
# 存量导入：
#   sudo -u labscan /usr/bin/python3 /opt/lab-scan-ingest/scan_ingest.py --backfill --dry-run > manifest.json
#   sudo -u labscan /usr/bin/python3 /opt/lab-scan-ingest/scan_ingest.py --backfill
#
# Windows 桥接（无 SMB 凭据时）：
#   GC 数据实际在 \\10.51.12.202\data\DJ\GC\test，Rocky 无该 SMB 凭据，且 SSH 会话
#   看不到 Windows 映射盘 H:。做法：
#   1) Windows 交互会话计划任务把 H:\DJ\GC\test 镜像到 C:\Users\<user>\gc-scans
#   2) Rocky 定时 SSH 到 Windows 触发镜像，并 scp 到 /srv/gc-scans/gc-scans
#   3) lab-scan-ingest 监听 /srv/gc-scans/gc-scans
#   安装：
#   install -m 755 deploy/scan-ingest/gc-scan-pull.sh /usr/local/bin/gc-scan-pull.sh
#   install -m 644 deploy/systemd/gc-scan-pull.service deploy/systemd/gc-scan-pull.timer /etc/systemd/system/
#   systemctl daemon-reload && systemctl enable --now gc-scan-pull.timer
#   需要 root 的 SSH key（默认 /root/.ssh/gc-pull）已加入 Windows
#   C:\ProgramData\ssh\administrators_authorized_keys。
#   Windows 任务需每 5 分钟运行（登录会话内）：
#   robocopy H:\DJ\GC\test C:\Users\<user>\gc-scans /MIR /R:1 /W:1
