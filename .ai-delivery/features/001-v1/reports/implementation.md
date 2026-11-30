# 工作日查询服务 实现报告

> 依据：已批准编码计划 `plan.md`、意图第 5 版、规格 `spec.md`、已批准原型（第 3 轮）。

## 进度

- **已完成**
  - 步 1：工程骨架（`package.json`、`tsconfig*.json`、`scripts/run-node-tests.mjs`、`Dockerfile`、`.gitignore`、`.dockerignore`）、配置读取、连接池、幂等建表脚本、启动自检、健康检查。
  - 步 2：`date`、`calendar`、`queryParams` 纯函数与单元测试。
  - 步 3：查询接口 4 个端点 + 集成测试（AC1、AC2、AC6–AC11、AC13、AC14）。
  - 步 4：账号配置解析、scrypt、登录/当前会话/退出、维护人守卫 + 测试（AC12、FR-050–FR-052、日志不含口令与令牌）。
  - 步 5：录入校验、差异、年份列表、年度视图、草稿增改删、放弃、保存并生效 + 测试（AC3、AC4、AC5、S1、FR-060–FR-079、BR-2、FR-003 并发一致性）。
  - 步 6：修改历史读取与筛选、保护触发器与自检 + 测试（FR-090–FR-093、BR-4）。计划 §12 的待验证假设 H2 已在 dev 库（PostgreSQL 16.16）实测成立：`BEFORE TRUNCATE` 语句级触发器拦住 `TRUNCATE` 与 `TRUNCATE ... CASCADE`；`ENABLE ALWAYS` 的触发器在 `session_replication_role = replica` 下仍触发（dev 账号是超级用户，这条路径真实执行过）；`DISABLE TRIGGER`/`DROP TRIGGER` 后重新迁移即恢复。
  - 步 7：5 个页面（登录、年份列表、年度编辑、修改历史、查询接口说明）与 `src/routes/pages.ts`、`npm run hash-password` 工具；已在 localhost 按桌面 1366×900 与手机 390 宽截图对照原型，修了一轮（年份/状态标签折行、历史表日期列折行、手机宽下录入框单选项折行）。
  - 步 8：`playwright.config.ts`、`e2e/{query,maintain,access,fresh}.spec.ts`、`e2e/support/*`、`scripts/run-local-e2e.sh`（含 `scripts/local-schema.mjs`）。本机新库实例 18/18 通过；对已有数据的实例连续跑两次 `npm run test:e2e` 均 17 通过、1 跳过（`fresh` 只在新库运行），证明可重复执行。
  - 步 9：`docs/operations.md`（环境变量、维护人账号配置与散列生成、正式运行环境上线清单、缺值时的表现、上线后的维护）；观感检查点截图 `reports/screenshots/LF-001.png`–`LF-010.png`（桌面 1366×900，在新 schema 上经维护接口造数后拍摄）。
- **正在做**：无。
- **剩余**：无。部署后由平台对测试环境执行 `npm run test:e2e`（本会话无法执行，见下文“验证结果”）。
- **关键决定**
  - TypeScript 固定 5.9（npm 上最新为 7.x，为稳定起见不用）；`@fastify/static` 用 11.x（兼容 Fastify 5）；`pino` 作为直接依赖（`server.ts` 启动前日志用到），版本与 Fastify 内置一致。
  - Dockerfile 中 `npm ci` 加 `--ignore-scripts`（构建只需 `tsc`，不需要 esbuild 的安装脚本）；与计划“`npm ci && npm run build`”仅此差别，属于非实质偏离。
  - 维护接口的请求体由代码逐字段校验（不用 Fastify 的 JSON Schema：其默认会静默去掉多余字段，而计划要求多余字段返回 400）。
  - 新增了计划 §2 未逐个列出的辅助文件（非实质偏离，已在 `plan.md` §2 末尾补注）：`src/paths.ts`（定位应用根目录）、`src/routes/adminCommon.ts`（维护接口公共校验）、`test/helpers/testApp.ts`（集成测试隔离 schema 与测试账号）、`e2e/support/env.ts`、`e2e/support/dates.ts`、`scripts/local-schema.mjs`（本地端到端脚本建删 schema）。
- **返工（准备测试环境退回：functionalTests[0] 退出码 127 `playwright: not found`）**
  - 判断：用例运行入口有误，不是产品错误。平台在全新检出的仓库上执行 `functionalTests`，不先执行 `developerSetupCommands`，没有 `node_modules`，`playwright` 不在 PATH 上。
  - 复现（修改前）：在没有 `node_modules` 的工作区执行 `npm run test:e2e` → `sh: 1: playwright: not found`（退出码 127），与退回日志一致。
  - 修改：新增 `scripts/run-e2e.sh`，`package.json` 的 `test:e2e` 改为 `bash scripts/run-e2e.sh`；脚本检查 `AIDH_SERVICE_WORKDAY_URL`，缺少 `node_modules/.bin/playwright` 时先 `npm ci --no-audit --no-fund`（按锁文件，Playwright 1.65.1 与镜像内 `/ms-playwright` 的浏览器版本一致），再运行 Playwright。`runtime/deployment.json` 中的命令不变；用例文件未改。
  - 修改后：同样在没有 `node_modules` 的工作区执行 `npm run test:e2e -- --list` → 自动安装依赖并列出 4 个文件 18 条用例（约 2 秒）；随后删除 `node_modules`、`dist` 重跑全部开发者命令均通过（见“验证结果”）。
