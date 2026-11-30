# 工作日查询服务 独立测试报告（第 9 步 · 第 1 轮）

- 测试环境：`AIDH_SERVICE_WORKDAY_URL`（服务 `workday`，候选提交 ff8644b，镜像 `workday@sha256:b4ad1275…`），健康检查 200。
- 依据：意图第 5 版 AC1–AC14、规格 `spec.md`（FR、BR、S1–S5、观感检查点 LF-001–LF-010）、已批准原型第 3 轮、编码计划 §4 接口契约与 §6 可测性约定。不看实现代码。
- 方法：查询接口用不带任何头与 Cookie 的 HTTP 请求（Playwright `APIRequestContext`）；维护操作在 Chromium 页面上亲手完成；页面在 1440 与 390 宽各截图。临时脚本在仓库外（`/tmp`），用完即弃。
- 测试身份：`AIDH_SECRET_E2E_MAINTAINER_*`（指定维护人）、`AIDH_SECRET_E2E_NON_MAINTAINER_*`（存在但不是维护人）均已注入。证据中账号写作“<维护人测试账号>”“<非维护人测试账号>”，口令与会话令牌一律不写入证据。
- 环境初始状态（开始时经维护接口读取，北京时间今天 2026-12-01）：2025、2028 已录入（0 条）；2026 已录入（14 条：劳动节 5 天、中秋调休 09-27、国庆 10-01…10-07、元旦 12-31，来自此前的端到端运行与上一会话）；2027 未录入，是唯一仍可“首次保存”的年份；2024、2029 及以外不可新建，永远未录入。见 `evidence/00-env/initial-state.json`。

## 要判定的条目与预期结果

| 编号 | 考什么 | 风险 | 预期结果（测前写定） |
|---|---|---|---|
| AC1 | 已录入年份的周一至周五（未录为放假）→ 是工作日、普通工作日 | 高 | 2026-11-30（周一）→ `isWorkday=true`、`type=workday`、`holidayName=null`；2025-06-02（周一）同 |
| AC2 | 已录入年份的周六日（未录为调休）→ 不是工作日、周末 | 高 | 2026-11-28（周六）、2026-11-29（周日）→ `false`、`weekend`、`null` |
| AC3 | 页面录入周一至周五为节假日放假后查询 | 高 | 在页面把 2026-12-16（周三）录为放假“国庆节”，保存前查询仍是 `workday`；保存后 → `false`、`holiday`、“国庆节” |
| AC4 | 页面录入周六日为调休上班后查询 | 高 | 把 2026-12-19（周六）录为调休“国庆节”，保存后 → `true`、`adjusted_workday`、“国庆节”；录在周一至周五被拒绝 |
| AC5 | 修改 / 删除 / 补录后按新安排返回，不重新发布 | 高 | 改 12-16 名称为“测试改名”、删 12-19、补录 12-22（周二）放假；保存后分别得到新名称、`weekend`、`holiday`；保存前查询不变；镜像摘要不变 |
| AC6 | 未录入年份 → “该年安排未录入” | 高 | 2027-01-04、2029-03-01 → 404 `YEAR_NOT_RECORDED`，`years` 为该年，无 `isWorkday` |
| AC7 | 区间查询逐日一致；跨未录入年份整体报未录入 | 高 | 2026-09-25…2026-10-10 共 16 天，逐日与单查一致；2026-12-28…2027-01-05 → `YEAR_NOT_RECORDED`、`years:[2027]`、无 days；366/367 天边界、开始晚于结束报错 |
| AC8 | 下一个工作日（跳放假、计调休） | 高 | next(2026-09-30)=2026-10-08（跳 10-01…10-07）；next(2026-09-25 周五)=2026-09-27（周日调休）；next(2026-12-30)=… 见正文 |
| AC9 | 第 N 个工作日，从次日起数 | 高 | nth(2026-11-30 周一,3)=2026-12-03（周四）；nth(x,1)=next(x)；跨国庆计入调休；N 非法报错 |
| AC10 | 推算用到未录入年份 → 未录入 | 高 | 2027 未录入时 next(2026-12-30)：12-31 元旦放假，需看 2027 → `YEAR_NOT_RECORDED [2027]`；2028 尾推到 2029 同 |
| AC11 | 不带凭据调四类查询都有结果 | 中 | 无 Cookie、无 Authorization 的四个端点均 200 |
| AC12 | 只有指定维护人可增改删 | 高 | 未登录页面只见“请先登录”；未登录/非维护人调写接口 401/403 且数据不变；口令错与非维护人提示；维护人登录可操作 |
| AC13 | 不存在 / 空 / 非日期 → 明确错误 | 高 | 2026-02-30、空、“明天”、2026/10/01、20261001 → 400 `INVALID_DATE`，无结论；区间与推算同 |
| AC14 | 两个调用方同一时刻查同一日期结论相同 | 中 | 两个独立上下文并发各查 20 次，结果完全相同 |
| LF-001 | 登录页 | 中 | 对照原型 login.html 三种状态 |
| LF-002 | 年份列表表格、状态与彩色标签 | 中 | 对照原型 years.html |
| LF-003 | 列表上方入口；空状态 | 中 | 对照原型 years.html（空状态在本环境已无法重现，见正文） |
| LF-004 | 年度编辑页顶部 | 中 | 对照原型 year.html |
| LF-005 | 全年日历与配色 | 中 | 对照原型 year.html |
| LF-006 | 明细表汇总、筛选与草稿标记 | 中 | 对照原型 year.html&demo=dirty |
| LF-007 | 录入框与校验错误 | 中 | 对照原型 year.html&demo=add / error |
| LF-008 | 删除与保存确认框 | 中 | 对照原型 year.html |
| LF-009 | 修改历史页 | 中 | 对照原型 history.html |
| LF-010 | 未登录锁形提示 | 中 | 对照原型 year.html&demo=readonly |

