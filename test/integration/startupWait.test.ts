// waitForDb / describeDbError 的函数级集成测试（编码计划 §6.2 W1–W6）：真实 createPool、真实网络失败、真实 dev PostgreSQL。
import { Writable } from 'node:stream';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pino } from 'pino';
import { loadDbConfig } from '../../src/config.js';
import { createPool, type DbConfig } from '../../src/db/pool.js';
import { DB_RETRY_INTERVAL_MS, describeDbError, waitForDb } from '../../src/db/startupWait.js';
import { blackholeServer, closedPort, UNRESOLVABLE_HOST } from '../helpers/netTargets.js';

interface Line { level: string; msg: string; error?: { message: string; code: string | null }; db?: { host: string; port: number } }

function memLogger() {
  const lines: Line[] = [];
  const raw: string[] = [];
  const stream = new Writable({
    write(chunk, _e, cb) {
      raw.push(String(chunk));
      lines.push(JSON.parse(String(chunk)) as Line);
      cb();
    },
  });
  const log = pino({ formatters: { level: label => ({ level: label }) } }, stream);
  return { log, lines, raw };
}

function cfg(host: string, port: number, over: Partial<DbConfig> = {}): DbConfig {
  return { host, port, database: 'workday_unreachable_db', user: 'usr-wait-test', password: 'pwd-wait-test-9f3a', ssl: false, schema: 'public', ...over };
}

async function run(c: DbConfig, waitMs: number) {
  const pool = createPool(c);
  const m = memLogger();
  const t0 = Date.now();
  let err: unknown;
  try {
    await waitForDb(pool, { waitMs, target: c, log: m.log });
  } catch (e) {
    err = e;
  } finally {
    await pool.end();
  }
  return { ...m, err, elapsed: Date.now() - t0 };
}

test('W1 端口拒绝：到等待时长后才抛出，期间每次失败一条 warn（ECONNREFUSED，带目标）', async () => {
  const c = cfg('127.0.0.1', await closedPort());
  const r = await run(c, 3000);
  assert.ok(r.err, '应抛出');
  assert.ok(r.elapsed >= 3000, `过早抛出：${r.elapsed} ms`);
  assert.ok(r.elapsed <= 3000 + DB_RETRY_INTERVAL_MS + 5000 + 1500, `过晚抛出：${r.elapsed} ms`);
  assert.ok(r.lines.length >= 1);
  for (const l of r.lines) {
    assert.equal(l.level, 'warn');
    assert.equal(l.msg, 'database not reachable yet, retrying');
    assert.equal(l.error!.code, 'ECONNREFUSED');
    assert.deepEqual(l.db, { host: '127.0.0.1', port: c.port });
  }
});

test('W2 主机名无法解析：ENOTFOUND，db.host 为该主机名', async () => {
  const c = cfg(UNRESOLVABLE_HOST, 5432);
  const r = await run(c, 1000);
  assert.ok(r.lines.length >= 1);
  for (const l of r.lines) assert.equal(l.error!.code, 'ENOTFOUND');
  const d = describeDbError(r.err, c);
  assert.equal(d.error.code, 'ENOTFOUND');
  assert.deepEqual(d.db, { host: UNRESOLVABLE_HOST, port: 5432 });
});

test('W3 只接受连接不应答：错误没有代码 → code 为 null，消息原样', async () => {
  const hole = await blackholeServer();
  try {
    const c = cfg('127.0.0.1', hole.port);
    const r = await run(c, 1000);
    const d = describeDbError(r.err, c);
    assert.equal(d.error.code, null);
    assert.equal(d.error.message, 'Connection terminated due to connection timeout');
    assert.deepEqual(d.db, { host: '127.0.0.1', port: hole.port });
  } finally {
    await hole.close();
  }
});

test('W4 localhost 双栈被拒（消息为空的 AggregateError）→ message 非空且含 ECONNREFUSED', async () => {
  const c = cfg('localhost', await closedPort());
  const r = await run(c, 1000);
  const d = describeDbError(r.err, c);
  assert.equal(d.error.code, 'ECONNREFUSED');
  assert.ok(d.error.message.length > 0);
  assert.match(d.error.message, /ECONNREFUSED/);
  for (const l of r.lines) assert.ok(l.error!.message.length > 0);
});

test('W5 真实 dev PostgreSQL，口令错误 → 28P01，日志中不含账号和口令', async () => {
  const real = loadDbConfig({ ...process.env, WORKDAY_DB_SCHEMA: undefined });
  const wrong = 'wrong-pw-' + Date.now().toString(36);
  const c = { ...real, password: wrong };
  const r = await run(c, 1000);
  const d = describeDbError(r.err, c);
  assert.equal(d.error.code, '28P01');
  const out = JSON.stringify(d) + r.raw.map(x => JSON.stringify((JSON.parse(x) as Line).error)).join('');
  assert.ok(!out.includes(wrong), '输出中含有口令');
  assert.ok(!out.includes(real.user), '输出中含有账号');
  assert.deepEqual(Object.keys(d.db).sort(), ['host', 'port'], 'db 只放主机和端口');
});

test('W6 真实 dev PostgreSQL，凭据正确 → 立即返回，没有日志', async () => {
  const real = loadDbConfig({ ...process.env, WORKDAY_DB_SCHEMA: undefined });
  const r = await run(real, 1000);
  assert.equal(r.err, undefined);
  assert.equal(r.lines.length, 0);
});
