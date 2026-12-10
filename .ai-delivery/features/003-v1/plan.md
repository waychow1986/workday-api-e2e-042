# 修复：启动时数据库不可用（IR-362）编码计划

依据：已确认意图（版本 1）、规格 `spec.md`、系统现状 `.ai-delivery/system-current.md`、仓库现状（提交 787e066）。项目现状与已有约定（技术栈、目录、日志格式、测试框架、部署形态）沿用系统现状，本文只写本次改什么。

## 0. 本次交付物一览

| 交付物 | 内容 | 对应 |
|---|---|---|
| 复现与期望路径测试 | 新增 `test/integration/startup.test.ts`：以子进程启动真实服务，在真实网络条件与真实 PostgreSQL 下验证启动等待、放弃、恢复、可配置时长与启动日志字段 | AC1、AC2、AC3、AC5、AC6、AC7；FR-040 |
| 启动等待时长可配置 | 新增可选环境变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS`（正整数秒，缺省 30） | AC6；FR-010～FR-013 |
| 启动日志补充诊断字段 | warn“database not reachable yet, retrying”与 fatal“database unavailable at startup”增加 `db.host`、`db.port`，有错误码时增加 `err.code` | AC7；FR-020～FR-022 |
| 运维说明 | `docs/operations.md` 第 1、4 节 | AC6；FR-014 |
| 部署后端到端 | 新增 `e2e/health.spec.ts`：已部署环境 `GET /healthz` 为 200 `{"status":"ok"}` | AC1 |
| 开发者命令 | `.ai-delivery/features/003-v1/runtime/deployment.json`（与 001 相同的命令集合） | §7 |
| 依赖声明、部署声明 | `docs/dependencies.json`、`docs/deployment.json`、`scripts/probe/postgres.sh` **不改**，理由见 §8 | — |

AC4（正式环境恢复确认）不由代码完成，由运维在验收时提供确认记录（规格 FR-031、A6），见 §6.4 与 §9 RK-3。

## 1. 技术方案总览

- 根因在外部依赖（意图“问题”），产品代码只为规格 FR-010～FR-022（人的答案 Q1、Q2）而改；启动顺序、重试间隔 2 秒、单次连接超时 5 秒（`src/db/pool.ts` `connectionTimeoutMillis: 5000`，不改）、fatal 的 msg 与退出码 1 都不变（FR-013、AC5）。
- 启动等待逻辑从 `src/server.ts` 抽到新文件 `src/db/waitForDb.ts`，只为两件事：① 等待时长改为参数；② 生成日志字段的纯函数可被单元测试导入（`src/server.ts` 在导入时即执行 `main()`，不能被测试导入）。抽出后的循环与现有代码逐行等价（见 §4.1）。
- 复现“数据库启动时持续不可达”不改产品代码中的任何时间参数（意图假设 1、规格 A5），而在测试进程里构造真实网络条件：
  - **无响应**（IR-362 的情形）：测试进程在 `127.0.0.1` 随机端口上开一个只接受 TCP 连接、从不回应的监听（下称“沉默监听”）。已实验确认 pg 在 5 秒后给出与 IR-362 证据完全相同的错误“Connection terminated due to connection timeout”（§11 E1）。
  - **拒绝连接**：指向一个当前没有任何进程监听的本机端口，得到 `ECONNREFUSED`。
  - **地址无法解析**：指向 RFC 6761 保留的 `.invalid` 域名，得到 `ENOTFOUND`。
  - **暂不可达后恢复**：测试进程预留一个本机端口，先不监听（拒绝连接），到设定时刻再在该端口上开一个 TCP 转发，把字节原样转到 dev 实例 `AIDH_DEP_POSTGRES_HOST`。数据库是真实的 PostgreSQL，转发只改变“何时可达”这一网络条件，不模拟任何数据库行为（宪章“测试与质量”）。
- 被测对象是真实进程：`node --import tsx src/server.ts`（理由见 §10 D2），从其标准输出逐行读 pino JSON 日志，读退出码，并轮询它的 `PORT` 判断是否监听。

## 2. 改哪些文件与实现顺序

按下列顺序实现，每步一个本地提交（`git commit`，提交信息写明对应 AC）。第 1、2 步只加测试，用来记录旧代码上的表现（见 §6.1 测试先行的说明）。

| 步 | 文件 | 改动 | 对应 |
|---|---|---|---|
| 1 | `test/helpers/startupHarness.ts`（新） | 子进程启动器、日志收集、沉默监听、延迟开启的 TCP 转发、端口监听检查、随机 schema 建删（见 §5.3） | FR-040 |
| 1 | `test/integration/startup.test.ts`（新）——第一组 | S1（AC1）、S2（AC2+AC5 超时节奏）、S3（AC5 重试间隔）、S4（AC3）四个场景 | AC1、AC2、AC3、AC5 |
| 1 | — | 在**未改动的产品代码**上运行第一组，记录输出（预期全部通过：证明测试能复现 IR-362 的现象、并固定现有行为） | 测试先行 |
| 2 | `test/integration/startup.test.ts`——第二组 | S5～S9（AC6、AC7）；`test/unit/startupConfig.test.ts`（新）、`test/unit/waitForDb.test.ts`（新） | AC6、AC7 |
| 2 | — | 在未改动的产品代码上运行第二组与新单元测试，记录失败输出（预期失败：变量被忽略、日志无新字段、导入的模块不存在） | 测试先行 |
| 3 | `src/config.ts` | `AppConfig` 增加 `dbStartupWaitSeconds`；`loadConfig` 解析 `WORKDAY_DB_STARTUP_WAIT_SECONDS`（§4.2） | FR-010、FR-011 |
| 4 | `src/db/waitForDb.ts`（新）、`src/server.ts` | 抽出 `waitForDb`，等待时长取参数；新增 `startupDbTarget`、`errorCodeOf`；`main` 中 warn/fatal 带新字段（§4.1、§3.2） | FR-001、FR-003、FR-012、FR-020～FR-022 |
| 5 | — | 全量运行 `lint`、`build`、`test:unit`、`test:integration`，第 2 步失败的测试此时通过；记录输出 | AC5、AC6、AC7 |
| 6 | `docs/operations.md` | 第 1 节环境变量表加一行，第 4 节改写启动等待一段并写明日志字段（§3.4） | FR-014、AC6 |
| 7 | `e2e/health.spec.ts`（新） | 对 `AIDH_SERVICE_WORKDAY_URL` 请求 `/healthz`，断言 200 与 `{"status":"ok"}`；`npm run test:e2e:local` 本地跑通 | AC1 |
| 8 | `.ai-delivery/features/003-v1/reports/implementation.md` | 进度、实现中自定的事项、冒烟用例更新（预期“无”）、第 1/2/5 步的运行记录 | — |

本计划同时写出 `.ai-delivery/features/003-v1/runtime/deployment.json`（§7）。

不改的文件：`src/db/pool.ts`、`src/routes/health.ts`、`src/app.ts` 及其他全部 `src/`、`public/` 文件；全部已有测试（`test/unit/*`、`test/integration/*`、`e2e/*.spec.ts`）不改不删；`Dockerfile`、`.dockerignore`、`package.json`（不加依赖、不加脚本）、`playwright.config.ts`、`scripts/*`、`docs/dependencies.json`、`docs/deployment.json`。

## 3. 接口契约与数据模型

本次没有 HTTP 接口、页面或数据模型的变化：查询接口、维护接口、页面与 `/healthz` 的契约见系统现状 §6，全部沿用（FR-030）；表结构见系统现状 §7，不改（规格“业务状态……不变量”）。本次对外可见的契约只有下面的环境变量与启动日志。

### 3.1 新增环境变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS`（FR-010～FR-013）

| 项 | 取值 |
|---|---|
| 是否必填 | 否 |
| 单位 | 秒 |
| 缺省 | 未设置或值为空字符串时为 `30`（与修复前完全一致） |
| 合格取值 | 只含十进制数字（`^\d+$`）且数值 ≥ 1，例如 `30`、`90`；与现有 `PORT` 的写法一致，前导 0 允许（`045` 即 45） |
| 不合格取值 | `0`、负数（`-5`）、小数（`1.5`）、含空白（` 30`）、非数字（`abc`、`30s`）、指数写法（`1e3`） |
| 不合格时 | 写一条 fatal：`msg` 恰为 `configuration error: WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。`（只含变量名，不含取值），以退出码 1 退出；此时尚未创建连接池，不等待数据库、不写 warn、不监听（与现有配置错误同一路径：`src/server.ts` `main` 捕获 `ConfigError`） |
| 生效范围 | 只决定 §4.1 中的放弃时限；重试间隔 2 秒、单次连接超时 5 秒、fatal 的 msg 与退出码不受影响，也不新增其他可配置项（FR-013） |
| 部署 | 部署声明不设置它，测试环境与正式环境默认均为 30 秒；运维需要延长时在正式环境的容器环境变量中设置（`docs/operations.md` 第 1 节） |

### 3.2 启动日志（`src/server.ts` 的 pino 实例写到标准输出，每行一个 JSON 对象）（FR-001、FR-003、FR-020～FR-022）

字段沿用现状（`level` 为文字，另有 pino 的 `time`（毫秒时间戳）、`pid`、`hostname`、`msg`），本次在两条日志上增加：

| 字段 | 类型 | 出现在 | 取值 |
|---|---|---|---|
| `db.host` | string | warn 重试、fatal 启动放弃 | 由 `AIDH_DEP_POSTGRES_HOST` 解析出的主机名，即 `DbConfig.host`（`src/config.ts` `loadDbConfig` 现有解析，不改） |
| `db.port` | number | 同上 | `DbConfig.port`；`AIDH_DEP_POSTGRES_HOST` 不带端口时为 `5432` |
| `err.code` | string | 同上 | 失败错误自身的 `code` 属性，是非空字符串时原样写出（例：`ECONNREFUSED`、`ENOTFOUND`、`ETIMEDOUT`、`EAI_AGAIN`、PostgreSQL 的 SQLSTATE 如 `57P03`、`28P01`）；没有 `code`（例：pg 的连接超时“Connection terminated due to connection timeout”）时**不写**该字段，不写占位值（A2） |
| `err.message` | string | 只在 fatal（现有字段，保留） | 错误消息；其中与所配置的数据库账号、口令相同的子串替换为 `[redacted]`（§4.1 `redactCredentials`，理由见 §10 D4） |

两条日志的写法（示例中的地址为示意）：

```text
{"level":"warn","time":1765335735000,"pid":7,"hostname":"…","db":{"host":"pg.example.internal","port":5432},"err":{"code":"ECONNREFUSED"},"msg":"database not reachable yet, retrying"}
{"level":"warn","time":1765335742000,"pid":7,"hostname":"…","db":{"host":"pg.example.internal","port":5432},"msg":"database not reachable yet, retrying"}
{"level":"fatal","time":1765335770000,"pid":7,"hostname":"…","err":{"message":"Connection terminated due to connection timeout"},"db":{"host":"pg.example.internal","port":5432},"msg":"database unavailable at startup"}
```

- warn 重试日志没有错误码时不出现 `err` 对象（A4：warn 不加错误消息，所以 `err` 只为 `code` 而存在）。
- fatal 日志的 `err` 至少含 `message`（现状）；有错误码时多一个 `code`。
- 不新增库名、SSL 模式、账号等其他连接参数（A3、FR-021）。
- 不变的日志：`configuration error: …`、运行中 `/healthz` 的 error“database unavailable”（`src/routes/health.ts`）、`startup failed`、保护触发器 fatal、请求日志（FR-022）。

### 3.3 不变的契约（AC5、FR-030 回归范围）

- `GET /healthz`：可访问数据库时 200 `{"status":"ok"}`，否则 503 `{"status":"db-unavailable"}`（系统现状 §6.6）。
- 启动等待：每次尝试 `SELECT 1`；单次连接超时 5 秒；失败写 warn 后等 2 秒再试；从开始等待起超过时限后的那次失败写 fatal“database unavailable at startup”、退出码 1；等待结束前不监听（系统现状 §3 `src/server.ts`）。

### 3.4 运维说明 `docs/operations.md`（FR-014）

- 第 1 节环境变量表在 `LOG_LEVEL` 之后加一行：`WORKDAY_DB_STARTUP_WAIT_SECONDS` | 否 | 启动时等待数据库可达的最长时长，单位秒，正整数，缺省 `30`；不合格时服务写 `fatal`（configuration error）并拒绝启动。
- 第 4 节“启动时数据库 30 秒内连不上，同样写 `fatal` 并退出。”改为：启动时每 2 秒尝试连一次数据库（单次连接最长等 5 秒），在启动等待时长（缺省 30 秒，可由 `WORKDAY_DB_STARTUP_WAIT_SECONDS` 调整）内一直连不上时写 `fatal`“database unavailable at startup”并以退出码 1 退出；重试日志与这条 fatal 带目标数据库的 `db.host`、`db.port`，失败带错误码时带 `err.code`（例如 `ECONNREFUSED` 端口无人监听、`ENOTFOUND` 主机名无法解析；连接超时没有错误码），不记录账号与口令。
- 其余内容不改。

## 4. 关键机制

### 4.1 启动等待（`src/db/waitForDb.ts`，新）

导出：

```ts
export interface DbTarget { host: string; port: number }
export function startupDbTarget(cfg: DbConfig): DbTarget          // { host: cfg.host, port: cfg.port }
export function errorCodeOf(e: unknown): string | undefined       // e 为对象且 code 为非空字符串时返回，否则 undefined
export function redactCredentials(message: string, cfg: Pick<DbConfig, 'user' | 'password'>): string
export async function waitForDb(
  pool: Pick<pg.Pool, 'query'>,
  opts: { timeoutMs: number; onRetry: (e: unknown) => void },
): Promise<void>
```

`waitForDb` 与现有实现逐行等价，只把 `30_000` 换成 `opts.timeoutMs`、把 `log.warn(...)` 换成 `opts.onRetry(e)`：

```text
deadline = Date.now() + timeoutMs
循环：
  try { await pool.query('SELECT 1'); return }
  catch (e) { if (Date.now() > deadline) throw e; onRetry(e); 等 2000 毫秒 }
```

- 2000 毫秒保留为模块内常量 `RETRY_INTERVAL_MS = 2000`，不读配置（FR-013）。
- 由此得出放弃时刻：设开始等待为 0，时限为 T 秒。只有失败时刻晚于 T 才写 fatal，所以下界为 T；前一次失败不晚于 T，再等 2 秒发起最后一次尝试（开始于 ≤ T+2），这次最多耗时一次连接超时 5 秒，所以上界为 T+7（FR-003、规格“产品质量要求”）。缺省 T=30 时与修复前完全相同。

`src/server.ts` `main` 的变化（其他行不动）：

```ts
const target = startupDbTarget(config.db);
const retryFields = (e: unknown) => { const code = errorCodeOf(e); return code ? { db: target, err: { code } } : { db: target }; };
try {
  await waitForDb(pool, { timeoutMs: config.dbStartupWaitSeconds * 1000, onRetry: e => log.warn(retryFields(e), 'database not reachable yet, retrying') });
} catch (e) {
  const code = errorCodeOf(e);
  log.fatal({ err: { message: redactCredentials(String((e as Error)?.message ?? ''), config.db), ...(code ? { code } : {}) }, db: target }, 'database unavailable at startup');
  process.exit(1);
}
```

- `redactCredentials`：先把 `password`、再把 `user` 在消息中的每次出现替换为 `[redacted]`（空串跳过）。pg 的连接类错误消息不含口令；PostgreSQL 的认证失败（`28P01`、`28000`）消息含账号名，这是唯一已知会把账号带进这条 fatal 的情形（§10 D4）。

### 4.2 配置解析（`src/config.ts`）

- `AppConfig` 增加 `dbStartupWaitSeconds: number`。
- `loadConfig` 在 `LOG_LEVEL` 校验之后、`loadDbConfig` 之前解析：

```ts
const waitRaw = env.WORKDAY_DB_STARTUP_WAIT_SECONDS;
let dbStartupWaitSeconds = 30;
if (waitRaw !== undefined && waitRaw !== '') {
  if (!/^\d+$/.test(waitRaw) || Number(waitRaw) < 1) throw new ConfigError('WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。');
  dbStartupWaitSeconds = Number(waitRaw);
}
```

- 规格 A1 不设上限：极大的数字串会解析为非常大的值或 `Infinity`，效果是一直等待，符合“设定为 N 秒”的语义，不另加限制。
- `loadDbConfig` 不改（集成测试 `test/helpers/testApp.ts` 直接调用它）。

## 5. 可测性约定

系统现状已有的约定沿用（测试框架、`test/helpers/testApp.ts` 的随机 schema 隔离、`e2e/support/env.ts` 的环境变量读取、`AIDH_SECRET_E2E_*` 测试身份）；本次只补下列内容。

### 5.1 接口契约的位置

HTTP 接口见系统现状 §6（不变）；本次的环境变量与启动日志契约见本计划 §3.1、§3.2，实现后同步写入 `docs/operations.md` 第 1、4 节。

### 5.2 关键控件的无障碍角色与可见名称

本次没有界面（意图 hasInterface=false），不适用。

### 5.3 造数与清理、测试夹具（`test/helpers/startupHarness.ts`，新）

不涉及业务数据，不新增任何端点或只在测试环境开放的造数入口。启动场景需要的“数据库不可达、暂不可达后恢复”都由测试进程在本机构造真实网络条件，夹具提供：

| 夹具 | 作用 |
|---|---|
| `startServer(env)` | `spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'])`，`cwd` 为仓库根；环境变量 = 当前进程环境去掉 `WORKDAY_DB_STARTUP_WAIT_SECONDS`、`WORKDAY_DB_SCHEMA`、`PORT`、`LOG_LEVEL` 后再叠加场景给的值；`PORT` 每次取一个空闲端口。按行收集标准输出（逐行 `JSON.parse`，同时记下收到的时刻）与标准错误；提供 `waitExit(timeoutMs)`（返回退出码）、`stop()`（SIGTERM 后等退出）。用例结束时无论成败都结束子进程 |
| `silentListener()` | 在 `127.0.0.1:0` 监听，接受连接后不读不写；记录每个连接的接受时刻与关闭时刻；`close()` 时销毁全部连接 |
| `refusedPort()` | 监听 `127.0.0.1:0` 取得端口后立即关闭，返回这个当前无人监听的端口 |
| `delayedForward(port)` | 先不监听（连接被拒绝）；调用 `open()` 后在该端口开始监听，把每个连接与 dev 实例（`loadDbConfig(process.env)` 的 `host`、`port`）之间双向转发字节；`stop()` 停止监听并销毁已建立的连接。监听失败（如端口被占用）直接让用例失败并写明原因 |
| `assertNeverListening(port, untilExit)` | 每 500 毫秒连一次 `127.0.0.1:PORT`，直到子进程退出后再连一次；任何一次连上即失败 |
| `withSchema(fn)` | 用 `createPool(loadDbConfig(...))` 在 dev 库建 `st_<12 位十六进制>` schema（建 schema 遇连接阶段失败时每秒重试，总时限 60 秒；SQL 错误直接失败），结束（含失败）时 `DROP SCHEMA … CASCADE`；服务子进程以 `WORKDAY_DB_SCHEMA` 指向它，建表只发生在该 schema 内 |
| 维护人账号 | 复用 `test/helpers/testApp.ts` 的 `accountsJson()`（运行时随机口令的散列），作为子进程的 `AIDH_SECRET_MAINTAINER_ACCOUNTS`；必填配置齐全才能走到等待数据库这一步 |

不可达场景中，子进程的 `AIDH_DEP_POSTGRES_USERNAME`、`AIDH_DEP_POSTGRES_PASSWORD`、`AIDH_DEP_POSTGRES_DATABASE` 取运行时随机生成的标记串（如 `u_<hex>`、`p_<hex>`、`d_<hex>`），以便断言日志全文不含它们；连真实库的场景则断言日志不含 `process.env.AIDH_DEP_POSTGRES_PASSWORD`。所有“不含”断言只给出布尔结果与固定说明文字，失败信息中不得回显口令或日志原文中的机密（宪章“安全与隐私”）。

### 5.4 测试身份

本次不新增测试身份；`docs/deployment.json` 的 `testIdentities` 沿用。新增的 `e2e/health.spec.ts` 不需要任何身份。

### 5.5 公开观察点（产品有意改变行为的状态）

| 观察点 | 从哪里读 | 取值 |
|---|---|---|
| 启动等待中的每次失败 | 服务标准输出（容器日志），`level`=`warn`、`msg`=`database not reachable yet, retrying` 的行 | `db.host`、`db.port`；有错误码时 `err.code`（§3.2） |
| 启动放弃 | 同上，`level`=`fatal`、`msg`=`database unavailable at startup` 的行；进程退出码 | `err.message`、可选 `err.code`、`db.host`、`db.port`；退出码 `1` |
| 启动等待时长配置错误 | 同上，`level`=`fatal`、`msg` 以 `configuration error:` 开头 | `msg` 恰为 §3.1 的文字；退出码 `1` |
| 启动完成 | `GET /healthz` | 200 `{"status":"ok"}`（现有） |

### 5.6 端到端用例怎么运行

- 部署后：平台执行 `npm run test:e2e`（`scripts/run-e2e.sh`，对 `AIDH_SERVICE_WORKDAY_URL`），包含新的 `e2e/health.spec.ts` 与全部已有用例。
- 本地：`npm run test:e2e:local`（已有脚本，本机新库实例）。
- 启动场景（AC2、AC3、AC5～AC7）需要让数据库在服务启动时不可达或延迟可达，并读服务进程的退出码与标准输出，这些在已部署的测试环境上无法通过公开入口做到（不能让平台的数据库停摆，也不能从外部重启服务实例），因此放在集成测试 `npm run test:integration` 中，由平台在部署前的 `integrationTests` 类别中以 dev 实例执行。

## 6. 怎么证明做对

### 6.1 测试先行与本次“复现测试”的含义

本缺陷的直接原因在外部依赖，产品行为本身是已批准设计（意图“问题”）。因此：

- 复现测试 S2 在**旧代码**上运行时应当“复现成功”：即观察到与 IR-362 证据相同的现象（fatal“database unavailable at startup”、`err.message` 为“Connection terminated due to connection timeout”、退出码 1、不监听）。它的断言写的是“这一现象在这个条件下必然出现”，所以在旧代码上通过；它的价值是今后有人改动启动行为时会失败（意图“防止这一启动行为在今后无人察觉地改变”）。S1、S3、S4 同理，固定现有行为。
- 本次新行为（AC6、AC7）的测试 S5～S9 与两个新单元测试文件，在旧代码上必须失败，记录失败输出；实现后通过，记录通过输出。
- 两次运行（第 2 步之前对旧代码、第 5 步实现后）的结果都写进实现会话的结果信封总结与 `reports/implementation.md`。
- 全部已有单元与集成测试在第 5 步全量运行仍通过；已有端到端用例不改。

### 6.2 集成测试（`test/integration/startup.test.ts`，新；真实 PostgreSQL dev 实例与真实网络条件）

各场景互不依赖，用 `describe(..., { concurrency: true })` 并发执行。“开始等待”以第一次连接尝试的时刻为准：沉默监听记录的第一次接受时刻；拒绝连接时用第一条 warn 的 `time`（首次失败在毫秒级）。

| 编号 | 条件 | 断言 | AC / FR |
|---|---|---|---|
| S1 | `AIDH_DEP_POSTGRES_HOST` 为 dev 实例；`withSchema`；不设时长变量 | 30 秒内 `GET http://127.0.0.1:PORT/healthz` 为 200、体 `{"status":"ok"}`；日志无 `level`=fatal 的行；`stop()` 后退出码 0；日志不含 dev 口令 | AC1；FR-002 |
| S2 | HOST 指向沉默监听；不设时长变量；账号口令库名为随机标记 | 恰有一条 fatal，`msg`=`database unavailable at startup`、`err.message`=`Connection terminated due to connection timeout`；第一次接受到收到 fatal 行之间 ∈ [30 000, 37 000] 毫秒；退出码 1；`assertNeverListening` 通过；相邻两次接受的间隔 ∈ [6 500, 7 800] 毫秒（单次连接超时 5 秒 + 重试间隔 2 秒）；至少一条 warn；日志全文不含三个标记串 | AC2、AC5；FR-001、FR-003、FR-021 |
| S3 | HOST 指向 `refusedPort()`；不设时长变量 | 相邻两条 warn 的 `time` 差 ∈ [2 000, 2 600] 毫秒；fatal 的 `time` 减第一条 warn 的 `time` ∈ [29 500, 37 000] 毫秒；fatal 的 `msg` 不变；退出码 1；不监听 | AC5；FR-001、FR-003、FR-013 |
| S4 | HOST 指向 `delayedForward(port)`，收到第一条 warn 后再过 6 000 毫秒调用 `open()`；`withSchema`；不设时长变量 | 至少一条 warn `database not reachable yet, retrying`；没有 fatal；`/healthz` 200 `{"status":"ok"}`；随后 `stop()` 转发：`/healthz` 返回 503 `{"status":"db-unavailable"}`，且这次 error 日志 `msg`=`database unavailable`、不含 `db` 字段、`err` 只有 `message`；`stop()` 服务后退出码 0 | AC3、AC5、AC7（最后一句）；FR-004、FR-022、FR-030 |
| S5 | 沉默监听；`WORKDAY_DB_STARTUP_WAIT_SECONDS=3` | fatal 在第一次接受后 [3 000, 10 000] 毫秒内；退出码 1；不监听 | AC6；FR-012 |
| S6 | `delayedForward(port)`，收到第一条 warn 后再过 33 000 毫秒调用 `open()`；`withSchema`；`WORKDAY_DB_STARTUP_WAIT_SECONDS=45` | 最后一条 warn 与第一条 warn 的 `time` 差 ≥ 30 000 毫秒（证明等待超过了缺省时长）；没有 fatal；`/healthz` 200；`stop()` 后退出码 0 | AC6；FR-012 |
| S7 | 时长变量依次为 `0`、`-5`、`1.5`、`abc`、` 30`、`1e3`（每个值一个子进程）；HOST 指向沉默监听 | 恰一条 fatal，`msg` 恰为 `configuration error: WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。`；没有 warn；沉默监听收到 0 个连接；退出码 1；不监听 | AC6；FR-011 |
| S8a | `refusedPort()`；时长 3 | 每条 warn 与 fatal 都有 `db`=`{host:"127.0.0.1",port:P}`、`err.code`=`ECONNREFUSED`；fatal 的 `err.message` 非空；`level`/`msg` 不变；日志不含三个标记串 | AC7；FR-020、FR-021 |
| S8b | HOST=`workday-ir362-<hex>.invalid`（不带端口）；时长 3 | 每条 warn 与 fatal 都有 `db`=`{host:"workday-ir362-<hex>.invalid",port:5432}`、`err.code`=`ENOTFOUND` | AC7；FR-020 |
| S8c | 沉默监听；时长 8（单次连接超时 5 秒，时长 3 时首次失败已超时限、不会有 warn；实现时修订） | warn 有 `db`、**没有** `err` 键；fatal 有 `db`、`err.message`=`Connection terminated due to connection timeout`、`err` 中**没有** `code` 键 | AC7；FR-020、A2 |
| S9 | HOST、库名、账号为 dev 实例的值，口令为随机错误值；时长 20（dev 实例偶尔数秒才回应新连接，时长 3 时可能没有重试 warn） | fatal 的 `err.code`=`28P01`；至少一条 warn 的 `err.code`=`28P01`，其余 warn 为 `28P01` 或因连接超时不带 `err`；去掉 pino 的 `hostname` 与 `db.host` 字段后（主机名可能恰好含账号同名的文字），日志全文不含 dev 账号名、不含该错误口令、不含 dev 口令；退出码 1 | AC7；FR-021 |

### 6.3 单元测试（`test/unit/`，新文件，不连库）

- `startupConfig.test.ts`：`loadConfig` 在一组完整的合法变量上：不设或空串 → `dbStartupWaitSeconds` 为 30；`45` → 45；`045` → 45；S7 的六个不合格值 → 抛 `ConfigError`，`message` 恰为 §3.1 的文字。
- `waitForDb.test.ts`：`errorCodeOf`（带 `code` 的 `Error`、带 `code` 的 `AggregateError`、无 `code`、`code` 非字符串或空串、非对象 → 依次为该码/该码/undefined/undefined/undefined）；`redactCredentials`（含账号的 28P01 消息被替换；口令先于账号替换；不含时原样返回）；`startupDbTarget`。

### 6.4 端到端用例（`e2e/health.spec.ts`，新）

- `GET {AIDH_SERVICE_WORKDAY_URL}/healthz` → 200、体 `{"status":"ok"}`（AC1 在已部署环境中的公开观察）。启动 fatal 在测试环境出现时会被部署声明中现有的错误日志规则 `workday-error-log`（`level` ∈ {error, fatal}）识别并生成问题报告，作为 AC1“日志不出现 fatal”的平台侧证据。

### 6.5 验收标准对照

| AC | 证明 |
|---|---|
| AC1 | S1（本地，真实库）；`e2e/health.spec.ts` 与平台部署健康检查（测试环境）；错误日志规则无 fatal 报告 |
| AC2 | S2（复现测试）；S8a～S8c 的口令断言 |
| AC3 | S4 |
| AC4 | 运维在正式环境的确认记录（验收时提供，规格 FR-031、A6）；代码与测试不能代替 |
| AC5 | S2（5 秒超时 + 2 秒间隔、30～37 秒放弃）、S3（2 秒间隔、30 秒放弃、msg 不变）；读代码：`src/db/pool.ts` `connectionTimeoutMillis: 5000` 未改、`RETRY_INTERVAL_MS = 2000`；全部已有单元、集成、端到端测试通过 |
| AC6 | S5、S6、S7；`startupConfig.test.ts`；`docs/operations.md` 第 1、4 节（评审读文档） |
| AC7 | S8a、S8b、S8c、S9、S4（运行中 `/healthz` error 日志不变）；`waitForDb.test.ts` |

## 7. 开发者命令

写入 `.ai-delivery/features/003-v1/runtime/deployment.json`，命令与 001 相同（`package.json` 的 `scripts` 不改），用时按本次新增测试更新：

| 类别 | 命令 | 内容 | 全量一次大致用时 |
|---|---|---|---|
| `developerSetupCommands` | `npm ci` | 安装依赖 | 约 30 秒 |
| `staticAnalysis` | `npm run lint` | `tsc --noEmit`，含新文件 | 约 15 秒 |
| `build` | `npm run build` | 编译 `src/` 到 `dist/` | 约 15 秒 |
| `developerTests` | `npm run test:unit` | 全部单元测试，含 `startupConfig`、`waitForDb` | 约 10 秒 |
| `integrationTests` | `npm run test:integration` | 全部集成测试（需要 dev 实例 `AIDH_DEP_POSTGRES_*`），含 `startup.test.ts`（场景并发，最长的 S6 约 40 秒） | 约 2 分钟 |
| `integrationTests` | `npm run test:e2e:local` | 本机新库实例上跑全部端到端用例（含 `health.spec`） | 约 3 分钟 |
| `functionalTests` | `npm run test:e2e` | 部署后对测试环境跑全部端到端用例（含 `health.spec`） | 约 2 分钟 |

## 8. 依赖与部署声明

- **依赖声明 `docs/dependencies.json`：不改。** 本次不新增外部服务；`postgres` 的 dev、test 都已是真实实例（`realInstance`），启动场景测试使用 dev 实例；探测脚本 `scripts/probe/postgres.sh` 已检查可达、可登录、可建表，满足本次需要。环境事实（`../reference/knowledge/environment/environment-3a-facts.md`，2026-12-10）：`postgres` 为平台容器，探测通过。应用机密 `MAINTAINER_ACCOUNTS` 沿用。
- **部署声明 `docs/deployment.json`：不改。** 服务、端口 8080、`healthPath` `/healthz`、`exposed` 不变；新变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS` 不在测试环境设置（缺省 30 秒即为本次要验证的缺省行为）；`testIdentities` 沿用（新端到端用例不需要身份）。
- **错误日志规则 `operations.errorLogRules`：不改。** 按应用实际写法核对：本次涉及的出错日志只有 fatal“database unavailable at startup”与 fatal“configuration error: …”，`level` 仍为 `fatal`、消息在 `msg`，由现有规则 `workday-error-log`（`structured`，`field` `level` ∈ {`error`,`fatal`}，`messageField` `msg`）识别；warn 重试日志表示正在等待、不是出错，不纳入规则（IR-362 本身即由这条规则发现，说明它对本次日志有效）。
- 凭据：子进程测试只从平台注入的 `AIDH_DEP_POSTGRES_*` 取 dev 值，不在代码、日志、测试输出中出现取值；仓库中已有的连接信息与配置取值不使用、不复述。

## 9. 风险

| 编号 | 风险 | 证据 | 应对 |
|---|---|---|---|
| RK-1 | **规格与意图在 Q1、Q2 上不一致。** 规格写明“产品负责人随后对 Q1、Q2 的回答是‘纳入本次’”，并据此新增 FR-010～FR-022、AC6、AC7，改写意图“范围”3 与“不做的事”；但本步骤收到的已确认意图（版本 1）中 Q1、Q2 的 `answer`、`answeredBy` 均为 `null`，`intent.md` 第 60、67 行为“答案：尚未回答”，仓库中也没有其他记录人的回答。规格已通过确认（`spec.accept`）。 | 交付输入 intent `questions`；`.ai-delivery/features/003-v1/intent.md`；`spec.md`“与意图文字不一致之处” | 本计划以已确认的规格为准。请技术负责人在批准时确认 Q1、Q2 的回答确实来自人；若决定退回规格，按 §12 的拆分只交付第一部分（测试与端到端，无产品代码改动），即与意图“范围”3 一致 |
| RK-2 | 复现测试在旧代码上通过而不是失败，与“先失败再通过”的字面要求不同 | 根因在外部依赖，现有行为即已批准设计（意图“问题”、规格 FR-001～FR-004） | 按 §6.1 处理：S2 在旧代码上的通过即“复现成功”（记录与 IR-362 证据一致的现象）；“先失败”由 AC6、AC7 的新测试承担；两次运行都记录 |
| RK-3 | AC4 依赖运维在正式环境提供确认记录，代码与测试环境都不能产生 | 规格 FR-031、A6 | 验收（G4）时由运维提供；数据库已恢复而服务仍以同一 fatal 退出时不按已修复验收、转回诊断（规格 FR-031）。实现与核验不替代、不伪造 |
| RK-4 | 时间断言在负载高的 Runner 上波动 | S2、S3、S5 依赖真实计时；场景并发运行 | 时间窗按规格上下界给出，S3 的 2 600 毫秒上限对 2 秒间隔留有 30% 余量。若在 Runner 上出现波动，把计时场景改为串行运行，不放宽断言 |
| RK-5 | S1、S4、S6、S9 需要 dev 实例；S4、S6 的转发要求 dev 实例不走 TLS | 依赖声明连接模板 `SSLMODE` 为 `disable`；若改为客户提供并 `require`，服务会用 `127.0.0.1` 校验证书主机名而失败 | 现状为平台容器（环境事实），不受影响；若依赖来源改为走 TLS 的客户实例，回到编码计划重新设计该场景 |
| RK-6 | S8b 依赖 Runner 的 DNS 对 `.invalid` 返回“不存在” | 实验 E3：本 Pod 中 111 毫秒得到 `ENOTFOUND` | 若 Runner 得到 `EAI_AGAIN` 等其他码，属于环境差异，实现会话如实报告并以需要决定的事项提出，不放宽断言 |
| RK-7 | 先取端口再监听存在端口被占用的竞争 | `refusedPort()` 关闭后到 `open()` 之间约 6～33 秒 | 端口为内核分配的临时端口，被占用的概率极低；一旦发生用例以明确原因失败，不会误判为产品行为 |
| RK-8 | 已部署测试环境上无法验证 AC2、AC3、AC5～AC7 的启动场景 | 不能让平台数据库停摆、不能从外部重启实例，也读不到进程退出码 | 这些由部署前的 `integrationTests` 以真实库与真实网络条件证明；独立核验预计按“测试缺口”处理，验收时交产品负责人确认 |
| RK-9 | 本次计划会话中没有注入 dev 实例变量，S1、S4、S6、S9 未在计划阶段实测 | 本 Pod 环境中无 `AIDH_DEP_POSTGRES_*` | 由实现会话首次运行确认（§11 H1） |
| RK-10 | 配错的 `AIDH_DEP_POSTGRES_HOST` 若含 `用户@主机` 形式，会作为 `db.host` 写进日志 | `loadDbConfig` 现有解析把冒号前全部当主机名 | 平台注入值为“主机名:端口”；不为此新增校验（超出规格），记录在此 |

## 10. 本计划自定的技术做法（不改变已确认行为）

- **D1 变量名 `WORKDAY_DB_STARTUP_WAIT_SECONDS`**：沿用项目自有变量前缀 `WORKDAY_`（现有 `WORKDAY_DB_SCHEMA`）；`AIDH_` 前缀留给平台注入。单位写进名字，避免误填毫秒。
- **D2 测试以 `node --import tsx src/server.ts` 启动服务**：测试总是针对当前源码，不会因 `dist/` 过期而误判；`tsx` 已是开发依赖，单元与集成测试本就经它加载；`dist/` 由同一份源码经 `tsc` 编译，镜像中的行为相同。`npm run test:e2e:local` 仍对 `dist/` 跑，覆盖编译产物。
- **D3 日志字段写成 `db: {host, port}`、`err: {message?, code?}`**：沿用现有 `err: {message}` 的嵌套写法；不使用 pino 的错误序列化，避免把 `stack` 或错误对象上的其他属性带进日志。
- **D4 fatal 的 `err.message` 中替换账号与口令**：FR-020 要求保留现有错误消息，FR-021 要求不出现账号与口令；PostgreSQL 认证失败的消息包含账号名，两者只能这样同时满足。只替换与配置完全相同的子串，其他文字原样保留。
- **D5 前导 0 允许、不允许空白**：与现有 `PORT` 校验（`^\d{1,5}$`）一致。
- **D6 不设上限**：规格 A1；极大值即“一直等待”。
- **D7 抽出 `src/db/waitForDb.ts`**：只为让纯函数可被单元测试导入；`waitForDb` 循环逻辑与现状等价。
- **D8 “暂不可达后恢复”用延迟开启的本机 TCP 转发构造**：平台管理的数据库不能被测试停启；转发只决定何时可达，数据库与协议都是真实的。
- **D9 “持续不可达”用沉默监听构造**：得到与 IR-362 证据逐字相同的错误消息（实验 E1），比指向不可路由地址更确定（后者在不同网络中可能得到 `EHOSTUNREACH` 或被立即拒绝）。

## 11. 实验记录与待验证假设

实验在仓库外临时目录进行（`/tmp/exp-ir362`，按仓库锁文件只装生产依赖 pg 8.x；脚本在 `/tmp/exp-ir362-scripts`），会话结束前已删除。没有写生产代码，没有执行云命令。

| 编号 | 问题（会改变的决定） | 做法 | 结论 |
|---|---|---|---|
| E1 | 沉默监听能否复现 IR-362 的错误，错误有没有 `code`（决定 S2、S8c 的断言与 A2 的实现） | pg `Pool`（`connectionTimeoutMillis: 5000`）对只接受不回应的本机监听执行 `SELECT 1` | 5 009 毫秒后失败，`message` 为“Connection terminated due to connection timeout”，**无 `code`**（另有 `cause`，不使用） |
| E2 | 拒绝连接时错误的形态（决定 S3、S8a 用 IP 还是主机名） | 指向无人监听的端口 | `127.0.0.1`：`Error`，`code` `ECONNREFUSED`，消息“connect ECONNREFUSED 127.0.0.1:端口”；`localhost`：`AggregateError`，`code` `ECONNREFUSED`，**消息为空串**。测试一律用 `127.0.0.1`；`errorCodeOf` 两种都能取到码 |
| E3 | 主机名无法解析时的错误码（决定 S8b） | 主机名 `workday-ir362.invalid` | 111 毫秒，`code` `ENOTFOUND` |

待验证假设（实现会话首次运行时确认）：

- **H1**：经 `delayedForward` 转发后服务能正常连上 dev 实例并完成建表（依赖 `SSLMODE=disable`）。失败时的后备：如果是 TLS 原因，按 RK-5 回到编码计划；其他原因如实报告。
- **H2**：Runner 的 DNS 对 `.invalid` 给出 `ENOTFOUND`（RK-6）。

## 12. 拆分建议

改动量小（产品代码 3 个文件、约 60 行；测试 4 个新文件），一次实现可以完成，不建议拆分。

仅当技术负责人按 RK-1 决定退回规格、或只批准不改产品代码的部分时，按下列两部分交付：

1. **第一部分（与意图“范围”1～3 一致，无产品代码改动）**：§2 第 1、7、8 步——`startupHarness.ts`、`startup.test.ts` 的 S1～S4、`e2e/health.spec.ts`；覆盖 AC1～AC5。
2. **第二部分（Q1、Q2）**：§2 第 2～6 步——S5～S9、两个单元测试、`src/config.ts`、`src/db/waitForDb.ts`、`src/server.ts`、`docs/operations.md`；覆盖 AC6、AC7。依赖第一部分的夹具。

## 13. 需要决定的事项

没有阻塞实现的问题。RK-1（Q1、Q2 的回答来源）请技术负责人在批准本计划时一并确认。
