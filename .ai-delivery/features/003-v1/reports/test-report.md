# 独立核验测试报告：修复启动时数据库不可用（IR-362）

- 轮次：recheck round 1，`basis`=null、`items`=null → 全量判定 AC1～AC7。
- 核验范围（verificationScope）：main-flow。
- 测试环境：`AIDH_SERVICE_WORKDAY_URL`（服务 workday，候选提交 5df9da4，平台健康检查 healthy），2026-12-10 05:25–05:35 UTC。
- 方式：curl 与仓库外临时 Playwright 脚本（Chromium，TLS 校验开启），截图均已打开查看。不读应用源代码，不看开发者测试。可复现步骤见 `evidence/steps.md`。
- 界面：本次没有界面（意图 hasInterface=false，规格“没有界面”），规格中没有观感检查点，也没有原型。已有页面只作为 FR-030 回归，在 1440 与 390 两种宽度下各抽查一次。

## 要判定的条目

| 编号 | 考什么（规格原文要点） | 风险 | 预期结果 |
|---|---|---|---|
| AC1 | 数据库可达的已部署环境：无启动 fatal，开始监听，/healthz 200 `{"status":"ok"}` | 高（核心流程） | `GET /healthz` 回 HTTP 200，体恰为 `{"status":"ok"}`，多次请求结果稳定 |
| AC2 | 数据库持续不可达：30～37 秒内写 fatal，退出码 1，不监听，日志不含口令；有开发者测试 | 高 | 需要重启实例并读取日志与退出码 |
| AC3 | 暂不可达、30 秒内恢复：有 warn，无 fatal，/healthz 200；有开发者测试 | 高 | 同上 |
| AC4 | 运维确认正式环境恢复，重启后 /healthz 200 | 高 | 以运维提供的确认记录为准 |
| AC5 | 未设变量时：间隔 2 秒，超时 5 秒，30 秒放弃，退出码 1，msg 不变；查询、维护接口与 /healthz 行为不变 | 高 | 启动部分同 AC2；接口部分按系统现状 §6 应保持原样 |
| AC6 | `WORKDAY_DB_STARTUP_WAIT_SECONDS`：合法 N、不合格取值、运维文档 | 中 | 需要设置环境变量并重启实例 |
| AC7 | warn 与 fatal 日志带 db.host/db.port，有错误码时带 err.code，不含凭据与库名 | 高（数据安全） | 需要读取启动日志 |

## 逐条结论

### AC1：数据库可达时服务正常启动，/healthz 返回 200 —— 达标（met）

- 预期：已部署的服务正在监听，`GET /healthz` 回 200，体为 `{"status":"ok"}`。
- 实测：curl 请求 3 次（间隔 2 秒），都是 `HTTP/2 200`，体 `{"status":"ok"}`。Chromium 在 1440 与 390 两种宽度打开 `/healthz`，都是 200，页面显示 `{"status":"ok"}`。约 10 分钟后，在维护回归流程结束时再请求一次，仍为 200 `{"status":"ok"}`。查询、维护接口在此期间都能正常读写数据库（见 AC5 的回归证据），服务确实已连上数据库、建表并在监听。
- “日志中不出现 fatal‘database unavailable at startup’”：公开入口读不到容器日志。按 FR-003 与系统现状，写这条 fatal 后进程以退出码 1 退出，不会监听；当前实例在监听并持续回 200，所以这次启动没有走到这条 fatal。这一点是根据规格写明的行为推断的，见“依赖的假设”。
- 依赖的假设：“正在对外提供服务的这次启动没有写这条 fatal”由 FR-003“写 fatal 后以退出码 1 退出、不监听”推出，没有直接读日志。
- 证据：`evidence/ac1-healthz-curl.txt`、`evidence/ac1-healthz-desktop.png`、`evidence/ac1-healthz-mobile.png`、`evidence/ac5-regression-maintain.json`（末项 healthz-end）、`evidence/steps.md`。

### AC2：持续不可达时的复现测试 —— 无法验证（unverifiable，test-gap）

- 预期：启动后 30～37 秒内写 fatal，退出码 1，端口不监听，日志不含口令；开发者测试存在并通过。
- 原因：测试环境没有公开入口可以让依赖在启动时持续不可达、重启实例、读取标准输出与退出码（编码计划 §5.6）。“测试存在并通过”只能看开发者测试（集成测试 S2、S8a～S8c）。
- 证据：`evidence/unobservable-startup.md`。

### AC3：暂不可达后在时限内恢复 —— 无法验证（unverifiable，test-gap）

- 预期：至少一条 warn“database not reachable yet, retrying”，没有 fatal，/healthz 200；开发者测试存在并通过。
- 原因：同 AC2，需要在启动时控制数据库可达性并读取日志，只能由开发者测试（集成测试 S4）证明。测试环境上能看到的只有“已恢复、/healthz 200”这一终态（见 AC1）。
- 证据：`evidence/unobservable-startup.md`、`evidence/ac1-healthz-curl.txt`。

### AC4：运维确认正式环境恢复 —— 无法验证（unverifiable，test-gap）

- 预期：有运维提供的确认记录，写明正式环境的 postgres 已可达，workday 重启后 /healthz 200。
- 原因：规格 A6 与意图“假设”第 2 条写明测试环境不能代替这项确认。本次输入中没有该记录，交验收（G4）时由运维提供，产品负责人确认。
- 证据：`evidence/unobservable-startup.md`。

### AC5：未设变量时启动等待行为不变，现有接口行为不变 —— 无法验证（unverifiable，test-gap）

