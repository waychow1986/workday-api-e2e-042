# 工作日查询服务 独立测试报告（第 9 步 · 第 2 轮）

- 本轮：`recheck.round = 2`，`items = null`，`verificationScope = full`，即对新候选全部条目重验；第 1 轮结论不沿用。本轮证据全部在 `evidence/r2/` 下（`evidence/` 下其他目录是第 1 轮留下的，本轮结论不引用）。
- 本轮改动（据实现报告“返工（AI 评审退回）”）：维护接口的登录检查改为按命中的路由判断，修复“编码过的地址、带主机名的完整地址可绕过登录”的问题；查询接口的 `no-store` 判断同样处理。因此 AC12 加测了这些绕过方式。
- 测试环境：`AIDH_SERVICE_WORKDAY_URL`（服务 `workday`，候选提交 34f2b9b，镜像 `workday@sha256:98b94cdb…`），健康检查 200。北京时间 2026-12-01，可新建年份 2025–2028。
- 依据：意图第 5 版 AC1–AC14、规格 `spec.md`（FR、BR、S1–S5、观感检查点 LF-001–LF-010）、已批准原型第 3 轮、编码计划 §4 接口契约与 §6 可测性约定。不看实现代码。
- 方法：查询接口用不带任何头与 Cookie 的 HTTP 请求（Playwright `APIRequestContext`、`curl`、Node `https`/`tls` 原始请求）；维护操作在 Chromium 页面上亲手完成；页面在 1440 与 390 宽各截图并逐张打开查看；原型用同一浏览器在 1440 宽渲染后对照。临时脚本在仓库外（`/tmp/wt`），用完即弃。
- 测试身份：`AIDH_SECRET_E2E_MAINTAINER_*`、`AIDH_SECRET_E2E_NON_MAINTAINER_*` 均已注入。证据中写作“<维护人测试账号>”“<非维护人测试账号>”，口令与会话令牌不写入证据；登录页截图的账号框已遮盖或为空。
- 环境初始状态（开始时经维护接口读取）：2025、2028 已录入（0 条）；2026 已录入 16 条（劳动节 05-01…05-04、05-06，中秋调休 09-27，国庆 10-01…10-07，12-16“测试改名”，12-22“补录测试”，元旦 12-31，均为此前运行留下）；2027 未录入（可新建）；2024、2029 及以外不可新建，永远未录入。见 `evidence/r2/00-env/initial-state.json`。预期值都按这份已保存安排与 FR-001 规则推算。

## 要判定的条目与预期结果

