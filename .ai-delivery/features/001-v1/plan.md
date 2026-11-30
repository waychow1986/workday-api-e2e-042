# 工作日查询服务 编码计划

> 依据：已确认意图第 5 版（AC1–AC14、A1–A6、Q1–Q6）、规格 `spec.md`（FR/BR/LF/S1–S5）、已批准原型（提交 33943c7，第 3 轮，R1–R11 已定）、项目宪章、平台参考（`runtime/*.md`）。
> 项目现状：仓库中只有交付文档，没有代码，也没有 `.ai-delivery/system-current.md`；本计划全部是新建，不改任何已有代码、持续集成或基础设施定义。
> 本计划不改变任何已确认的产品行为；下面每个机制后面的括号写明它指回的需求、验收标准或约束。

## 0. 本次交付物一览

| 交付物 | 位置 | 本步骤状态 |
|---|---|---|
| 编码计划 | `.ai-delivery/features/001-v1/plan.md`（本文） | 已写 |
| 依赖声明（PostgreSQL + 应用机密 `MAINTAINER_ACCOUNTS`） | `docs/dependencies.json` | 已写 |
| 依赖探测脚本 | `scripts/probe/postgres.sh` | 已写，已在本地 PostgreSQL 16 上实测（见 §12） |
| 部署声明（服务、错误日志规则、测试身份） | `docs/deployment.json` | 已写 |
| 开发者命令 | `.ai-delivery/features/001-v1/runtime/deployment.json` | 已写 |
| 生产代码、测试、Dockerfile | 见 §2 | 由实现会话按本计划写 |

## 1. 技术方案总览

**一个服务 `workday` + 一个 PostgreSQL**，这是满足需求的最简单形态：

```
内网调用方 ──GET /api/...（无凭据）──┐
                                    ├─► workday（Node.js + TypeScript + Fastify，端口 8080）──► PostgreSQL（依赖 postgres）
维护人浏览器 ─页面 + /admin/api/...──┘        ├ 查询接口（只读、无缓存、单一快照）
                                              ├ 维护接口（会话 Cookie、维护人校验）
                                              └ 静态页面（登录、年份列表、年度编辑、修改历史、查询接口说明）
```

| 决定 | 做法 | 理由（指回） |
|---|---|---|
| 运行时与框架 | Node.js（镜像 `node:24-bookworm-slim`，代码兼容 Node 22+），TypeScript，Fastify 5，`pg` 驱动 | Pod 预装 Node；Fastify 自带 `inject()` 便于不起端口做集成测试；少量依赖 |
| 存储 | PostgreSQL（依赖 `postgres`），服务启动时执行幂等建表脚本 | 安排、共享草稿、修改历史要持久且跨实例一致（FR-002、FR-003、FR-075、S1、BR-4）；部署声明没有卷，服务本身不能存数据 |
| 读一致性 | 每个查询请求在一个 `REPEATABLE READ READ ONLY` 事务里读；保存并生效在一个事务里替换整年安排；查询不做任何缓存 | FR-003 整批生效、AC14 同一时刻结果相同、AC5 保存后立即生效 |
| 前端 | 服务直接下发的静态 HTML + 原生 JS（ES 模块，`// @ts-check` 由 `tsc` 检查），样式沿用原型 `style.css` | 原型就是原生 HTML/JS，照搬结构最省；不引入前端构建链 |
| 维护人账号 | 应用机密 `MAINTAINER_ACCOUNTS`（JSON，只含 scrypt 散列），启动时读入；提供 `npm run hash-password` 给技术人员生成散列 | A5、FR-050、R8；宪章“凭据保留在服务端、绝不记录 secret” |
| 会话 | 随机 32 字节令牌放 `HttpOnly; Secure; SameSite=Strict` Cookie，库里只存令牌的 SHA-256；每个请求重新核对账号仍是 `maintainer: true` | AC12、FR-052；最小权限 |
| 时区 | 日期计算全部按公历日期做纯日历运算（不经本地时区）；“今年”与历史时间按 `Asia/Shanghai` 计算与显示 | A3、S4、FR-062 |
| 日志 | Fastify 自带 pino JSON 日志，级别输出为文字（`"level":"error"`）；不记录请求体、Cookie、密码、节日名称等内容 | 宪章“绝不记录 secret 或客户内容”；部署声明 `errorLogRules` |

不做：缓存、消息队列、前端框架、OpenAPI 生成、多服务拆分、登录限流（规格 §14 未纳入）、来源 IP 限制（见风险 RK-1）。

## 2. 改哪些文件与实现顺序

全部为新建文件。实现会话按下面顺序推进，每一步先写失败的测试再实现（技能 tdd），每完成一组验收标准在本地 `git commit` 一次。

| 步 | 文件 | 内容 | 指回 |
|---|---|---|---|
| 1 | `package.json`、`package-lock.json`、`tsconfig.json`、`tsconfig.build.json`、`scripts/run-node-tests.mjs`、`.gitignore`、`.dockerignore`、`Dockerfile` | 依赖：`fastify@5`、`@fastify/static`、`@fastify/cookie`、`pg`；开发依赖：`typescript`、`tsx`、`@types/node`、`@types/pg`、`@playwright/test@1.65.1`（与 Pod 预装的 Chromium 1255 对应，见 §12）。`scripts` 见 §8。Dockerfile 两阶段：构建阶段 `npm ci && npm run build`；运行阶段 `npm ci --omit=dev`，拷入 `dist/`、`public/`、`src/db/schema.sql`，`USER 1000`，`EXPOSE 8080`，`CMD ["node","dist/src/server.js"]` | 部署声明；candidate.md 非 root |
| 1 | `src/config.ts` | 读环境变量（§9.3），缺值或格式错时以 `fatal` 日志说明缺哪个变量（不输出值）并退出码 1 | 宪章 |
| 1 | `src/db/pool.ts`、`src/db/schema.sql`、`src/db/migrate.ts` | 连接池（可选 `searchPath`，只供集成测试隔离用）；`pg_advisory_lock` 下执行幂等建表（§3） | FR-002、BR-4 |
| 1 | `src/app.ts`、`src/server.ts`、`src/routes/health.ts` | `buildApp(deps)` 注册全部路由；`server.ts` 读配置→迁移→监听 `0.0.0.0:$PORT`；`GET /healthz` | 部署声明 |
| 2 | `src/domain/date.ts` + `test/unit/date.test.ts` | 严格解析 `YYYY-MM-DD`（S5）、日期是否存在、加减天数、ISO 星期、`"周一"` 文字；全部按 UTC 纯日历运算 | FR-011、S5、A3 |
| 2 | `src/domain/calendar.ts` + `test/unit/calendar.test.ts` | 纯函数：`classifyDay`、`queryRange`、`findNthWorkday`，输入是一个 `YearSource`（按年返回“是否已录入 + 当年已生效条目”），见 §5.1 | FR-001、FR-005、FR-020–FR-034 |
| 2 | `src/domain/queryParams.ts` + `test/unit/queryParams.test.ts` | 查询参数校验与错误码（§4.1.5） | FR-011、FR-021、FR-022、FR-032、FR-041 |
| 3 | `src/repo/publishedRepo.ts`、`src/routes/queryApi.ts` + `test/integration/queryApi.test.ts` | 查询接口 4 个端点；在只读快照事务中按需加载年份 | AC1、AC2、AC6–AC11、AC13、AC14 |
| 4 | `src/auth/accounts.ts`、`src/auth/password.ts`、`src/auth/session.ts`、`src/repo/sessionRepo.ts`、`src/routes/sessionApi.ts`、`src/tools/hash-password.ts` + `test/unit/accounts.test.ts`、`test/integration/session.test.ts` | 账号配置解析、scrypt 校验（未知账号也做一次假校验，防止按耗时猜账号）、登录/退出/当前会话、`requireMaintainer` 守卫 | AC12、FR-050–FR-052 |
| 5 | `src/domain/entryRules.ts`、`src/domain/diff.ts` + 单元测试 | 录入校验（§5.3）、草稿与已生效安排的差异（§5.4） | FR-073、FR-074、FR-091、BR-1 |
| 5 | `src/repo/scheduleRepo.ts`、`src/routes/adminApi.ts` + `test/integration/adminSchedule.test.ts` | 年份列表、年度视图、草稿增改删、放弃、保存并生效（§4.2、§5.2） | AC3、AC4、AC5；FR-060–FR-079；S1 |
| 6 | `src/repo/historyRepo.ts`（并入 `adminApi.ts` 的历史端点）+ `test/integration/history.test.ts` | 修改历史读取与筛选；表上触发器禁止 UPDATE/DELETE | FR-090–FR-093、BR-4 |
| 7 | `public/css/style.css`、`public/js/common.js`、`public/js/{login,years,year,history,api-docs}.js`、`public/{login,years,year,history,api-docs}.html`、`src/routes/pages.ts` | 页面（§4.3），布局、文字与状态按原型第 3 轮；控件的无障碍角色与名称按 §6.2 | LF-001–LF-010；FR-042、FR-060–FR-093 |
| 8 | `playwright.config.ts`、`e2e/support/*.ts`、`e2e/*.spec.ts`、`scripts/run-local-e2e.sh` | 端到端用例（§7.3），既能对测试环境跑，也能由本地脚本对本机实例跑 | AC1–AC14 |
| 9 | `.ai-delivery/features/001-v1/reports/implementation.md` | 进度、实现中自定的事项（含 FR-099、S3 的做法）、冒烟用例更新（本次无老功能，写“无”） | 平台规则 |

