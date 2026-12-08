# 修复：启动时等待数据库的时长与日志（IR-362） 编码计划

> 交付 DLV-20261208-D45A6158877D V1。依据：已确认的意图第 2 版（以下称“意图”）、规格 `spec.md`（FR-001–FR-016、AS-001–AS-006、DP-001/DP-002）、项目宪章、系统现状 `.ai-delivery/system-current.md`。本计划只写本次要改的内容。技术栈、目录、日志格式、测试框架、依赖声明、部署声明等现状一律沿用，这里不重写。

## 0. 本次交付物一览

| 交付物 | 位置 | 对应 |
|---|---|---|
| 启动等待时长配置 `WORKDAY_DB_STARTUP_WAIT_SECONDS` | `src/config.ts` | FR-002–FR-004，AC1、AC3 |
| 启动等待与错误描述（新模块） | `src/db/startupWait.ts` | FR-001、FR-005–FR-011，AC1、AC2、AC4 |
| 启动入口改用新模块 | `src/server.ts` | FR-001、FR-005、FR-016 |
| 配置的单元测试 | `test/unit/config.test.ts`（新） | FR-002–FR-004，AC1 缺省值、AC3 |
| 等待函数的集成测试（真实连接） | `test/integration/startupWait.test.ts`（新） | FR-006–FR-011，AC1、AC4 |
| **复现测试**：用真实进程测启动行为 | `test/integration/startupProcess.test.ts`（新） | FR-013、FR-014，AC1–AC5 |
| 测试用的网络目标（端口关闭、只接受连接不应答、转发到真实数据库） | `test/helpers/netTargets.ts`（新） | FR-014 |
| 运维文档第 1、4 节 | `docs/operations.md` | FR-012，AC6 |
| 开发者命令 | `.ai-delivery/features/002-v1/runtime/deployment.json`（本会话写出，内容沿用上一交付） | §7 |
| 端到端运行互斥（准备测试环境退回后补）：同一测试环境上同时启动的多组 playwright 运行排队执行 | `e2e/support/runLock.ts`、`e2e/global-setup.ts`（新）、`playwright.config.ts`；本机并发复现 `scripts/run-local-e2e.sh`（`E2E_CONCURRENT_RUNS`） | AC8（冒烟 SMK-002 与 functionalTests 同时执行） |

`docs/dependencies.json`、`docs/deployment.json`、探测脚本、`Dockerfile`、`package.json`、端到端用例和冒烟集都**不改**（理由见 §8）。
端到端用例文件（`e2e/*.spec.ts`）的断言与步骤不改；唯一例外是上表的运行互斥：平台准备测试环境时把 functionalTests（全量 `npm run test:e2e`）与冒烟集同时对同一测试环境执行，两组共享年份 Y 的维护草稿而互相覆盖，故在运行框架层加锁，见实现报告“准备测试环境退回”。

## 1. 技术方案总览

