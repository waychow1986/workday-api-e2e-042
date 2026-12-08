# 实现报告：启动时等待数据库的时长与日志（IR-362）

交付 DLV-20261208-D45A6158877D V1，按已批准的编码计划 `plan.md` 实现。

## 进度

- 已完成：
  - 测试先行：`test/helpers/netTargets.ts`、`test/integration/startupProcess.test.ts`（P1–P6）、`test/unit/config.test.ts`（U1–U4），并在旧代码上运行一次（结果见“复现测试修改前后”）。
  - AC1/AC3 配置：`src/config.ts` 新增 `WORKDAY_DB_STARTUP_WAIT_SECONDS` → `dbStartupWaitMs`（缺省 300 秒）。
  - AC1/AC2/AC4 启动等待：新模块 `src/db/startupWait.ts`（`waitForDb`、`describeDbError`），`src/server.ts` 改用它；`test/integration/startupWait.test.ts`（W1–W6）。
  - AC5：复现测试在 `npm run test:integration` 中通过。
  - AC6：`docs/operations.md` 第 1 节加变量一行，第 4 节新增“启动时等待数据库”，删去“30 秒内连不上”的旧说法；`grep -n '30 秒\|30秒\|30 s' docs/operations.md` 结果为空。
  - 全量回归通过（见“本次运行的测试”）。
  - ai-review 反馈（AC3/AC1）：P1–P3 补上 fatal 出现时间的上限断言（所配时长 + 2 秒 + 5 秒 + 8 秒余量，即 3/2/1 秒配置下分别不晚于 18/17/16 秒），并补上 P2、P3 的下限断言。见“ai-review 反馈：进程级上限断言”。
  - 准备测试环境退回（functionalTests[0]、SMK-002 失败）：判定为端到端用例的运行方式有误（不是产品错），在运行框架层加同一测试环境的运行互斥锁；本机并发复现修改前失败、修改后通过。见“准备测试环境退回：端到端运行互斥”。
- 正在做：无。
- 剩余：AC7（测试环境部署后 `/healthz` 200）、AC8（冒烟 SMK-001/SMK-002）由平台准备测试环境时执行，本会话未在测试环境验证。
- 关键决定：均按计划 §10；另加端到端运行锁（只改用例运行框架，不改产品代码与用例断言）。
- 下一步：无（交平台重新准备测试环境）。

## 与计划的偏离

- 计划 RK-4 原写“进程级只断言下限”；按 ai-review 反馈，P1–P3 增加宽松上限，已在同一提交里更新 `plan.md` RK-4。属于测试断言加强，不改变范围、接口、数据或证明方式。`runtime/deployment.json` 已存在且内容与计划 §7 一致，未改动。

## 本次运行的测试（本机，Agent Pod）

| 命令 | 结果 | 用时 |
|---|---|---|
| `npm run lint` | 通过 | 2 秒 |
| `npm run build` | 通过 | 2 秒 |
| `npm run test:unit` | 45/45 通过（含新增 U1–U4） | <1 秒 |
| `npm run test:integration` | 70/70 通过（含新增 W1–W6、P1–P6） | 29 秒 |
| `npm run test:e2e:local` | 18/18 通过（全量，无新增用例） | 7 秒 |

未运行：`npm run test:e2e`（针对测试环境的功能测试与冒烟集，由平台执行）。本次没有界面，不截图。

## 复现测试修改前后

修改前（旧代码，`node --import tsx --test test/integration/startupProcess.test.ts`，用时 34.2 秒）：5 失败 1 通过。
- P1/P2/P3：约 31–34 秒后才 fatal（旧代码忽略变量、固定 30 秒），且 `fatal 日志缺少 error 字段`（旧日志只有 `err.message`，没有错误码和目标地址）。
- P4：`warn 日志缺少 error 字段`。
- P5：没有 `configuration error`，进程按 30 秒等待后以 `database unavailable at startup` 退出。
- P6：通过（旧代码同样在 8 秒内不退出，这一条只防止缺省值被改短）。
- `test/unit/config.test.ts`：失败，`config.js` 不导出 `DEFAULT_DB_STARTUP_WAIT_SECONDS`。

修改后：`startupProcess.test.ts` 6/6 通过（8.4 秒）；`config.test.ts` 4/4 通过；`startupWait.test.ts` 6/6 通过（15.4 秒）。

## ai-review 反馈：进程级上限断言

- 根因：P1–P3 只断言 fatal 不早于所配时长，`server.ts` 若不把 `config.dbStartupWaitMs` 交给 `waitForDb`（例如写死 30_000），约 31 秒 fatal 仍满足全部断言；单元测试与 W1 都不经过 `server.ts`。
- 修改：`test/integration/startupProcess.test.ts` 新增 `assertFatalNotLate`，P1–P3 断言 fatal 时间 ≤ 所配时长 + 15 秒（远小于 30 秒）；P2、P3 补下限。产品代码未改。
- 修改前（临时把 `src/server.ts` 改为 `waitMs: 30_000` 模拟该缺陷，运行 `startupProcess.test.ts`，34.3 秒）：3 失败 3 通过；P1“fatal 出现过晚：30852 ms，上限 18000 ms”，P2 31298 ms／17000 ms，P3 33759 ms／16000 ms。
- 修改后（恢复 `server.ts`，与提交一致）：6/6 通过，8.4 秒。
- 未覆盖：缺省 5 分钟在进程级只验证“8 秒内不退出”（P6），完整验证需等 5 分钟，不在测试中做；缺省值由 U1（配置解析）与 P1–P3（配置值经 `server.ts` 生效）共同保证。

## 本次运行的测试（ai-review 反馈后，本机）