`docs/dependencies.json`、`docs/deployment.json`、`scripts/probe/postgres.sh` 与开发者命令已由本步骤写好；实现中需要改动它们属于实质变化（以 `replan` 结束）。

## 3. 数据模型（PostgreSQL，`src/db/schema.sql`）

建表脚本幂等（`CREATE TABLE IF NOT EXISTS` 等），服务每次启动在 `pg_advisory_lock(7310001)` 下执行；交付时不预置任何年份或历史（BR-3、A4）。

### 3.1 `schedule_year` —— 每个出现过的年份一行

| 字段 | 类型 | 约束 | 含义（指回） |
|---|---|---|---|
| `year` | `smallint` | PK，`CHECK (year BETWEEN 1 AND 9999)` | 年份 |
| `published` | `boolean` | NOT NULL DEFAULT false | 是否“已录入”：首次保存并生效时置 true，之后永不回到 false（A2、BR-2、R5） |
| `last_saved_at` | `timestamptz` | NULL | 最后一次保存并生效的时间（FR-060、FR-070） |
| `last_saved_by_account` | `text` | NULL | 最后保存人账号 |
| `last_saved_by_name` | `text` | NULL | 最后保存人显示名（保存当时账号配置中的姓名，没有时为账号；S4） |
| `has_draft` | `boolean` | NOT NULL DEFAULT false | 是否有草稿（FR-075；S1 每年只有一份共享草稿） |
| `draft_revision` | `integer` | NOT NULL DEFAULT 0 | 草稿每变一次加 1；保存时核对（§5.2） |

行的生命周期：第一次在某年做草稿操作时插入（`published=false, has_draft=true`）→ 首次保存后 `published=true`；从未保存过的年份放弃草稿时删除该行（回到“未录入”，FR-078）。

**年份状态**（接口中的 `status`，FR-060）：`published=true` → `recorded`（已录入 · 查询已生效）；`published=false` 且 `has_draft=true` → `draft`（草稿 · 未生效）；没有行 → `unrecorded`（未录入）。`hasUnsavedChanges` = `published && has_draft && pendingChangeCount > 0`。

### 3.2 `published_entry` —— 已生效的安排（查询只读这张表）

| 字段 | 类型 | 约束 |
|---|---|---|
| `day` | `date` | PK（BR-1：每天最多一条） |
| `year` | `smallint` | NOT NULL，FK → `schedule_year(year)`，`CHECK (year = extract(year from day))` |
| `type` | `text` | NOT NULL，`CHECK (type IN ('holiday','adjusted_workday'))` |
| `holiday_name` | `text` | NOT NULL，`CHECK (char_length(holiday_name) BETWEEN 1 AND 10)` |
| — | — | `CHECK (type <> 'adjusted_workday' OR extract(isodow from day) IN (6,7))`（BR-1：调休上班只在周六日） |

索引：`(year)`。

### 3.3 `draft_entry` —— 共享草稿（有草稿时存放该年完整的草稿条目集合）

字段与 `published_entry` 相同（`day` PK、`year`、`type`、`holiday_name` 及同样的 CHECK）。开始草稿时把该年已生效条目整体复制进来，之后增改删只动这张表；保存时用它整体替换 `published_entry` 中该年的条目，然后清空。这样“几处未保存的修改”、“新增/已修改/已删除，未保存”标记都由两张表对比得出（FR-075、FR-091）。

### 3.4 `change_batch` / `change_item` —— 修改历史（只增不改不删，BR-4、R11）

`change_batch`：

| 字段 | 类型 | 约束 |
|---|---|---|
| `id` | `bigint` | PK，`GENERATED ALWAYS AS IDENTITY` |
| `year` | `smallint` | NOT NULL |
| `saved_at` | `timestamptz` | NOT NULL DEFAULT now() |
| `saved_by_account` | `text` | NOT NULL |
| `saved_by_name` | `text` | NOT NULL |
| `kind` | `text` | NOT NULL，`CHECK (kind IN ('first_save','update'))` |
| `change_count` | `integer` | NOT NULL（这次共改了几天） |

`change_item`：

| 字段 | 类型 | 约束 |
|---|---|---|
| `batch_id` | `bigint` | NOT NULL，FK → `change_batch(id)` |
| `day` | `date` | NOT NULL；PK `(batch_id, day)` |
| `action` | `text` | NOT NULL，`CHECK (action IN ('add','update','delete'))` |
| `before_type` / `before_name` | `text` | NULL（新增时为空） |
| `after_type` / `after_name` | `text` | NULL（删除时为空） |

索引：`change_batch(saved_at DESC)`、`change_item(day)`。两张表各建 `BEFORE UPDATE OR DELETE` 触发器，抛出异常拒绝修改（BR-4 的数据库级保障；应用代码本身也没有改删历史的路径）。

### 3.5 `maintainer_session` —— 登录会话

| 字段 | 类型 | 约束 |
|---|---|---|
| `token_hash` | `bytea` | PK（Cookie 中令牌的 SHA-256，库里不存令牌原文） |
| `account` | `text` | NOT NULL |
| `created_at` | `timestamptz` | NOT NULL DEFAULT now() |
| `expires_at` | `timestamptz` | NOT NULL（创建后 12 小时） |

登录时顺带删除已过期的会话。账号本身不入库，来自 `MAINTAINER_ACCOUNTS`（A5）。

## 4. 接口契约

契约以本节为准，实现后同样内容写进“查询接口说明”页面 `/api-docs`（FR-042）。所有 JSON 响应 `Content-Type: application/json; charset=utf-8`；查询接口响应带 `Cache-Control: no-store`（AC5：保存后下一次查询立即按新安排返回，不被中间缓存）。

### 4.1 查询接口（内网，不需要任何凭据；FR-040、AC11）

#### 4.1.1 日结果对象 `Day`（四个端点共用，FR-010）

| 字段 | 类型 | 说明 |
|---|---|---|
| `date` | string | `YYYY-MM-DD` |
| `weekday` | integer | ISO 星期，1=周一 … 7=周日（S3 附加内容） |
| `weekdayName` | string | `"周一"` … `"周日"` |
| `isWorkday` | boolean | 是否工作日 |
| `type` | string | `workday`（普通工作日）、`weekend`（周末）、`holiday`（节假日放假）、`adjusted_workday`（调休上班） |
| `typeName` | string | `"普通工作日"`、`"周末"`、`"节假日放假"`、`"调休上班"` |
| `holidayName` | string \| null | 仅 `holiday`、`adjusted_workday` 有值；其余为 `null`（FR-010“明确表示没有”） |

#### 4.1.2 单日查询 `GET /api/days/{date}`

- 200：`Day`。
- 错误：`INVALID_DATE`（`field: "date"`）、`YEAR_NOT_RECORDED`。

#### 4.1.3 区间查询 `GET /api/days?start={date}&end={date}`

- 200：`{ "start": "2026-09-28", "end": "2026-10-11", "count": 14, "workdayCount": 9, "days": [Day, ...] }`；`days` 含首尾、按日期升序；`count`、`workdayCount` 是 S3 允许的附加内容（FR-020）。
- 校验顺序（第一个不满足的返回）：`start` 合法 → `end` 合法 → `start <= end`（否则 `START_AFTER_END`，FR-022）→ 天数 `<= 366`（否则 `RANGE_TOO_LONG`，FR-021）→ 区间涉及的年份全部已录入（否则 `YEAR_NOT_RECORDED`，`years` 列出全部未录入年份，不返回任何一天，FR-024）。