- 根因在 `src/server.ts` 的 `waitForDb`：截止时间写死为 `Date.now() + 30_000`。重试日志不带任何字段，fatal 日志只记 `message`。
- 改法用最简单的做法：
  1. `loadConfig` 多读一个可选变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS`，得到 `dbStartupWaitMs`（缺省 300 000）。不合法时抛 `ConfigError`，走现有的 `configuration error` 退出路径（FR-004）。
  2. 把 `waitForDb` 从 `server.ts` 移到新模块 `src/db/startupWait.ts`，改为接收等待时长、目标地址和日志器作参数，这样能脱离进程单独测试。循环结构和判定方式不变：截止时间在开始连接时算出；尝试失败时如果已过截止时间就抛出，否则写 warn、等 2 秒再试。这个结构天然满足 FR-006 的“到点后最多再完成一次尝试”（AS-004）。
  3. 新函数 `describeDbError` 把连接错误整理成固定的日志字段（错误消息、错误码或 `null`、主机、端口），并去掉账号和口令。重试日志和 fatal 日志共用这个函数，所以字段名一致（AS-006）。
  4. 重试间隔 2 秒、单次连接时限 5 秒（`src/db/pool.ts` 的 `connectionTimeoutMillis`）不改（意图“不做的事”第 4 条）。
- 复现测试：用子进程运行真实的 `src/server.ts`，把数据库地址指向三类**真实**不可连的目标：本机关闭的端口、无法解析的主机名、只接受连接却从不应答的本机端口。“在等待期间恢复”的情形，用一个起初关闭、几秒后开始把字节原样转发到 dev PostgreSQL 的本机端口来制造。全程不替代数据库连接，也不打桩（FR-014、宪章“测试与质量”）。
- 没有界面改动，HTTP 接口没有变化，数据结构没有变化。

## 2. 改哪些文件与实现顺序

按“测试先行”（技能 tdd）安排：先写测试，并在旧代码上运行一次、记下失败输出；再写实现。

| 顺序 | 文件 | 改什么 | 验收标准 |
|---|---|---|---|
| 1 | `test/helpers/netTargets.ts`（新） | 测试用的网络目标（§5.3）：`closedPort()`、`blackholeServer()`、`delayedProxy(target)` | AC5 |
| 2 | `test/integration/startupProcess.test.ts`（新） | 进程级复现测试 P1–P6（§6.2）。**在旧代码上运行一次，记下失败输出**：P1 预期失败，因为旧代码忽略变量、等 30 秒，fatal 日志也没有 `error.code`、`db.host`、`db.port` | AC1–AC5 |
| 3 | `test/unit/config.test.ts`（新） | U1–U4（§6.1）。在旧代码上失败：`dbStartupWaitMs` 不存在，不合法的值也不会被拒绝 | AC1、AC3 |
| 4 | `src/config.ts` | 加 `dbStartupWaitMs` 与解析规则（§3.1） | AC1、AC3 |
| 5 | `src/db/startupWait.ts`（新） | `DB_RETRY_INTERVAL_MS`、`describeDbError`、`waitForDb`（§4） | AC1、AC2、AC4 |
| 6 | `test/integration/startupWait.test.ts`（新） | W1–W6（§6.2），针对新函数 | AC1、AC4 |
| 7 | `src/server.ts` | 删去本地的 `waitForDb`，改用新模块；fatal 日志改用 `describeDbError` 的字段（§4.3）；其他 fatal 不动 | AC1、AC2、AC4 |
| 8 | 再次运行 2、3、6 | 全部通过；再全量运行 `test:unit`、`test:integration`、`test:e2e:local`，确认没有回退 | AC5、AC8 |
| 9 | `docs/operations.md` | 第 1 节环境变量表加一行；第 4 节改写启动行为（§3.3） | AC6 |
| 10 | `reports/implementation.md` | 进度、实现中自定的事项、冒烟用例更新（无）；写明复现测试修改前与修改后的两次结果 | — |

编码会话按验收标准逐条在本地提交（例如：测试 → AC1/AC3 配置 → AC2/AC4 启动等待 → AC6 文档）。

## 3. 接口契约与数据模型

HTTP 接口、页面、数据库表**都不变**（FR-015）。本次的对外契约有三项：环境变量、启动日志行、进程退出码。

### 3.1 环境变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS`（FR-002–FR-004，AS-001–AS-003）

| 取值 | 结果 |
|---|---|
| 未设置，或空字符串 | `dbStartupWaitMs = 300000`（5 分钟） |
| 匹配 `^[0-9]+$`，且数值 > 0（例如 `3`、`600`、`010`） | `dbStartupWaitMs = 数值 × 1000`。不设上限（AS-001）；位数极多以致数值溢出为 `Infinity` 时，等于一直等待，这符合“不设上限” |
| 其他（`0`、`00`、`-5`、`+5`、`30s`、`1.5`、`abc`、` 5`） | 抛出 `ConfigError('WORKDAY_DB_STARTUP_WAIT_SECONDS 应为正整数秒。')` → 现有路径写 fatal `configuration error: WORKDAY_DB_STARTUP_WAIT_SECONDS 应为正整数秒。`，然后退出码 1。消息里不含取值，此时还没有创建连接池 |

- `AppConfig` 新增字段 `dbStartupWaitMs: number`。导出常量 `DEFAULT_DB_STARTUP_WAIT_SECONDS = 300`。
- 解析放在 `loadConfig` 中、`LOG_LEVEL` 之后、`loadDbConfig` 之前。各配置项按现有顺序逐个检查，遇到第一个错误就停。`loadDbConfig` 不改，集成测试辅助 `test/helpers/testApp.ts` 不受影响。

### 3.2 启动日志行（FR-008–FR-011，AS-005、AS-006）

格式沿用 pino JSON 行，`level` 为文字。新增的两个对象字段在两类日志中完全一致：

| 字段 | 类型 | 含义 |
|---|---|---|
| `error.message` | string | 本次失败的错误消息，已去掉账号和口令（§4.2） |
| `error.code` | string 或 `null` | 错误自带的代码：系统错误码，例如 `ECONNREFUSED`、`ENOTFOUND`、`ETIMEDOUT`、`EHOSTUNREACH`；或数据库返回的 SQLSTATE，例如 `57P03`（数据库正在启动）、`28P01`（口令错误）。**错误本身没有代码时为 JSON `null`**，它和任何真实的错误码字符串都能区分开，不会被编造（FR-010） |
| `db.host` | string | 目标主机名，取自 `AIDH_DEP_POSTGRES_HOST` 解析出的主机部分 |
| `db.port` | number | 目标端口，取自同一变量的端口部分，缺省 5432 |

