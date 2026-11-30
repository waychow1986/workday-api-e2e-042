# 第 2 轮证据说明与复现步骤

所有操作针对测试环境 `$AIDH_SERVICE_WORKDAY_URL`（候选 34f2b9b），北京时间 2026-12-01。账号写作 `<维护人测试账号>` / `<非维护人测试账号>`；口令、会话 Cookie 不写入任何证据。

- `00-env/initial-state.json`：开始时各年状态与条目（维护接口读取），是所有预期值的推算依据。
- 查询类（AC1、AC2、AC6–AC11、AC13、AC14）：不带凭据 `GET /api/days/{date}`、`/api/days?start=&end=`、`/api/workdays/next?date=`、`/api/workdays/nth?date=&n=`；每个 JSON 含请求、状态码、响应体、预期与 `matchesExpected`。
- AC12：`access-control.json`——未登录、伪造 Cookie、非维护人调全部维护接口；编码 / 变形路径（Node `https` 原样发送）；TLS 原始连接发送 absolute-form 请求行；前后数据快照。`ui-not-logged-in-and-login.txt`——浏览器未登录与登录失败的页面文字和页面收到的接口响应。
- AC3/AC4：浏览器登录 → `/years/2026` →“＋ 新增”录 12-09 放假“国庆节”→ 点日历 12-12 录调休“国庆节”→ 校验错误 → 保存前查询 → 保存 → 查询。`AC3/ui-steps-and-queries.txt`。
- AC5：同页修改 12-09 名称、删除 12-12、补录 12-10 → 筛选 → 390 宽截图 → 保存前查询 → 保存 → 查询、区间、推算 → 修改历史。`AC5/ui-steps-and-queries.txt`。
- 2027 只有草稿时的查询、首次保存与空年份确认框（只看不确认）、放弃：`LF-008/ui-steps-2027.txt`。
- 390 宽明细表横向滚动、录入框、保存确认框（随后放弃草稿）：`LF-006/mobile-steps.txt`。
