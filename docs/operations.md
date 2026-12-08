# 工作日查询服务 运维说明

本文写明服务读取的环境变量、正式运行环境上线清单、维护人账号的增减与改口令，以及缺值时服务的表现（编码计划 §9.3、§9.4）。仓库中不保存任何连接信息、口令或机密取值。

## 1. 服务读取的环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `AIDH_DEP_POSTGRES_HOST` | 是 | 数据库地址，`主机名:端口` |
| `AIDH_DEP_POSTGRES_DATABASE` | 是 | 库名（库由提供方建好，服务启动时在其中建表） |
| `AIDH_DEP_POSTGRES_USERNAME` | 是 | 数据库账号，需要在该库中建表、读写的权限；PostgreSQL 14 及以上 |
| `AIDH_DEP_POSTGRES_PASSWORD` | 是 | 上述账号的口令（机密） |
| `AIDH_DEP_POSTGRES_SSLMODE` | 否 | `disable`（缺省，集群内明文）或 `require`（走 TLS 并校验服务端证书） |
| `AIDH_DEP_POSTGRES_AUTH_MODE` | 否 | 只支持 `credential`（账号口令）；其他取值服务拒绝启动 |
| `AIDH_SECRET_MAINTAINER_ACCOUNTS` | 是 | 维护人账号配置（见第 2 节） |
| `PORT` | 否 | 监听端口，缺省 `8080` |
| `LOG_LEVEL` | 否 | 日志级别，缺省 `info` |
| `WORKDAY_DB_STARTUP_WAIT_SECONDS` | 否 | 启动时等待数据库可连接的最长秒数，正整数，缺省 `300`（5 分钟）；取值不合法时服务拒绝启动（见第 4 节） |
| `WORKDAY_DB_SCHEMA` | 否 | 表所在 schema，缺省 `public`。只供集成测试与本地端到端脚本隔离用，正式环境不要设置 |

健康检查：`GET /healthz`，能访问数据库时 200 `{"status":"ok"}`，否则 503 `{"status":"db-unavailable"}`。

日志为 JSON 行，级别字段 `level` 为文字（`info`/`warn`/`error`/`fatal`）。只有未处理异常、数据库不可用、启动配置错误会写 `error` 或 `fatal`；日志不记录请求体、Cookie、口令与会话令牌。

## 2. 维护人账号配置 `AIDH_SECRET_MAINTAINER_ACCOUNTS`

JSON 数组，每项：

```json
{ "account": "wanglei", "name": "王磊", "passwordHash": "scrypt$16384$8$1$<salt>$<hash>", "maintainer": true }
```

- `account`：1–64 个字母、数字或 `._@-`，不重复。
- `name`：可选，1–32 个字，页面与修改历史中显示的姓名；不填时显示账号。
- `passwordHash`：口令散列，只放散列，**不放口令原文**。
- `maintainer`：`true` 才能登录维护页面；`false` 的账号口令对也会被告知“不是指定的维护人”（只用于测试环境验证这一行为）。

### 生成口令散列

口令至少 8 个字符。每位维护人自己设定口令，由技术人员在本机生成散列，口令原文不经任何文件、聊天或工单传递：

```bash
# 有开发环境时
npm run hash-password

# 没有开发环境时，用服务镜像
docker run --rm -it <服务镜像> node dist/src/tools/hash-password.js
```

终端里输入口令时不显示，输出的一行 `scrypt$…` 就是散列。

## 3. 正式运行环境上线清单

平台只为 dev、test 环境注入依赖与应用机密；正式运行环境在发布时由负责发布的技术人员按下面的清单提供。

1. **数据库**：准备 PostgreSQL 14 及以上的一个独立库和可在其中建表的账号，以 `AIDH_DEP_POSTGRES_*` 注入服务（字段与 dev/test 相同；托管数据库走 TLS 时 `SSLMODE=require`）。数据库口令只放在正式环境的机密存储中。
2. **生成散列**：为每位维护人（两三人）按第 2 节生成散列。
3. **组成配置值**：JSON 数组，格式同第 2 节。正式值**只含真实维护人**，不得包含测试环境的两个测试账号（`E2E_MAINTAINER_*`、`E2E_NON_MAINTAINER_*`），也不需要 `maintainer: false` 的账号。
4. **提供方式**：放进正式环境的机密存储（与数据库口令同一处，例如部署平台的 Secret），以环境变量 `AIDH_SECRET_MAINTAINER_ACCOUNTS` 注入服务容器；不写进仓库、镜像、部署脚本或日志。
5. **确认入口只在内网**：查询接口不要求凭据，“只在内网提供”由部署网络保证（应用不做来源地址限制）。
6. **启动并检查**：服务启动时自动建表（幂等），并检查修改历史的保护触发器；`/healthz` 返回 200 即可。
7. **录入数据**：交付时不预置任何年份。上线后由维护人登录维护页面录入需要的年份（例如今年和明年）；在此之前查询接口对所有日期都回答“该年安排未录入”。