## 逐条结论

### AC1 普通工作日 —— 达标（met）
- 预期：已录入年份中未录为放假的周一至周五 → `isWorkday=true`、`type=workday`（普通工作日）、`holidayName=null`。
- 操作：不带凭据 `GET /api/days/{date}`，日期 2026-11-30（周一）、2026-12-04（周五）、2025-06-02（周一，2025 已录入 0 条）、2028-03-01（周三）、2026-05-05（夹在劳动节放假中间、未录入的周二）。
- 结果：5 个日期全部 200，`isWorkday=true`、`type=workday`、`typeName=普通工作日`、`holidayName=null`，与按已保存安排推算的结果一致。
- 证据：`evidence/AC1/query-responses.json`

### AC2 周末 —— 达标（met）
- 预期：已录入年份中未录为调休的周六日 → `isWorkday=false`、`type=weekend`、`holidayName=null`。
- 操作：2026-11-28（周六）、2026-11-29（周日）、2025-06-07、2028-01-02、2026-09-26（国庆调休 09-27 前一天的周六）。
- 结果：全部 200，`false`、`weekend`、`周末`、`null`。对照：已录为放假的周六 2026-10-03 返回 `holiday`/国庆节，已录为调休的周日 2026-09-27 返回 `adjusted_workday`/中秋节（同文件 `existingEntries`）。
- 证据：`evidence/AC2/query-responses.json`

### AC6 未录入年份 —— 达标（met）
- 预期：404 `YEAR_NOT_RECORDED`，`years` 为该年，不返回 `isWorkday`/`type`。
- 操作：2027-01-04、2027-06-05（2027 可新建但从未保存）、2029-03-01、2024-02-29、1999-10-01。
- 结果：全部 404 `YEAR_NOT_RECORDED`，`years` 分别为 [2027]/[2029]/[2024]/[1999]，说明如“2027 年安排未录入，无法判断 2027-01-04 是不是工作日。”，无任何结论字段。2027-06-05 是周六，也没有按周末规则回答。
- 证据：`evidence/AC6/query-responses.json`