| 日志 | `level` | `msg`（不变） | 何时写 |
|---|---|---|---|
| 重试日志 | `warn` | `database not reachable yet, retrying` | 某次尝试失败、还没到截止时间。每次失败写一条 |
| 启动失败日志 | `fatal` | `database unavailable at startup` | 某次尝试失败时已过截止时间。写完以退出码 1 退出 |

示例（取值为示意）：

```json
{"level":"warn","time":1796694625111,"pid":7,"hostname":"…","error":{"message":"connect ECONNREFUSED 10.0.0.5:5432","code":"ECONNREFUSED"},"db":{"host":"postgres","port":5432},"msg":"database not reachable yet, retrying"}
{"level":"fatal","time":1796694925301,"pid":7,"hostname":"…","error":{"message":"Connection terminated due to connection timeout","code":null},"db":{"host":"postgres","port":5432},"msg":"database unavailable at startup"}
```

- 字段键用 `error`，**不用 `err`**。pino 的缺省序列化器会处理 `err` 键：只要对象带字符串 `message`，就会被当成错误加上 `"type":"Object","stack":""`（实验 E1）。改用 `error` 键可以按上表原样输出。原来 fatal 日志的 `err.message` 改为 `error.message`。错误日志识别规则只看 `level` 和 `msg`，不受这一改动影响（§8.2）。
- 其他日志（`configuration error`、保护触发器缺失、`startup failed`、`/healthz` 503 的 error 日志）**不改**（FR-015、FR-016）。

### 3.3 运维文档 `docs/operations.md`（FR-012，AC6）

- 第 1 节的表格在 `WORKDAY_DB_SCHEMA` 前加一行：`WORKDAY_DB_STARTUP_WAIT_SECONDS`，必填列写“否”，说明“启动时等待数据库可连接的最长秒数，正整数，缺省 `300`（5 分钟）；取值不合法时服务拒绝启动”。
- 第 4 节中“启动时数据库 30 秒内连不上，同样写 `fatal` 并退出。”一句换成一段“启动时等待数据库”，写明以下内容：
  1. 缺省等待 5 分钟；
  2. 用变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS` 配置，取正整数秒；配成 `0`、负数、小数、带单位或非数字时，服务写 fatal `configuration error`（只写变量名）后退出；
  3. 每次尝试最多 5 秒，失败后隔 2 秒再试；等待期间每次失败只写一条 `warn` `database not reachable yet, retrying`；等待时长用完后的那次尝试仍失败，才写 `fatal` `database unavailable at startup` 并以退出码 1 退出。fatal 最早在等待时长到点时出现，最迟在到点后约 7 秒（2 秒间隔加 5 秒单次时限）；
  4. 两类日志都带 `error.message`、`error.code`、`db.host`、`db.port`；`error.code` 为 `null` 表示错误本身没有错误码（例如 `Connection terminated due to connection timeout`）；列出常见错误码的含义：`ENOTFOUND` 表示地址解析失败，`ECONNREFUSED` 表示端口拒绝连接，`ETIMEDOUT`/`EHOSTUNREACH` 表示网络不通，`57P03` 表示数据库正在启动，`28P01` 表示口令错误；日志不记数据库账号和口令；
  5. 等待期间服务还没开始监听，`/healthz` 不可访问；连上后建表、自检、开始监听，`/healthz` 返回 200；部署平台对未就绪实例的容忍时间如果短于等待时长，实例会在等待结束前被平台重启（DP-001，只作说明，不约束部署）。
- 改完后，全文不再出现“30 秒”或同义的旧说法（实现时用 `grep -n '30 秒\|30秒\|30 s' docs/operations.md` 自查，结果应为空）。

## 4. 关键机制

### 4.1 `waitForDb`（`src/db/startupWait.ts`；FR-001、FR-005–FR-008）

```ts
export const DB_RETRY_INTERVAL_MS = 2000;           // 不改（意图“不做的事”第 4 条）
export interface DbTarget { host: string; port: number; user: string; password: string } // 由 DbConfig 传入
export async function waitForDb(
  pool: pg.Pool,
  opts: { waitMs: number; target: DbTarget; log: pino.Logger },
): Promise<void>
```

- 开始时 `deadline = Date.now() + waitMs`，从这一刻起算等待时长（AS-004）。
- 循环：`await pool.query('SELECT 1')`，成功就返回。失败时：如果 `Date.now() >= deadline`，原样抛出这次的错误；否则 `log.warn(describeDbError(e, target), 'database not reachable yet, retrying')`，等 `DB_RETRY_INTERVAL_MS` 后再试。
- 由此得到：截止前每次失败都恰好写一条 warn（FR-008）。最后一次失败不写 warn，由调用方写 fatal。截止时间之前不会抛出，所以 fatal 不会早于等待时长。截止之后最多再完成“正在进行的一次”或“等待间隔后紧接的一次”尝试，最迟为截止时间 + 2 秒 + 5 秒（FR-006）。
- 任何错误都重试，不区分原因（FR-007）。
- 单次时限 5 秒来自 `pool.ts` 的 `connectionTimeoutMillis`，不改。

### 4.2 `describeDbError`（FR-009–FR-011）

```ts
export function describeDbError(e: unknown, t: DbTarget):
  { error: { message: string; code: string | null }; db: { host: string; port: number } }