| 编号 | 考什么 | 风险 | 预期结果（测前写定） |
|---|---|---|---|
| AC1 | 已录入年份的周一至周五（未录为放假）→ 是工作日、普通工作日 | 高 | 2026-11-30、12-04、05-05（劳动节中间未录入的周二）、12-21、2025-06-02、2028-03-01 → `isWorkday=true`、`type=workday`、`holidayName=null` |
| AC2 | 已录入年份的周六日（未录为调休）→ 不是工作日、周末 | 高 | 2026-11-28、11-29、09-26、12-19、2025-06-07、2028-01-02 → `false`、`weekend`、`null` |
| AC3 | 页面录入周一至周五为节假日放假后查询 | 高 | 页面把 2026-12-09（周三）录为放假“国庆节”；草稿时查询仍为 `workday`；保存后 → `false`、`holiday`、“国庆节” |
| AC4 | 页面录入周六日为调休上班后查询 | 高 | 点日历 2026-12-12（周六）录调休“国庆节”；保存后 → `true`、`adjusted_workday`、“国庆节”；录在周五被拒 |
| AC5 | 修改 / 删除 / 补录后按新安排返回，不重新发布 | 高 | 12-09 改名“二轮改名”、删 12-12、补录 12-10（周四）放假“二轮补录”；保存前查询不变；保存后分别为 `holiday`/二轮改名、`weekend`/null、`holiday`/二轮补录；next(12-08)=12-11 |
| AC6 | 未录入年份 → “该年安排未录入” | 高 | 2027-01-04、2027-06-05、2029-03-01、2024-02-29、1999-10-01 → 404 `YEAR_NOT_RECORDED`，`years` 为该年，无结论字段 |
| AC7 | 区间查询逐日一致；跨未录入年份整体报未录入 | 高 | 2026-09-25…10-10：16 天、工作日 7 天，逐日与单查相同；跨 2027 / 2029 → `YEAR_NOT_RECORDED`，无 `days`；366 天可、367 天 `RANGE_TOO_LONG`；开始晚于结束 `START_AFTER_END` |
| AC8 | 下一个工作日（跳放假、计调休） | 高 | next(2026-09-30)=10-08；next(09-25)=09-27（调休）；next(04-30)=05-05；next(12-04)=12-07；next(12-15)=12-17（跳 12-16 放假）；next(2024-12-31)=2025-01-01；next(2027-12-31)=2028-01-03 |
| AC9 | 第 N 个工作日，从次日起数 | 高 | nth(2026-11-30,3)=12-03（周四）；nth(09-25,3)=09-29；nth(09-29,3)=10-09；nth(04-29,4)=05-08；nth(12-14,5)=12-23；nth(x,1)=next(x)；N 为 0、-1、1.5、abc、367、空、03、+3、1.0、1e2、缺失 → `INVALID_N` |
| AC10 | 推算用到未录入年份 → 未录入 | 高 | next(2026-12-30)、nth(12-30,1)、nth(12-24,5)、nth(12-31,1) → `[2027]`；next(2028-12-29)、nth(2028-12-28,5) → `[2029]`；对照 nth(12-24,4)=12-30 正常 |
| AC11 | 不带凭据调四类查询都有结果 | 中 | 无 Cookie、无 Authorization 的四个端点均 200 |
| AC12 | 只有指定维护人可增改删 | 高 | 未登录页面只见“请先登录”；未登录 / 伪造 Cookie / 非维护人 / **编码地址与带主机名的完整地址** 调维护接口全部 401/403、数据不变；口令错与非维护人在登录框提示；维护人登录可操作 |
| AC13 | 不存在 / 空 / 非日期 → 明确错误 | 高 | 2026-02-30、2025-02-29、13 月、00 月、“明天”、20261001、2026-1-1、abc、空格、0000-01-01、空 → 400 `INVALID_DATE`，无结论；区间与推算同；2028-02-29 合法 |
| AC14 | 两个调用方同一时刻查同一日期结论相同 | 中 | 两个独立上下文对 6 个日期各并发 20+20 次，每个日期只有 1 种响应 |
| LF-001 | 登录页 | 中 | 对照原型 login.html（含两种错误状态） |
| LF-002 | 年份列表表格、状态与彩色标签 | 中 | 对照原型 years.html |
| LF-003 | 列表上方入口；空状态 | 中 | 对照原型 years.html；空状态在本环境无法重现（编码计划 §6.3） |
| LF-004 | 年度编辑页顶部与横幅 | 中 | 对照原型 year.html |
| LF-005 | 全年日历与配色 | 中 | 对照原型 year.html |
| LF-006 | 明细表汇总、筛选与草稿标记 | 中 | 对照原型 year.html&demo=dirty |
| LF-007 | 录入框与校验错误 | 中 | 对照原型 year.html&demo=add / error |
| LF-008 | 删除与保存确认框 | 中 | 对照原型 year.html |
| LF-009 | 修改历史页 | 中 | 对照原型 history.html |
| LF-010 | 未登录锁形提示 | 中 | 对照原型 year.html&demo=readonly |

## 逐条结论

### AC1 普通工作日 —— 达标（met）
- 操作：不带凭据 `GET /api/days/{date}`，6 个日期（见上表）。
- 结果：全部 200，`isWorkday=true`、`type=workday`、`typeName=普通工作日`、`holidayName=null`，与推算逐字段相同（`matchesExpected: true`）。
- 证据：`evidence/r2/AC1/query-responses.json`

