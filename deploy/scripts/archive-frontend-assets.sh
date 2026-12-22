#!/usr/bin/env bash
# 归档当前前端构建的 assets 到宿主机历史目录，保留旧哈希 chunk 供已打开旧页面继续懒加载。
# 必须在替换 go-server/static（例如 git pull 到新版本）之前运行。
# 归档目录默认仓库根 .hermes/frontend-assets（需被 server 容器只读可见，且设置
# FRONTEND_ASSET_ARCHIVE_DIR 指向同一路径）；只追加不覆盖已有同名文件。
# 可选保留天数 FRONTEND_ASSET_ARCHIVE_KEEP_DAYS（默认 14；0 表示永不清理），避免归档无限增长。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ARCHIVE_DIR="${FRONTEND_ASSET_ARCHIVE_DIR:-$ROOT/.hermes/frontend-assets}"
SRC_DIR="$ROOT/go-server/static/assets"
KEEP_DAYS="${FRONTEND_ASSET_ARCHIVE_KEEP_DAYS:-14}"

if [ ! -d "$SRC_DIR" ]; then
  echo "archive-frontend-assets: missing $SRC_DIR" >&2
  exit 1
fi

mkdir -p "$ARCHIVE_DIR/assets"
cp -an "$SRC_DIR/." "$ARCHIVE_DIR/assets/"
# 当前构建仍引用的文件刷新归档副本 mtime，避免 git 检出保留的旧 mtime 让它们被保留期立即清理；
# 仅存在于历史归档、当前构建已不再引用的旧哈希文件保持原 mtime，按其年龄正常淘汰。
find "$SRC_DIR" -maxdepth 1 -type f -printf '%f\n' | while IFS= read -r name; do
  touch "$ARCHIVE_DIR/assets/$name"
done
if [ "$KEEP_DAYS" -gt 0 ]; then
  find "$ARCHIVE_DIR/assets" -maxdepth 1 -type f -mtime +"$KEEP_DAYS" -delete
fi
chmod -R a+rX "$ARCHIVE_DIR" 2>/dev/null || true

echo "archive-frontend-assets: $(find "$ARCHIVE_DIR/assets" -maxdepth 1 -type f | wc -l | tr -d ' ') archived files in $ARCHIVE_DIR/assets"
