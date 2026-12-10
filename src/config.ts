// 读取环境变量（计划 §9.3）。缺值或格式错时抛 ConfigError，说明缺哪个变量（不含值）。
import { parseAccounts, AccountsConfigError, type Accounts } from './auth/accounts.js';
import type { DbConfig } from './db/pool.js';

export class ConfigError extends Error {}

export interface AppConfig {
  port: number;
  logLevel: string;
  /** 启动时等待数据库可达的最长时长（秒），WORKDAY_DB_STARTUP_WAIT_SECONDS，缺省 30。 */
  dbStartupWaitSeconds: number;
  db: DbConfig;
  accounts: Accounts;
}

const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const LOG_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (v === undefined || v === '') throw new ConfigError(`环境变量 ${name} 未设置。`);
  return v;
}

export function loadDbConfig(env: NodeJS.ProcessEnv): DbConfig {
  const authMode = env.AIDH_DEP_POSTGRES_AUTH_MODE;
  if (authMode !== undefined && authMode !== '' && authMode !== 'credential') {
    throw new ConfigError('AIDH_DEP_POSTGRES_AUTH_MODE 只支持 credential。');
  }
  const hostPort = required(env, 'AIDH_DEP_POSTGRES_HOST');
  const m = /^(.+):(\d{1,5})$/.exec(hostPort);
  const host = m ? m[1]! : hostPort;
  const port = m ? Number(m[2]) : 5432;
  if (!host || port < 1 || port > 65535) throw new ConfigError('AIDH_DEP_POSTGRES_HOST 应为 主机名:端口。');
  const sslmode = env.AIDH_DEP_POSTGRES_SSLMODE || 'disable';
  if (sslmode !== 'disable' && sslmode !== 'require') throw new ConfigError('AIDH_DEP_POSTGRES_SSLMODE 只能是 disable 或 require。');
  const schema = env.WORKDAY_DB_SCHEMA || 'public';
  if (!SCHEMA_RE.test(schema)) throw new ConfigError('WORKDAY_DB_SCHEMA 不合格（小写字母、数字、下划线）。');
  return {
    host,
    port,
    database: required(env, 'AIDH_DEP_POSTGRES_DATABASE'),
    user: required(env, 'AIDH_DEP_POSTGRES_USERNAME'),
    password: required(env, 'AIDH_DEP_POSTGRES_PASSWORD'),
    ssl: sslmode === 'require',
    schema,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const portRaw = env.PORT || '8080';
  if (!/^\d{1,5}$/.test(portRaw) || Number(portRaw) < 1 || Number(portRaw) > 65535) throw new ConfigError('PORT 不合格。');
  const logLevel = env.LOG_LEVEL || 'info';
  if (!LOG_LEVELS.has(logLevel)) throw new ConfigError('LOG_LEVEL 不合格。');
  const waitRaw = env.WORKDAY_DB_STARTUP_WAIT_SECONDS;
  let dbStartupWaitSeconds = 30;
  if (waitRaw !== undefined && waitRaw !== '') {
    if (!/^\d+$/.test(waitRaw) || Number(waitRaw) < 1) throw new ConfigError('WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。');
    dbStartupWaitSeconds = Number(waitRaw);
  }
  const db = loadDbConfig(env);
  let accounts: Accounts;
  try {
    accounts = parseAccounts(env.AIDH_SECRET_MAINTAINER_ACCOUNTS);
  } catch (e) {
    if (e instanceof AccountsConfigError) throw new ConfigError(e.message);
    throw e;
  }
  return { port: Number(portRaw), logLevel, dbStartupWaitSeconds, db, accounts };
}