### AC2 周末 —— 达标（met）
- 结果：6 个周六日全部 200，`false`、`weekend`、`周末`、`null`。对照：已录为放假的周六 2026-10-03 → `holiday`/国庆节；已录为调休的周日 09-27 → `adjusted_workday`/中秋节（同文件 `AC2_contrast`）。
- 证据：`evidence/r2/AC2/query-responses.json`

### AC6 未录入年份 —— 达标（met）
- 结果：5 个日期全部 404 `YEAR_NOT_RECORDED`，`years` 为 [2027]/[2029]/[2024]/[1999]，说明如“2027 年安排未录入，无法判断 2027-01-04 是不是工作日。”，无 `isWorkday`/`type`。2027-06-05 为周六，也没有按周末回答。
- 证据：`evidence/r2/AC6/query-responses.json`

### AC7 区间查询 —— 达标（met）
- 结果：
  - 2026-09-25…10-10 `count=16`、`workdayCount=7`；另 04-28…05-10（13 天）、跨年 2025-12-29…2026-01-04、单日区间 12-05、12-14…12-23：每一天都与单日查询的响应体逐字段相同，首尾与条数正确。
  - 2026-12-28…2027-01-05、2027-12-30…2028-01-03 → 404 `YEAR_NOT_RECORDED` `[2027]`，“区间里有 2027 年的日期，该年安排未录入，本次不返回任何一天的结果。”；2028-12-30…2029-01-02 → `[2029]`；均无 `days`。
  - 2025-06-01…2026-06-01（366 天）200、366 条；…2026-06-02（367 天）400 `RANGE_TOO_LONG`（`days=367`、`maxDays=366`）；开始晚于结束（差 10 天、差 1 天）400 `START_AFTER_END`。
- 证据：`evidence/r2/AC7/query-responses.json`

### AC8 下一个工作日 —— 达标（met）
- 结果：8 组全部与预推算一致，包括 next(2026-09-30，国庆前最后一个工作日)=10-08（`skippedNonWorkdays=7`）、next(09-25)=09-27（`resultDay.type=adjusted_workday`）、next(12-15)=12-17、next(2024-12-31)=2025-01-01（给出日期本身在未录入年份不影响，FR-034）。
- 证据：`evidence/r2/AC8/query-responses.json`

### AC9 第 N 个工作日 —— 达标（met）
- 结果：10 组全部与预推算一致（nth(2026-11-30,3)=12-03 周四；nth(09-25,3)=09-29 计入调休；nth(09-29,3)=10-09 跨国庆；nth(12-14,5)=12-23 跳 12-16、12-22 放假；nth(2025-01-01,366)=2026-06-02）。6 个日期 N=1 与 next 的 `result`、`resultDay` 完全相同。N 为 0、-1、1.5、abc、367、空、03、+3、1.0、1e2、缺失时全部 400 `INVALID_N`，无结果；N=366 合法（推到 2027 报 `YEAR_NOT_RECORDED` 而不是 `INVALID_N`）。
- 证据：`evidence/r2/AC9/query-responses.json`

### AC10 推算用到未录入年份 —— 达标（met）
- 结果：next(2026-12-30)（12-31 元旦放假，需看 2027-01-01）、nth(12-30,1)、nth(12-24,5)、nth(12-31,1) → 404 `[2027]`；next(2028-12-29)、nth(2028-12-28,5) → `[2029]`；均无 `result`。对照 nth(2026-12-24,4)=12-30 正常返回。
- 证据：`evidence/r2/AC10/query-responses.json`

### AC11 不带凭据可查询 —— 达标（met）
- 结果：新建的请求上下文（0 个 Cookie、无 Authorization）与 `curl` 分别调单日、区间、下一个、第 N 个工作日，全部 200 并返回结论，响应带 `cache-control: no-store`。
- 证据：`evidence/r2/AC11/query-responses.json`、`evidence/r2/AC11/curl-no-credentials.txt`

