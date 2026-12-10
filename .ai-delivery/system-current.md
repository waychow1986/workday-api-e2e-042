# 系统现状

本文只写仓库代码里已有的事实，每条注明出处（仓库相对路径，必要时带行号或符号名）。最近一次更新：交付 DLV-20261210-769214FEBBE9 V1（Feature 目录 `.ai-delivery/features/003-v1`，问题报告 IR-362“启动时数据库不可用”的修复）发布后的样子。此前：交付 DLV-20261130-821B8BDD2B61 V1（`.ai-delivery/features/001-v1`）新建了全部系统代码。

本次交付（003）改动的部分：启动等待数据库的实现与日志字段（第 3 节 `src/server.ts`、`src/db/waitForDb.ts`，第 8.4 节）、新增环境变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS`（第 5.2 节）、启动场景测试与健康检查端到端用例（第 9 节）、命令登记出处（第 4 节）、运维要点（第 10 节）；接口、数据模型、业务规则、依赖声明与部署声明未改。出处：`git diff 830cdd9..HEAD`（`src/config.ts`、`src/server.ts`、`src/db/waitForDb.ts`、`docs/operations.md`、`e2e/health.spec.ts`、`test/`）。

## 1. 系统概览

- 系统名称：工作日查询服务（包名 `workday-service`，版本 `1.0.0`）。出处：`package.json`（`name`、`version`、`description`）。
- 组成：一个 Node.js 单体 HTTP 服务，同时提供
  - 内网查询接口（单日、区间、下一个工作日、第 N 个工作日），不需要任何凭据；出处：`src/routes/queryApi.ts`。
  - 维护接口 `/admin/api/*`（登录会话、年份列表、年度视图、共享草稿增删改、放弃草稿、保存并生效、修改历史），除登录端点外都要求维护人会话；出处：`src/routes/sessionApi.ts`、`src/routes/adminApi.ts`。
  - 维护页面与查询接口说明页（静态 HTML + 浏览器端 ES 模块脚本）；出处：`src/routes/pages.ts`、`public/`。
  - 健康检查 `GET /healthz`；出处：`src/routes/health.ts`。
- 唯一数据存储：PostgreSQL（服务启动时自行建表）。出处：`src/db/schema.sql`、`src/db/migrate.ts`、`docs/dependencies.json`。
- 判断口径：周一至周五默认普通工作日、周六周日默认周末；已录入年份中录为“节假日放假”的日期为非工作日，录为“调休上班”的日期为工作日；年份未“已录入”时不给结论。出处：`src/domain/calendar.ts`（`buildDay`、`Calendar.classifyDay`）。
- 部署形态：单个容器服务 `workday`，端口 8080，健康检查路径 `/healthz`，`exposed: true`。出处：`docs/deployment.json`、`Dockerfile`。
- 交付时不预置任何年份数据（建表脚本只建结构）。出处：`src/db/schema.sql` 文件头注释与内容（无 INSERT）。

## 2. 技术栈与版本

| 项 | 版本 / 取值 | 出处 |
|---|---|---|
| 语言 | TypeScript `^5.9.3`（锁定 5.9.3），`strict`，`target`/`lib` ES2023，`module`/`moduleResolution` NodeNext；ESM（`"type": "module"`） | `package.json`、`package-lock.json`、`tsconfig.json` |
| 运行时 | Node.js `>=22`（`engines`）；容器镜像 `node:24-bookworm-slim`（构建与运行两阶段） | `package.json`、`Dockerfile` |
| Web 框架 | fastify `^5.12.8`（锁定 5.12.8） | `package.json`、`package-lock.json` |
| Fastify 插件 | `@fastify/cookie` `^11.1.5`（11.1.5）、`@fastify/static` `^11.0.0`（11.0.0） | 同上 |
| 数据库驱动 | pg `^8.23.1`（8.23.1） | 同上 |
| 日志 | pino `^10.4.0`（10.4.0），JSON 行 | 同上；`src/server.ts`、`src/app.ts` |
| 数据库 | PostgreSQL；依赖声明要求 14 及以上，平台容器镜像 `docker.io/library/postgres:16-bookworm` | `docs/dependencies.json` |
| 开发依赖 | `@playwright/test` 1.65.1（固定版本）、tsx `^4.23.15`（4.23.15）、`@types/node` `^24.19.4`、`@types/pg` `^8.23.1` | `package.json`、`package-lock.json` |
| 单元 / 集成测试 | Node 内置 `node:test`，经 tsx 加载 `.ts` | `scripts/run-node-tests.mjs` |
| 端到端测试 | Playwright + Chromium（Desktop Chrome，1366×900），`locale` zh-CN、`timezoneId` Asia/Shanghai，单 worker 串行、不重试 | `playwright.config.ts` |
| 前端 | 无框架、无构建步骤；`public/js/*.js` 为带 `// @ts-check` 的浏览器 ES 模块，由 `tsc` 一并做类型检查 | `public/js/common.js`、`tsconfig.json`（`include` 含 `public/js/**/*.js`、`checkJs: true`） |

## 3. 目录与模块

| 路径 | 职责 | 出处 |
|---|---|---|
| `src/server.ts` | 进程入口：读配置 → 建连接池并等待数据库（等待时长取配置 `dbStartupWaitSeconds`，缺省 30 秒；每 2 秒重试）→ 建表 → 自检保护触发器 → 组装应用并监听 `0.0.0.0:PORT`；处理 SIGTERM/SIGINT 优雅退出。导入即执行 `main()`，测试不导入它，而以子进程启动 | `src/server.ts`（`main`）、`test/helpers/startupHarness.ts`（`startServer`） |
| `src/db/waitForDb.ts` | 启动等待数据库：`waitForDb(pool, {timeoutMs, onRetry})` 循环执行 `SELECT 1`，失败后回调 `onRetry` 并等 2 秒（`RETRY_INTERVAL_MS`）再试，从开始等待起超过 `timeoutMs` 后的那次失败抛出；日志字段纯函数 `startupDbTarget`（只取 `host`、`port`）、`errorCodeOf`（错误自身的非空字符串 `code`，否则 `undefined`）、`redactCredentials`（把消息中与所配置口令、账号相同的子串替换为 `[redacted]`，先口令后账号，空串跳过） | `src/db/waitForDb.ts` |
| `src/app.ts` | 组装 Fastify：日志配置与脱敏、统一错误处理、404 处理、注册各路由 | `src/app.ts`（`buildApp`） |
| `src/config.ts` | 读取并校验环境变量，出错抛 `ConfigError`（信息只含变量名，不含值）；`AppConfig` 含 `port`、`logLevel`、`dbStartupWaitSeconds`、`db`、`accounts` | `src/config.ts`（`AppConfig`、`loadConfig`） |
| `src/paths.ts` | 向上查找含 `package.json` 的应用根目录，给出 `schema.sql` 与 `public/` 路径（源码与 `dist/` 下都适用） | `src/paths.ts` |
| `src/auth/accounts.ts` | 解析维护人账号配置 `AIDH_SECRET_MAINTAINER_ACCOUNTS` | `src/auth/accounts.ts`（`parseAccounts`） |
| `src/auth/password.ts` | scrypt 口令散列与校验；账号不存在时用 `DUMMY_HASH` 做同等代价计算 | `src/auth/password.ts` |
| `src/auth/session.ts` | 会话 Cookie、令牌散列、维护人守卫 `resolveMaintainer`、退出 | `src/auth/session.ts` |
| `src/db/pool.ts` | 连接池（`max` 10、连接超时 5 秒、`search_path` 设为配置的 schema、`application_name` workday）、`withTransaction`；`date` 列按字符串返回，`int8` 转 Number | `src/db/pool.ts` |
| `src/db/schema.sql` / `migrate.ts` | 幂等建表脚本，启动时在 advisory lock（7310001）下执行 | `src/db/schema.sql`、`src/db/migrate.ts` |
| `src/db/selfCheck.ts` | 检查 6 个保护触发器存在且为 `ENABLE ALWAYS`（`tgenabled = 'A'`） | `src/db/selfCheck.ts`（`PROTECTION_TRIGGERS`、`checkProtectionTriggers`） |
| `src/domain/date.ts` | `YYYY-MM-DD` 字符串日期的纯运算（UTC 计算，不经本地时区）、严格解析、北京时间“今天”与 `+08:00` 时间格式 | `src/domain/date.ts` |
| `src/domain/calendar.ts` | 日期分类、区间查询、第 N 个工作日推算；`YearNotRecordedError` | `src/domain/calendar.ts` |
| `src/domain/queryParams.ts` | 查询参数校验与错误响应构造（`apiError`、`checkDate`、`checkRange`、`checkN`、`yearNotRecorded`） | `src/domain/queryParams.ts` |
| `src/domain/entryRules.ts` | 维护录入校验（`validateEntry`） | `src/domain/entryRules.ts` |
| `src/domain/diff.ts` | 已生效安排与草稿的差异（add/update/delete） | `src/domain/diff.ts` |
| `src/repo/publishedRepo.ts` | 查询侧读取：每个请求一个 `REPEATABLE READ READ ONLY` 事务，按年懒加载 | `src/repo/publishedRepo.ts` |
| `src/repo/scheduleRepo.ts` | 年份列表、年度视图、草稿操作、放弃草稿、保存并生效（写修改历史） | `src/repo/scheduleRepo.ts` |
| `src/repo/historyRepo.ts` | 修改历史读取与筛选（只 SELECT） | `src/repo/historyRepo.ts` |
| `src/repo/sessionRepo.ts` | 会话的增、查、删 | `src/repo/sessionRepo.ts` |
| `src/routes/*.ts` | HTTP 路由：`queryApi`、`sessionApi`、`adminApi`、`adminCommon`（公共工具）、`pages`、`health` | `src/routes/` |
| `src/tools/hash-password.ts` | 命令行生成维护人口令散列 | `src/tools/hash-password.ts` |
| `public/` | 页面 HTML（`login`、`years`、`year`、`history`、`api-docs`）、`css/style.css`、`js/*.js`（`common.js` 封装接口调用、转义、顶栏、弹窗） | `public/`、`src/routes/pages.ts`（`PAGES`） |
| `test/unit/`、`test/integration/`、`test/helpers/` | 单元测试（不连库）、集成测试（连真实 PostgreSQL）、测试用应用组装（`testApp.ts`）与启动场景夹具（`startupHarness.ts`） | `test/` |
| `e2e/` | Playwright 端到端用例（`access`、`fresh`、`health`、`maintain`、`query`）与 `support/` | `e2e/` |
| `scripts/` | 测试运行脚本、本地 schema 建删、依赖探测脚本 `probe/postgres.sh` | `scripts/` |
| `docs/` | 依赖声明、部署声明、运维说明 | `docs/dependencies.json`、`docs/deployment.json`、`docs/operations.md` |

## 4. 命令

| 命令 | 作用 | 出处 |
|---|---|---|
| `npm ci` | 安装依赖（开发环境准备命令） | `.ai-delivery/features/001-v1/runtime/deployment.json`、`.ai-delivery/features/003-v1/runtime/deployment.json`（`developerSetupCommands`） |
| `npm run lint` | `tsc --noEmit -p tsconfig.json`：对 `src`、`test`、`e2e`、`playwright.config.ts`、`public/js` 做类型检查 | `package.json`、`tsconfig.json` |
| `npm run build` | `tsc -p tsconfig.build.json`：只编译 `src/**/*.ts` 到 `dist/` | `package.json`、`tsconfig.build.json` |
| `npm start` | `node dist/src/server.js` | `package.json` |
| `npm run test:unit` | `node scripts/run-node-tests.mjs test/unit`；目录下没有 `*.test.ts` 时以退出码 1 失败 | `package.json`、`scripts/run-node-tests.mjs` |
| `npm run test:integration` | 同上，目录 `test/integration`，`--test-concurrency=1`；需要 `AIDH_DEP_POSTGRES_*`。其中 `startup.test.ts` 以子进程 `node --import tsx src/server.ts` 启动真实服务，含约 30 秒以上的计时场景 | `package.json`、`test/helpers/testApp.ts`、`test/helpers/startupHarness.ts`、`test/integration/startup.test.ts` |
| `npm run test:e2e` | `scripts/run-e2e.sh`：要求 `AIDH_SERVICE_WORKDAY_URL`；缺 `node_modules/.bin/playwright` 时先 `npm ci`，再对该地址跑 Playwright | `package.json`、`scripts/run-e2e.sh` |
| `npm run test:e2e:local` | `scripts/run-local-e2e.sh`：在 dev 库建随机 schema、随机生成两个测试账号口令、在本机随机端口启动 `dist/src/server.js`，设置 `E2E_FRESH_INSTANCE=1` 跑 Playwright，结束（含失败）时停服务并删除 schema | `package.json`、`scripts/run-local-e2e.sh`、`scripts/local-schema.mjs` |
| `npm run hash-password` | `tsx src/tools/hash-password.ts`：从标准输入读口令（终端下不回显；管道输入取第一行），口令须 8–256 个字符，输出一行 `scrypt$…` 散列；镜像内可用 `node dist/src/tools/hash-password.js` | `package.json`、`src/tools/hash-password.ts`、`docs/operations.md` 第 2 节 |

交付验证命令登记：静态分析 `npm run lint`，构建 `npm run build`，开发者测试 `npm run test:unit`，集成测试 `npm run test:integration` 与 `npm run test:e2e:local`，功能测试 `npm run test:e2e`；交付 003 登记的命令集合与 001 相同。出处：`.ai-delivery/features/001-v1/runtime/deployment.json`、`.ai-delivery/features/003-v1/runtime/deployment.json`（`developerValidationCommands`）。

## 5. 依赖与配置

### 5.1 外部依赖

- `postgres`（`kind: postgresql`）：唯一数据存储；推荐形态 `container`（镜像 `postgres:16-bookworm`，端口 5432，存储 2 Gi，以 999:999 运行，库与账号均为 `workday`，口令由平台生成）；dev、test 均需真实实例；接入字段 `HOST`（主机名:端口）、`DATABASE`、`USERNAME`、`PASSWORD`（机密）、`SSLMODE`。探测脚本 `scripts/probe/postgres.sh`（只用 bash、python3，检查可达、可登录，并检查能在库中建表、写入、读出、删除）。出处：`docs/dependencies.json`、`scripts/probe/postgres.sh`。
- 应用机密 `MAINTAINER_ACCOUNTS`：只为 `test` 环境声明、必填；正式环境由技术人员在发布时提供。出处：`docs/dependencies.json`（`secrets`）、`docs/operations.md` 第 3 节。
- 测试身份：`E2E_MAINTAINER_ACCOUNT`、`E2E_MAINTAINER_PASSWORD`、`E2E_NON_MAINTAINER_ACCOUNT`、`E2E_NON_MAINTAINER_PASSWORD`。出处：`docs/deployment.json`（`testIdentities`）；端到端用例按 `AIDH_SECRET_E2E_*` 读取，见 `scripts/run-local-e2e.sh`、`e2e/support/env.ts`。
- 无其他外部服务；放假安排不从外部数据源同步。出处：`package.json` 依赖列表、`src/` 中只有 `pg` 一个外部连接。

### 5.2 服务读取的环境变量

| 变量 | 必填 | 规则 / 缺省 | 出处 |
|---|---|---|---|
| `AIDH_DEP_POSTGRES_HOST` | 是 | `主机名:端口`，无端口时按 5432；端口 1–65535 | `src/config.ts`（`loadDbConfig`） |
| `AIDH_DEP_POSTGRES_DATABASE` | 是 | — | 同上 |
| `AIDH_DEP_POSTGRES_USERNAME` | 是 | — | 同上 |
| `AIDH_DEP_POSTGRES_PASSWORD` | 是 | 机密 | 同上 |
| `AIDH_DEP_POSTGRES_SSLMODE` | 否 | `disable`（缺省）或 `require`；`require` 时 `ssl.rejectUnauthorized: true` | `src/config.ts`、`src/db/pool.ts` |
| `AIDH_DEP_POSTGRES_AUTH_MODE` | 否 | 只接受空或 `credential`，其他值拒绝启动 | `src/config.ts` |
| `AIDH_SECRET_MAINTAINER_ACCOUNTS` | 是 | 维护人账号 JSON 数组（见 5.3） | `src/config.ts`、`src/auth/accounts.ts` |
| `PORT` | 否 | 缺省 `8080`，1–65535 | `src/config.ts`；`Dockerfile` 设 `PORT=8080` |
| `LOG_LEVEL` | 否 | 缺省 `info`；`fatal`/`error`/`warn`/`info`/`debug`/`trace`/`silent` | `src/config.ts` |
| `WORKDAY_DB_STARTUP_WAIT_SECONDS` | 否 | 启动时等待数据库可达的最长时长（秒）；未设置或空串时 `30`；须为正整数（`^\d+$` 且 ≥1，允许前导 0 如 `045`，`0`、`00`、`1.5`、`30s`、带空格等不合格），不设上限；不合格时抛 `ConfigError`“WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。” | `src/config.ts`（`loadConfig`）、`test/unit/startupConfig.test.ts`、`docs/operations.md` 第 1 节 |
| `WORKDAY_DB_SCHEMA` | 否 | 缺省 `public`；须匹配 `^[a-z_][a-z0-9_]{0,62}$`；通过连接参数 `search_path` 生效，供集成测试与本地端到端隔离用 | `src/config.ts`、`src/db/pool.ts`、`docs/operations.md` 第 1 节 |

任一必填变量缺失或格式错误时，服务写一条 `fatal` 日志（`configuration error: …`，只含变量名或第几项哪个字段）并以退出码 1 退出。出处：`src/server.ts`（`main`）、`src/config.ts`、`src/auth/accounts.ts`。

### 5.3 维护人账号配置

- `AIDH_SECRET_MAINTAINER_ACCOUNTS` 为非空 JSON 数组，每项只允许字段 `account`（必填，`^[A-Za-z0-9._@-]{1,64}$`，不可重复）、`name`（可选，去首尾空白后 1–32 个字，缺省显示账号）、`passwordHash`（必填，`scrypt$N$r$p$<salt>$<hash>` 格式）、`maintainer`（必填，布尔）。出处：`src/auth/accounts.ts`。
- 账号只在启动时读入；增减账号、改口令需要更新变量后重启服务。出处：`src/server.ts`（`loadConfig` 只在启动调用）、`docs/operations.md` 第 5 节。
- 没有账号自助注册或账号管理页面、没有默认账号。出处：`src/routes/`（无相关路由）、`src/auth/accounts.ts`（空值即报错）。

### 5.4 构建与容器

- 两阶段构建：构建阶段 `npm ci --ignore-scripts`（`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`）并 `npm run build`；运行阶段只装生产依赖，复制 `dist/`、`public/`、`src/db/schema.sql`，`NODE_ENV=production`，以 UID 1000 运行，`EXPOSE 8080`，`CMD node dist/src/server.js`。出处：`Dockerfile`。
- 构建上下文排除 `node_modules`、`dist`、`.git`、`.ai-delivery`、`e2e`、`test`、`docs`、`scripts/probe`、`.env*` 等。出处：`.dockerignore`。
- 部署声明的错误日志规则：结构化日志字段 `level` 为 `error` 或 `fatal` 时记为高严重度，消息字段 `msg`。出处：`docs/deployment.json`（`operations.errorLogRules`）。

## 6. 接口

### 6.1 通用行为

- 路由忽略末尾斜杠；请求体上限 64 KiB；`trustProxy: true`。出处：`src/app.ts`（`Fastify({...})`）。
- 框架层抛出的 4xx 错误（如请求体格式错、过大）统一回 400 `{"error":{"code":"INVALID_REQUEST","message":"请求格式不对。"}}`；其他未处理异常回 500 `INTERNAL_ERROR`（“服务出错了，请稍后再试。”）并写 `error` 日志。出处：`src/app.ts`（`setErrorHandler`）。
- 未匹配路由：`GET` 且路径不以 `/api/`、`/admin/api/` 开头时回 404 HTML “页面不存在”；否则回 404 JSON `NOT_FOUND`（“没有这个接口。”）。出处：`src/app.ts`（`setNotFoundHandler`）、`src/routes/pages.ts`（`NOT_FOUND_HTML`）。
- 错误响应统一为 `{"error":{"code","message",...附加字段}}`。出处：`src/domain/queryParams.ts`（`apiError`）。
- 所有响应带 `X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`；HTML 响应另带 `Content-Security-Policy`（`default-src 'self'` 等）、`X-Frame-Options: DENY`、`Cache-Control: no-cache`。出处：`src/routes/pages.ts`（`onSend` 钩子、`CSP`）。
- 命中 `/api/` 路由（或未命中路由但原始地址以 `/api/` 开头）的响应带 `Cache-Control: no-store`；判断按命中的路由模式。出处：`src/routes/queryApi.ts`（`onSend` 钩子）。
- 应用不做来源地址限制；“只在内网提供”依赖部署网络。出处：`src/`（无来源地址检查）、`docs/operations.md` 第 3 节第 5 条。

### 6.2 查询接口（不需要任何凭据）

出处：`src/routes/queryApi.ts`、`src/domain/calendar.ts`、`src/domain/queryParams.ts`、`src/repo/publishedRepo.ts`。

| 端点 | 参数 | 成功响应 |
|---|---|---|
| `GET /api/days/{date}` | 路径参数 `date` | 一个 `Day` 对象 |
| `GET /api/days?start=&end=` | `start`、`end`（含两端，最多 366 天） | `{start, end, count, workdayCount, days: Day[]}` |
| `GET /api/workdays/next?date=` | `date` | `{from, result, resultDay: Day, skippedNonWorkdays}` |
| `GET /api/workdays/nth?date=&n=` | `date`、`n`（1–366 的整数） | `{from, n, result, resultDay: Day, skippedNonWorkdays}` |

- `Day`：`{date, weekday (1=周一…7=周日), weekdayName (“周一”…), isWorkday, type, typeName, holidayName}`；`type` 为 `workday`（普通工作日）/`weekend`（周末）/`holiday`（节假日放假）/`adjusted_workday`（调休上班），`holidayName` 只在后两种时有值，否则为 `null`。出处：`src/domain/calendar.ts`（`Day`、`TYPE_NAMES`、`buildDay`）。
- 推算：不含给出的日期，从次日起逐日判断，第 N 个工作日即结果；`next` 等同 `n=1`；`skippedNonWorkdays` 为途中跳过的非工作日数。出处：`src/domain/calendar.ts`（`findNthWorkday`）、`src/routes/queryApi.ts`。
- 每个请求在一个 `REPEATABLE READ READ ONLY` 事务中读数据，按年懒加载并在请求内缓存，保证一次请求只看同一份已生效安排。出处：`src/repo/publishedRepo.ts`（`withPublishedSnapshot`）、`src/domain/calendar.ts`（`Calendar.cache`）。
- 一个年份“已录入”只看 `schedule_year.published = true`，与 `published_entry` 中有无该年条目无关。出处：`src/repo/publishedRepo.ts`（`loadYear`）。
- 日期解析严格：只接受 `YYYY-MM-DD`、年份 0001–9999、该日真实存在。出处：`src/domain/date.ts`（`parseDate`）。

错误码（查询接口）：

| HTTP | `code` | 情形 | 附加字段 | 出处 |
|---|---|---|---|---|
| 400 | `INVALID_DATE` | 日期缺失（“缺少日期 {field}。”）、格式不对、日期不存在；同名参数重复出现也按格式不对处理 | `field`、`value`（截断到 40 字） | `src/domain/queryParams.ts`（`checkDate`） |
| 400 | `START_AFTER_END` | 区间开始晚于结束 | `start`、`end` | `checkRange` |
| 400 | `RANGE_TOO_LONG` | 区间超过 366 天 | `days`、`maxDays` | `checkRange`（`MAX_RANGE_DAYS`） |
| 400 | `INVALID_N` | `n` 不是 1–366 的整数（正则 `^[1-9]\d{0,2}$` 且 ≤366） | `value`、`min`、`max` | `checkN`（`MAX_N`） |
| 404 | `YEAR_NOT_RECORDED` | 所查日期、区间内任一年份或推算途经的年份未录入；不返回任何一天的结论 | `years`（升序） | `yearNotRecorded`、`Calendar.queryRange`/`findNthWorkday` |

- 区间查询先检查区间覆盖的所有年份，未录入的年份全部列入 `years`；推算遇到第一个未录入年份即停止并报错。出处：`src/domain/calendar.ts`（`queryRange`、`findNthWorkday`）。

### 6.3 会话接口

出处：`src/routes/sessionApi.ts`、`src/auth/session.ts`、`src/auth/password.ts`。

| 端点 | 行为 |
|---|---|
| `POST /admin/api/session` | 请求须 `Content-Type: application/json`，体只含 `account`（1–64 字符）、`password`（1–256 字符）；否则 400 `INVALID_REQUEST`。账号不存在或口令错 → 401 `INVALID_CREDENTIALS`（“账号或密码不对，请重新输入。”）；口令对但 `maintainer=false` → 403 `NOT_MAINTAINER`；成功 → 新建会话、设 Cookie，返回 `{account, name}`，写 `info` 日志 `maintainer logged in`（含账号名） |
| `GET /admin/api/session` | 当前会话有效且账号仍为维护人 → `{account, name}`；否则 401 `NOT_LOGGED_IN` 或 403 `NOT_MAINTAINER` |
| `DELETE /admin/api/session` | 删除当前会话（如有）、清除 Cookie，回 204 |

- Cookie：名 `wd_session`，`HttpOnly`、`Secure`、`SameSite=Strict`、`Path=/`、`Max-Age` 12 小时；值为 32 字节随机数的 base64url，库中只存其 SHA-256。出处：`src/auth/session.ts`（`SESSION_COOKIE`、`SESSION_HOURS`、`setSessionCookie`、`newToken`、`tokenHash`）。
- 会话 12 小时绝对过期；登录时顺带删除已过期会话。出处：`src/repo/sessionRepo.ts`（`createSession`、`findSession`）。
- 每个请求都按当前账号配置核对：会话所属账号已不在配置中 → 401 `NOT_LOGGED_IN`；已改为 `maintainer=false` → 403 `NOT_MAINTAINER`。出处：`src/auth/session.ts`（`resolveMaintainer`）。

### 6.4 维护接口（要求维护人会话）

- 守卫：`preHandler` 钩子按命中的路由模式判断，凡以 `/admin/api/` 开头且不是 `/admin/api/session` 的路由都先执行 `resolveMaintainer`，失败回 401 `NOT_LOGGED_IN` / 403 `NOT_MAINTAINER`。出处：`src/routes/adminApi.ts`（`registerAdminApi` 内 `addHook`）。
- 写操作要求 `Content-Type: application/json`、请求体为对象且只含允许字段，否则 400 `INVALID_REQUEST`。出处：`src/routes/adminCommon.ts`（`requireJsonBody`）。
- 路径中的年份须为 4 位数字且 ≥1，否则 400 `INVALID_YEAR`。出处：`src/routes/adminApi.ts`（`parseYear`）。

| 端点 | 请求 | 响应 / 行为 | 出处 |
|---|---|---|---|
| `GET /admin/api/years` | — | `{today, thisYear, creatableYears, years: YearSummary[]}`；`years` 只含已录入或有草稿的年份（按年降序）；`creatableYears` 为今年前一年至后两年中尚未录入的年份 | `src/repo/scheduleRepo.ts`（`listYears`） |
| `GET /admin/api/years/{year}` | — | `YearView` | `getYearView`、`buildView` |
| `POST /admin/api/years/{year}/draft/entries` | `{start, end?, type, holidayName}` | 把 `start`–`end`（含两端）每一天加入草稿，返回 `YearView` | `addDraftEntries` |
| `PUT /admin/api/years/{year}/draft/entries/{date}` | `{date, type, holidayName}` | 修改草稿中的一条（可改到本年内另一天），返回 `YearView` | `updateDraftEntry` |
| `DELETE /admin/api/years/{year}/draft/entries/{date}` | — | 从草稿删除一条，返回 `YearView` | `deleteDraftEntry` |
| `DELETE /admin/api/years/{year}/draft?draftRevision=` | 查询参数 `draftRevision` | 版本号一致时丢弃草稿，返回 `YearView` | `discardDraft` |
| `POST /admin/api/years/{year}/publish` | `{draftRevision, confirmEmpty?}` | 保存并生效，返回 `{batchId, kind, changeCount, year: YearView}`，写 `info` 日志 `schedule published` | `publishYear`；`src/routes/adminApi.ts` |
| `GET /admin/api/history?year=&date=&by=&action=` | 只允许这四个参数，均可选 | `{matchedChangeCount, filters: {years, people}, batches: HistoryBatch[]}` | `src/repo/historyRepo.ts`（`readHistory`） |

- `YearView`：`{year, status ('recorded'|'draft'|'unrecorded'), creatable, hasDraft, draftRevision, pendingChangeCount, lastSavedBy, lastSavedAt, counts: {total, holidayDays, adjustedWorkdays}, entries: YearEntry[]}`；`YearEntry` 为 `{date, weekday, type, holidayName, draftState (null|'added'|'modified'|'deleted'), published}`。时间为北京时间 `YYYY-MM-DDTHH:mm:ss+08:00`。出处：`src/repo/scheduleRepo.ts`（接口定义与 `buildView`）、`src/domain/date.ts`（`toBeijingIso`）。
- `YearSummary`：`{year, status ('recorded'|'draft'), hasUnsavedChanges, holidayDays, adjustedWorkdays, countsIncludeDraft, byHoliday: [{name, holidayDays, adjustedWorkdays}], lastSavedBy, lastSavedAt}`。出处：`src/repo/scheduleRepo.ts`（`YearSummary`、`listYears`、`byHoliday`）。
- `HistoryBatch`：`{id, year, kind ('first_save'|'update'), savedAt, savedBy: {account, name}, changeCount, matchedCount, changes: [{date, weekday, action, before, after}]}`；按保存时间降序；`changeCount = 0` 的批次只在未按日期、动作筛选时出现。出处：`src/repo/historyRepo.ts`。

维护接口的业务错误码：

| HTTP | `code` | 情形 | 出处 |
|---|---|---|---|
| 409 | `YEAR_NOT_CREATABLE` | 年份既未录入、也无草稿，且不在可新建范围（北京时间今年的前一年至后两年） | `src/repo/scheduleRepo.ts`（`inCreatableRange`、`operable`、`notCreatable`） |
| 422 | `ENTRY_INVALID` | 录入校验不通过；`problems` 列出全部问题（见 8.2），`message` 为各条说明以空格连接 | `entryInvalid`、`src/domain/entryRules.ts` |
| 404 | `ENTRY_NOT_FOUND` | 修改或删除的日期不在草稿中 | `entryNotFound` |
| 409 | `DRAFT_CHANGED` | 放弃或保存时 `draftRevision` 与当前不一致；附 `year`（最新 `YearView`） | `draftChanged` |
| 409 | `NOTHING_TO_SAVE` | 已录入年份没有任何差异时保存 | `publishYear` |
| 409 | `EMPTY_YEAR_CONFIRM_REQUIRED` | 首次保存且一条安排都没有、未带 `confirmEmpty: true` | `publishYear` |
| 400 | `INVALID_YEAR` / `INVALID_REQUEST` | 年份不合格 / 请求格式、字段、日期参数不合格 | `src/routes/adminApi.ts`、`src/routes/adminCommon.ts` |

### 6.5 页面路由

| 路径 | 文件 | 出处 |
|---|---|---|
| `/` | 302 重定向到 `/years` | `src/routes/pages.ts` |
| `/login` | `public/login.html` | `src/routes/pages.ts`（`PAGES`） |
| `/years` | `public/years.html`（年份列表） | 同上 |
| `/years/:year` | `public/year.html`（年度安排：日历、明细、草稿录入、保存并生效、放弃修改） | 同上；`public/js/year.js` |
| `/history` | `public/history.html`（修改历史与筛选） | 同上；`public/js/history.js` |
| `/api-docs` | `public/api-docs.html`（查询接口说明与“试一试”） | 同上；`public/js/api-docs.js` |

- `public/` 下的 CSS、JS 由 `@fastify/static` 直接下发（`index: false`、`Cache-Control: no-cache`）。页面不内嵌安排数据，内容全部由页面脚本调用上面的接口得到；页面请求均带 `cache: 'no-store'`、`credentials: 'same-origin'`。出处：`src/routes/pages.ts`、`public/js/common.js`（`api`）。
- 页面本身不做登录拦截，未登录时由页面脚本根据接口的 401/403 显示提示。出处：`src/routes/pages.ts`（页面路由无守卫）、`public/js/common.js`。

### 6.6 健康检查

- `GET /healthz`：`SELECT 1` 成功回 200 `{"status":"ok"}`，失败回 503 `{"status":"db-unavailable"}` 并写 `error` 日志；该路由日志级别为 `warn`（正常请求不记访问日志）。出处：`src/routes/health.ts`。

## 7. 数据模型（PostgreSQL）

建表脚本幂等（只用 `CREATE ... IF NOT EXISTS`、`CREATE OR REPLACE`、`ALTER TABLE ... ENABLE ALWAYS TRIGGER`），服务每次启动在 advisory lock 下执行；表建在 `search_path` 指定的 schema（缺省 `public`）。出处：`src/db/schema.sql`、`src/db/migrate.ts`、`src/db/pool.ts`。

| 表 | 列与约束 | 用途 |
|---|---|---|
| `schedule_year` | `year` smallint PK（1–9999）；`published` bool 缺省 false；`last_saved_at` timestamptz；`last_saved_by_account`、`last_saved_by_name` text；`has_draft` bool 缺省 false；`draft_revision` bigint ≥0 缺省 0 | 每个出现过的年份一行；`published` 即“已录入” |
| `published_entry` | `day` date PK；`year` smallint FK→`schedule_year`；`type` ∈ {`holiday`,`adjusted_workday`}；`holiday_name` 1–10 字；检查 `year` 与 `day` 的年份一致、`adjusted_workday` 只能在周六日；索引 `(year)` | 已生效的安排，查询只读它 |
| `draft_entry` | 与 `published_entry` 结构、约束相同；索引 `(year)` | 共享草稿：有草稿时存该年完整的草稿条目集合 |
| `change_batch` | `id` bigint identity PK；`year`；`saved_at` 缺省 now()；`saved_by_account`、`saved_by_name`；`kind` ∈ {`first_save`,`update`}；`change_count` int；索引 `(saved_at DESC)` | 修改历史：每次保存并生效一批 |
| `change_item` | PK `(batch_id, day)`；`batch_id` FK→`change_batch` ON DELETE RESTRICT；`action` ∈ {`add`,`update`,`delete`}；`before_type`/`before_name`/`after_type`/`after_name` 可空；索引 `(day)` | 修改历史：每批中逐日的变化 |
| `maintainer_session` | `token_hash` bytea PK；`account`；`created_at` 缺省 now()；`expires_at` | 维护人登录会话 |

出处：`src/db/schema.sql`。

数据库层保护（触发器均 `ENABLE ALWAYS`）：

- `change_batch`、`change_item`：`UPDATE`、`DELETE`、`TRUNCATE` 一律被拒（`history_is_append_only`），修改历史只增不改不删。
- `schedule_year`：拒绝 `DELETE`/`TRUNCATE`、拒绝把 `published` 从 true 改回 false、拒绝 `draft_revision` 变小（`schedule_year_protect`）。
- 启动时自检上述 6 个触发器（`change_batch_no_update_delete`、`change_batch_no_truncate`、`change_item_no_update_delete`、`change_item_no_truncate`、`schedule_year_guard`、`schedule_year_no_truncate`）存在且 `tgenabled = 'A'`，否则写 `fatal` 并退出。由于建表脚本每次启动都会 `CREATE OR REPLACE TRIGGER` 并 `ENABLE ALWAYS`，缺失或被关闭的触发器会在自检前被恢复。

出处：`src/db/schema.sql`、`src/db/selfCheck.ts`、`src/server.ts`。

## 8. 业务规则与约定

### 8.1 草稿与保存并生效

出处：`src/repo/scheduleRepo.ts`。

- 每个年份最多一份共享草稿（所有维护人共用）。第一次草稿操作时以当前已生效安排为底复制出草稿；草稿操作只改 `draft_entry`，不影响查询。每次草稿操作、放弃、保存都使 `draft_revision` 加 1。（`draftOperation`、`discardDraft`、`publishYear`）
- 草稿操作、放弃、保存都在事务中先 `SELECT ... FOR UPDATE` 锁住年份行；在可新建范围内时先插入年份行（`ON CONFLICT DO NOTHING`）。（`lockYear`）
- 可操作的年份：已录入或有草稿的年份，或北京时间今年的前一年至后两年；其余年份的写操作返回 `YEAR_NOT_CREATABLE`。（`inCreatableRange`、`operable`）
- 保存并生效在一个事务中完成：校验 `draftRevision` → 计算差异 → 用草稿（无草稿时用已生效内容）整体替换 `published_entry` 中该年条目 → 置 `published = true`、清草稿、记录保存人与时间 → 写入 `change_batch` 与逐日 `change_item`。首次保存 `kind = first_save`，之后为 `update`。查询因此要么看到保存前、要么看到保存后的完整安排。（`publishYear`）
- 首次保存允许空年份（一条安排都没有），但必须带 `confirmEmpty: true`；已录入年份没有差异时不允许保存。（`publishYear`）
- 放弃草稿不写修改历史；放弃后未保存过的年份回到“未录入”。（`discardDraft`、`statusOf`）
- 年份状态：`published` → `recorded`；否则有草稿 → `draft`；否则 `unrecorded`。（`statusOf`）

### 8.2 录入校验

出处：`src/domain/entryRules.ts`（`validateEntry`）。按固定顺序收集全部问题：

| `code` | 规则 |
|---|---|
| `DATE_REQUIRED` / `DATE_INVALID` | 开始日期必填；开始、结束日期须为合法日期 |
| `DATE_OUT_OF_YEAR` | 开始与结束都须在路径中的年份内 |
| `END_BEFORE_START` | 结束不得早于开始 |
| `ADJUSTED_WORKDAY_NOT_WEEKEND` | 调休上班只能录在周六或周日（附 `dates`） |
| `DUPLICATE_DATE` | 同一天在草稿中只能有一条（修改时排除被修改的那一天；附 `dates`） |
| `TYPE_INVALID` | 类型须为 `holiday` 或 `adjusted_workday` |
| `NAME_REQUIRED` / `NAME_TOO_LONG` / `NAME_INVALID` | 节日名称去首尾空白后必填、最多 10 个字、不得含控制字符或行/段分隔符 |

- “节假日放假”允许录在任何一天（包括周末），无星期限制。出处：`src/domain/entryRules.ts`（只对 `adjusted_workday` 检查星期）、`src/db/schema.sql`（只对 `adjusted_workday` 有星期约束）。
- 修改只改一天（服务端把 `end` 置空）。出处：`src/repo/scheduleRepo.ts`（`updateDraftEntry`）。

### 8.3 日期与时间

- 日期一律为 `YYYY-MM-DD` 字符串，运算按 UTC 进行、不经过本地时区；数据库 `date` 列按字符串读出。出处：`src/domain/date.ts`、`src/db/pool.ts`（`setTypeParser`）。
- “今天”“今年”按北京时间（UTC+8）计算；对外时间格式为 `YYYY-MM-DDTHH:mm:ss+08:00`。出处：`src/domain/date.ts`（`beijingToday`、`toBeijingIso`）、`src/repo/scheduleRepo.ts`（`thisYearOf`）。

### 8.4 安全与日志

- 口令散列：scrypt（N=16384、r=8、p=1、32 字节、16 字节随机盐），格式 `scrypt$N$r$p$<salt base64>$<hash base64>`；校验用 `timingSafeEqual`；账号不存在时仍对 `DUMMY_HASH` 计算一次。出处：`src/auth/password.ts`、`src/routes/sessionApi.ts`。
- 启动等待数据库的日志（出处：`src/server.ts`（`main`）、`src/db/waitForDb.ts`、`docs/operations.md` 第 4 节）：
  - 每次连库失败且未超时：`warn`“database not reachable yet, retrying”，带 `db: {host, port}`，错误带非空字符串 `code` 时另带 `err: {code}`（如 `ECONNREFUSED`、`ENOTFOUND`、SQLSTATE `28P01`；连接超时“Connection terminated due to connection timeout”没有 code，不带 `err`）。
  - 超过等待时长：`fatal`“database unavailable at startup”，带 `db: {host, port}` 与 `err: {message, code?}`，`message` 中与所配置账号、口令相同的子串替换为 `[redacted]`；随后以退出码 1 退出，不监听端口。
  - 日志不带库名、账号、口令；重试间隔 2 秒与单次连接超时 5 秒（`src/db/pool.ts` `connectionTimeoutMillis`）未变。
- 日志：pino JSON 行，`level` 字段为文字；`req` 只记 `method`、`url`，`res` 只记 `statusCode`；`cookie`、`authorization`、`set-cookie` 头被替换为 `[redacted]`；不记录请求体。出处：`src/app.ts`（`logger` 配置）、`src/server.ts`。
- 会话令牌只以 SHA-256 存库；Cookie 不能被脚本读取。出处：`src/auth/session.ts`、`src/db/schema.sql`（`maintainer_session.token_hash`）。
- 仓库中不保存连接信息、口令或机密取值；测试与本地端到端脚本的口令运行时随机生成且不输出。出处：`docs/operations.md` 文首、`scripts/run-local-e2e.sh`。

### 8.5 代码约定

- 领域逻辑（`src/domain/`）为不连库的纯函数，数据经 `YearSource` 等接口注入；数据库访问集中在 `src/repo/`；路由层只做参数校验与错误映射。出处：`src/domain/calendar.ts`（`YearSource`）、`src/repo/`、`src/routes/`。
- 应用组装函数 `buildApp` 接受可注入的时钟 `now` 与日志流，供测试使用。出处：`src/app.ts`（`AppDeps`）、`test/helpers/testApp.ts`。
- 代码注释与界面文字使用中文，注释中引用编码计划章节（如“计划 §5.1”）与规格条目编号（FR-xxx、AC-xx）。出处：`src/` 各文件头注释。

## 9. 测试

| 层次 | 位置 | 内容 | 出处 |
|---|---|---|---|
| 单元 | `test/unit/` | `accounts`、`calendar`、`date`、`diff`、`entryRules`、`queryParams`、`startupConfig`（`WORKDAY_DB_STARTUP_WAIT_SECONDS` 解析）、`waitForDb`（`errorCodeOf`、`redactCredentials`、`startupDbTarget`），以及 `no-history-mutation`（检查建表脚本与应用代码中没有删改修改历史、清空表、删表、关触发器的语句） | `test/unit/*.test.ts` |
| 集成 | `test/integration/` | 查询接口、维护接口与草稿/保存、修改历史、会话；连真实 PostgreSQL，在 dev 库中建随机名 schema 执行建表脚本、结束时删除，使用固定时钟与测试账号 | `test/integration/*.test.ts`、`test/helpers/testApp.ts` |
| 集成（启动场景） | `test/integration/startup.test.ts` | 以子进程启动真实服务（`node --import tsx src/server.ts`，随机端口），读标准输出的 JSON 日志、退出码并检查端口是否监听；不可达由本机真实网络条件构造：沉默监听（接受 TCP 不回应，复现 IR-362 的连接超时）、无人监听端口（`ECONNREFUSED`）、`.invalid` 域名（`ENOTFOUND`）、延迟开启的 TCP 转发到 dev 实例（暂不可达后恢复）。场景 S1 可达正常启动、S2 持续无响应约 30 秒后 fatal 退出码 1、S3 拒绝连接每 2 秒重试、S4 30 秒内恢复后 `/healthz` 200、S5/S6 等待时长 3 秒/45 秒、S7 时长取值不合格、S8a–c 日志 `db`/`err.code` 字段、S9 口令错误 `28P01` 且日志不含账号口令 | `test/integration/startup.test.ts`、`test/helpers/startupHarness.ts` |
| 端到端 | `e2e/` | `health`（已部署环境 `GET /healthz` 为 200 `{"status":"ok"}`）、`query`（查询接口）、`maintain`（维护页面录入、修改、保存）、`access`（未登录 / 非维护人 / 无凭据查询）、`fresh`（只在 `E2E_FRESH_INSTANCE=1` 的全新实例上运行） | `e2e/*.spec.ts`、`e2e/support/env.ts` |

- 冒烟集：`SMK-001`（`npm run test:e2e -- e2e/query.spec.ts`，查询接口主路径）、`SMK-002`（`npm run test:e2e -- e2e/maintain.spec.ts`，维护录入—保存并生效—查询主路径），均来自交付 DLV-20261130-821B8BDD2B61；交付 003 未新增或修改冒烟用例（实现报告“冒烟用例更新：无”）。出处：`.ai-delivery/smoke/index.json`、`.ai-delivery/features/003-v1/reports/implementation.md`。

## 10. 运维要点

- 启动时数据库在等待时长内（缺省 30 秒，可用 `WORKDAY_DB_STARTUP_WAIT_SECONDS` 调整）一直连不上，服务写 `fatal`“database unavailable at startup”并以退出码 1 退出；日志中的 `db.host`、`db.port`、`err.code` 用于区分端口无人监听、主机名无法解析、口令错误与连接超时。出处：`src/server.ts`、`docs/operations.md` 第 1、4 节。
- 部署声明与依赖声明未提供“数据库就绪后再启动”的顺序约束，也没有数据库可达性的监控或告警配置。出处：`docs/deployment.json`、`docs/dependencies.json`（交付 003 未改）。

- 正式运行环境的数据库与 `AIDH_SECRET_MAINTAINER_ACCOUNTS` 由负责发布的技术人员按 `docs/operations.md` 第 3 节提供；正式值只含真实维护人，不含测试账号。出处：`docs/operations.md`、`docs/dependencies.json`（`secrets[].purpose`）。
- 上线后需要维护人登录维护页面录入所需年份；录入前查询接口对所有日期回答 `YEAR_NOT_RECORDED`。出处：`docs/operations.md` 第 3 节第 7 条、`src/repo/publishedRepo.ts`。
- 持有数据库属主口令的人仍可通过 DDL 绕过修改历史保护触发器。出处：`docs/operations.md` 第 5 节。
