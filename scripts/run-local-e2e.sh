#!/usr/bin/env bash
# 在本机新库实例上跑全部端到端用例（计划 §6.6）：
#   用 dev 库建随机名 schema → 随机生成两个测试账号口令并现场生成 MAINTAINER_ACCOUNTS →
#   在 localhost 随机端口启动 dist/src/server.js → 设置 E2E_FRESH_INSTANCE=1 跑 playwright →
#   结束时（含失败）停服务并删除 schema。口令与连接信息不输出。
set -euo pipefail

cd "$(dirname "$0")/.."

for v in AIDH_DEP_POSTGRES_HOST AIDH_DEP_POSTGRES_DATABASE AIDH_DEP_POSTGRES_USERNAME AIDH_DEP_POSTGRES_PASSWORD; do
  if [ -z "${!v:-}" ]; then echo "缺少环境变量 $v" >&2; exit 1; fi
done

if [ ! -f dist/src/server.js ]; then npm run build; fi

SCHEMA="e2e_$(node -e 'console.log(require("crypto").randomBytes(6).toString("hex"))')"
PORT="$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
LOG="$(mktemp -t workday-e2e-XXXXXX.log)"
SERVER_PID=""

cleanup() {
  status=$?
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
  node scripts/local-schema.mjs drop "$SCHEMA" || true
  if [ $status -ne 0 ] && [ -s "$LOG" ]; then echo "—— 服务日志（最后 40 行）——" >&2; tail -n 40 "$LOG" >&2; fi
  rm -f "$LOG"
  exit $status
}
trap cleanup EXIT

node scripts/local-schema.mjs create "$SCHEMA"

rand() { node -e 'console.log(require("crypto").randomBytes(18).toString("base64url"))'; }
MAINT_PW="$(rand)"
NON_PW="$(rand)"
MAINT_HASH="$(printf '%s\n' "$MAINT_PW" | node dist/src/tools/hash-password.js)"
NON_HASH="$(printf '%s\n' "$NON_PW" | node dist/src/tools/hash-password.js)"
ACCOUNTS="[{\"account\":\"e2e-maintainer\",\"name\":\"测试维护人\",\"passwordHash\":\"$MAINT_HASH\",\"maintainer\":true},{\"account\":\"e2e-viewer\",\"name\":\"测试非维护人\",\"passwordHash\":\"$NON_HASH\",\"maintainer\":false}]"

AIDH_SECRET_MAINTAINER_ACCOUNTS="$ACCOUNTS" WORKDAY_DB_SCHEMA="$SCHEMA" PORT="$PORT" LOG_LEVEL=warn \
  node dist/src/server.js >"$LOG" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 60); do
  if curl -fsS "http://localhost:$PORT/healthz" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then echo "服务启动失败" >&2; exit 1; fi
  sleep 0.5
done
curl -fsS "http://localhost:$PORT/healthz" >/dev/null

export AIDH_SERVICE_WORKDAY_URL="http://localhost:$PORT"
export AIDH_SECRET_E2E_MAINTAINER_ACCOUNT="e2e-maintainer"
export AIDH_SECRET_E2E_MAINTAINER_PASSWORD="$MAINT_PW"
export AIDH_SECRET_E2E_NON_MAINTAINER_ACCOUNT="e2e-viewer"
export AIDH_SECRET_E2E_NON_MAINTAINER_PASSWORD="$NON_PW"

RUNS="${E2E_CONCURRENT_RUNS:-1}"
if [ "$RUNS" = "1" ]; then
  E2E_FRESH_INSTANCE=1 npx playwright test "$@"
else
  # 模拟平台准备测试环境时的做法：多组端到端命令同时对同一实例运行，各有自己的 TMPDIR 与结果目录。
  # 新库专用用例（E2E_FRESH_INSTANCE）只在单组运行时执行。
  PIDS=()
  for i in $(seq 1 "$RUNS"); do
    RUN_TMP="$(mktemp -d -t workday-e2e-run-XXXXXX)"
    TMPDIR="$RUN_TMP" npx playwright test --output "$RUN_TMP/test-results" "$@" >"$RUN_TMP/out.log" 2>&1 &
    PIDS+=("$!:$RUN_TMP")
  done
  FAILED=0
  for entry in "${PIDS[@]}"; do
    pid="${entry%%:*}"; dir="${entry#*:}"
    if wait "$pid"; then echo "—— 并发组 $dir：通过 ——"; else FAILED=1; echo "—— 并发组 $dir：失败 ——"; fi
    grep -E '✓|✘|passed|failed|Error:' "$dir/out.log" || true
    rm -rf "$dir"
  done
  exit $FAILED
fi