### AC13 日期不合法 —— 达标（met）
- 结果：单日查询 12 种不合法写法（含 `/api/days/` 空）全部 400 `INVALID_DATE`，说明如“日期不存在：2026-02-30。”“日期格式不对：“明天”。请用 YYYY-MM-DD，例如 2026-10-01。”“缺少日期 start。”，无 `isWorkday`；区间 start/end、推算 date 为不存在、空、缺失、“明天”、`2026/10/01`、abc 时同样 400 `INVALID_DATE`、无结果。对照 2028-02-29 合法。
- 观察（与第 1 轮相同，不影响判定）：单日查询把 `2026/10/01` 写进路径（或 `%2F` 编码，入口先 307 解码）时返回 404 `NOT_FOUND`“没有这个接口。”，仍是明确错误、无结论，但不是 `INVALID_DATE`。见 `evidence/r2/AC13/encoded-and-slash-paths.txt`。
- 证据：`evidence/r2/AC13/query-responses.json`、`evidence/r2/AC13/encoded-and-slash-paths.txt`

### AC14 同一时刻查询结论相同 —— 达标（met）
- 结果：调用方 A、B 两个独立上下文对 2026-10-01、09-27、12-02、12-05、12-16、2027-01-04 各并发 20+20 次，每个日期 40 个响应只有 1 种（状态码与响应体完全相同）。
- 证据：`evidence/r2/AC14/query-responses.json`

### AC12 只有指定维护人可修改 —— 达标（met）
- 未登录页面：1440 与 390 宽打开 `/years`、`/years/2026`、`/history` 只显示锁形“请先登录”、说明与“去登录”，页面文字无任何节日数据；页面拿到的维护接口响应全部 401 `NOT_LOGGED_IN`、不含安排（`ui-not-logged-in-and-login.txt`）。
- 登录：维护人账号 + 错误口令 → 登录框内“账号或密码不对，请重新输入。”，口令框清空；不存在的账号同为 401 `INVALID_CREDENTIALS`；非维护人账号 + 正确口令 → “你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。”，接口 403 `NOT_MAINTAINER`，不下发 Cookie，随后打开 `/years` 仍是“请先登录”。
- 直接调接口：未登录调 9 个维护接口（读年份 / 年度 / 历史、新增、修改、删除、保存、放弃、会话）全部 401；伪造 `wd_session` Cookie 5 个接口 401；非维护人登录后同样 9 个全部 401。
- **本轮重点（AI 评审退回的绕过方式）**：未登录用原始路径发送 `/admin/%61pi/years`、`/admin/%61pi/history`、`/%61dmin/api/years/2026`、`/admin/api/%79ears/2026`、`/admin/api/years/%32%30%32%36`、`//admin/api/history`、`/admin/./api/history`、`/admin/x/../api/history`、`/admin/api/history/`、带查询串，以及 8 个编码 / 变形地址上的新增、修改、删除、保存写操作：全部 401 `NOT_LOGGED_IN`；`/admin%2Fapi/history` 307 跳到 `/admin/api/history`（仍要登录）；`/ADMIN/API/history` 404。经 TLS 原始连接发送 absolute-form 请求行（`GET https://主机/admin/api/history`、`…/years/2026`、`POST …/draft/entries`、`DELETE …/entries/2026-10-01`、`GET https://主机/admin/%61pi/history`、`GET http://主机/admin/api/history`）全部 `401 Unauthorized`。
- 数据未变：上述操作前后 2026 年 `draftRevision=17`、无草稿、16 条、最后保存时间不变；2027 仍未录入；历史 16 批不变；查询 2026-10-01 仍为国庆节、12-09 仍为普通工作日（`access-control.json` 的 `before`/`after`、`unchanged: true`）。
- 维护人登录后完成了 AC3–AC5 的全部操作。
- 证据：`evidence/r2/AC12/access-control.json`、`evidence/r2/AC12/ui-not-logged-in-and-login.txt`、`evidence/r2/AC12/desktop-non-maintainer-then-years.png`、`evidence/r2/AC12/mobile-non-maintainer-then-years.png`、`evidence/r2/LF-001/desktop-login-non-maintainer.png`