- 预期：启动时重试间隔 2 秒、超时 5 秒、30 秒放弃、退出码 1、msg 不变；查询接口、维护接口与 /healthz 行为与系统现状 §6 一致。
- 接口部分实测，与系统现状一致，没有发现偏差：
  - 查询：`/api/days/2026-10-01` → 200（holiday 国庆节）；区间 10-01～10-08 → count 8、workdayCount 1；`next?date=2026-09-30` → 2026-10-08，跳过 7 天；`nth n=3` → 2026-10-12，跳过 9 天。这几个结果彼此一致。`2026-02-30` → 400 INVALID_DATE；`n=0` → 400 INVALID_N（min 1，max 366）；368 天区间 → 400 RANGE_TOO_LONG；1990 年 → 404 YEAR_NOT_RECORDED；`/api/nope` → 404 NOT_FOUND。
  - 会话与权限：匿名访问 `/admin/api/years` → 401 NOT_LOGGED_IN；在登录页用非维护人账号登录 → 403 NOT_MAINTAINER，页面显示提示；维护人登录 → 200。
  - 维护：选无草稿的 2027 年，草稿中新增 2027-03-18 → 200，重读可见 draftState=added，页面日历标出该日。草稿不影响查询（仍为 404 YEAR_NOT_RECORDED）。不合格录入 → 422 ENTRY_INVALID（列出全部问题）。过期版本号放弃 → 409 DRAFT_CHANGED。按当前版本号放弃 → 200，hasDraft=false，计数与开始前相同，测试数据已清理。
  - 页面：`/api-docs`、`/years`、`/login` 在 1440 与 390 宽度下都是 200，scrollWidth 等于视口宽度（无横向滚动），截图中没有报错。
- 无法验证的部分：启动重试间隔、连接超时、30 秒放弃与退出码需要重启实例并读日志，公开入口做不到。规格 AC5 括注也写明“需要读代码证明”。“现有自动化测试全部通过”是平台在第 8 步执行的结果，核验没有看到运行记录。所以整条判无法验证，归为测试缺口。
- 证据：`evidence/ac5-regression-api.json`、`evidence/ac5-regression-maintain.json`、`evidence/ac5-page-api-docs-desktop.png`、`evidence/ac5-page-api-docs-mobile.png`、`evidence/ac5-page-years-desktop.png`、`evidence/ac5-page-years-mobile.png`、`evidence/ac5-page-login-desktop.png`、`evidence/ac5-login-non-maintainer.png`、`evidence/ac5-login-maintainer.png`、`evidence/ac5-year-before-desktop.png`、`evidence/ac5-year-draft-desktop.png`、`evidence/unobservable-startup.md`、`evidence/steps.md`。

### AC6：启动等待时长变量 —— 无法验证（unverifiable，test-gap）

- 预期：合法 N 时在 N～N+7 秒内 fatal，或在 N 秒内恢复后正常启动；0、负数、小数、非数字时写 fatal“configuration error: …”（只含变量名），退出码 1，不重试、不监听；`docs/operations.md` 第 1、4 节已更新。
- 原因：核验不能给测试环境的实例设置环境变量，也不能重启实例。`docs/` 不在核验可读范围内。只能由开发者测试（S5～S7、startupConfig 单元测试）证明，文档由评审核对。
- 证据：`evidence/unobservable-startup.md`。

### AC7：启动日志诊断字段与凭据保护 —— 无法验证（unverifiable，test-gap）

- 预期：warn 与 fatal 带 `db.host`、`db.port`；有错误码时带 `err.code`，超时则不带；不含账号、口令和库名；运行中 /healthz 的 error 日志不加字段。
- 原因：需要在启动时让数据库不可达并读取容器日志，公开入口做不到。只能由开发者测试（S4、S8a～S8c、S9）证明。核验能做到的是：公开接口返回（/healthz、查询、维护）里都没有出现数据库主机、账号或口令；证据文件已检查过，不含测试口令或数据库口令。
- 证据：`evidence/unobservable-startup.md`、`evidence/ac5-regression-api.json`。

## 未申报的自定事项

无。测试环境上能观察到的行为都没有超出意图、规格与实现报告的范围。

## 观察

- 非维护人登录失败后，登录页保留了账号输入框中的账号，并清空了密码框（`evidence/ac5-login-non-maintainer.png`）。这是既有行为，本次未改，不作判定。

## 冒烟的挑选与确认

- 候选：本次端到端用例中新增的 `e2e/health.spec.ts`（已部署环境 `GET /healthz` 为 200 `{"status":"ok"}`）。它对应本次主路径 AC1，单独运行只需几秒。命令：`npm run test:e2e -- e2e/health.spec.ts`。
- 冒烟用例更新：实现报告写的是“无”。SMK-001、SMK-002 对应的查询与维护接口这次没有改，核验回归也没有发现变化，不需要更新或去掉。

## 汇总

| 编号 | 结论 | 归类 |
|---|---|---|
| AC1 | 达标（依赖假设：用 FR-003 推断这次启动无 fatal） | — |
| AC2 | 无法验证 | 测试缺口 |
| AC3 | 无法验证 | 测试缺口 |
| AC4 | 无法验证（需要运维确认记录） | 测试缺口 |
| AC5 | 无法验证（接口回归实测一致，启动参数部分不可观察） | 测试缺口 |
| AC6 | 无法验证 | 测试缺口 |
| AC7 | 无法验证 | 测试缺口 |

没有发现产品缺陷。

## 进度

- 已验：AC1、AC2、AC3、AC4、AC5、AC6、AC7（全部）。
- 剩余：无。
- 下一步：提交结果信封。