```

- `code`：`e.code` 是非空字符串时取它，否则为 `null`，不从消息里推断。
- `message`：取 `e.message`；如果为空、而 `e` 是带 `errors` 数组的 `AggregateError`，就把各子错误的消息用 `; ` 连起来。Node 连双栈主机名（例如 `localhost`）被拒绝时，错误就是这种 `message` 为空、`code` 为 `ECONNREFUSED` 的 `AggregateError`（实验 E2）。仍然没有消息时写 `String(e)`。
- 去除凭据：
  - 口令：消息中出现 `t.password` 的地方一律替换为 `[redacted]`。口令为空串时跳过。
  - 账号：只在数据库返回的错误（`e instanceof pg.DatabaseError`）的消息中，把 `t.user` 替换为 `[redacted]`。原因是 PostgreSQL 的消息会带出账号，例如 `password authentication failed for user "…"`、`role "…" does not exist`。网络层错误的消息里只有主机和端口，不会带出账号。如果对所有消息都替换账号，账号恰好是主机名的一部分时（例如账号 `workday`、主机 `workday-postgres`），主机信息会被破坏，正好妨碍本次要解决的问题排查。
  - `db` 只放主机和端口，不放库名、账号、口令（FR-011）。
- 这个函数只用于启动等待的两类日志，其他日志不改（spec 第 15 节最后几条范围外边界）。

### 4.3 `server.ts` 的改动（FR-001、FR-005、FR-016）

```ts
const pool = createPool(config.db);
try {
  await waitForDb(pool, { waitMs: config.dbStartupWaitMs, target: config.db, log });
} catch (e) {
  log.fatal(describeDbError(e, config.db), 'database unavailable at startup');
  process.exit(1);
}
// 以下不变：migrate → checkProtectionTriggers → buildApp → listen
```

- `log.level = config.logLevel` 仍在等待之前设置。缺省 `info` 时 warn 与 fatal 都会输出，`LOG_LEVEL` 的现有过滤行为不变（spec 第 8 节）。
- 监听只在等待成功、建表、自检之后开始，与现状一致（FR-005，spec 第 9 节不变量）。
- `main().catch` 中的 `startup failed`、配置错误和触发器 fatal 都不动（FR-016）。

## 5. 可测性约定

系统现状第 9 节已有的约定沿用，本次只补启动行为相关的部分。

### 5.1 接口契约的位置

本计划 §3：环境变量 §3.1，日志字段 §3.2，退出码 1。HTTP 契约没有变化，仍以系统现状第 6 节为准。

### 5.2 关键控件的无障碍角色与可见名称

本次没有界面，不涉及。

### 5.3 造数与清理

- 启动行为的“数据库连不上”和“在等待中恢复”属于要等待、而且在测试环境里无法从公开接口制造的状态。它们**只在开发者测试中**用本机网络目标制造，不为此增加任何产品端点或测试专用开关（`test/helpers/netTargets.ts`）：
  - `closedPort()`：在 `127.0.0.1` 上监听端口 0 拿到端口号后立即关闭，得到一个真实拒绝连接的端口（`ECONNREFUSED`）。
  - 无法解析的主机名：`workday-db-unreachable.invalid`。`.invalid` 顶级域按 RFC 6761 保证无法解析，得到真实的 `ENOTFOUND`。
  - `blackholeServer()`：本机 TCP 服务，接受连接后不发送任何字节。pg 在 5 秒后报 `Connection terminated due to connection timeout`，且不带错误码，与 IR-362 的原始现象一致（实验 E2）。
  - `delayedProxy(target)`：先拿到一个关闭的端口；调用 `open()` 后才在该端口监听，并把每个连接原样双向转发到 `AIDH_DEP_POSTGRES_HOST` 指向的 dev PostgreSQL。打开前，连接得到的是真实的 `ECONNREFUSED`；打开后，连到的是真实的数据库，口令校验和建表都是真的。
- 数据库造数和清理沿用现状：在 dev 库中建随机名 schema `st_<hex>`，通过 `WORKDAY_DB_SCHEMA` 交给子进程，测试结束时（包括失败）`DROP SCHEMA … CASCADE`。维护人账号配置沿用 `test/helpers/testApp.ts` 的 `accountsJson()`。
- 子进程的环境变量由测试显式组装，以 `process.env` 为底，再覆盖 `AIDH_DEP_POSTGRES_HOST`、`WORKDAY_DB_STARTUP_WAIT_SECONDS`、`PORT`（随机空闲端口）、`LOG_LEVEL=info`、`WORKDAY_DB_SCHEMA`、`AIDH_SECRET_MAINTAINER_ACCOUNTS`。账号和口令的取值不输出：断言失败时只打印“输出中含有账号/口令”，不打印日志原文中这部分内容。

### 5.4 测试身份

不新增。`docs/deployment.json` 的 `testIdentities` 沿用现有四项（冒烟 SMK-002 要用）。

### 5.5 公开观察点（产品有意改变的行为）

| 观察点 | 从哪里读 | 取值 |
|---|---|---|
| 启动阶段状态 | 进程标准输出的 JSON 日志行，加上进程是否存活、端口是否在监听 | 等待中：只有 warn `database not reachable yet, retrying`，端口未监听；已启动：fastify 的 info `Server listening at …`，`/healthz` 返回 200；已退出：fatal `database unavailable at startup`，退出码 1 |
| 失败原因 | 上述 warn 和 fatal 行的 `error.code`、`error.message`、`db.host`、`db.port` | 见 §3.2 |
| 生效的等待时长 | 环境变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS`（未设置时为 300 秒） | 正整数秒 |