#### 4.1.4 工作日推算

- 下一个工作日 `GET /api/workdays/next?date={date}`（FR-030）
- 第 N 个工作日 `GET /api/workdays/nth?date={date}&n={N}`（FR-031、FR-032）
- 200：`{ "from": "2026-11-30", "n": 3, "result": "2026-12-03", "resultDay": Day, "skippedNonWorkdays": 0 }`；`next` 的响应没有 `n` 字段；`skippedNonWorkdays` 是从次日数到结果之间跳过的非工作日天数（S3 附加内容）。
- 校验顺序：`date` 合法 → （`nth`）`n` 合法 → 逐日推算，遇到第一个未录入年份即返回 `YEAR_NOT_RECORDED`（`years` 只含这一年，FR-034）。给出的日期本身不判断是否已录入（FR-034、S2）。

#### 4.1.5 错误响应（FR-041：调用方按 `error.code` 区分，不需要读文字）

统一形如 `{ "error": { "code": "...", "message": "给人看的中文说明", ...附加字段 } }`：

| `code` | HTTP | 附加字段 | `message` 示例 | 指回 |
|---|---|---|---|---|
| `INVALID_DATE` | 400 | `field`（`date`/`start`/`end`）、`value`（收到的原值，超过 40 字符截断；为空时 `""`） | `日期不存在：2026-02-30。` / `日期格式不对：“明天”。请用 YYYY-MM-DD，例如 2026-10-01。` / `缺少日期 start。` | FR-011、S5、AC13 |
| `YEAR_NOT_RECORDED` | 404 | `years`（整数数组，升序） | `2027 年安排未录入，无法判断 2027-01-04 是不是工作日。` | FR-005、FR-024、FR-034、AC6、AC7、AC10 |
| `START_AFTER_END` | 400 | `start`、`end` | `开始日期 2026-10-11 晚于结束日期 2026-10-01。` | FR-022 |
| `RANGE_TOO_LONG` | 400 | `days`（实际天数）、`maxDays: 366` | `区间共 425 天，单次最多查 366 天。` | FR-021 |
| `INVALID_N` | 400 | `value`（原值字符串）、`min: 1`、`max: 366` | `N 必须是 1 到 366 之间的整数，收到：“0”。` | FR-032 |
| `NOT_FOUND` | 404 | — | `没有这个接口。` | 路径写错时的兜底 |

日期合法的定义：恰好匹配 `^\d{4}-\d{2}-\d{2}$`、年份 0001–9999、该日真实存在（S5）；空值、缺参数、其他写法一律 `INVALID_DATE`。`/api/days/` 末尾带斜杠、没有日期时按区间端点缺失处理，返回 `INVALID_DATE`（`field: "start"`）。N 合法的定义：匹配 `^[1-9]\d{0,2}$` 且 `<= 366`（`1.0`、`+3`、`03`、空值都不合法）。

### 4.2 维护接口（`/admin/api`，维护页面使用；全部要求维护人会话，登录端点除外）

通用约定：
- 会话 Cookie 名 `wd_session`，属性 `HttpOnly; Secure; SameSite=Strict; Path=/`，有效期 12 小时（FR-099 自定）。
- 写操作（POST/PUT/DELETE）要求 `Content-Type: application/json`（DELETE 可无请求体）；请求体字段多余或类型不对返回 400 `INVALID_REQUEST`。
- 没有有效会话：401 `NOT_LOGGED_IN`（`请先登录。`）；会话所属账号已不是 `maintainer: true`：403 `NOT_MAINTAINER`（FR-052、AC12）。这两种情况下任何写操作都不生效。
- 年份路径参数 `{year}` 必须是 4 位数字；否则 400 `INVALID_YEAR`。对**没有行且不在可新建范围内**的年份做任何草稿操作或首次保存：409 `YEAR_NOT_CREATABLE`（FR-062：可新建范围 = 北京时间今年的前一年至后两年）。
- 返回年度视图的写操作，成功后都返回最新的 `YearView`（§4.2.3），页面直接用它重画。

#### 4.2.1 会话

| 端点 | 请求 | 成功 | 错误 |
|---|---|---|---|
| `POST /admin/api/session` | `{ "account": string(1..64), "password": string(1..256) }` | 200 `{ "account", "name" }` + Set-Cookie | 401 `INVALID_CREDENTIALS`（`账号或密码不对，请重新输入。`）；403 `NOT_MAINTAINER`（`你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。`，不建会话）；400 `INVALID_REQUEST` |
| `GET /admin/api/session` | — | 200 `{ "account", "name" }` | 401 `NOT_LOGGED_IN`；403 `NOT_MAINTAINER` |
| `DELETE /admin/api/session` | — | 204，删除会话并清 Cookie | —（无会话也返回 204） |

#### 4.2.2 年份列表 `GET /admin/api/years`（FR-060–FR-063）

```json
{
  "today": "2026-11-30",
  "thisYear": 2026,
  "creatableYears": [2025, 2026, 2027, 2028],
  "years": [
    {
      "year": 2026,
      "status": "recorded",
      "hasUnsavedChanges": true,
      "holidayDays": 33,
      "adjustedWorkdays": 6,
      "countsIncludeDraft": true,
      "byHoliday": [ { "name": "春节", "holidayDays": 9, "adjustedWorkdays": 2 } ],
      "lastSavedBy": "王磊",
      "lastSavedAt": "2026-06-18T15:40:00+08:00"
    }
  ]
}
```

- `years` 按年份降序，只含有行的年份（`recorded` 或 `draft`）；`thisYear + 1` 没有行时，页面另加一行“未录入”（FR-061），由页面根据 `years` 判断，接口不造行。
- `creatableYears` = 可新建范围内、状态不是 `recorded` 的年份（升序），供“新建该年安排”下拉框（FR-062）。
- 天数与 `byHoliday` 按“有草稿看草稿，否则看已生效”计算；`countsIncludeDraft` = 已录入且有未保存修改（FR-060“含未保存的修改”）。`byHoliday` 按该节日最早一天的日期排序。
- `lastSavedBy`/`lastSavedAt` 未保存过时为 `null`；时间一律 ISO 8601 带 `+08:00`，页面显示到分钟（S4）。

#### 4.2.3 年度视图 `GET /admin/api/years/{year}` → `YearView`（FR-070、FR-071、FR-075）

```json
{
  "year": 2026,
  "status": "recorded",
  "creatable": true,
  "hasDraft": true,
  "draftRevision": 7,
  "pendingChangeCount": 2,
  "lastSavedBy": "王磊",
  "lastSavedAt": "2026-06-18T15:40:00+08:00",
  "counts": { "total": 39, "holidayDays": 33, "adjustedWorkdays": 6 },
  "entries": [
    { "date": "2026-10-01", "weekday": 4, "type": "holiday", "holidayName": "国庆节", "draftState": null },
    { "date": "2026-12-31", "weekday": 4, "type": "holiday", "holidayName": "元旦", "draftState": "added" },
    { "date": "2026-09-20", "weekday": 7, "type": "adjusted_workday", "holidayName": "国庆节", "draftState": "deleted" }
  ]
}
```

- `entries` = 当前草稿（没有草稿时为已生效条目）按日期升序，外加“已删除，未保存”的已生效条目（`draftState: "deleted"`，显示时带删除标记，FR-075、LF-006）。`draftState`：`null`（与已生效相同）、`added`、`modified`、`deleted`。`counts` 不计 `deleted` 行。
- 没有行的年份：`status: "unrecorded"`、`hasDraft: false`、`draftRevision: 0`、`entries: []`；`creatable` 表示是否在可新建范围内（不在范围且未录入时页面只显示说明、不给录入入口）。

#### 4.2.4 草稿操作（只改草稿，不影响查询，FR-002、FR-075）

| 端点 | 请求体 | 成功 | 说明 |
|---|---|---|---|
| `POST /admin/api/years/{year}/draft/entries` | `{ "start": "YYYY-MM-DD", "end": "YYYY-MM-DD" \| null, "type": "holiday" \| "adjusted_workday", "holidayName": string }` | 200 `YearView` | 一次录入 `start..end` 的每一天（`end` 为空即一天，FR-072、R6） |
| `PUT /admin/api/years/{year}/draft/entries/{date}` | `{ "date": "YYYY-MM-DD", "type": ..., "holidayName": string }` | 200 `YearView` | 修改 `{date}` 这一条的日期、类型或节日名称（FR-074） |
| `DELETE /admin/api/years/{year}/draft/entries/{date}` | — | 200 `YearView` | 草稿中删除这一条（FR-074） |
| `DELETE /admin/api/years/{year}/draft` | — | 200 `YearView` | 放弃全部草稿；从未保存过的年份删掉该年行，返回 `status: "unrecorded"`（FR-078） |

