#!/bin/bash
# 从 Windows 交互会话的本地镜像拉取 GC 扫描，再交给 lab-scan-ingest。
# Windows 侧任务负责 H: -> C:\Users\<user>\gc-scans 的镜像（H: 只在交互会话可见）。
set -euo pipefail

KEY="${GC_SYNC_KEY:-/root/.ssh/gc-pull}"
TARGET="${GC_SYNC_TARGET:-47997@10.51.12.233}"
REMOTE_DIR="${GC_SYNC_REMOTE_DIR:-C:/Users/47997/gc-scans}"
DEST="${GC_SYNC_DEST:-/srv/gc-scans}"
TASK="${GC_SYNC_WINDOWS_TASK:-HIAF GC Scan Mirror}"

ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=10 "$TARGET" \
  "schtasks /Run /TN \"$TASK\"" >/dev/null 2>&1 || true
sleep 15

rm -rf "$DEST/gc-scans.new"
mkdir -p "$DEST/gc-scans.new"
scp -r -p -i "$KEY" -o BatchMode=yes -o ConnectTimeout=10 \
  "$TARGET:$REMOTE_DIR" "$DEST/gc-scans.new/"
rm -rf "$DEST/gc-scans"
mv "$DEST/gc-scans.new/gc-scans" "$DEST/gc-scans"
rmdir "$DEST/gc-scans.new"
chmod -R a+rX "$DEST/gc-scans"