不增加“正在等待数据库”的 HTTP 状态。这一项是规格第 15 节中未纳入的建议，增加它会改变“连上数据库后才监听”的行为。

### 5.6 端到端用例怎么运行

- 本次**不新增**端到端用例：没有界面和 HTTP 行为变化；部署后的测试环境也无法从公开入口让服务重新启动并控制数据库可达性。
- AC1–AC5 的证据来自开发者命令 `integrationTests` 中的 `npm run test:integration`（真实进程、真实网络失败、真实 dev PostgreSQL）。独立核验时，这几条预期按“测试缺口”（`test-gap`）处理，依据是本节与平台记录的集成测试运行结果。
- AC7（发布后 `/healthz` 200）、AC8（SMK-001、SMK-002）由平台准备测试环境时的健康检查与冒烟集执行证明，运行方式沿用现状（`npm run test:e2e -- <spec>`，`AIDH_SERVICE_WORKDAY_URL` 加 `AIDH_SECRET_E2E_*`）。

## 6. 怎么证明做对

### 6.1 单元测试 `test/unit/config.test.ts`（不连库）

以一份合法的最小环境为底（`AIDH_DEP_POSTGRES_*` 填占位值，`AIDH_SECRET_MAINTAINER_ACCOUNTS` 用测试中现场生成散列的一个账号），只改动被测变量：

| 编号 | 断言 | 依据 |
|---|---|---|
| U1 | 未设置，或设为 `''` → `dbStartupWaitMs === 300000` | FR-002、AS-002，AC1 缺省值 |
| U2 | `'3'` → 3000，`'600'` → 600000 | FR-003，AC3 |
| U3 | `'0'`、`'00'`、`'-5'`、`'+5'`、`'30s'`、`'1.5'`、`'abc'`、`' 5'` → 抛出 `ConfigError`，消息含 `WORKDAY_DB_STARTUP_WAIT_SECONDS`，不含取值 | FR-004、AS-003 |
| U4 | 其他变量缺省时行为不变：`port` 8080、`logLevel` `info` | FR-016 |

### 6.2 集成测试（真实网络失败与真实 dev PostgreSQL）

**`test/integration/startupWait.test.ts`**：直接调用 `waitForDb`，用真实的 `createPool`，日志器写入内存流。

