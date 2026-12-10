# 核验操作步骤（可复现）

环境：`AIDH_SERVICE_WORKDAY_URL`（测试环境 workday，候选 5df9da4），2026-12-10 05:25–05:35 UTC。驱动：仓库外临时 Playwright 脚本（Chromium，TLS 校验开启），用后删除。

## S-AC1 已部署环境的 /healthz
1. `curl -i $AIDH_SERVICE_WORKDAY_URL/healthz`，间隔 2 秒共 3 次 → 均 `HTTP/2 200`，体 `{"status":"ok"}`（`ac1-healthz-curl.txt`）。
2. Chromium 1440×900 与 390×844 打开 `/healthz` → 200，页面显示 `{"status":"ok"}`（`ac1-healthz-desktop.png`、`ac1-healthz-mobile.png`；数据见 `ac5-regression-api.json` 前几项）。
3. 维护回归流程结束时再次请求 `/healthz` → 200 `{"status":"ok"}`（`ac5-regression-maintain.json` 末项）。

## S-AC5 查询接口、维护接口、页面回归（FR-030）
1. 匿名请求查询接口：单日、区间、下一个工作日、第 N 个工作日、不存在的日期、n=0、区间 368 天、未录入年份、匿名访问维护接口、未知 /api 路由（`ac5-regression-api.json`）。
2. 1440 与 390 两种宽度打开 `/api-docs`、`/years`，记录 scrollWidth 与截图（`ac5-page-*.png`）。
3. 以 `/login` 页面用非维护人测试账号登录 → 403 NOT_MAINTAINER，页面显示提示（`ac5-login-non-maintainer.png`）。
4. 以维护人测试账号登录 → 200（`ac5-login-maintainer.png`）；`GET /admin/api/years`；选无草稿的 2027 年（unrecorded）；
   在草稿中新增 2027-03-18 节假日放假“核验临时” → 200，重读可见 draftState=added；查询接口仍回 404 YEAR_NOT_RECORDED（草稿不影响查询）；年页面截图（`ac5-year-before-desktop.png`、`ac5-year-draft-desktop.png`）；
   不合格录入 → 422 ENTRY_INVALID；过期 draftRevision 放弃 → 409 DRAFT_CHANGED；按当前 draftRevision 放弃 → 200，hasDraft=false，计数与开始前一致（测试数据已清理）。全部见 `ac5-regression-maintain.json`。
