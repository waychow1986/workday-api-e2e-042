// 入口：读配置 → 连库并建表 → 自检保护触发器 → 监听。
import { pino } from 'pino';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { checkProtectionTriggers } from './db/selfCheck.js';

const log = pino({ formatters: { level: label => ({ level: label }) } });

async function waitForDb(pool: ReturnType<typeof createPool>): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      log.warn('database not reachable yet, retrying');
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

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
  try {
    await waitForDb(pool);
  } catch (e) {
    log.fatal({ err: { message: (e as Error).message } }, 'database unavailable at startup');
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