### AC7 区间查询 —— 达标（met）
- 预期：区间内每一天（含首尾、升序）与逐日单查逐字段相同；跨未录入年份整体返回 `YEAR_NOT_RECORDED` 并列出年份、不返回任何一天；366 天可以、367 天 `RANGE_TOO_LONG`；开始晚于结束 `START_AFTER_END`（A6、FR-021、FR-022）。
- 预推算：2026-09-25…10-10 共 16 天，工作日 7 天（09-25、09-27 调休、09-28、09-29、09-30、10-08、10-09）。
- 结果：
  - 2026-09-25…10-10：`count=16`、`workdayCount=7`，16 天逐一与单日查询的响应体完全相同；另 2026-04-28…05-10、跨年 2025-12-29…2026-01-04、单日区间 2026-12-05 同样一致。
  - 2026-12-28…2027-01-05、2027-12-30…2028-01-03 → 404 `YEAR_NOT_RECORDED` `[2027]`；2028-12-30…2029-01-02 → `[2029]`；均无 `days`（已录入年份那几天也没有返回）。
  - 2025-06-01…2026-06-01（366 天）200 且 366 条；2025-06-01…2026-06-02（367 天）400 `RANGE_TOO_LONG`（`days=367`）；开始晚于结束（差 10 天与差 1 天）400 `START_AFTER_END`。
- 证据：`evidence/AC7/range-responses.json`

### AC8 下一个工作日 —— 达标（met）
- 预期：返回给出日期之后最近的工作日，跳过放假，计入调休。
- 结果（全部与预推算一致）：next(2026-09-30，国庆前最后一个工作日)=2026-10-08（跳过 7 天）；next(2026-09-25 周五)=2026-09-27（周日调休，`adjusted_workday`）；next(2026-04-30)=2026-05-05（跳过劳动节 05-01…05-04）；next(2026-12-04 周五)=2026-12-07；next(2024-12-31)=2025-01-01（给出日期在未录入的 2024 年，不影响，FR-034）；next(2027-12-31)=2028-01-03。
- 证据：`evidence/AC8/next-workday-responses.json`

### AC9 第 N 个工作日 —— 达标（met）
- 预期：不含给出日期、从次日起数；跳放假和周末，计调休；N=1 等于下一个工作日；N 只能是 1–366 的整数（A6、FR-032）。
- 结果：nth(2026-11-30 周一,3)=2026-12-03（周四）；nth(2026-09-25,3)=2026-09-29（计入 09-27 调休）；nth(2026-09-29,3)=2026-10-09（跨国庆）；nth(2026-04-29,4)=2026-05-08；nth(2025-01-01,366)=2026-06-02 等 10 组全部与预推算一致。6 个日期 N=1 与 next 的 `result`、`resultDay` 完全相同。N 为 0、-1、1.5、abc、367、空、03、+3、1.0、1e2、缺失时全部 400 `INVALID_N`，无结果。
- 证据：`evidence/AC9/nth-workday-responses.json`

### AC10 推算用到未录入年份 —— 达标（met）
- 预期：推算需要用到未录入年份的日期时返回 `YEAR_NOT_RECORDED`，不给结果。
- 结果：next(2026-12-30)（12-31 为元旦放假，需看 2027-01-01）、nth(2026-12-30,1)、nth(2026-12-24,5)、nth(2026-12-31,1) → 404 `[2027]`，说明“推算要用到 2027 年的日期，该年安排未录入，无法给出结果。”；nth(2028-12-28,5)、next(2028-12-29) → `[2029]`；均无 `result`。对照：nth(2026-12-24,4) 结果在 2026 年内，正常返回（S2）。
- 证据：`evidence/AC10/unrecorded-year-workday-responses.json`

### AC11 不带凭据可查询 —— 达标（met）
- 预期：不带任何凭据调用单日、区间、下一个、第 N 个工作日都得到结果。
- 结果：用 `curl` 与新建的 Playwright 请求上下文（无 Cookie、无 Authorization）各调四个端点，全部 200 并返回结论；响应带 `cache-control: no-store`。
- 证据：`evidence/AC11/curl-no-credentials.txt`、`evidence/AC11/query-responses-no-credentials.json`

