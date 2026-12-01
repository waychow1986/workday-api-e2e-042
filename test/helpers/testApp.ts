// 集成测试公共部分：在 dev 库中建随机名 schema 并执行建表脚本，结束时删除；用固定时钟与测试账号构建应用。
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { buildApp } from '../../src/app.js';
import { parseAccounts, type Accounts } from '../../src/auth/accounts.js';
import { hashPassword } from '../../src/auth/password.js';
import { loadDbConfig } from '../../src/config.js';
import { migrate } from '../../src/db/migrate.js';
import { createPool, quoteIdent } from '../../src/db/pool.js';

export const PASSWORDS = {
  wanglei: 'pw-wanglei-' + randomBytes(6).toString('hex'),
  limin: 'pw-limin-' + randomBytes(6).toString('hex'),
  zhangsan: 'pw-zhangsan-' + randomBytes(6).toString('hex'),
};

let accountsJsonPromise: Promise<string> | undefined;
export function accountsJson(): Promise<string> {
  accountsJsonPromise ??= (async () => JSON.stringify([
    { account: 'wanglei', name: '王磊', passwordHash: await hashPassword(PASSWORDS.wanglei), maintainer: true },
    { account: 'limin', name: '李敏', passwordHash: await hashPassword(PASSWORDS.limin), maintainer: true },
    { account: 'zhangsan', passwordHash: await hashPassword(PASSWORDS.zhangsan), maintainer: false },
  ]))();
  return accountsJsonPromise;
}

export interface TestEnv {
  pool: pg.Pool;
  schema: string;
  app: FastifyInstance;
  clock: { now: Date };
  logs: string[];
  rebuild(accounts?: Accounts): Promise<FastifyInstance>;
  close(): Promise<void>;
}

/** 默认“今天”为北京时间 2026-11-30 10:00。 */
export async function createTestEnv(opts: { now?: Date } = {}): Promise<TestEnv> {
  const schema = 'it_' + randomBytes(6).toString('hex');
  const base = loadDbConfig({ ...process.env, WORKDAY_DB_SCHEMA: undefined });
  const admin = createPool(base);
  await admin.query(`CREATE SCHEMA ${quoteIdent(schema)}`);
  await admin.end();
  const pool = createPool({ ...base, schema });
  await migrate(pool);
  const clock = { now: opts.now ?? new Date('2026-11-30T02:00:00Z') };
  const logs: string[] = [];
  const logStream = new Writable({
    write(chunk, _enc, cb) {
      logs.push(String(chunk));
      cb();
    },
  });
  const defaultAccounts = parseAccounts(await accountsJson());
  const env: TestEnv = {
    pool,
    schema,
    clock,
    logs,
    app: undefined as unknown as FastifyInstance,
    async rebuild(accounts?: Accounts) {
      if (env.app) await env.app.close();
      env.app = await buildApp({ pool, accounts: accounts ?? defaultAccounts, now: () => clock.now, logStream });
      return env.app;
    },
    async close() {
      await env.app.close();
      await pool.end();
      const a = createPool(base);
      await a.query(`DROP SCHEMA ${quoteIdent(schema)} CASCADE`);
      await a.end();
    },
  };
  await env.rebuild();
  return env;
}

/** 登录并返回 Cookie 头。 */
export async function login(app: FastifyInstance, account: keyof typeof PASSWORDS): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/admin/api/session', payload: { account, password: PASSWORDS[account] } });
  if (res.statusCode !== 200) throw new Error(`login ${account} failed: ${res.statusCode} ${res.body}`);
  const c = res.cookies.find(x => x.name === 'wd_session');
  if (!c) throw new Error('no session cookie');
  return `wd_session=${c.value}`;
}

/** 直接在库里准备一个已录入年份（只用于查询接口测试的造数；维护接口的测试走接口）。 */
export async function seedPublished(pool: pg.Pool, year: number, entries: Array<[string, 'holiday' | 'adjusted_workday', string]>): Promise<void> {
  await pool.query(
    `INSERT INTO schedule_year (year, published, last_saved_at, last_saved_by_account, last_saved_by_name, draft_revision)
     VALUES ($1, true, now(), 'seed', 'seed', 1)`,
    [year],
  );
  for (const [day, type, name] of entries) {
    await pool.query('INSERT INTO published_entry (day, year, type, holiday_name) VALUES ($1, $2, $3, $4)', [day, year, type, name]);
  }
}