错误：
- 422 `ENTRY_INVALID`：`{ "error": { "code": "ENTRY_INVALID", "message": "合并后的说明", "problems": [ { "code", "message", "dates"? } ] } }`，`problems[].code` 见 §5.3；不改草稿（FR-073）。
- 404 `ENTRY_NOT_FOUND`：PUT/DELETE 的 `{date}` 在当前草稿（或已生效安排）里没有这一条。

#### 4.2.5 保存并生效 `POST /admin/api/years/{year}/publish`（FR-076、FR-077、AC5）

- 请求体：`{ "draftRevision": integer, "confirmEmpty": boolean }`。
- 200：`{ "batchId": 12, "kind": "first_save" | "update", "changeCount": 2, "year": YearView }`。
- 错误：
  - 409 `NOTHING_TO_SAVE`：已录入且没有任何未保存修改（FR-076）。
  - 409 `DRAFT_CHANGED`：`draftRevision` 与服务器上的不一致（另一名维护人在确认框打开后改过这份草稿；`message`：`这份草稿刚被其他维护人改过，请看一下最新内容后再保存。`），返回体附最新 `year: YearView`。
  - 409 `EMPTY_YEAR_CONFIRM_REQUIRED`：首次保存且条目为 0、`confirmEmpty` 不是 true（FR-077）。
  - 409 `YEAR_NOT_CREATABLE`：见通用约定。

#### 4.2.6 修改历史 `GET /admin/api/history?year=&date=&by=&action=`（FR-090–FR-093）

- 查询参数都可选：`year`（4 位数字）、`date`（`YYYY-MM-DD`）、`by`（账号）、`action`（`add`/`update`/`delete`）；不合法时 400 `INVALID_REQUEST`。
- 200：

```json
{
  "matchedChangeCount": 2,
  "filters": { "years": [2026, 2025], "people": [ { "account": "wanglei", "name": "王磊" } ] },
  "batches": [
    {
      "id": 12, "year": 2026, "kind": "update",
      "savedAt": "2026-06-18T15:40:00+08:00", "savedBy": { "account": "wanglei", "name": "王磊" },
      "changeCount": 2, "matchedCount": 2,
      "changes": [
        { "date": "2026-10-08", "weekday": 4, "action": "delete",
          "before": { "type": "holiday", "holidayName": "国庆节" }, "after": null }
      ]
    }
  ]
}
```

- `batches` 按 `savedAt` 降序，只含至少一条改动符合筛选的批次，`changes` 只含符合筛选的改动（按日期升序），`matchedCount` 为其条数；`filters` 给筛选下拉框用（全部历史中出现过的年份与修改人）。不分页：两三名维护人、每年几十条，全部返回（规模见风险 RK-7）。

### 4.3 页面路由（服务下发，FR-050–FR-093、LF-001–LF-010）

| 路径 | 页面 | 未登录时 |
|---|---|---|
| `/` | 302 到 `/years` | — |
| `/login` | 维护人登录（LF-001） | 正常显示 |
| `/years` | 年份列表（LF-002、LF-003） | 锁形“请先登录”+“去登录”（FR-052） |
| `/years/{year}` | 年度安排编辑（LF-004–LF-008） | 同上（LF-010） |
| `/history?year=&date=` | 修改历史（LF-009） | 同上（LF-010） |
| `/api-docs` | 查询接口说明（FR-042，按原型 `api.html`：说明、四个接口、“试一试”调用真实接口、各种情况的返回示例） | 正常显示（查询不需要登录） |
| `/css/*`、`/js/*` | 静态资源 | 正常 |

页面不内嵌任何安排数据：登录状态与内容都由页面调用 `/admin/api/*` 得到；收到 401/403 时显示锁形提示，不显示任何安排（FR-052）。页面顶栏与原型一致：“📅 工作日查询服务”、导航“节假日安排维护”“查询接口说明”，右侧“维护人：{姓名} · 退出”或“维护人登录”。去掉原型专用的提示条（“原型：数据写死…”）与“待定”标记。

### 4.4 健康检查 `GET /healthz`

200 `{ "status": "ok" }`（能执行 `SELECT 1`）；数据库不可用时 503 `{ "status": "db-unavailable" }`。

## 5. 关键机制

### 5.1 判断与推算（`src/domain/calendar.ts`，纯函数，FR-001、FR-005、FR-020–FR-034）

- `YearSource.load(year) → { recorded: boolean, entries: Map<date, {type, holidayName}> }`；查询端点里的实现是 `publishedRepo` 在**同一个** `REPEATABLE READ READ ONLY` 事务中按年懒加载并记住结果（FR-003、FR-004、AC14：一个请求只看一个快照；区间与推算跨年也一致）。
- `classifyDay(date)`：年份未录入 → 抛 `YearNotRecorded(year)`；有条目 → `holiday`/`adjusted_workday`；否则 ISO 星期 6、7 → `weekend`，其余 → `workday`（FR-001 的顺序）。
- `queryRange(start, end)`：先算涉及的年份（最多 2 个），收集全部未录入年份，有则整体报错（FR-024），否则逐日 `classifyDay`。
- `findNthWorkday(from, n)`：`cur = from + 1` 起逐日 `classifyDay`，工作日计数到 `n` 即返回；遇到未录入年份立即报错（FR-034）。循环必然结束：只有可新建范围内（今年前一年至后两年）的年份能被录入，往后数总会遇到未录入年份；因此也不会数过 9999-12-31，不需要额外的上界处理（单元测试覆盖“一年全部录成放假时，推算止于下一未录入年份”）。
- 单日 = `classifyDay` 的结果；“下一个工作日” = `findNthWorkday(from, 1)`（AC9：N=1 与 next 相同，由同一函数保证）。

### 5.2 草稿与保存并生效（`src/repo/scheduleRepo.ts`，FR-002、FR-003、FR-075–FR-079、S1）

每个草稿操作一个事务（`READ COMMITTED`）：
1. `INSERT INTO schedule_year(year) ... ON CONFLICT DO NOTHING`（仅当该年在可新建范围内或已有行；否则 `YEAR_NOT_CREATABLE`），然后 `SELECT ... FOR UPDATE` 锁住该年行——同一年的草稿操作与保存因此串行，多名维护人同时操作同一份共享草稿不会丢改动（S1）。
2. `has_draft=false` 时先把 `published_entry` 中该年条目复制进 `draft_entry`，置 `has_draft=true`。
3. 校验（§5.3，对照锁住后的草稿），通过则改 `draft_entry`，`draft_revision += 1`。
4. 若操作后草稿与已生效完全相同且该年已录入：保留草稿行（`pendingChangeCount=0`），页面按“没有未保存修改”显示；保存按钮不可用（FR-076）。

保存并生效（一个事务）：
1. 锁该年行；核对 `draftRevision`（不同 → `DRAFT_CHANGED`）；算差异（§5.4）。
2. 已录入且差异为 0 → `NOTHING_TO_SAVE`；首次保存且草稿条目为 0 且 `confirmEmpty != true` → `EMPTY_YEAR_CONFIRM_REQUIRED`。
3. `DELETE FROM published_entry WHERE year=$1`；把草稿条目整体插入；`schedule_year` 置 `published=true, has_draft=false, last_saved_*`；`DELETE FROM draft_entry WHERE year=$1`。
4. 写一笔 `change_batch`（`kind` 首次为 `first_save`，否则 `update`）与差异中的每一条 `change_item`。首次保存 0 条时也记一笔（`change_count=0`），因为这次保存改变了该年状态，历史中应能查到是谁把这一年保存为已录入（FR-090；记录内容不超出规格字段）。
5. 提交。查询事务要么在提交前开始（看全部旧安排），要么在提交后开始（看全部新安排）（FR-003）。

放弃（FR-078）：已录入年份删除草稿条目、`has_draft=false`、`draft_revision += 1`；从未保存过的年份删除草稿条目与该年行。

### 5.3 录入校验（`src/domain/entryRules.ts`，FR-073、FR-074、BR-1）

