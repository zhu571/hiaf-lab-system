#!/usr/bin/env bash
# AR-06b dispatcher 冒烟：不依赖 systemd/真实 lab-update，用 fake runner 验证
# 请求处理、processed 归档与 done 文件约定。
set -euo pipefail

ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT
REQ_DIR="$ROOT/requests"
UPD_DIR="$ROOT/updates"
mkdir -p "$REQ_DIR" "$UPD_DIR"

cat > "$ROOT/lab-update" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
req="${2:?request path required}"
sid="$(basename "$req" .json)"
base="$(dirname "$req")"
upd="$base/../updates"
echo "fake run $sid" > "$upd/lab-update-$sid.log"
printf '{"exit_code":0}' > "$upd/lab-update-$sid.done"
FAKE
chmod +x "$ROOT/lab-update"

printf '{"session_id":"sess_1"}' > "$REQ_DIR/sess_1.json"
UPDATE_REQUEST_DIR="$REQ_DIR" LAB_UPDATE_BIN="$ROOT/lab-update" \
  bash deploy/systemd/lab-update-dispatch.sh

test -f "$REQ_DIR/processed/sess_1.json" || { echo "request not archived" >&2; exit 1; }
test -f "$UPD_DIR/lab-update-sess_1.done" || { echo "done marker missing" >&2; exit 1; }
test ! -e "$REQ_DIR/sess_1.json" || { echo "request not consumed" >&2; exit 1; }

printf '{"session_id":"sess_2"}' > "$REQ_DIR/sess_2.json"
printf 'cancel' > "$REQ_DIR/sess_2.json.cancel"
UPDATE_REQUEST_DIR="$REQ_DIR" LAB_UPDATE_BIN="$ROOT/lab-update" \
  bash deploy/systemd/lab-update-dispatch.sh

test -f "$REQ_DIR/processed/sess_2.json" || { echo "cancel request not archived" >&2; exit 1; }
test ! -e "$UPD_DIR/lab-update-sess_2.done" || { echo "canceled request should not run" >&2; exit 1; }

echo "dispatch smoke OK"