### AC13 日期不合法 —— 达标（met）
- 预期：不存在、空值、非日期文字、非 `YYYY-MM-DD` 写法 → 400 `INVALID_DATE` 及中文说明，不返回结论（FR-011、FR-023、FR-033、S5）。
- 结果：单日查询 2026-02-30、2025-02-29、2026-13-01、2026-00-10、“明天”、20261001、2026-1-1、abc、空格、0000-01-01、2026-10-01x 以及 `/api/days/`（空）全部 400 `INVALID_DATE`，如“日期不存在：2026-02-30。”“日期格式不对：“明天”。请用 YYYY-MM-DD…”，无 `isWorkday`；区间的 start/end、推算的 date 为不存在、空、缺失、“明天”、2026/10/01、abc 时同样 400 `INVALID_DATE`、无结果。对照：2028-02-29（闰日）合法。
- 观察（不影响判定）：单日查询把 `2026/10/01` 放进路径时，斜杠使其成为另一路径——编码为 `%2F` 时入口先 307 重定向成 `/api/days/2026/10/01`，随后返回 404 `NOT_FOUND`“没有这个接口。”，仍是明确错误、没有结论，但错误码不是 `INVALID_DATE`；区间与推算以查询参数传 `2026/10/01` 时返回 `INVALID_DATE`。见 `evidence/AC13/slash-date-format.txt`。
- 证据：`evidence/AC13/query-responses.json`、`evidence/AC13/slash-date-format.txt`

### AC14 同一时刻查询结论相同 —— 达标（met）
- 预期：两个调用方同时查同一日期，结论相同。
- 操作：两个独立请求上下文（调用方 A、B）对 2026-10-01、2026-09-27、2026-12-02、2026-12-05、2027-01-04 各并发 20+20 次。
- 结果：每个日期 40 个响应只有 1 种（状态码与响应体完全相同）。保存进行中的并发一致性另在 AC5 中观察。
- 证据：`evidence/AC14/concurrent-two-callers.json`

### AC3 页面录入节假日放假后查询 —— 达标（met）
- 预期：在维护页面把周一至周五录为节假日放假“国庆节”并保存后，查询返回 `false`、`holiday`、“国庆节”；保存前查询不变（FR-002）。
- 操作：维护人登录 → 2026 年编辑页 →“＋ 新增”：开始日期 2026-12-16（周三）、节假日放假、“国庆节”→ 确定（提示“已加入草稿：1 天…”）。保存前查询 2026-12-16 仍为 `workday`。点“保存并生效”，确认框写“共 2 处修改…”，点“确认保存并生效”，提示“✅ 已保存并生效，已记入修改历史（2 处）…”。
- 结果：`GET /api/days/2026-12-16` → `isWorkday=false`、`type=holiday`、`typeName=节假日放假`、`holidayName=国庆节`；next(2026-12-15)=2026-12-17。
- 证据：`evidence/AC3/ui-steps-and-queries.json`、`evidence/AC3/desktop-after-add-draft-1216.png`、`evidence/AC3/desktop-after-save.png`

### AC4 页面录入调休上班后查询 —— 达标（met）
- 预期：周六录为调休上班“国庆节”并保存后 → `true`、`adjusted_workday`、“国庆节”；周一至周五不能录为调休。
- 操作：点日历上的 2026-12-19（周六），录入框预填该日并预选“调休上班”，填“国庆节”→ 确定 → 与 AC3 一起保存。另试把 2026-12-17（周四）、2026-12-12…12-15 录为调休，录入框内提示“调休上班只能录在周六或周日；2026-12-14、2026-12-15 本来就是工作日。”，未加入草稿。
- 结果：保存前 12-19 为 `weekend`；保存后 `isWorkday=true`、`type=adjusted_workday`、`typeName=调休上班`、`holidayName=国庆节`。
- 证据：`evidence/AC3/ui-steps-and-queries.json`、`evidence/AC4/desktop-calendar-click-1219-dialog.png`、`evidence/LF-007/desktop-add-dialog-errors.png`