按下列顺序收集全部问题（同一次请求可返回多条，页面全部显示在录入框内）：

| `problems[].code` | 条件 | `message`（页面原样显示） |
|---|---|---|
| `DATE_REQUIRED` | `start`（或 PUT 的 `date`）为空 | `请选择日期。` |
| `DATE_INVALID` | 日期写法不对或不存在 | `日期不对：{值}。` |
| `DATE_OUT_OF_YEAR` | 开始或结束不在路径中的年份 | `日期必须在 {year} 年内。其他年份请到该年的页面录入。` |
| `END_BEFORE_START` | `end < start` | `结束日期不能早于开始日期。` |
| `ADJUSTED_WORKDAY_NOT_WEEKEND` | 类型为调休上班且区间内有周一至周五（`dates` 列出全部） | `调休上班只能录在周六或周日；{前 3 个日期}{“等”} 本来就是工作日。` |
| `DUPLICATE_DATE` | 区间内的日期已在当前草稿中（修改时排除被修改的那一条；`dates` 列出全部） | `{前 3 个日期}{“等”} 已经录过，同一天只能有一条。请直接修改那一条。` |
| `TYPE_INVALID` | 类型不是两种之一 | `请选择类型。` |
| `NAME_REQUIRED` | 去掉首尾空白后为空 | `请填写节日名称。` |
| `NAME_TOO_LONG` | 去掉首尾空白后超过 10 个字（按 Unicode 码点计） | `节日名称最多 10 个字。` |
| `NAME_INVALID` | 含控制字符或换行 | `节日名称不能包含换行或控制字符。` |

节日名称保存去掉首尾空白后的值。日期区间最多就是本年度（≤ 366 天），无需另设上限。

### 5.4 差异计算（`src/domain/diff.ts`，FR-075、FR-090、FR-091）

以日期为键对比“已生效”与“草稿”：只在已生效 → `delete`；只在草稿 → `add`；两边都有但类型或节日名称不同 → `update`；完全相同 → 不算改动（“先改后又改回原样不算改动”）。修改一条的日期在差异中表现为旧日期 `delete` + 新日期 `add`（逐天记录，符合 FR-090 的“逐天的改动”）。`pendingChangeCount` 与 `change_count` 都是差异条数。

### 5.5 登录与权限（`src/auth/*`，AC12、FR-050–FR-052、宪章）

- `MAINTAINER_ACCOUNTS` 启动时解析并校验：数组非空；`account` 唯一、匹配 `^[A-Za-z0-9._@-]{1,64}$`；`name` 可选（1–32 字）；`passwordHash` 形如 `scrypt$16384$8$1$<salt base64>$<hash base64>`；`maintainer` 为布尔。不合格 → `fatal` 日志写明第几项哪个字段不对（不输出值）并退出。
- 登录：账号不存在时也对一个固定假散列做一次 scrypt，再统一返回 `INVALID_CREDENTIALS`；口令用 `crypto.timingSafeEqual` 比较；口令对但 `maintainer=false` → `NOT_MAINTAINER`，不建会话（FR-051）。
- 守卫 `requireMaintainer`：按 Cookie 令牌的 SHA-256 查会话、未过期、账号仍在配置中且 `maintainer=true`，否则 401/403。所有 `/admin/api/*`（登录端点除外）都挂这个守卫。
- 跨站防护：`SameSite=Strict` + 写操作要求 `Content-Type: application/json`（跨站表单无法发出）。
- `npm run hash-password`：从标准输入读口令（不回显、不写文件），输出散列；供技术人员配置 `MAINTAINER_ACCOUNTS`。

### 5.6 配置、日志与错误

- pino 配置：`formatters.level = label => ({ level: label })`；`redact` 覆盖 `req.headers.cookie`、`req.headers.authorization`、`res.headers["set-cookie"]`；不记录请求体；请求日志只有方法、路径（含查询参数中的日期，不含任何凭据）、状态码、耗时。
- 未处理异常由 Fastify 记 `error` 级日志并返回 500 `{ "error": { "code": "INTERNAL_ERROR", "message": "服务出错了，请稍后再试。" } }`；业务错误（4xx）记 `info`，不触发错误日志规则。
- 数据库连接失败：启动时重试 30 秒后 `fatal` 退出；运行中 `/healthz` 返回 503。
- `AIDH_DEP_POSTGRES_AUTH_MODE` 只支持 `credential`（容器与客户提供都用账号口令）；其他取值 `fatal` 退出并说明。

### 5.7 页面行为要点（FR-060–FR-093，原型第 3 轮）

- 年份列表、编辑页、历史页的结构、文字、状态横幅、空状态、确认框内容逐项照原型 `years.html`、`year.html`、`history.html`，数据来自 §4.2 接口；原型中写死的“今年 2026”改为接口返回的 `thisYear`。
- 编辑页：全年 12 个月日历（放假红、调休蓝、周末灰，与列表标签同色，LF-005）+ 明细表与筛选；点日历某天：没有安排 → 新增框并预填该日（周末预选“调休上班”，与原型一致），有安排 → 修改框。修改框中“至”不可填（只改一条）。
- 保存确认框：首次保存显示“保存后，{年} 年变为‘已录入’……共 N 天：节假日放假 X 天，调休上班 Y 天”；0 条时加警示框“这一年一条都没有录……确定这一年没有任何放假和调休吗？”，此时点“确认保存并生效”即为再次确认，请求带 `confirmEmpty: true`（FR-077；与原型一致）；再次保存显示“共 N 处修改……”与记入修改历史的说明。收到 `DRAFT_CHANGED` 时关闭确认框、用返回的最新视图重画并在横幅上方显示该说明。
- 删除确认框写明“删除并保存后，这一天按默认规则算：普通工作日（是工作日）/ 周末（不是工作日）”（FR-074）。
- 放弃修改用确认框（不用浏览器原生 `confirm`，便于测试与无障碍）。
- 修改历史：每笔超过 8 条时先显示 5 条，“展开其余 N 天”；按日期筛选时全部展开（照原型）。
- 成功提示（toast）、加载中（表格位置显示“加载中…”）、退出登录（顶栏“退出”→ `DELETE /admin/api/session` → 回登录页）按原型与惯例做，在实现报告“实现中自定的事项”中列出（FR-099）。

## 6. 可测性约定

项目没有系统现状，以下为本次新建的约定，独立核验与冒烟按此操作。

### 6.1 接口契约的位置

- 本计划 §4（字段级）；部署后同样内容在页面 `/api-docs`（“查询接口说明”）。
- 测试环境地址：`AIDH_SERVICE_WORKDAY_URL`（服务名 `workday`）。查询接口无需凭据；维护接口用浏览器会话（先 `POST /admin/api/session` 登录）。

### 6.2 关键控件的无障碍角色与可见名称

| 页面 | 控件 | 角色 | 可见名称 / 可访问名称 |
|---|---|---|---|
| 全局顶栏 | 导航链接 | link | `节假日安排维护`、`查询接口说明`、`维护人登录`、`退出` |
| `/login` | 标题 | heading | `节假日安排维护` |
| | 输入框 | textbox | `账号`、`密码` |
| | 提交 | button | `登录` |
| | 错误提示 | alert | `账号或密码不对，请重新输入。` / `你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。` |
| 未登录时的维护页面 | 提示 | heading + link | `请先登录`；`去登录` |
| `/years` | 年份下拉 | combobox | `选择要新建的年份` |
| | 按钮 | link/button | `新建该年安排`、`全部修改历史`、空状态 `录入 {年} 年安排` |
| | 年份表 | table | 列头 `年份`、`状态`、`录了多少天`、`按节日核对`、`最后修改`、`操作`；行内链接 `查看 / 修改`、`继续录入`、`录入`、`修改历史` |
| `/years/{year}` | 标题 | heading（level 1） | `{年} 年节假日安排` + 状态标签文字 |
| | 状态横幅 | status | FR-070 三种文字 |
| | 顶部按钮 | link/button | `返回`、`修改历史`、`放弃修改`、`＋ 新增`、`保存并生效` |
| | 日历日期 | button | `{YYYY-MM-DD}` 加有安排时的 ` 节假日放假 · {名称}` / ` 调休上班 · {名称}` |
| | 明细筛选 | combobox / textbox | `按类型筛选`、`按节日名称筛选` |
| | 明细表行操作 | button / link | `修改 {日期}`、`删除 {日期}`、`查看 {日期} 的历史` |
| | 草稿标记 | 文本 | `新增，未保存`、`已修改，未保存`、`已删除，未保存` |
| 录入框 | 对话框 | dialog | `新增安排` / `修改 {日期}（周X）` |
| | 日期 | textbox（`type=date`） | `开始日期`、`结束日期` |
| | 类型 | radio | `节假日放假（这天不上班）`、`调休上班（这天要上班）` |
| | 节日名称 | combobox（带 datalist） | `节日名称` |
| | 按钮 | button | `取消`、`确定` |
| | 校验错误 | alert | §5.3 文字 |
| 删除确认 | 对话框与按钮 | dialog / button | `删除这条安排？`；`取消`、`删除` |
| 保存确认 | 对话框与按钮 | dialog / button | `保存并生效`；`再检查一下`、`确认保存并生效` |
| 放弃确认 | 对话框与按钮 | dialog / button | `放弃所有未保存的修改？`；`取消`、`放弃修改` |
| 全局 | 成功提示 | status | 例如 `已保存并生效，已记入修改历史（N 处）。` |
| `/history` | 筛选 | combobox / textbox | `按年份筛选`、`按日期筛选`、`按修改人筛选`、`按操作筛选`；link `清除筛选` |
| | 每笔标题 | 文本 | `{时间} {修改人} {年} 年 · 首次保存并生效 / 修改 这次共改 N 天` |
| | 展开 | link | `展开其余 N 天` |
| `/api-docs` | 试一试 | combobox / textbox / button | `查询类型`、`日期`、`结束日期`、`N`、`查询` |