### AC3 页面录入节假日放假后查询 —— 达标（met）
- 操作：维护人登录 → `/years/2026` →“＋ 新增”：开始日期 2026-12-09、节假日放假、“国庆节”→ 确定，提示“已加入草稿：1 天。点‘保存并生效’后查询才会变。”，横幅“有 1 处修改还没保存…”。草稿时查询 12-09 仍为 `workday`。与 AC4 的一条一起点“保存并生效”，确认框“共 2 处修改…”→“确认保存并生效”，提示“✅ 已保存并生效，已记入修改历史（2 处）…”。
- 结果：`GET /api/days/2026-12-09` → `isWorkday=false`、`type=holiday`、`holidayName=国庆节`。
- 证据：`evidence/r2/AC3/ui-steps-and-queries.txt`、`evidence/r2/LF-006/desktop-year-2026-draft-added.png`、`evidence/r2/LF-008/desktop-save-confirm-update.png`、`evidence/r2/AC3/desktop-after-save.png`

### AC4 页面录入调休上班后查询 —— 达标（met）
- 操作：点日历上的 2026-12-12（周六），录入框预填该日并已选“调休上班”，填“国庆节”→ 确定，与 AC3 一起保存。另把 2026-12-11（周五）录为调休，录入框内提示“调休上班只能录在周六或周日；2026-12-11 本来就是工作日。”，没有进草稿。
- 结果：草稿时 12-12 为 `weekend`；保存后 `isWorkday=true`、`type=adjusted_workday`、`holidayName=国庆节`。
- 证据：`evidence/r2/AC3/ui-steps-and-queries.txt`、`evidence/r2/AC4/desktop-calendar-click-1212-dialog.png`、`evidence/r2/LF-007/desktop-add-dialog-errors.png`

### AC5 修改 / 删除 / 补录后按新安排返回 —— 达标（met）
- 操作：“修改 2026-12-09”（标题“修改 2026-12-09（周三）”，“至”不可填）改名“二轮改名”；“删除 2026-12-12”（确认框“删除并保存后，这一天按默认规则算：周末（不是工作日）。”）；“＋ 新增”补录 2026-12-10（周四）放假“二轮补录”。明细表三行分别为“已修改，未保存”“新增，未保存”“已删除，未保存”（删除线）。保存前查询三天仍为上次保存的结果（国庆节 / 普通工作日 / 调休上班）。保存（“共 3 处修改”）。
- 结果：保存后 12-09 → `holiday`“二轮改名”；12-10 → `holiday`“二轮补录”；12-12 → `weekend`、`null`；区间 12-08…12-13 一致；next(12-08)=12-11。整个过程只在页面操作，健康检查前后都是 ok，未改程序、未重新发布。修改历史按日期 2026-12-09 查到“新增（无→国庆节）”“修改（国庆节→二轮改名）”两笔。
- 补充（A2、FR-002）：给未录入的 2027 年录 3 天草稿但不保存时，查询 2027-01-01 与 next(2026-12-30) 仍为 `YEAR_NOT_RECORDED`；放弃后 2027 回到“未录入”（`evidence/r2/LF-008/ui-steps-2027.txt`）。
- 证据：`evidence/r2/AC5/ui-steps-and-queries.txt`、`evidence/r2/LF-006/desktop-year-2026-draft-add-modify-delete.png`、`evidence/r2/AC5/desktop-after-save.png`、`evidence/r2/AC5/desktop-history-date-1209.png`