| 命令 | 结果 | 用时 |
|---|---|---|
| `npm run lint` | 通过 | 2 秒 |
| `npm run build` | 通过 | 1 秒 |
| `npm run test:unit` | 45/45 通过 | 1 秒 |
| `npm run test:integration` | 70/70 通过 | 30 秒 |
| `npm run test:e2e:local` | 18/18 通过 | 6 秒 |

未运行：`npm run test:e2e`（测试环境功能测试与冒烟集，由平台执行）。

## 实现中自定的事项

- 无超出编码计划的业务规则或数值。等待时长缺省 300 秒、取值规则、日志字段、去除凭据的方式都按计划 §3、§4、§10 实现。
- 说明一项边界（不改变已确认行为）：`describeDbError` 按计划只去除口令（以及数据库返回消息中的账号）；数据库返回“库不存在”（`3D000`）一类错误时，`error.message` 里会带出库名。意图只要求不记账号和口令，因此运维文档只写“日志不记数据库账号和口令”，没有写“不记库名”。

## 冒烟用例更新

无。

## 实现中自定的事项（ai-review 反馈修复）

- 无。只加强测试断言；上限中的 8 秒余量是测试容差，不是产品数值。

## 冒烟用例更新（ai-review 反馈修复）

无。

## 准备测试环境退回：端到端运行互斥

**判定：用例错，不是产品错。** 本次没有改维护页面与维护接口（产品代码改动只在启动等待），两次失败的都是 `e2e/maintain.spec.ts`。

- 根因：平台准备测试环境时，`functionalTests`（`npm run test:e2e`，全量）与冒烟集（SMK-001、SMK-002）**同时**对同一测试环境执行（`runtime/candidate.md`：“每条端到端命令与整组冒烟同时执行”），各在一份检出副本中运行。`maintain.spec.ts` 与 `query.spec.ts` 都对同一年份 Y 造数，而维护草稿按年份共享（产品设计）。两组同时跑 `maintain.spec.ts` 时互相覆盖：
  - 首次检查：一组的 FR-073 在取 `before` 时 Y 刚被另一组 `beforeAll` 清空（`[]`），取 `after` 时另一组已在草稿里加了 W（国庆节）、S（调休），于是 `after.entries` 多出两条 `draftState: added`——这两条正是另一组第一个用例保存前的草稿。
  - 重跑：一组保存时草稿已被另一组放弃或改写，“已保存并生效”提示不出现。
  - 用例逐个看是自造自清、可重复的，但没有考虑同一环境上的并发运行；年份只有 Y 一个可用（U = Y + 1 不可新建），无法按组隔离数据，只能排队。
- 修改（只动运行框架，`e2e/*.spec.ts` 的步骤与断言一行未改，产品代码未改）：
  - `e2e/support/runLock.ts`（新）：按目标地址（`AIDH_SERVICE_WORKDAY_URL` 的散列）区分的跨进程锁，放在固定目录（缺省 `/tmp`，可用 `E2E_LOCK_DIR` 改；不用各组不同的 `TMPDIR`），用 `mkdir` 原子创建；持有者进程已退出或持锁超过 15 分钟视为残留并清除；最长等 20 分钟，超时失败并写明原因。
  - `e2e/global-setup.ts`（新）、`playwright.config.ts`：整次 playwright 运行持锁，运行结束释放。效果：同一测试环境上的 functionalTests 与冒烟集先后执行，各自结果不变；多等的时间约为另一组的运行时长（本机全量约 5 秒，测试环境约 10 秒）。
  - `scripts/run-local-e2e.sh`：新增 `E2E_CONCURRENT_RUNS=N`，在本机同一实例上同时启动 N 组 playwright（各自 `TMPDIR` 与结果目录），用来复现平台的并发执行；不设时行为不变。
- 修改前（本机，`E2E_CONCURRENT_RUNS=2 bash scripts/run-local-e2e.sh`，旧的运行框架）：
  - `e2e/maintain.spec.ts` 两组并发：1 组失败（“维护人在页面上录入……”超时 10.5 秒），1 组通过。
  - 全量两组并发，连跑 2 轮：每轮都有 1 组失败（同一用例，`toBeHidden` 超时），另一组 17/17 通过。
- 修改后（同样命令）：全量两组并发 2 轮、`maintain.spec.ts` 两组并发 1 轮，共 6 组全部通过（17/17、17/17、17/17、17/17、2/2、2/2），用时合计 28 秒；结束后锁目录不残留。

## 本次运行的测试（准备测试环境退回后，本机）

| 命令 | 结果 | 用时 |
|---|---|---|
| `npm run lint` | 通过 | 2 秒 |
| `npm run build` | 通过 | 2 秒 |
| `npm run test:unit` | 45/45 通过 | <1 秒 |
| `npm run test:integration` | 70/70 通过 | 30 秒 |
| `npm run test:e2e:local` | 18/18 通过 | 6 秒 |
| `E2E_CONCURRENT_RUNS=2 bash scripts/run-local-e2e.sh`（2 轮）与 `… e2e/maintain.spec.ts`（1 轮） | 6 组全部通过 | 28 秒 |

未运行：`npm run test:e2e` 与冒烟集对着测试环境的执行（由平台执行）；本会话未在测试环境验证。

## 实现中自定的事项（准备测试环境退回修复）

- 端到端运行锁的数值是测试框架参数，不是产品数值：锁残留判定 15 分钟、最长等待 20 分钟、轮询 0.5 秒、读不到持有者 10 秒视为残留。
- 改了哪个用例与理由：没有改任何用例文件的步骤或断言；改的是全部端到端用例共用的运行框架（`playwright.config.ts` 的 `globalSetup`），理由见上节“根因”。

## 冒烟用例更新（准备测试环境退回修复）

无。SMK-001、SMK-002 的命令不变；它们与 functionalTests 同时执行时由运行锁排队。