### AC5 修改 / 删除 / 补录后按新安排返回 —— 达标（met）
- 预期：修改名称、删除调休、补录一天，保存前查询不变，保存后立即按新安排返回；不改程序、不重新发布。
- 操作：“修改 2026-12-16”改名“测试改名”；“删除 2026-12-19”（确认框写“删除并保存后，这一天按默认规则算：周末（不是工作日）”）；“＋ 新增”补录 2026-12-22（周二）放假“补录测试”。明细表分别标“已修改，未保存”“已删除，未保存”“新增，未保存”。保存前查询三天仍为上次保存的结果（国庆节 / 调休上班 / 普通工作日）。保存（“共 3 处修改”）。
- 结果：保存后 12-16 → `holiday`“测试改名”；12-19 → `weekend`、`null`；12-22 → `holiday`“补录测试”；区间 12-15…12-23 与之一致。整个过程只在页面操作，服务健康检查一直 200，镜像未变。修改历史按日期 2026-12-16 可查到“新增（无→国庆节）”“修改（国庆节→测试改名）”两笔，12-19 可查到新增与删除两笔。
- 证据：`evidence/AC5/ui-steps-and-queries.json`、`evidence/AC5/desktop-after-save.png`、`evidence/AC5/desktop-history-date-1216.png`、`evidence/LF-006/desktop-year-2026-draft-add-modify-delete.png`
- 补充（A2、FR-002）：给未录入的 2027 年录了 3 天草稿但不保存时，查询 2027-01-01 与 next(2026-12-30) 仍为 `YEAR_NOT_RECORDED [2027]`；放弃后 2027 回到“未录入”（`evidence/LF-009/ui-steps.json`）。

### AC12 只有指定维护人可修改 —— 达标（met）
- 预期：未登录或非维护人看不到也改不了安排；维护人登录后可以操作（FR-050–FR-052）。
- 结果：
  - 未登录打开 `/years`、`/years/2026`、`/history`、`/history?year=2026`（1440 与 390）只显示锁形“请先登录”、说明与“去登录”，页面文字中无任何节日数据；页面拿到的维护接口响应均为 401 `NOT_LOGGED_IN`，不含安排。
  - 维护人账号 + 错误口令：登录框内提示“账号或密码不对，请重新输入。”，口令框被清空、不回显；不存在的账号同样 401 `INVALID_CREDENTIALS`。
  - 非维护人账号 + 正确口令：提示“你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。”，接口 403 `NOT_MAINTAINER`，不下发会话 Cookie；随后打开 `/years` 仍是“请先登录”。
  - 未登录与非维护人直接调新增、修改、删除、保存、放弃以及读年份 / 历史共 8 个接口，全部 401；之后 2026 年无草稿、10-01 仍为国庆节，查询 2026-12-09 前后不变。
  - 维护人登录后完成了 AC3–AC5 的全部操作。
- 证据：`evidence/AC12/access-control.json`、`evidence/AC12/desktop-non-maintainer-then-years.png`、`evidence/LF-001/desktop-login-non-maintainer.png`、`evidence/LF-010/desktop-not-logged-in-years.png`

### LF-001 登录页 —— 达标（met）
- 对照原型 `login.html`：标题“节假日安排维护”，说明“只有指定的维护人可以登录修改安排。查询接口不需要登录。”，账号、密码、“登录”，下方“没有账号？维护人账号由技术人员在部署时配置，请联系技术人员。”；两种错误提示显示在登录框内（红底）。原型专用的提示条与演示账号说明已去掉（实现报告已列）。390 宽完整显示、无横向滚动。
- 证据：`evidence/LF-001/desktop-login.png`、`evidence/LF-001/desktop-login-wrong-password.png`、`evidence/LF-001/desktop-login-non-maintainer.png`、`evidence/LF-001/mobile-login.png`、`evidence/LF-001/mobile-login-wrong-password.png`、`evidence/LF-001/mobile-login-non-maintainer.png`

### LF-002 年份列表 —— 达标（met）
- 对照原型 `years.html`：表格列为年份、状态、录了多少天、按节日核对、最后修改、操作；状态标签“已录入 · 查询已生效”（绿）、“草稿 · 未生效”（橙，2027 有草稿时）、“未录入”（灰）；“节假日放假 X 天”红色、“调休上班 Y 天”蓝色标签；按节日核对如“劳动节 放 5　中秋节 放 0 · 班 1”；最后修改人与时间到分钟。明年 2027 未录入时显示“未录入”行和“录入”入口。390 宽页面无横向滚动，表格在卡片内横向滚动。
- 证据：`evidence/LF-002/desktop-years.png`、`evidence/LF-002/desktop-years-with-2027-draft.png`、`evidence/LF-002/mobile-years.png`