- **返工（AI 评审退回：维护接口登录检查可被编码地址 / 带主机名的完整地址绕过）**
  - 根因：`src/routes/adminApi.ts` 的全局 `preHandler` 用请求的原始地址 `req.url` 判断是否以 `/admin/api/` 开头；而路由匹配前会解码百分号编码、并去掉 absolute-form 请求行中的协议与主机名，所以 `/admin/%61pi/...` 与 `http://主机/admin/api/...` 能命中维护路由却被判为“不是维护地址”而放行。`src/routes/queryApi.ts` 加 `Cache-Control: no-store` 的判断同样用原始地址（同一根因）。
  - 复现（修改前）：新增集成测试 `adminSchedule.test.ts`“编码过的地址、带主机名的完整地址也要登录”（无 Cookie 调用 9 个编码地址 + 经真实 HTTP 连接发送 4 个带主机名的完整地址，断言 401 `NOT_LOGGED_IN`，且 `schedule_year`、`draft_entry`、`published_entry`、`change_batch` 不变）与 `queryApi.test.ts`“编码过的地址命中查询接口时同样不缓存”。旧代码上集成测试 58 条中 3 条失败：上述 2 条（`GET /admin/%61pi/history` 返回 200；`/%61pi/days/...` 无 `no-store`），以及因前者中途失败残留草稿而连带失败的 FR-003 并发测试；另单独验证带主机名的 `GET http://127.0.0.1:端口/admin/api/history` 在旧代码上返回 `200 OK`。
  - 修改：两处都改为按命中的路由模式 `req.routeOptions.url` 判断（维护守卫：路由模式以 `/admin/api/` 开头且不是 `/admin/api/session` 即要求维护人会话；未命中路由时不涉及维护数据，交给 404）。查询接口：命中路由时看路由模式，未命中路由时仍按原始地址给 `/api/` 下的 404 加 `no-store`，保持原行为。
  - 修改后：集成测试 58/58 通过，单元测试 41/41 通过；带主机名的完整地址返回 `401`。
- **下一步**：无（等待重新部署到测试环境）。

## 验证结果

本会话在 Agent Pod 中以 `bash -euo pipefail`、stdin 为 `/dev/null` 依次执行了全部开发者命令（dev 库 PostgreSQL 16.16）：

| 命令 | 结果 | 用时 |
|---|---|---|
| `npm ci` | 成功 | 约 1 秒（已有缓存） |
| `npm run lint` | 成功（含 `public/js` 的 checkJs） | 约 2 秒 |
| `npm run build` | 成功 | 约 1 秒 |
| `npm run test:unit` | 41 通过 / 0 失败 | 约 1 秒 |
| `npm run test:integration` | 56 通过 / 0 失败 | 约 4 秒 |
| `npm run test:e2e:local` | 18 通过 / 0 失败（本机新库实例，含 `fresh.spec`） | 约 7 秒 |

返工后（删除 `node_modules`、`dist` 后从 `npm ci` 起重跑）：`npm ci` 成功约 1 秒；lint、build 成功各约 1–2 秒；`test:unit` 41/41 通过约 1 秒；`test:integration` 56/56 通过约 5 秒；`test:e2e:local` 18/18 通过约 6 秒。

另做的检查：
- 对一个已有数据的本机实例连续两次执行 `npm run test:e2e`（与测试环境相同的模式）：两次均 17 通过、1 跳过（`fresh.spec` 只在新库运行）；缺少测试身份变量时用例失败并只写出变量名。
- 按 Dockerfile 运行阶段的做法（`npm ci --omit=dev --ignore-scripts`，只拷 `dist/`、`public/`、`src/db/schema.sql`）在临时目录启动服务：健康检查 200、页面与查询接口正常、`node dist/src/tools/hash-password.js` 可用，生产依赖中没有开发依赖。

没有运行的：
- `npm run test:e2e` 对测试环境（`functionalTests`）：测试环境由平台部署后执行，本会话没有测试环境地址。
- Docker 镜像构建：Pod 内没有 Docker 守护进程，镜像由平台 ACR Tasks 构建；上面的运行阶段模拟只能部分代替。
- 依赖声明 H1（`postgres:16-bookworm` 在 `runAs 999:999` 下初始化）不属于本步骤，由第 6 步平台探测验证。

## 实现中自定的事项

### 业务规则与数值