### 6.3 造数与清理

- 默认用应用的公开接口：查询结果靠维护接口（与维护页面用的是同一组接口）录入并保存来准备；清理就是删掉自己加的条目并再次保存。**不提供测试专用端点，不直接改库**。
- 状态的约束与测试用年份（BR-2、BR-4 使得“已录入”与修改历史不可撤销）：
  - 端到端用例只录入 **测试年 Y = 北京时间今年 + 2**；**U = Y + 1** 永远不在可新建范围内，因此始终是“未录入”，用作 AC6、AC7、AC10 的未录入年份。
  - 今年前一年、今年、明年不被端到端用例触碰，留给第 9 步核验做“首次保存并生效”“放弃从未保存的年份”等一次性流程。
  - 用例开始时如果 Y 有残留草稿（上次中断），先放弃；结束时删掉自己加的条目并保存，Y 回到“已录入、无条目”。Y 的“已录入”状态与修改历史会留在测试环境里，这是产品规则，不清理。
- 需要“一个年份都没录过”的空状态（FR-061、LF-003）和“首次保存一条都没有的年份”（FR-077）时：这两种状态在测试环境跑过一次端到端用例后无法重现，且不为此开测试专用的重置入口（会破坏 BR-2/BR-4）。它们由 `npm run test:e2e:local`（新库模式，§7.3）在每次构建验证时证明；第 9 步对空状态按 `test-gap` 处理，对 FR-077 可用今年前一年/今年/明年中仍未录入的一年亲手验证。

### 6.4 测试身份

写在 `docs/deployment.json` 的 `testIdentities`，以 `AIDH_SECRET_{NAME}` 注入核验与测试环境检查，不注入服务：

| 名称 | 用途 |
|---|---|
| `E2E_MAINTAINER_ACCOUNT` / `E2E_MAINTAINER_PASSWORD` | 指定维护人测试账号 |
| `E2E_NON_MAINTAINER_ACCOUNT` / `E2E_NON_MAINTAINER_PASSWORD` | “存在但不是指定维护人”的测试账号（AC12、FR-051） |

技术负责人在提供应用机密 `MAINTAINER_ACCOUNTS` 的 test 值时，用 `npm run hash-password` 为这两个账号生成散列放进去（前者 `maintainer: true`，后者 `false`），口令原文只放在上述测试身份里。

### 6.5 公开观察点（产品有意改变行为的状态）

| 状态 | 从哪里读 | 取值 |
|---|---|---|
| 某年是否已录入（决定查询给结论还是 `YEAR_NOT_RECORDED`） | 查询接口任一端点的错误码；维护接口 `GET /admin/api/years` 的 `status` | `recorded` / `draft` / `unrecorded`；查询侧 `YEAR_NOT_RECORDED` + `years` |
| 草稿是否已影响查询（不应影响） | `GET /admin/api/years/{year}` 的 `hasDraft`、`pendingChangeCount`、`entries[].draftState` 与查询结果对比 | `draftState`：`null`/`added`/`modified`/`deleted` |
| 保存产生的历史 | `GET /admin/api/history` | `kind`：`first_save`/`update`；`action`：`add`/`update`/`delete` |
| 日期类型 | 查询 `Day.type` | `workday`/`weekend`/`holiday`/`adjusted_workday` |

### 6.6 端到端用例怎么运行

- 对测试环境：`npm run test:e2e`（Playwright，`baseURL = $AIDH_SERVICE_WORKDAY_URL`，读取 `AIDH_SECRET_E2E_*`；缺少任何一个时用例直接失败并写明缺哪个变量名）。单 worker 串行（共享草稿，避免同一年的草稿互相干扰），不关闭 TLS 校验。
- 对本机新实例：`npm run test:e2e:local`（`scripts/run-local-e2e.sh`）：用 dev 库建一个随机名 schema，随机生成两个测试账号口令并现场生成 `MAINTAINER_ACCOUNTS`，在 localhost 随机端口启动 `dist/src/server.js`，设置 `E2E_FRESH_INSTANCE=1` 跑同一套用例（含仅新库可跑的用例），结束时（含失败）停服务并删除 schema。
- 单条运行：`npx playwright test e2e/query.spec.ts -g "AC9"`。

## 7. 怎么证明做对

### 7.1 单元测试（`test/unit/`，`node --test` + `tsx`，不连库）

- `date`：合法/不存在（`2026-02-30`、`2025-02-29`、`2024-02-29` 合法）、空、`2026/10/01`、`20261001`、`2026-1-1`、`明天`、`0000-01-01`；跨年、跨闰年加天数；ISO 星期。
- `calendar`：FR-001 四种类型及优先级（周六录成放假 → `holiday`）；未录入年份报错；区间含首尾、跨两年且两年都未录入时 `years` 两个都列出；next 等于 nth(1)；AC9 例子（周一 N=3 → 周四）；跨放假、计入调休；FR-034 例子（2024 未录入、2025 已录入，从 2024-12-31 推算可得结果）；数到未录入年份停止；一整年都录成放假时止于下一未录入年份。
- `queryParams`：§4.1.5 每个错误码与校验顺序；N 的各种非法写法；366 天边界（366 可以、367 不行；闰年整年 366 天可以）。
- `entryRules`：§5.3 每个问题码；修改时排除自身；名称 10 个字边界（按码点）。
- `diff`：增、删、改、改回原样不算、改日期 = 删 + 增。
- `accounts`：配置解析各种错误（不泄露值）；scrypt 校验；未知账号也走一次散列。

### 7.2 集成测试（`test/integration/`，真实 PostgreSQL dev 实例）

每个测试文件在 dev 库建随机名 schema、执行建表脚本，结束时删除；`buildApp` 注入固定时钟（“今天”）与测试账号配置，用 `app.inject()` 调接口。覆盖：

- 查询接口全部端点与错误码（AC1、AC2、AC6、AC7、AC8、AC9、AC10、AC11、AC13），响应头 `Cache-Control: no-store`。
- 草稿不影响查询、保存后立即生效、修改/删除/补录后按新安排返回（AC3、AC4、AC5、FR-002）。
- FR-003/AC14：一边反复保存两套交替的安排，一边并发发起区间查询，断言每个响应要么全是旧安排、要么全是新安排；两个并发请求同一日期结果相同。
- 共享草稿（S1）：两个维护人会话交替改同一年草稿，改动都在；`draftRevision` 过期时保存返回 `DRAFT_CHANGED`。
- FR-062 可新建范围、`YEAR_NOT_CREATABLE`；FR-076 `NOTHING_TO_SAVE`；FR-077 `EMPTY_YEAR_CONFIRM_REQUIRED` 与确认后成为已录入；FR-078 放弃（已录入/从未保存两种）；BR-2 已录入不会变回未录入。
- 修改历史（FR-090–FR-093）：首次保存/修改两种批次、改回原样不记、筛选、`matchedChangeCount`；直接对 `change_batch`/`change_item` 执行 UPDATE/DELETE 被触发器拒绝（BR-4）。
- 登录与权限（AC12、FR-051、FR-052）：口令错、非维护人、未登录、会话过期、配置中改为 `maintainer: false` 后旧会话失效；所有写端点无会话时 401 且数据未变。
- 日志不含口令与 Cookie：捕获登录请求期间的日志输出，断言不含口令原文与令牌。