| 编号 | 场景 | 断言 | 依据 |
|---|---|---|---|
| W1 | `closedPort()`，`waitMs` 3000 | 拒绝发生在开始后 ≥ 3000 ms、≤ 3000 + 2000 + 5000 + 1500 ms；期间每条日志都是 warn，且至少 1 条；每条 `error.code === 'ECONNREFUSED'`，`db` 等于目标；没有 fatal 或 error | FR-006、FR-008、FR-009 |
| W2 | `workday-db-unreachable.invalid:5432`，`waitMs` 1000 | warn 的 `error.code === 'ENOTFOUND'`；`describeDbError(抛出的错误)` 同样为 `ENOTFOUND`，`db.host` 是该主机名 | FR-009，AC4 |
| W3 | `blackholeServer()`，`waitMs` 1000 | 抛出的错误经 `describeDbError` 后 `error.code === null`，`message === 'Connection terminated due to connection timeout'` | FR-010 |
| W4 | `localhost:<closedPort>`，`waitMs` 1000 | `error.message` 非空，含 `ECONNREFUSED`；`code === 'ECONNREFUSED'`（`AggregateError` 的情况） | FR-009 |
| W5 | 真实 dev PostgreSQL，正确账号、**错误口令**，`waitMs` 1000 | `error.code === '28P01'`；所有日志和 `describeDbError` 输出中都不含该账号和那个错误口令 | FR-011，AC4 |
| W6 | 真实 dev PostgreSQL，正确凭据，`waitMs` 1000 | 立即返回，没有任何日志 | FR-001 |

**`test/integration/startupProcess.test.ts`（复现测试，AC5）**：每个用例用 `spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'])` 启动真实的服务进程，逐行解析标准输出的 JSON。同时每 200 ms 探测一次 `PORT`，记录端口是否曾被监听。每个用例设 60 秒时限，子进程在 `finally` 中强制结束。

| 编号 | 场景 | 断言 | 依据 |
|---|---|---|---|
| P1 | `closedPort()`，`WORKDAY_DB_STARTUP_WAIT_SECONDS=3`，账号和口令设为随机的显眼字符串 | 退出码 1；恰好一条 fatal，`msg === 'database unavailable at startup'`，`error.code === 'ECONNREFUSED'`，`db.host`/`db.port` 等于目标；fatal 之前至少 1 条 warn，每条都带同样的字段；从启动到 fatal ≥ 3000 ms；没有 error 级日志；`PORT` 从未被监听，没有 `Server listening`；全部输出不含账号和口令 | **AC1 复现**、AC3、AC4、FR-005、FR-006 |
| P2 | `workday-db-unreachable.invalid:5432`，等待 2 秒 | 退出码 1；warn 和 fatal 的 `error.code === 'ENOTFOUND'`，`db.host` 是该主机名 | AC4 |
| P3 | `blackholeServer()`，等待 1 秒 | 退出码 1；fatal 的 `error.code === null`，`error.message === 'Connection terminated due to connection timeout'`，带 `db.host`/`db.port`（IR-362 的原始现象） | AC1、FR-010 |
| P4 | `delayedProxy(dev PG)`，`WORKDAY_DB_STARTUP_WAIT_SECONDS=30`；测试读到第 2 条 warn 后才调用 `open()` | 进程不退出；随后 `GET /healthz` 返回 200 `{"status":"ok"}`；开始监听之前只有 warn（≥ 2 条，`error.code === 'ECONNREFUSED'`）；全程没有 error 或 fatal；发 SIGTERM 后退出码 0 | **AC2 复现**、AC3（所配时长内恢复就正常启动）、FR-001、FR-008 |
| P5 | `WORKDAY_DB_STARTUP_WAIT_SECONDS=30s` | 退出码 1；一条 fatal，`msg` 以 `configuration error: ` 开头并含变量名，不含 `30s`；没有 warn（没有去连数据库） | FR-004 |
| P6 | 未设置变量，`closedPort()`；观察 8 秒后结束进程 | 8 秒内进程仍存活，没有 fatal，warn ≥ 3 条（证明缺省值不是 30 秒以内的很短时长，与 U1 合起来证明缺省为 5 分钟） | AC1“不到 5 分钟时不会出现 fatal” |

- **复现测试在旧代码上必须失败**（技能 tdd）：旧代码忽略变量、固定等 30 秒，fatal 只有 `err.message`。P1 会因为缺少 `error.code`/`db` 字段而失败，P4 的 warn 缺少字段，P5 不会退出。修改前一次运行的失败输出和修改后一次的通过结果，都写进实现报告和结果信封的总结。
- 缺省 5 分钟没有按实际时长端到端等满测试，用 U1、P6 和 W1 的组合证明：U1 证明取值，P6 证明运行时不会提前退出，W1 证明截止判定。理由：等满 5 分钟会让每次集成测试多花 5 分钟以上，而截止判定代码和所配时长无关。
- P4 用的转发只是把字节原样转到真实数据库，不解析也不伪造协议，所以不是 Mock（宪章“测试与质量”）。