- 维护人会话 12 小时绝对过期（计划 §4.2 已定，FR-099）。
- 节日名称中含换行或控制字符时拒绝（`NAME_INVALID`，计划 §5.3 已定）。
- `npm run hash-password` 要求口令 8–256 个字符（只影响技术人员生成散列，不影响维护人登录校验）。
- 计划只写了错误码、没写文字的几条错误说明，按下列文字实现：`YEAR_NOT_CREATABLE`“{年} 年不在可新建的范围内（今年的前一年至后两年），不能录入。”；`NOTHING_TO_SAVE`“没有未保存的修改，不需要保存。”；`EMPTY_YEAR_CONFIRM_REQUIRED`“{年} 年一条都没有录。确认这一年没有任何放假和调休后，请再确认一次。”；`ENTRY_NOT_FOUND`“{日期} 没有安排，可能已被其他维护人删除，请刷新后再试。”；`INVALID_YEAR`“年份不对，应为 4 位数字。”；`INVALID_REQUEST`“请求格式不对。”；`ENTRY_INVALID` 的 `message` 为各条问题说明以空格连接。
- 修改历史中 `changeCount = 0` 的首次保存批次，页面在表格位置显示“这次保存时 {年} 年一条安排都没有，保存后该年所有周一至周五按工作日、周六日按周末算。”
- 维护页面的“放弃修改”确认框写明后果：已录入年份“草稿里的 N 处修改会被丢弃，{年} 年恢复到上次保存的样子。”，从未保存过的年份“已录入草稿的 N 天会被丢弃，{年} 年回到‘未录入’。”，并注明“查询结果不受影响；放弃的草稿不记入修改历史。”；放弃时版本号过期，提示“这份草稿刚被其他维护人改过，请看一下最新内容后再决定是否放弃。”
- 编辑页打开一个未录入、且不在可新建范围内的年份时，只显示说明（“…也不在可新建的范围内（今年的前一年至后两年）…”）和返回按钮，不给录入入口。

### 按这类产品的惯例做的辅助显示与操作（FR-099）

- 成功提示（右上方浮层，3 秒后消失）：“已加入草稿：N 天。点‘保存并生效’后查询才会变。”“已修改草稿：{日期}。…”“已从草稿删除 {日期}。”“✅ 已保存并生效，已记入修改历史（N 处）。查询 {年} 年的日期现在按这份安排返回。”“已放弃未保存的修改。”
- 加载中：页面主体与修改历史列表显示“加载中…”；登录按钮提交时显示“登录中…”并禁用；“试一试”显示“查询中…”。
- 导航与登录：顶栏“节假日安排维护”“查询接口说明”，右侧“维护人：{姓名} · 退出”或“维护人登录”；未登录打开维护页面时“去登录”带上原地址，登录后回到原页面（只接受站内相对地址）；已登录再打开登录页直接进入年份列表；退出后回到登录页并提示“已退出登录。”；会话所属账号不再是维护人时，锁形提示改为“你的账号不是指定的维护人…”。
- 弹窗：按 Esc 关闭，打开时焦点移入第一个输入框；录入框日期选择限制在本年度内；修改一条时“至”不可填，并提示“修改只改这一天，可以改成本年度内的另一天。”
- 日历：今天加深色描边；草稿中未保存的日子加橙色描边；每个日期是可聚焦的按钮（可访问名称见计划 §6.2）。明细表“已修改，未保存”标签悬停显示原值；表头草稿列标为“草稿”。
- 查询接口说明页：除原型的四个接口与返回示例外，加了“返回内容”一节（每个字段的含义、区间与推算的字段、错误码表）；“试一试”默认填北京时间今天；示例下方说明完整地址写法与响应头。
- 地址写错的页面显示“页面不存在”及回到节假日安排的按钮；接口路径写错仍返回 JSON `NOT_FOUND`。
- 页面响应加安全头（`Content-Security-Policy`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`）。
- 手机宽度（390）下：顶栏折行、日历两列、表格可横向滚动。

### 不得不偏离原型之处

- 查询接口说明页的“返回示例”是固定的格式示例（2026 年国庆、2027 未录入），不再像原型那样按页面里写死的数据实时算出；实时结果用“试一试”调用真实接口。“区间查询 · 国庆前后”示例缩短为 3 天，便于阅读。
- 原型“放弃修改”用浏览器原生确认框，改为页面弹窗“放弃所有未保存的修改？”（计划 §5.7 已定）。
- 去掉了原型专用的提示条、“原型演示”账号说明与“待定”标记（计划 §4.3 已定）。
- 原型里写死的“今年 2026”改为按北京时间计算。

## 冒烟用例更新

无（本次为新建服务，没有老功能，`.ai-delivery/smoke/` 中没有用例）。

## 实现中自定的事项（返工：functionalTests 运行入口）

无（只改端到端用例的运行入口，不涉及业务规则、数值或界面）。

## 实现中自定的事项（返工：维护接口登录检查按路由判断）

无（只修复登录检查与不缓存响应头的判断方式，不涉及业务规则、数值或界面）。