### LF-003 列表上方入口与空状态 —— 无法验证（unverifiable，test-gap）
- 已看到：列表上方有年份下拉（只有可新建的“2027 年”）+“新建该年安排”和“全部修改历史”，与原型一致（`evidence/LF-003/desktop-years-after-discard-2027.png`、`evidence/LF-002/desktop-years.png`）。
- 无法验证的部分：“一年都没录时的空状态与‘录入今年安排’按钮”。测试环境中 2025、2026、2028 已录入，按 BR-2 已录入年份不能撤销，且没有重置入口；编码计划 §6.3 约定空状态在第 9 步按 `test-gap` 处理，由 `npm run test:e2e:local`（新库，`fresh.spec`）证明。
- 归类：test-gap。

### LF-004 年度编辑页顶部 —— 达标（met）
- 对照原型 `year.html`：位置“节假日安排 / 2026 年”，标题“2026 年节假日安排”带状态标签，右上“返回”“修改历史”“放弃修改”（只在有草稿时出现）“＋ 新增”“保存并生效”；横幅三种：未录入（2027，“2027 年还没有录入…”）、有未保存修改（“有 N 处修改还没保存。查询接口现在仍按上次保存的安排返回（E2E maintainer · 2026-12-01 06:09）…”）、已录入无修改（“查询接口正在按这份安排返回。最后保存：…”）。390 宽按钮折行、全部可见可点。
- 证据：`evidence/LF-004/desktop-year-2026-initial.png`、`evidence/LF-004/desktop-year-2027-unrecorded.png`、`evidence/LF-006/desktop-year-2026-draft-added.png`、`evidence/LF-004/mobile-year-2026-draft.png`

### LF-005 全年日历 —— 达标（met）
- 1440 宽一屏 4×3 排列 12 个月；放假红、调休蓝、周末灰字，右上图例；颜色与年份列表的两种标签一致（红 / 蓝）；草稿中的日子加描边。390 宽为两列，完整显示。
- 证据：`evidence/LF-006/desktop-year-2026-draft-added.png`、`evidence/LF-004/mobile-year-2026-draft.png`、`evidence/LF-002/desktop-years.png`

### LF-006 明细表 —— 达标（met）
- 表头“安排明细（共 16 天：节假日放假 15 天，调休上班 1 天）”，类型与节日名称两个筛选可用（按“调休上班”只剩 2 行；按“国庆”8 行）；行内“新增，未保存”“已修改，未保存”“已删除，未保存”标记，已删除未保存的行仍在表中（删除线）。390 宽时表格在卡片内横向滚动，滚到操作列后“修改 2026-12-22”可点开录入框。
- 观察（不判）：原型把“已删除，未保存”的行放在表尾，实现按日期排在原位（编码计划 §4.2.3 定为按日期升序）；390 宽时“节日名称”列较窄、逐字折行。
- 证据：`evidence/LF-006/desktop-year-2026-draft-add-modify-delete.png`、`evidence/LF-006/desktop-filter-adjusted.png`、`evidence/LF-006/mobile-table-scrolled-to-actions.png`

### LF-007 录入框 —— 达标（met）
- 弹窗“新增安排”/“修改 2026-12-16（周三）”：日期“至”日期、类型两项“节假日放假（这天不上班）”“调休上班（这天要上班）”、节日名称（可选常用名称或手填），每项下方有规则说明；修改时“至”不可填。校验错误显示在录入框顶部：调休录在工作日、名称超过 10 字、日期已录过（“2026-12-31 已经录过，同一天只能有一条。请直接修改那一条。”）、名称为空，录入框保持打开、已填内容保留。
- 证据：`evidence/LF-007/desktop-add-dialog-empty.png`、`evidence/LF-007/desktop-add-dialog-errors.png`、`evidence/LF-007/desktop-add-dialog-errors-duplicate.png`、`evidence/LF-007/desktop-edit-dialog-1216.png`、`evidence/LF-007/mobile-edit-dialog.png`

### LF-008 删除与保存确认框 —— 达标（met）
- 删除确认弹窗写明当天安排与“删除并保存后，这一天按默认规则算：周末（不是工作日）/ 普通工作日（是工作日）”。保存确认弹窗：再次保存写“共 N 处修改…不需要改程序或重新发布”与记入修改历史、不能修改删除；首次保存（2027）写“保存后，2027 年变为‘已录入’…共 3 天：节假日放假 3 天，调休上班 0 天”；一条都没有时另有黄色警示“这一年一条都没有录…确定这一年没有任何放假和调休吗？”（FR-077，只看未确认）。按钮“再检查一下”“确认保存并生效”。放弃确认弹窗写明后果。
- 证据：`evidence/LF-008/desktop-delete-confirm-1219.png`、`evidence/LF-008/desktop-delete-confirm-1002-weekday.png`、`evidence/LF-008/desktop-save-confirm-update.png`、`evidence/LF-008/desktop-save-confirm-first-save-2027.png`、`evidence/LF-008/desktop-save-confirm-empty-year-2027.png`、`evidence/LF-008/desktop-discard-confirm-2027.png`、`evidence/LF-008/mobile-save-confirm.png`

