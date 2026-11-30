# 证据说明与复现步骤

所有操作针对测试环境 `$AIDH_SERVICE_WORKDAY_URL`，北京时间 2026-12-01。账号写作 `<维护人测试账号>`（`AIDH_SECRET_E2E_MAINTAINER_ACCOUNT`）与 `<非维护人测试账号>`；口令、会话 Cookie 不写入任何证据；登录页截图中账号输入框已遮盖。

- `00-env/initial-state.json`：开始时各年状态与 2026 年条目（维护接口读取）。
- 查询类（AC1、AC2、AC6–AC11、AC13、AC14）：不带凭据 `GET /api/days/{date}`、`/api/days?start=&end=`、`/api/workdays/next?date=`、`/api/workdays/nth?date=&n=`；每条 JSON 中有请求、状态码、响应体、预期与 `matchesExpected`。预期由“开始时读取的已保存安排 + FR-001 规则”逐日推算。
- AC3/AC4：浏览器登录 → `/years/2026` →“＋ 新增”录 2026-12-16 节假日放假“国庆节”→ 点日历 2026-12-19 录调休上班“国庆节”→ 保存前查询 → “保存并生效”→“确认保存并生效”→ 查询。`AC3/ui-steps-and-queries.json`。
- AC5：同页“修改 2026-12-16”改名“测试改名”→“删除 2026-12-19”→“＋ 新增”补录 2026-12-22 放假“补录测试”→ 保存前查询 → 保存 → 查询；修改历史按日期查看。`AC5/ui-steps-and-queries.json`。
- AC12：未登录打开 `/years`、`/years/2026`、`/history`；口令错、非维护人登录；未登录与非维护人直接调全部写接口。`AC12/access-control.json`。
- 2027 只有草稿（未保存）时的查询、首次保存与空年份确认框（只看不确认）、放弃修改：`LF-009/ui-steps.json`。
