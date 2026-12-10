# 实现报告：修复启动时数据库不可用（IR-362）

依据：编码计划 `plan.md`（已批准）、规格 `spec.md`、已确认意图（版本 1）。

## 进度

- 已完成：计划 §2 第 1～8 步全部完成（首次实现，提交 1449de9）；测试环境构建退回的集成测试失败（S6、S9）已修复，见下文“测试环境构建退回的修复（第 2 次会话）”。
  - 第 1 步：夹具 `test/helpers/startupHarness.ts`、`test/integration/startup.test.ts` S1～S4，在旧代码上全部通过（R1，复现 IR-362）。
  - 第 2 步：S5～S9、`test/unit/startupConfig.test.ts`、`test/unit/waitForDb.test.ts`，在旧代码上全部失败（R2）。
  - 第 3、4 步：`src/config.ts`、`src/db/waitForDb.ts`（新）、`src/server.ts`。
  - 第 5 步：全量 lint、build、单元、集成通过（R3）。
  - 第 6 步：`docs/operations.md` 第 1、4 节。
  - 第 7 步：`e2e/health.spec.ts`，本机新库实例跑通（R4）。
  - 第 8 步：本报告。
- 正在做：无。
- 剩余：AC4（正式环境恢复确认）由运维在验收时提供确认记录，代码与测试环境不能代替（计划 RK-3）。部署后的 `npm run test:e2e`（含 `health.spec`）由平台在测试环境执行。
- 关键决定：按已批准的计划与已通过确认的规格整体实现 AC1～AC7（Q1、Q2 按规格“纳入本次”；计划 RK-1 记录的意图与规格不一致已由技术负责人在批准计划时处理）。与计划的偏离见下文，均为非实质偏离。第 2 次会话只改测试（夹具与 S9），产品代码未改。
- 下一步：无（交测试环境部署）。

## 运行记录

### R1 第一组（S1～S4）在未改动的产品代码上（提交 2ee4909 的 `src/`）

`node --import tsx --test test/integration/startup.test.ts`：4 个场景通过，用时约 34 秒（并发）。

- S2（复现测试）：服务写出恰一条 fatal `database unavailable at startup`，`err.message` 为 `Connection terminated due to connection timeout`（与 IR-362 证据一致），第一次连接到 fatal 在 [30 000, 37 000] 毫秒内，相邻连接间隔在 [6 500, 7 800] 毫秒内，退出码 1，端口从未监听，日志不含账号、口令、库名标记串。即“复现成功”（计划 §6.1）。
- S1、S3、S4 固定现有行为（S4 同时确认待验证假设 H1：经本机转发可连上 dev 实例并完成建表）。

### R2 第二组（S5～S9）与新单元测试在未改动的产品代码上（提交 5710fd1 的 `src/`）

- `node --import tsx --test test/unit/startupConfig.test.ts test/unit/waitForDb.test.ts`：4 失败 0 通过——`dbStartupWaitSeconds` 为 undefined（实际 undefined，期望 30/45）；不合格取值未抛错（“Missing expected exception: 取值 "0"”）；`waitForDb.test.ts` 报 `ERR_MODULE_NOT_FOUND`（`src/db/waitForDb.js` 不存在）。
- `node --import tsx --test --test-name-pattern='S[5-9]' test/integration/startup.test.ts`：7 失败 0 通过，用时约 34 秒——S5 25 秒内未退出（变量被忽略，仍等 30 秒）；S6 在 33 秒前已退出；S7 20 秒内未退出（不合格取值被忽略）；S8a、S8b、S8c、S9 在 30 秒时限内未退出（时长 3 被忽略），且日志无 `db`、`err.code` 字段。

### R3 实现后全量运行

- `npm run lint`、`npm run build`：通过。
- `npm run test:unit`：47 通过 0 失败，约 0.7 秒（含 `startupConfig`、`waitForDb` 的 6 个用例）。
- `npm run test:integration`：69 通过 0 失败，约 75 秒（S1～S9 全部通过；R2 中失败的 S5～S9 此时通过；已有集成测试全部通过）。
- 修订后的 S8c（见偏离）在旧代码上另行确认失败（30 秒内未退出），实现后通过。

### R4 端到端（本机新库实例）

- `npm run test:e2e:local`：19 通过 0 失败，约 7 秒（`npm run test:e2e:local` 是部署声明 `integrationTests` 中的命令，包含新增的 `e2e/health.spec.ts`）。
- `npm run test:e2e:local -- e2e/health.spec.ts`：1 通过。
- 部署后对测试环境的 `npm run test:e2e` 未在本会话运行（由平台在准备测试环境时执行）。

## 与计划的偏离