## 4. 缺值或配错时服务的表现

`AIDH_SECRET_MAINTAINER_ACCOUNTS` 缺失、不是合法 JSON、数组为空或任一项不合格，或数据库变量缺失时，服务写一条 `fatal` 日志（只写变量名与第几项哪个字段，不写值）并以退出码 1 退出，健康检查不通过，发布不会成功。这是有意的：不提供维护人账号就上线，会得到一个谁都改不了安排、对所有查询都回答“该年安排未录入”的服务。服务不提供任何默认账号或空口令。

修改历史的保护触发器缺失或被关闭时，服务在启动建表时自动恢复；恢复后仍不完整则写 `fatal` 并退出。

### 启动时等待数据库

运行环境重启后，数据库往往比服务晚就绪。服务启动时会先等数据库可以连接，再建表、自检并开始监听：

1. **等待时长**：缺省 5 分钟（300 秒），从开始连接数据库时起算。
2. **配置**：用环境变量 `WORKDAY_DB_STARTUP_WAIT_SECONDS` 设置，取正整数秒，例如 `600` 表示 10 分钟。配成 `0`、负数、小数、带单位（如 `30s`）或非数字时，服务写 `fatal` `configuration error: WORKDAY_DB_STARTUP_WAIT_SECONDS 应为正整数秒。`（只写变量名，不写取值）后以退出码 1 退出。
3. **重试与退出**：每次尝试最多 5 秒，失败后隔 2 秒再试。等待期间每次失败只写一条 `warn` 日志 `database not reachable yet, retrying`，不写 `error` 或 `fatal`；等待时长用完后的那次尝试仍失败，才写一条 `fatal` 日志 `database unavailable at startup` 并以退出码 1 退出。`fatal` 最早在等待时长到点时出现，最迟在到点后约 7 秒（2 秒间隔加 5 秒单次时限）。
4. **日志内容**：上述 `warn` 和 `fatal` 日志都带以下字段，便于区分原因：

   | 字段 | 含义 |
   |---|---|
   | `error.message` | 本次失败的错误消息 |
   | `error.code` | 错误码；为 `null` 表示错误本身没有错误码（例如 `Connection terminated due to connection timeout`：连上了端口但对方在 5 秒内没有应答） |
   | `db.host`、`db.port` | 要连的数据库主机名和端口 |

   常见错误码：`ENOTFOUND` 表示地址解析失败；`ECONNREFUSED` 表示端口拒绝连接（数据库进程还没监听）；`ETIMEDOUT`、`EHOSTUNREACH` 表示网络不通；`57P03` 表示数据库正在启动；`28P01` 表示口令错误。日志不记数据库账号和口令。

5. **等待期间的健康检查**：等待期间服务还没开始监听，`/healthz` 不可访问；连上后建表、自检、开始监听，`/healthz` 返回 200。部署平台对未就绪实例的容忍时间如果短于等待时长，实例会在等待结束前被平台重启（重启后重新开始一轮完整的等待）；发布时请对照平台的启动或存活检查设置确认。

## 5. 上线后的维护

- **增减维护人、改口令、取消某人的维护权限**：更新 `AIDH_SECRET_MAINTAINER_ACCOUNTS` 的值后重启服务，不需要改程序或重新构建镜像。重启后，被移除或改为 `maintainer: false` 的账号的旧会话立即失效。
- **会话**：登录后 12 小时有效；退出登录立即失效。
- **修改历史**：只增不改不删。数据库层的触发器拒绝对 `change_batch`、`change_item` 的 `UPDATE`、`DELETE`、`TRUNCATE`，也拒绝删除年份记录、把已录入的年份改回未录入。持有数据库属主口令的人仍可以蓄意执行 DDL 绕过（编码计划 RK-10），因此数据库口令只放在机密存储中、不交给维护人。