### 7.3 端到端用例（`e2e/`，Playwright 1.65.1 + Chromium）

| 文件 | 用例 | 指回 |
|---|---|---|
| `e2e/support/fixtures.ts` | 计算 Y、U；以维护人身份登录的 API 上下文；“确保 Y 的夹具安排”与清理（§6.3） | — |
| `e2e/query.spec.ts` | 不带任何头与 Cookie 调四个端点都得到结果（AC11）；夹具周的普通工作日、周末（AC1、AC2）；U 年单日（AC6）；区间结果与逐日单查一致、跨到 U 报未录入且列出 U（AC7）；放假前最后工作日的 next 返回放假后第一个工作日（AC8）；普通周一 N=3 → 周四、N=1 = next、跨放假计入调休（AC9）；Y-12-28 起 N=10 推到 U 报未录入（AC10）；非法日期与 N（AC13、FR-032）；两个独立请求上下文并发查同一天 20 次结果相同（AC14） | AC1、AC2、AC6–AC11、AC13、AC14 |
| `e2e/maintain.spec.ts` | 维护人在页面上：Y 年 11 月第一个周三录为放假“国庆节”、随后周六录为调休上班 → 保存前查询不变 → 保存并生效 → 查询为放假/调休及名称（AC3、AC4）；修改名称、删除调休、补录一天 → 保存 → 查询按新安排（AC5）；录入框校验（调休录在工作日、重复日期、名称超长）显示错误且不进草稿（FR-073）；删除确认框文字（FR-074）；修改历史页能按日期查到这几笔（FR-090）；结束时清理 | AC3、AC4、AC5 |
| `e2e/access.spec.ts` | 未登录打开 `/years`、`/years/{Y}`、`/history` 只见“请先登录”（LF-010）；未登录直接调写接口 401 且查询结果不变；口令错与非维护人账号的登录提示、且仍进不了维护页面；维护人登录后能操作（AC12） | AC12、FR-051、FR-052 |
| `e2e/fresh.spec.ts`（仅 `E2E_FRESH_INSTANCE=1`） | 空状态与“录入 {今年} 年安排”（LF-003、FR-061）；一条不录直接保存时的额外警示与确认后成为已录入（FR-077）；从未保存的年份放弃后回到未录入（FR-078）；首次保存确认框文字（FR-076） | FR-061、FR-076–FR-078 |

夹具（Y 年，M = Y 年 10 月第一个周一）：M−7…M−1 无任何安排（普通周）；M+2…M+6（周三至周日）为节假日放假“测试节”；M+12（周六）为调休上班“测试节”。据此：next(M+1)=M+7（AC8）；nth(M−7,3)=M−4（AC9）；nth(M+10,3)=M+14 且 `skippedNonWorkdays=1`（计入 M+12 调休，跳过 M+13 周日）。

### 7.4 验收标准对照

| AC | 单元 | 集成 | 端到端 |
|---|---|---|---|
| AC1、AC2 | calendar | queryApi | query.spec |
| AC3、AC4 | — | adminSchedule | maintain.spec（页面操作） |
| AC5 | diff | adminSchedule | maintain.spec |
| AC6 | calendar | queryApi | query.spec |
| AC7 | calendar | queryApi | query.spec |
| AC8、AC9 | calendar | queryApi | query.spec |
| AC10 | calendar | queryApi | query.spec |
| AC11 | — | queryApi（无头请求） | query.spec |
| AC12 | accounts | session、adminSchedule | access.spec |
| AC13 | date、queryParams | queryApi | query.spec |
| AC14 | — | 并发一致性 | query.spec |

观感检查点 LF-001–LF-010 由第 9 步对照原型亲手核验；端到端用例只断言有出处的文字与控件（§6.2），不断言颜色与像素。

## 8. 开发者命令

已写入 `.ai-delivery/features/001-v1/runtime/deployment.json`；`package.json` 的 `scripts` 必须提供下列命令：

| 类别 | 命令 | 实际执行 | 全量一次大致用时 |
|---|---|---|---|
| `developerSetupCommands` | `npm ci` | 安装依赖（不下载浏览器，用 Pod 预装的 `/ms-playwright`） | 约 30 秒 |
| `staticAnalysis` | `npm run lint` | `tsc --noEmit -p tsconfig.json`（含 `src/`、`test/`、`e2e/`，以及 `public/js/` 的 `checkJs`） | 约 15 秒 |
| `build` | `npm run build` | `tsc -p tsconfig.build.json` 输出到 `dist/` | 约 15 秒 |
| `developerTests` | `npm run test:unit` | `node scripts/run-node-tests.mjs test/unit`（展开 `**/*.test.ts`，一个文件都没有时退出码 1，否则执行 `node --import tsx --test <文件…>`） | 约 10 秒 |
| `integrationTests` | `npm run test:integration` | `node scripts/run-node-tests.mjs test/integration --test-concurrency=1`（同上；需 `AIDH_DEP_POSTGRES_*` dev 值） | 约 1 分钟 |
| `integrationTests` | `npm run test:e2e:local` | `bash scripts/run-local-e2e.sh`（§6.6；本机新库实例上跑全部端到端用例，含 `fresh.spec`） | 约 3 分钟 |
| `functionalTests` | `npm run test:e2e` | `playwright test`（对 `AIDH_SERVICE_WORKDAY_URL`） | 约 2 分钟 |
| 工具 | `npm run hash-password` | 生成维护人口令散列（§5.5），不属于验证类别 | — |

单元与集成测试一个测试都没有时必须失败：已实测 `node --test` 在没有匹配文件时退出码为 0（§12），因此用 `scripts/run-node-tests.mjs` 包一层（步骤 1 新建）；Playwright 在没有用例时本身返回非零。

## 9. 依赖与部署声明

### 9.1 外部依赖（`docs/dependencies.json`，依赖声明 v3）

| 依赖 | 推荐形态 | 接入字段（注入为 `AIDH_DEP_POSTGRES_*`） | 探测 | 真实实例 |
|---|---|---|---|---|
| `postgres`（PostgreSQL ≥ 14） | `container`：`docker.io/library/postgres:16-bookworm`，端口 `postgres`=5432，2 GiB 持久存储挂 `/var/lib/postgresql/data`，`PGDATA` 设在其下子目录 `pgdata`（PostgreSQL 要求独占数据目录），`runAs` 999:999（镜像中已有的 postgres 用户），口令由平台生成（`generatedSecrets: POSTGRES_PASSWORD`） | `HOST`（目标，主机名:端口）、`DATABASE`、`USERNAME`、`PASSWORD`（机密）、`SSLMODE`（`disable`/`require`） | `scripts/probe/postgres.sh`：python3 实现 PostgreSQL 协议握手（SCRAM-SHA-256/MD5/明文，`SSLMODE=require` 时先协商 TLS 并校验证书），执行 `SHOW server_version_num` 与一次建表-写入-读出-回滚；无具名约束，`results` 为空 | dev、test 都用真实实例 |

推荐理由：没有系统现状与客户偏好；开源组件、数据量极小，平台以容器运行最简单；客户已有数据库时可改为客户提供（字段相同，`SSLMODE=require`）。没有具名约束：需求与人的回答中没有对数据库的硬性要求（版本 ≥ 14、可建表是服务自身需要，由探测脚本检查并在不满足时以非零退出说明）。

应用机密（顶层 `secrets`）：`MAINTAINER_ACCOUNTS`（只需 test 环境；格式见 §5.5 与声明中的 `purpose`）。dev 环境的开发者命令不用它：集成测试注入测试账号配置，本地端到端脚本现场生成。数据库口令由平台生成，不进顶层 `secrets`。

### 9.2 部署声明（`docs/deployment.json`，schemaVersion 2）

- 服务 `workday`：构建上下文 `.`、构建文件 `Dockerfile`；`port: 8080`、`healthPath: /healthz`、`exposed: true`（调用方与维护人都要访问；“只在内网”见 RK-1）。镜像以 `USER 1000` 运行。
- `operations.errorLogRules`：`workday-error-log`，`structured`，字段 `level` 取值 `error`、`fatal`，消息字段 `msg`，`severity: high`，出现一次即报告。依据：§5.6 中只有未处理异常、数据库不可用、启动配置错误会写这两个级别；业务错误（4xx）记 `info`。
- `testIdentities`：§6.4 的四项。