- S4 最后一条断言：计划写“error 日志 `err` 只有 `message`”。首次运行发现现有行为是 Fastify 的 `err` 序列化器写出 `type`、`message`、`stack`（`src/routes/health.ts` 未改）。计划的意图是“这条日志不变”（FR-022），所以断言改为 `err` 的键恰为现状的 `type`、`message`、`stack`，且不带 `db`。不放宽：任何新增字段（如 `code`）仍会使断言失败。
- S3 的下限：计划为 29 500 毫秒；按计划评审意见收紧为 29 900 毫秒（首次失败只比开始等待晚几毫秒），比计划更严。
- S8c 时长：计划为 3 秒。单次连接超时 5 秒，时长 3 秒时第一次失败已晚于时限，直接写 fatal、没有重试 warn，无法检查“warn 带 db、无 err”。改为 8 秒（第一次失败在 5 秒、写 warn，第二次在 12 秒失败、写 fatal）。已在同一提交中更新 `plan.md` §6.2 S8c 一行。
- S8c 对 fatal `err` 的断言：计划写“`err` 中没有 `code` 键”。现有 pino 的 `err` 序列化器对带 `message` 的对象会加上 `type`、`stack`（这正是 IR-362 证据中“stack 为空”的来源，修复前即如此），所以断言为 `err.message` 等于超时消息且 `err` 无 `code` 键，不断言其他键。

## 测试环境构建退回的修复（第 2 次会话）

退回内容：测试版本构建时 `npm run test:integration` 失败 2 项——S6 在 `withSchema` 建 schema 时报 `Connection terminated due to connection timeout`（约 10 秒）；S9 报“应至少有一条重试 warn”（约 5.7 秒）。其余 67 项（含 S1～S5、S7、S8a～S8c）通过。

判断：用例错，不是产品错。

- 根因：两个用例都假设真实 dev 实例总能在数秒内接受新连接。S9 把启动等待时长设为 3 秒，若一次连库（含口令校验）超过 3 秒，第一次失败已晚于时限，服务按设计直接写 fatal、不写重试 warn；`withSchema` 用产品的连接池（单次连接超时 5 秒）建 schema，连库超过 5 秒即失败。构建时 dev 实例在第二组场景开始时回应新连接变慢（同一次构建中稍早的 S1、S4 连库正常），两个假设同时不成立。产品行为（超时后不再重试、无错误码时不带 `err.code`）符合规格。
- 复现（修改前）：在真实 dev 实例前放一个本机延迟代理（启动后 15 秒内接入的连接，上游首批字节延迟 6 秒），`AIDH_DEP_POSTGRES_HOST` 指向代理，运行 S6、S9：两项失败，症状与构建日志一致（S6 约 10.0 秒失败于 `withSchema`，同一错误消息；S9 约 5.4 秒失败于“应至少有一条重试 warn”）。不加延迟时两项通过。代理是一次性的排查脚本，未放进仓库。CPU 限制到 1 核不能复现。
- 修改：
  - `test/helpers/startupHarness.ts`：`withSchema` 建 schema 时，对连接阶段的失败每秒重试，总时限 60 秒；带 SQLSTATE 的 SQL 错误仍直接失败。S1、S4、S6 共用。
  - `test/integration/startup.test.ts` S9：启动等待时长 3 → 20 秒；断言改为 fatal 的 `err.code`=28P01、至少一条 warn 的 `err.code`=28P01、其余 warn 只能是 28P01 或因连接超时不带 `err`（AC7：没有错误码时不带）；口令与账号不进日志的断言不变。
  - `plan.md` §5.3 `withSchema` 一行、§6.2 S9 一行同步更新（非实质偏离：证明方式仍为真实服务进程连真实 dev 实例，只调整时长与容忍连接慢的方式）。
- 修改后：同一延迟代理条件下 S6、S9 通过（约 53 秒、20.5 秒）；无延迟时通过（约 35 秒、21 秒）。
- 全量运行（本次会话）：`npm run lint`、`npm run build` 通过；`npm run test:unit` 47/47 通过（约 0.8 秒）；`npm run test:integration` 69/69 通过（约 75 秒）；`npm run test:e2e:local` 19/19 通过（约 7 秒）。未运行：部署后的 `npm run test:e2e` 与冒烟集（平台执行）。
- 残余风险：dev 实例若持续超过 5 秒（产品的单次连接超时）不回应新连接，S1、S4、S6 的服务进程按设计连不上，用例仍会失败；这属于依赖不可用，不再放宽。

## 实现中自定的事项

无新增的业务规则、数值或界面辅助。本次涉及的取值（缺省 30 秒、正整数且 ≥ 1、不设上限、前导 0 允许、重试 2 秒与连接超时 5 秒不变、日志字段 `db.host`/`db.port`/`err.code`、fatal `err.message` 中与配置相同的账号口令替换为 `[redacted]`）均来自规格与编码计划 §3、§4、§10，照计划实现。补充说明：

- `00` 这类全零数字串按计划规则（数值 ≥ 1）视为不合格，单元测试中包含这一取值。
- S7 的六个不合格取值在同一用例中依次启动子进程（不并发），以减少计时场景的负载波动（计划评审意见）。

冒烟用例更新：无（`.ai-delivery/smoke/` 中 SMK-001、SMK-002 不受影响，查询与维护接口未改）。

### 实现中自定的事项（第 2 次会话）

无。本次只调整测试的时长与重试（S9 时长 20 秒、`withSchema` 连接阶段重试总时限 60 秒），不涉及产品规则或数值。冒烟用例更新：无。
