// 入口：读配置 → 连库并建表 → 自检保护触发器 → 监听。
import { pino } from 'pino';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { checkProtectionTriggers } from './db/selfCheck.js';
import { errorCodeOf, redactCredentials, startupDbTarget, waitForDb } from './db/waitForDb.js';

const log = pino({ formatters: { level: label => ({ level: label }) } });

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    if (e instanceof ConfigError) {
      log.fatal(`configuration error: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
  log.level = config.logLevel;
  const pool = createPool(config.db);
  // 启动重试与放弃日志带目标主机名、端口，以及错误码（有时）；不带库名、账号、口令（计划 003 §3.2）
  const target = startupDbTarget(config.db);
  const retryFields = (e: unknown) => {
    const code = errorCodeOf(e);
    return code ? { db: target, err: { code } } : { db: target };
  };
  try {
    await waitForDb(pool, {
      timeoutMs: config.dbStartupWaitSeconds * 1000,
      onRetry: e => log.warn(retryFields(e), 'database not reachable yet, retrying'),
    });
  } catch (e) {
    const code = errorCodeOf(e);
    const message = redactCredentials(String((e as Error)?.message ?? ''), config.db);
    log.fatal({ err: { message, ...(code ? { code } : {}) }, db: target }, 'database unavailable at startup');
    process.exit(1);
  }
  await migrate(pool);
  const problems = await checkProtectionTriggers(pool);
  if (problems.length) {
    log.fatal({ problems }, 'change-history protection triggers missing or disabled');
    process.exit(1);
  }
  const app = await buildApp({ pool, accounts: config.accounts, logLevel: config.logLevel });
  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  await app.listen({ host: '0.0.0.0', port: config.port });
}

main().catch(e => {
  log.fatal({ err: { message: (e as Error).message } }, 'startup failed');
  process.exit(1);
});