### 9.3 服务读取的环境变量

| 变量 | 来源 | 用途 |
|---|---|---|
| `PORT` | 可选，缺省 8080 | 监听端口 |
| `AIDH_DEP_POSTGRES_HOST`、`_DATABASE`、`_USERNAME`、`_PASSWORD`、`_SSLMODE`、`_AUTH_MODE` | 平台按依赖声明注入 | 数据库连接；`SSLMODE=require` 时 `ssl: { rejectUnauthorized: true }` |
| `AIDH_SECRET_MAINTAINER_ACCOUNTS` | 平台按应用机密注入 | 维护人账号（§5.5） |
| `WORKDAY_DB_SCHEMA` | 可选，缺省 `public` | 表所在 schema；只由集成测试与本地端到端脚本设置，用于隔离（不改变任何产品行为） |
| `LOG_LEVEL` | 可选，缺省 `info` | 日志级别 |

仓库中不写任何连接信息、口令或机密取值；`.gitignore` 排除 `.env*`。

## 10. 风险

| 编号 | 风险 / 问题 | 证据 | 处理 |
|---|---|---|---|
| RK-1 | “查询接口只在内网提供”（约束、FR-040）不由应用实现：应用不做来源 IP 限制，靠部署网络保证。测试环境由平台给出 HTTPS 地址，它是否只在内网可达不由本交付决定 | candidate.md：对外服务得到平台给出的 HTTPS 地址 | 应用层按需求不要求凭据；生产发布时由技术负责人确认入口只在内网（第 13 步发布）。若要求应用自身限制来源网段，属于新增需求，需另行决定 |
| RK-2 | 测试环境的“已录入”与修改历史不可撤销（BR-2、BR-4），端到端用例每跑一次都在测试环境留下 Y 年的保存记录；“一年都没录”的空状态在第一次跑完后无法在测试环境重现 | 规格 BR-2、BR-4、FR-061 | §6.3：只用 Y=今年+2，其余可新建年份留给核验；空状态与首次保存空年份由 `test:e2e:local` 在新库上证明，第 9 步对空状态记 `test-gap`，验收时由产品负责人确认是否接受 |
| RK-3 | **规格问题（文字有歧义）**：FR-073 列出的常用名称“元旦、春节、清明节、劳动节、端午节、中秋节、国庆节、国庆节、中秋节”用顿号分隔，读起来像有重复项 | 原型 `year.html` 的候选名称是 8 项：元旦、春节、清明节、劳动节、端午节、中秋节、国庆节，以及合并名称“国庆节、中秋节”（原型示例数据 2025 年就用了这个合并名称）；规格是把最后这一项直接用顿号接了上去 | 按原型实现这 8 个候选项。不影响任何判断规则；技术负责人批准时可决定是否退回规格订正文字 |
| RK-4 | 多名维护人共享一份草稿（S1），一人打开保存确认框后另一人又改了草稿，确认框里的数字会与实际保存内容不符 | S1、FR-076 确认框写明“共几处修改” | 保存请求带 `draftRevision`，不一致返回 `DRAFT_CHANGED` 并让维护人看最新内容后再保存（§4.2.5）。这是为保证 FR-076 确认内容准确的技术做法，不改变已确认行为，在实现报告中列为自定事项 |
| RK-5 | 部署声明中 `errorLogRules` 每条规则的类型字段名参考资料没有给出样例，本计划写为 `"type": "structured"` | candidate.md 只描述了 `structured`/`pattern` 两种写法与字段 | 若平台按字段位置拒收，按反馈改字段名（属部署声明修订，回到本步骤） |
| RK-6 | Pod 实际 Node 版本为 v26.13.1，参考资料写 Node 22；服务镜像用 Node 24 | 本会话 `node --version` | 代码只用 Node 22 起稳定的能力（`fs.globSync` 在 22 起可用、`node:test`、`crypto.scrypt`），`package.json` `engines.node >= 22` |
| RK-7 | 修改历史与年份列表不分页 | 规格未要求；两三名维护人、每年几十条、每年保存几次 | 全部返回；十年量级仍在千条以内，页面先显示每笔 5 条（FR-093） |
| RK-8 | 维护人登录没有失败次数限制 | 规格 §14 列为“建议，未纳入” | 不实现；scrypt 校验本身限制了每次尝试的成本。如产品负责人决定纳入，另行变更 |
| RK-9 | `MAINTAINER_ACCOUNTS` 的 test 值与测试身份口令要配套，配错时端到端用例在登录处失败 | §6.4 | 用例失败信息写明“维护人测试账号登录失败（检查 MAINTAINER_ACCOUNTS 与 E2E_MAINTAINER_* 是否配套）”，不输出值 |

## 11. 本计划自定的技术做法（不改变已确认行为）

| 事项 | 决定 | 理由 |
|---|---|---|
| 错误码与 HTTP 状态 | 见 §4.1.5；`YEAR_NOT_RECORDED` 用 404 | 与已批准原型的示例一致；调用方按 `code` 区分（FR-041） |
| 字段名 | 沿用原型示例（`isWorkday`、`holidayName`、`result`、`resultDay`、`skippedNonWorkdays`），`type` 改为英文代码并加 `typeName` 中文 | 原型说明字段名只是示意由后续确定；代码值便于调用方判断，中文名便于展示 |
| 附加内容（S3） | 区间 `count`、`workdayCount`；推算 `skippedNonWorkdays`；`weekday`、`weekdayName` | 原型中出现，S3 允许由编码自定 |
| 首次保存 0 条也记一笔历史 | `change_count = 0` 的 `first_save` 批次 | 让“谁把这一年保存成已录入”可查（R7 出了问题要能查）；不增加规格以外的字段 |
| 会话 12 小时 | 绝对过期 | FR-099 惯例；维护人一天内的操作不受打扰 |
| “再确认一次”（FR-077） | 同一确认框中显示警示问题，点“确认保存并生效”即确认（照原型） | 已批准原型的交互 |
| 节日名称控制字符 | 拒绝 | 宪章“验证输入” |

实现中另行自定的事项写进实现报告的“实现中自定的事项”。

## 12. 实验记录与待验证假设

本会话在仓库外临时目录做了下列实验，结论已用于上面的决定；临时文件在会话结束前已删除。

| 实验 | 结论 | 影响的决定 |
|---|---|---|
| 比对 `playwright-core` 1.63.0/1.64.0/1.65.1 的 `browsers.json` 与 Pod 中 `/ms-playwright` | Pod 预装 `chromium-1255`，对应 1.65.1 | 固定 `@playwright/test@1.65.1`，不在 `npm ci` 时下载浏览器 |
| 用临时 PostgreSQL 16（scram-sha-256）运行 `scripts/probe/postgres.sh` | 正常：`reachable/authenticated` 均 true、可建表；口令错：`authenticated:false`、SQLSTATE 28P01；端口不通：`reachable:false`；服务端无 TLS 而 `SSLMODE=require`：报错退出 | 探测脚本可用 |
| `node --test` 在没有匹配文件时的退出码 | 0 | 用 `scripts/run-node-tests.mjs` 保证 0 个测试时失败 |

待验证假设：

- H1：官方 `postgres:16-bookworm` 镜像在 `runAs 999:999`、挂载目录由 fsGroup 可写（属主非 999）时，能在子目录 `PGDATA=/var/lib/postgresql/data/pgdata` 中完成初始化。依据：镜像入口脚本在非 root 时跳过 chown、自行 `mkdir -p` 并 `chmod 700` 数据目录。验证时机：第 6 步准备依赖时平台探测。失败时的后备：改为客户提供，或由技术负责人选依赖池中的已有实例（字段相同，代码不变）。
- H2：`errorLogRules` 的类型字段名为 `type`（RK-5）。失败时的后备：按平台拒收反馈改名。

## 13. 拆分建议

不拆分。一个服务、五个页面、一套表，按 §2 的 9 步一次实现可以完成；查询接口（步 1–3）与维护部分（步 4–7）之间只经 `published_entry` 表衔接，若实现中超时，进度可按这个边界续做。

## 14. 需要决定的事项

无。规格中没有阻塞实现的开放问题；RK-1（生产入口只在内网）与 RK-3（规格文字笔误）在技术负责人批准本计划时一并确认即可。