### 6.3 验收标准对照

| AC | 证据 |
|---|---|
| AC1 | P1、P3、P6、U1、W1 |
| AC2 | P4 |
| AC3 | U2、P1（所配 3 秒内连不上就退出）、P4（所配 30 秒内恢复就启动） |
| AC4 | P1、P2、P3、W2、W4、W5 |
| AC5 | `test/integration/startupProcess.test.ts` 在 `npm run test:integration` 中通过（真实进程、真实连接失败、真实 PostgreSQL） |
| AC6 | §3.3 的 `docs/operations.md` 修改，以及 `grep` 自查没有旧说法 |
| AC7 | 平台部署测试环境后对 `/healthz` 的健康检查；发布后同样检查 |
| AC8 | 冒烟 SMK-001、SMK-002（平台在准备测试环境时执行）；开发者侧另由 `npm run test:e2e:local` 全量回归 |

## 7. 开发者命令

写入 `.ai-delivery/features/002-v1/runtime/deployment.json`，内容与上一交付相同，`package.json` 的 `scripts` 不改：

| 类别 | 命令 | 全量一次大致用时 |
|---|---|---|
| `developerSetupCommands` | `npm ci` | 约 30 秒 |
| `staticAnalysis` | `npm run lint` | 约 15 秒 |
| `build` | `npm run build` | 约 15 秒 |
| `developerTests` | `npm run test:unit`（新增 `config.test.ts`） | 约 10 秒 |
| `integrationTests` | `npm run test:integration`（新增 `startupWait.test.ts` 约 20 秒、`startupProcess.test.ts` 约 40 秒） | 约 2 分钟（原约 1 分钟） |
| `integrationTests` | `npm run test:e2e:local` | 约 3 分钟 |
| `functionalTests` | `npm run test:e2e`（不新增用例） | 约 2 分钟 |

## 8. 依赖与部署声明

### 8.1 外部依赖 `docs/dependencies.json`：不改

- 依赖仍只有 `postgres`（推荐 `container`，探测脚本 `scripts/probe/postgres.sh`），应用机密仍是 `MAINTAINER_ACCOUNTS`。本次不需要新的外部服务。复现测试用的网络目标都在测试进程内，P4 用的是已声明依赖的 dev 实例（DP-002）。
- 对 dev 实例的前提：P4 和 W5 要从 Agent Pod 或开发者命令的执行环境连上 dev PostgreSQL，这与现有集成测试相同。另外要求 dev 实例 `SSLMODE=disable`，依赖声明的容器连接模板就是这样（见 §9 RK-3）。

### 8.2 部署声明 `docs/deployment.json`：不改