### LF-001 登录页 —— 达标（met）
- 对照原型 `login.html`：标题“节假日安排维护”，说明“只有指定的维护人可以登录修改安排。查询接口不需要登录。”，账号、密码、“登录”，下方“没有账号？维护人账号由技术人员在部署时配置，请联系技术人员。”；“账号或密码不对”“不是指定的维护人”两种提示显示在登录框内（红底）。原型专用的提示条与演示账号说明已去掉（实现报告已列）。390 宽完整显示、无横向滚动。
- 证据：`evidence/r2/LF-001/desktop-login.png`、`evidence/r2/LF-001/desktop-login-wrong-password.png`、`evidence/r2/LF-001/desktop-login-non-maintainer.png`、`evidence/r2/LF-001/mobile-login.png`、`evidence/r2/LF-001/mobile-login-wrong-password.png`、`evidence/r2/LF-001/mobile-login-non-maintainer.png`

### LF-002 年份列表 —— 达标（met）
- 对照原型 `years.html`：表格列为年份、状态、录了多少天、按节日核对、最后修改、操作；状态标签“已录入 · 查询已生效”（绿）、“草稿 · 未生效”（橙，2027 有草稿时）、“未录入”（灰）；“节假日放假 X 天”红色、“调休上班 Y 天”蓝色标签；按节日核对如“劳动节 放 5　中秋节 放 0 · 班 1 …”，按最早日期排列；最后修改人与时间到分钟；2027 未录入时显示“未录入”行和“录入”入口，有草稿时为“继续录入”。390 宽页面无横向滚动，表格在卡片内横向滚动。
- 证据：`evidence/r2/LF-002/desktop-years.png`、`evidence/r2/LF-002/desktop-years-with-2027-draft.png`、`evidence/r2/LF-002/mobile-years.png`

### LF-003 列表上方入口与空状态 —— 无法验证（unverifiable，test-gap）
- 已看到：列表上方有年份下拉（可新建的“2027 年”）+“新建该年安排”和“全部修改历史”，与原型一致。
- 无法验证的部分：“一年都没录时显示空状态说明和‘录入今年安排’按钮”。测试环境中 2025、2026、2028 已录入，按 BR-2 已录入年份不能撤销，也没有重置入口；编码计划 §6.3 约定第 9 步对空状态按 `test-gap` 处理，由 `npm run test:e2e:local`（新库，`fresh.spec`）证明。
- 证据：`evidence/r2/LF-002/desktop-years.png`、`evidence/r2/LF-003/desktop-years-after-discard-2027.png`

### LF-004 年度编辑页顶部 —— 达标（met）
- 对照原型 `year.html`：位置“节假日安排 / 2026 年”，标题“2026 年节假日安排”带状态标签，右上“返回”“修改历史”“放弃修改”（只在有草稿时出现，2027 无草稿时不显示）“＋ 新增”“保存并生效”；横幅三种：未录入（“2027 年还没有录入…”）、有未保存修改（“有 N 处修改还没保存。查询接口现在仍按上次保存的安排返回（E2E maintainer · 2026-12-01 06:37）…”）、已录入无修改（绿色“查询接口正在按这份安排返回。最后保存：…　查看修改历史”）。390 宽按钮折行、全部可见可点。
- 证据：`evidence/r2/LF-004/desktop-year-2026-initial.png`、`evidence/r2/LF-004/desktop-year-2027-unrecorded.png`、`evidence/r2/LF-006/desktop-year-2026-draft-added.png`、`evidence/r2/AC5/desktop-after-save.png`、`evidence/r2/LF-004/mobile-year-2026-draft.png`

### LF-005 全年日历 —— 达标（met）
- 1440 宽一屏 4×3 排列 12 个月；放假红、调休蓝、周末灰字，右上图例“节假日放假 / 调休上班 / 周末（灰字）”；颜色与年份列表两种标签一致（红 / 蓝）；草稿中的日子加橙色描边。390 宽为两列，完整显示。
- 证据：`evidence/r2/LF-006/desktop-year-2026-draft-added.png`、`evidence/r2/LF-004/mobile-year-2026-draft.png`、`evidence/r2/LF-002/desktop-years.png`

