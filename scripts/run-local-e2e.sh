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

AIDH_SERVICE_WORKDAY_URL="http://localhost:$PORT" \
AIDH_SECRET_E2E_MAINTAINER_ACCOUNT="e2e-maintainer" \
AIDH_SECRET_E2E_MAINTAINER_PASSWORD="$MAINT_PW" \
AIDH_SECRET_E2E_NON_MAINTAINER_ACCOUNT="e2e-viewer" \
AIDH_SECRET_E2E_NON_MAINTAINER_PASSWORD="$NON_PW" \
E2E_FRESH_INSTANCE=1 \
  npx playwright test "$@"
