#!/usr/bin/env bash
# 部署后端到端用例入口（runtime/deployment.json 的 functionalTests）。
# 平台在全新检出的仓库上执行 functionalTests，不先执行 developerSetupCommands，
# 因此这里在缺少本地依赖时先按锁文件安装，再对 AIDH_SERVICE_WORKDAY_URL 运行 Playwright。
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -z "${AIDH_SERVICE_WORKDAY_URL:-}" ]; then
  echo "缺少环境变量 AIDH_SERVICE_WORKDAY_URL" >&2
  exit 1
fi

if [ ! -x node_modules/.bin/playwright ]; then
  npm ci --no-audit --no-fund
fi

exec node_modules/.bin/playwright test "$@"