### LF-006 明细表 —— 达标（met）
- 表头“安排明细（共 18 天：节假日放假 17 天，调休上班 1 天）”（草稿口径，已删除未保存的不计，数值核对正确）；类型与节日名称两个筛选可用（“调休上班”只剩 2 行，含已删除未保存的 12-12；“国庆”8 行）；行内“新增，未保存”“已修改，未保存”“已删除，未保存”标记，已删除未保存的行仍在表中且带删除线。390 宽时表格在卡片内横向滚动（容器 `overflow-x: auto`，内容宽 404 / 可见 336），页面本身无横向滚动，“修改 2026-12-22”可点开录入框。
- 观察（不判）：原型把“已删除，未保存”的行放在表尾，实现按日期排在原位（编码计划 §4.2.3 定为按日期升序）；390 宽时“节日名称”列较窄、逐字折行，操作列需在卡片内横向滑动才能看到“删除”。
- 证据：`evidence/r2/LF-006/desktop-year-2026-draft-add-modify-delete.png`、`evidence/r2/LF-006/desktop-filter-adjusted.png`、`evidence/r2/LF-006/mobile-table-scrolled-to-actions.png`、`evidence/r2/LF-006/mobile-steps.txt`

### LF-007 录入框 —— 达标（met）
- 弹窗“新增安排”/“修改 2026-12-09（周三）”：日期“至”日期、类型两项“节假日放假（这天不上班）”“调休上班（这天要上班）”、节日名称（可选常用名称或手填），每项下方有规则说明；修改时“至”不可填。校验错误显示在录入框顶部：调休录在工作日、名称超过 10 字、日期已录过（“2026-12-31 已经录过，同一天只能有一条。请直接修改那一条。”）、名称为空，录入框保持打开、已填内容保留。390 宽录入框完整可用。
- 证据：`evidence/r2/LF-007/desktop-add-dialog-empty.png`、`evidence/r2/LF-007/desktop-add-dialog-errors.png`、`evidence/r2/LF-007/desktop-add-dialog-errors-duplicate.png`、`evidence/r2/LF-007/desktop-edit-dialog-1209.png`、`evidence/r2/LF-007/mobile-edit-dialog.png`

### LF-008 删除与保存确认框 —— 达标（met）
- 删除确认弹窗“删除这条安排？”写明当天安排与“删除并保存后，这一天按默认规则算：周末（不是工作日）。”（FR-074）。保存确认弹窗：再次保存写“共 N 处修改。保存后查询接口立即按新安排返回，不需要改程序或重新发布。”与记入修改历史、之后不能修改删除（FR-076）；首次保存（2027）写“保存后，2027 年变为‘已录入’…共 3 天：节假日放假 3 天，调休上班 0 天。”；一条都没有时另有黄色警示“这一年一条都没有录…确定这一年没有任何放假和调休吗？”（FR-077，只看未确认，以免 2027 被永久录入）。按钮“再检查一下”“确认保存并生效”。放弃确认弹窗写明后果。390 宽完整显示。
- 证据：`evidence/r2/LF-008/desktop-delete-confirm-1212.png`、`evidence/r2/LF-008/desktop-save-confirm-update.png`、`evidence/r2/LF-008/desktop-save-confirm-first-save-2027.png`、`evidence/r2/LF-008/desktop-save-confirm-empty-year-2027.png`、`evidence/r2/LF-008/desktop-discard-confirm-2027.png`、`evidence/r2/LF-008/mobile-save-confirm.png`、`evidence/r2/LF-008/ui-steps-2027.txt`

