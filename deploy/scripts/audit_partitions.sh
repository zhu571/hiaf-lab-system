#!/usr/bin/env bash
# AR-05/AR-02：以 lab 超级用户预建 audit_log 月分区。
# 生产切 DB_USER=lab_app 后，应用侧无 DDL，由本脚本 + systemd timer 负责。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_ROOT/deploy/docker-compose.yml}"
MONTHS="${AUDIT_PARTITION_MONTHS:-13}"

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi

psql_exec() {
  docker compose -f "$COMPOSE_FILE" exec -T postgres psql -U lab -d lab -v ON_ERROR_STOP=1 "$@"
}

base="$(date -u +%Y-%m-01)"
for i in $(seq 0 "$MONTHS"); do
  start="$(date -u -d "$base +$i month" +%Y-%m-%d)"
  end="$(date -u -d "$start +1 month" +%Y-%m-%d)"
  name="audit_log_$(date -u -d "$start" +%Y%m)"
  psql_exec -c "CREATE TABLE IF NOT EXISTS ${name} PARTITION OF audit_log FOR VALUES FROM ('${start}') TO ('${end}');" >/dev/null
  echo "ensured ${name} [${start}, ${end})"
done