- 服务、构建、端口 8080、`healthPath: /healthz`、`exposed` 都不变。新变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS` 在测试环境和正式环境中都**不设置**，即用缺省 5 分钟。部署声明没有服务环境变量字段，也不需要。
- `operations.errorLogRules` 沿用 `workday-error-log`（`level` ∈ {`error`,`fatal`}，`messageField: msg`）。核对实际写法：新的重试日志是 `warn`，不会被识别为问题，符合 AC2“等待期间只有 warn”。启动失败仍是 `level: "fatal"`、`msg: "database unavailable at startup"`，会被识别。日志键从 `err` 改为 `error`，不影响这条规则。不新增规则。
- `testIdentities` 沿用四项，不新增。

## 9. 风险

| 编号 | 风险 | 证据 | 处理 |
|---|---|---|---|
| RK-1 | **平台对未就绪实例的容忍时间可能短于 5 分钟（DP-001 / 意图 A3）**。等待期间服务不监听；如果部署平台的启动或存活检查在 5 分钟内判定失败并重启实例，正式环境里延长等待就不起作用 | `docs/deployment.json` 只有 `healthPath`；`runtime/candidate.md` 只写“部署后逐服务请求 healthPath”，没有容忍时长；正式运行环境由客户的技术人员提供（`docs/operations.md` 第 3 节），仓库和文档都答不了这个问题 | 不改部署（Q4 不纳入）。§3.3 第 5 项在运维文档中写明这一前提。实现报告中记为待验证假设 H1。即使平台更早重启实例，结果也不会比现状差：重启后重新开始一轮完整的等待 |
| RK-2 | 日志中出现账号。PostgreSQL 的鉴权失败消息会带出账号名，现状的 fatal 日志也会原样记录它 | PostgreSQL 消息 `password authentication failed for user "…"`；现状 `src/server.ts` 记录 `err.message` | §4.2 对数据库错误去除账号、对所有错误去除口令；W5 用真实 dev 库验证 |
| RK-3 | P4 的转发在 `SSLMODE=require` 时会因证书主机名不符而失败 | 转发地址是 `127.0.0.1`，而 `ssl: { rejectUnauthorized: true }` 会校验证书主机名 | 依赖声明的容器连接模板为 `disable`，dev 实例沿用。如果 dev 实例实际是 `require`，P4 以明确的消息失败，**不跳过**；实现会话按 replan 退回，不放宽断言 |
| RK-4 | 时间相关的测试在负载高的执行环境中不稳定 | W1、P1 的上限、P6 的 8 秒都和时间有关 | 只断言规格保证的下限，加宽松上限（+1.5 秒余量）；进程级 P1–P3 另加宽松上限：所配时长 + 2 秒间隔 + 5 秒单次时限 + 8 秒余量（远小于 30 秒，用来证明所配时长经 `server.ts` 生效；ai-review 反馈补充）；用例时限 60 秒 |
| RK-5 | 集成测试用时约增加 1 分钟 | §7 | 可以接受；`startupProcess.test.ts` 文件内各用例可并发（`describe(…, { concurrency: true })`），彼此用不同的端口和 schema |
| RK-6 | 日志键从 `err` 改为 `error`，依赖旧键的外部日志查询可能受影响 | 现状 fatal 用 `err.message`，但这个键没有写进运维文档；错误日志规则只看 `level`/`msg` | 运维文档写明新字段名（AS-006） |

规格本身：没有发现与意图矛盾、缺少必须规则或做不到的地方。

## 10. 本计划自定的技术做法（不改变已确认行为）

1. 日志字段用 `error`/`db` 两个对象键，不用 pino 会特殊处理的 `err`（实验 E1）。
2. 没有错误码时 `error.code` 写 JSON `null`（AS-005）：机器和人都能和字符串错误码区分开，不需要约定特殊字符串。
3. 错误消息为空的 `AggregateError` 用子错误消息拼接（实验 E2），保证 `error.message` 有内容。
4. 账号只在数据库返回的错误中去除，口令一律去除（§4.2 给出理由）。
5. 取值 `010` 这类带前导零的正整数按 10 秒接受，`0`、`00` 拒绝。规格写的是“正整数秒”，没有排除前导零。
6. 等待模块单独成文件，并以参数注入日志器，以便函数级集成测试；`server.ts` 只负责退出。
7. 复现测试运行 `src/server.ts`（经 `tsx`），不运行 `dist/`，这样 `test:integration` 不依赖先执行 `build`。

## 11. 实验记录与待验证假设

实验在仓库外的临时目录进行（Node 26.13.1，pino 10.4.0，pg 8.23.1，与 `package-lock.json` 一致），结束后已删除。

| 编号 | 问题 | 结果 | 影响的决定 |
|---|---|---|---|
| E1 | pino 怎样输出 `{ err: { message, code: null } }` | 输出 `"err":{"type":"Object","message":"m","stack":"","code":null}`，缺省的 `err` 序列化器会加上 `type`/`stack` | §10 第 1 条 |
| E2 | pg 在各类不可达目标上的错误 | `127.0.0.1:1` → `Error` `connect ECONNREFUSED …`，code `ECONNREFUSED`（约 1 ms）；`localhost:1` → `AggregateError`，**message 为空**，code `ECONNREFUSED`，`errors` 含 ::1 与 127.0.0.1 两条；`nonexistent-host.invalid` → `getaddrinfo ENOTFOUND …`，code `ENOTFOUND`（约 0.1 秒）；只接受连接不应答 → `Connection terminated due to connection timeout`，**无 code**，约 5.0 秒 | §4.2、§5.3、W3/W4、P3 |
| E3 | `pg.DatabaseError` 是否从 `pg` 默认导出 | 是（`function DatabaseError`） | §4.2 |

待验证假设：

- **H1**（RK-1）：部署平台（测试环境与正式环境）不会在 5 分钟等待期内提前结束实例。测试环境里数据库通常已就绪，部署健康检查不受影响；正式环境的容忍时间在发布时由负责发布的技术人员对照运维文档确认。不成立时的后备：本次没有代码层面的后备，需要另开需求处理 Q4。
- **H2**（RK-3）：dev 实例 `SSLMODE=disable`。不成立时的后备：P4 改为让转发端终止 TLS 是不允许的（会改变被测连接），因此按 replan 退回，由技术负责人决定。

## 12. 拆分建议

不需要拆分：改动集中在 3 个源文件、1 份文档，加 4 个测试文件，一次实现可以完成。

## 13. 需要决定的事项

无。RK-1/H1 是平台事实，调整部署约束已被意图排除（Q4），不需要在本计划中决定。