### LF-009 修改历史页 —— 达标（met）
- 顶部说明（每次保存记一笔、草稿不记、一直保留不能改删、只有维护人能看）；年份、日期、修改人、操作四个筛选与“清除筛选”，“共 67 条改动”。每笔标题“2026-12-01 06:38 · E2E maintainer · 2026 年 · 修改 · 这次共改 3 天”（首次保存为“首次保存并生效”），下面“日期、操作、改之前、改之后”表；14 天的首次保存先显示 5 天并有“展开其余 9 天”。按日期筛选显示“这次共改 3 天，符合筛选 1 天”；无记录时“没有符合筛选条件的修改记录。2026-08-08 从来没有被录入或修改过。”。390 宽无横向滚动。
- 证据：`evidence/r2/LF-009/desktop-history-all.png`、`evidence/r2/AC5/desktop-history-date-1209.png`、`evidence/r2/LF-009/desktop-history-no-match.png`、`evidence/r2/LF-009/mobile-history.png`

### LF-010 未登录锁形提示 —— 达标（met）
- 未登录打开年份列表、编辑页与修改历史页只显示锁形图标、“请先登录”、说明（“只有指定的维护人登录后才能查看和修改节假日安排。”/“…查看修改历史。”）和“去登录”按钮，与原型 `year.html?demo=readonly` 一致；1440 与 390 各一组。
- 证据：`evidence/r2/LF-010/desktop-not-logged-in-years.png`、`evidence/r2/LF-010/desktop-not-logged-in-year-2026.png`、`evidence/r2/LF-010/desktop-not-logged-in-history.png`、`evidence/r2/LF-010/mobile-not-logged-in-years.png`、`evidence/r2/LF-010/mobile-not-logged-in-year-2026.png`、`evidence/r2/LF-010/mobile-not-logged-in-history.png`

## 未申报的自定事项

无。看到的附加字段（`weekday`、`weekdayName`、`count`、`workdayCount`、`skippedNonWorkdays`）、成功提示、放弃确认文字、空年份编辑页的“还没有录入任何日期”与第二个“＋ 新增”按钮、维护人显示名等，均在规格 S3/FR-099 或实现报告“实现中自定的事项”中。

## 观察（不判不达标）

1. 单日查询把 `2026/10/01` 写进路径时得到 404 `NOT_FOUND`“没有这个接口。”而不是 `INVALID_DATE`（`%2F` 编码时入口先 307 解码）；仍是明确错误、无结论。区间与推算的查询参数传该写法时为 `INVALID_DATE`。见 `evidence/r2/AC13/encoded-and-slash-paths.txt`。
2. 390 宽时编辑页明细表“节日名称”列很窄、逐字折行；操作列要在卡片内横向滑动才能看到（页面本身无横向滚动，操作可点）。
3. 测试环境中 2025、2026、2028 已为“已录入”；2026 年留下了本轮测试条目（12-09“二轮改名”、12-10“二轮补录”）与修改历史，按 BR-2/BR-4 无法清除。2027 仍为“未录入”（只做了草稿并已放弃）。
4. 查询接口经编码地址命中（`/%61pi/days/2026-10-01`）时同样带 `cache-control: no-store`（AI 评审退回的第二处，见 `evidence/r2/AC13/encoded-and-slash-paths.txt`）。

## 冒烟的挑选与确认

- 候选：`e2e/query.spec.ts`（四类查询主路径：AC1、AC2、AC6–AC11、AC13、AC14，纯接口、用时短），命令 `npm run test:e2e -- e2e/query.spec.ts`；`e2e/maintain.spec.ts`（维护页面录入—保存—查询主路径：AC3–AC5），命令 `npm run test:e2e -- e2e/maintain.spec.ts`。
- 冒烟用例更新：实现报告写“无”（新建服务，`.ai-delivery/smoke/` 中没有用例），无需确认。

## 汇总

- 验收标准 14 条：达标 14。
- 观感检查点 10 条：达标 9，无法验证 1（LF-003 空状态部分，test-gap，依据编码计划 §6.3）。
- 不达标：无。本轮修复的维护接口登录绕过（编码地址、带主机名的完整地址）在测试环境上已不能复现。

## 进度

- 已验：AC1–AC14、LF-001–LF-010（全部，第 2 轮）
- 剩余：无
- 下一步：无，提交结果信封