### LF-009 修改历史页 —— 达标（met）
- 顶部说明（每次保存记一笔、草稿不记、一直保留不能改删、只有维护人能看）；年份、日期、修改人、操作四个筛选与“清除筛选”，“共 43 条改动”。每笔标题“2026-12-01 06:21 · E2E maintainer · 2026 年 · 修改 · 这次共改 3 天”，下面“日期、操作、改之前、改之后”表；14 天的首次保存先显示 5 天并有“展开其余 9 天”。按日期筛选显示“这次共改 3 天，符合筛选 1 天”；无记录时“没有符合筛选条件的修改记录。2026-08-08 从来没有被录入或修改过。”。390 宽无横向滚动。
- 证据：`evidence/LF-009/desktop-history-all.png`、`evidence/AC5/desktop-history-date-1216.png`、`evidence/LF-009/desktop-history-no-match.png`、`evidence/LF-009/mobile-history.png`、`evidence/LF-009/ui-steps.json`

### LF-010 未登录锁形提示 —— 达标（met）
- 未登录打开编辑页与修改历史页只显示锁形图标、“请先登录”、说明（“只有指定的维护人登录后才能查看和修改节假日安排。”/“…查看修改历史。”）和“去登录”按钮，与原型 `year.html?demo=readonly` 一致；1440 与 390 各一张。
- 证据：`evidence/LF-010/desktop-not-logged-in-year-2026.png`、`evidence/LF-010/desktop-not-logged-in-history.png`、`evidence/LF-010/mobile-not-logged-in-year-2026.png`、`evidence/LF-010/mobile-not-logged-in-history.png`

## 未申报的自定事项

无。看到的附加字段（`weekday`、`weekdayName`、`count`、`workdayCount`、`skippedNonWorkdays`）、成功提示、放弃确认文字、维护人显示名等均在规格 S3/FR-099 或实现报告“实现中自定的事项”中。

## 观察（不判不达标）

1. 单日查询把 `2026/10/01` 写进路径时得到 404 `NOT_FOUND`“没有这个接口。”而不是 `INVALID_DATE`（斜杠使其成为另一条路径；`%2F` 编码时入口先 307 解码）；仍是明确错误、无结论。区间与推算的查询参数传该写法时为 `INVALID_DATE`。见 `evidence/AC13/slash-date-format.txt`，请产品负责人知悉。
2. 390 宽时编辑页明细表“节日名称”列很窄、逐字折行；表格靠卡片内横向滚动到操作列（页面本身无横向滚动，操作可点）。
3. 测试环境中 2025、2026、2028 已为“已录入”，2026 年留下了本次的测试条目（12-16“测试改名”、12-22“补录测试”）与修改历史；按 BR-2/BR-4 无法清除。2027 仍为“未录入”（只做了草稿并已放弃，供后续轮次首次保存用）。

## 冒烟的挑选与确认

- 候选：`e2e/query.spec.ts`（四类查询主路径：AC1、AC2、AC6–AC11、AC13、AC14，纯接口、用时短）命令 `npm run test:e2e -- e2e/query.spec.ts`；`e2e/maintain.spec.ts`（维护页面录入—保存—查询主路径：AC3–AC5）命令 `npm run test:e2e -- e2e/maintain.spec.ts`。
- 冒烟用例更新：实现报告写“无”（新建服务），无需确认。

## 汇总

- 验收标准 14 条：达标 14。
- 观感检查点 10 条：达标 9，无法验证 1（LF-003 空状态部分，test-gap，依据编码计划 §6.3）。
- 不达标：无。

## 进度

- 已验：AC1–AC14、LF-001–LF-010（全部）
- 剩余：无
- 下一步：无，提交结果信封
