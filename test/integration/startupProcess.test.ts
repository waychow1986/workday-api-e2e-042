// 复现测试（IR-362，编码计划 §6.2 P1–P6）：以子进程运行真实的 src/server.ts，数据库地址指向真实不可连的本机目标，
// 或起初关闭、之后原样转发到 dev PostgreSQL 的端口。不替代数据库连接，不打桩。
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDbConfig } from '../../src/config.js';
import { createPool, quoteIdent } from '../../src/db/pool.js';
import { accountsJson } from '../helpers/testApp.js';
import { blackholeServer, closedPort, delayedProxy, UNRESOLVABLE_HOST } from '../helpers/netTargets.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TIMEOUT = 60_000;

interface LogLine {
  level: string;
  msg: string;
  t: number; // 相对进程启动的毫秒数
  error?: { message?: unknown; code?: unknown };
  db?: { host?: unknown; port?: unknown };
  [k: string]: unknown;
}

interface Run {
  child: ChildProcess;
  lines: LogLine[];
  raw: string[];
  /** 端口是否曾被监听（每 200 ms 探测一次） */
  everListened: () => boolean;
  exited: Promise<number | null>;
  waitFor(pred: (l: LogLine) => boolean, count?: number): Promise<void>;
  kill(): void;
}

function startServer(env: Record<string, string | undefined>, port: number): Run {
  const startedAt = Date.now();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env, PORT: String(port), LOG_LEVEL: 'info' } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines: LogLine[] = [];
  const raw: string[] = [];
  const waiters: Array<() => void> = [];
  let buf = '';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      raw.push(line);
      try {
        lines.push({ ...(JSON.parse(line) as LogLine), t: Date.now() - startedAt });
      } catch {
        lines.push({ level: 'unparsed', msg: line, t: Date.now() - startedAt });
      }
      for (const w of [...waiters]) w();
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => raw.push(chunk));
  let listened = false;
  const probe = setInterval(() => {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', () => { listened = true; s.destroy(); });
    s.on('error', () => {});
  }, 200);
  const exited = new Promise<number | null>(resolve => {
    child.on('exit', code => {
      clearInterval(probe);
      for (const w of [...waiters]) w();
      resolve(code);
    });
  });
  return {
    child,
    lines,
    raw,
    everListened: () => listened,
    exited,
    waitFor(pred, count = 1) {
      return new Promise<void>((resolve, reject) => {
        const check = () => {
          if (lines.filter(pred).length >= count) {
            waiters.splice(waiters.indexOf(check), 1);
            resolve();
          } else if (child.exitCode !== null || child.signalCode !== null) {
            waiters.splice(waiters.indexOf(check), 1);
            reject(new Error(`进程已退出（${child.exitCode}），没有等到预期日志。日志级别序列：${lines.map(l => `${l.level}:${l.msg}`).join(' | ')}`));
          }
        };
        waiters.push(check);
        check();
      });
    },
    kill() {
      clearInterval(probe);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    },
  };
}

function baseEnv(host: string, port: number, extra: Record<string, string | undefined> = {}) {
  return async () => ({
    AIDH_DEP_POSTGRES_HOST: `${host}:${port}`,
    AIDH_DEP_POSTGRES_DATABASE: 'workday_unreachable_db',
    AIDH_DEP_POSTGRES_USERNAME: 'usr-' + randomBytes(6).toString('hex'),
    AIDH_DEP_POSTGRES_PASSWORD: 'pwd-' + randomBytes(9).toString('hex'),
    AIDH_DEP_POSTGRES_SSLMODE: 'disable',
    AIDH_DEP_POSTGRES_AUTH_MODE: 'credential',
    AIDH_SECRET_MAINTAINER_ACCOUNTS: await accountsJson(),
    WORKDAY_DB_SCHEMA: 'public',
    WORKDAY_DB_STARTUP_WAIT_SECONDS: undefined,
    ...extra,
  });
}

/** 输出中不得出现账号和口令；失败时不打印取值。 */
function assertNoCredentials(run: Run, user: string, password: string) {
  const all = run.raw.join('\n');
  assert.ok(!all.includes(password), '输出中含有数据库口令');
  // 账号只在错误与目标字段中检查（pino 的 hostname 字段是机器名，与账号无关）
  for (const l of run.lines) {
    const fields = JSON.stringify({ error: l.error, db: l.db, msg: l.msg });
    assert.ok(!fields.includes(user), `第 ${run.lines.indexOf(l) + 1} 行日志中含有数据库账号`);
  }
}

// 进程级上限（ai-review 反馈）：所配时长 + 2 秒重试间隔 + 5 秒单次连接时限 + 8 秒进程启动与负载余量。
// 远小于旧代码写死的 30 秒：所配时长没有经 server.ts 生效（例如写死 30_000）时，这里一定失败。
const RETRY_INTERVAL_MS = 2000;
const CONNECT_TIMEOUT_MS = 5000;
const PROCESS_SLACK_MS = 8000;
function assertFatalNotLate(fatal: LogLine, waitSeconds: number) {
  const max = waitSeconds * 1000 + RETRY_INTERVAL_MS + CONNECT_TIMEOUT_MS + PROCESS_SLACK_MS;
  assert.ok(fatal.t <= max, `fatal 出现过晚：${fatal.t} ms，所配 ${waitSeconds} 秒时上限 ${max} ms（所配等待时长未生效？）`);
}

function levels(run: Run, ...lv: string[]) {
  return run.lines.filter(l => lv.includes(l.level));
}

function assertStartupFields(l: LogLine, code: string | null, host: string, port: number) {
  assert.ok(l.error, `${l.level} 日志缺少 error 字段`);
  assert.equal(typeof l.error.message, 'string');
  assert.ok((l.error.message as string).length > 0, 'error.message 为空');
  assert.ok('code' in l.error, `${l.level} 日志缺少 error.code`);
  assert.equal(l.error.code, code);
  assert.deepEqual(l.db, { host, port });
}

describe('启动时等待数据库（真实进程）', { concurrency: true, timeout: TIMEOUT * 2 }, () => {
  test('P1 等待时长内一直连不上（端口拒绝）→ 到点后 fatal 并以退出码 1 退出，不监听', { timeout: TIMEOUT }, async () => {
    const dbPort = await closedPort();
    const env = await baseEnv('127.0.0.1', dbPort, { WORKDAY_DB_STARTUP_WAIT_SECONDS: '3' })();
    const run = startServer(env, await closedPort());
    try {
      const code = await run.exited;
      assert.equal(code, 1);
      const fatals = levels(run, 'fatal');
      assert.equal(fatals.length, 1, '应恰好一条 fatal');
      const fatal = fatals[0]!;
      assert.equal(fatal.msg, 'database unavailable at startup');
      assertStartupFields(fatal, 'ECONNREFUSED', '127.0.0.1', dbPort);
      assert.ok(fatal.t >= 3000, `fatal 出现过早：${fatal.t} ms`);
      assertFatalNotLate(fatal, 3);
      const warns = levels(run, 'warn');
      assert.ok(warns.length >= 1, 'fatal 之前应至少有 1 条 warn');
      for (const w of warns) {
        assert.equal(w.msg, 'database not reachable yet, retrying');
        assertStartupFields(w, 'ECONNREFUSED', '127.0.0.1', dbPort);
        assert.ok(w.t <= fatal.t);
      }
      assert.equal(levels(run, 'error').length, 0, '不应有 error 级日志');
      assert.ok(!run.everListened(), '端口不应被监听');
      assert.ok(!run.lines.some(l => /Server listening/.test(l.msg)));
      assertNoCredentials(run, env.AIDH_DEP_POSTGRES_USERNAME, env.AIDH_DEP_POSTGRES_PASSWORD);
    } finally {
      run.kill();
    }
  });

  test('P2 主机名无法解析 → warn 与 fatal 的 error.code 为 ENOTFOUND', { timeout: TIMEOUT }, async () => {
    const env = await baseEnv(UNRESOLVABLE_HOST, 5432, { WORKDAY_DB_STARTUP_WAIT_SECONDS: '2' })();
    const run = startServer(env, await closedPort());
    try {
      assert.equal(await run.exited, 1);
      const fatals = levels(run, 'fatal');
      assert.equal(fatals.length, 1);
      assert.equal(fatals[0]!.msg, 'database unavailable at startup');
      assertStartupFields(fatals[0]!, 'ENOTFOUND', UNRESOLVABLE_HOST, 5432);
      assert.ok(fatals[0]!.t >= 2000, `fatal 出现过早：${fatals[0]!.t} ms`);
      assertFatalNotLate(fatals[0]!, 2);
      const warns = levels(run, 'warn');
      assert.ok(warns.length >= 1);
      for (const w of warns) assertStartupFields(w, 'ENOTFOUND', UNRESOLVABLE_HOST, 5432);
      assertNoCredentials(run, env.AIDH_DEP_POSTGRES_USERNAME, env.AIDH_DEP_POSTGRES_PASSWORD);
    } finally {
      run.kill();
    }
  });

  test('P3 只接受连接不应答（IR-362 原始现象）→ fatal 的 error.code 为 null，带目标地址', { timeout: TIMEOUT }, async () => {
    const hole = await blackholeServer();
    const env = await baseEnv('127.0.0.1', hole.port, { WORKDAY_DB_STARTUP_WAIT_SECONDS: '1' })();
    const run = startServer(env, await closedPort());
    try {
      assert.equal(await run.exited, 1);
      const fatals = levels(run, 'fatal');
      assert.equal(fatals.length, 1);
      assert.equal(fatals[0]!.msg, 'database unavailable at startup');
      assertStartupFields(fatals[0]!, null, '127.0.0.1', hole.port);
      assert.equal(fatals[0]!.error!.message, 'Connection terminated due to connection timeout');
      assert.ok(fatals[0]!.t >= 1000, `fatal 出现过早：${fatals[0]!.t} ms`);
      assertFatalNotLate(fatals[0]!, 1);
      assertNoCredentials(run, env.AIDH_DEP_POSTGRES_USERNAME, env.AIDH_DEP_POSTGRES_PASSWORD);
    } finally {
      run.kill();
      await hole.close();
    }
  });

  test('P4 等待中数据库恢复 → 不退出，正常启动，/healthz 200，期间只有 warn', { timeout: TIMEOUT }, async () => {
    const real = loadDbConfig({ ...process.env, WORKDAY_DB_SCHEMA: undefined });
    assert.equal(real.ssl, false, 'dev PostgreSQL 需为 SSLMODE=disable（编码计划 RK-3/H2）');
    const schema = 'st_' + randomBytes(6).toString('hex');
    const admin = createPool(real);
    await admin.query(`CREATE SCHEMA ${quoteIdent(schema)}`);
    const proxy = await delayedProxy({ host: real.host, port: real.port });
    const port = await closedPort();
    const run = startServer({
      ...process.env,
      AIDH_DEP_POSTGRES_HOST: `127.0.0.1:${proxy.port}`,
      AIDH_SECRET_MAINTAINER_ACCOUNTS: await accountsJson(),
      WORKDAY_DB_SCHEMA: schema,
      WORKDAY_DB_STARTUP_WAIT_SECONDS: '30',
    }, port);
    try {
      await run.waitFor(l => l.level === 'warn', 2);
      await proxy.open();
      await run.waitFor(l => /Server listening/.test(l.msg));
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { status: 'ok' });
      const listenIdx = run.lines.findIndex(l => /Server listening/.test(l.msg));
      const before = run.lines.slice(0, listenIdx);
      assert.ok(before.length >= 2);
      for (const l of before) {
        assert.equal(l.level, 'warn', `开始监听前出现了 ${l.level} 级日志：${l.msg}`);
        assert.equal(l.msg, 'database not reachable yet, retrying');
        assertStartupFields(l, 'ECONNREFUSED', '127.0.0.1', proxy.port);
      }
      assert.equal(levels(run, 'error', 'fatal').length, 0, '不应有 error 或 fatal');
      assertNoCredentials(run, real.user, real.password);
      run.child.kill('SIGTERM');
      assert.equal(await run.exited, 0);
    } finally {
      run.kill();
      await proxy.close();
      await admin.query(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`);
      await admin.end();
    }
  });

  test('P5 等待时长取值不合法 → configuration error，只写变量名，不去连数据库', { timeout: TIMEOUT }, async () => {
    const env = await baseEnv('127.0.0.1', await closedPort(), { WORKDAY_DB_STARTUP_WAIT_SECONDS: '30s' })();
    const run = startServer(env, await closedPort());
    try {
      assert.equal(await run.exited, 1);
      const fatals = levels(run, 'fatal');
      assert.equal(fatals.length, 1);
      assert.ok(fatals[0]!.msg.startsWith('configuration error: '), fatals[0]!.msg);
      assert.ok(fatals[0]!.msg.includes('WORKDAY_DB_STARTUP_WAIT_SECONDS'));
      assert.ok(!fatals[0]!.msg.includes('30s'), '日志不应包含取值');
      assert.equal(levels(run, 'warn').length, 0);
    } finally {
      run.kill();
    }
  });

  test('P6 未配置等待时长：8 秒内仍在等待，不 fatal（缺省不是 30 秒以内的短时长）', { timeout: TIMEOUT }, async () => {
    const env = await baseEnv('127.0.0.1', await closedPort())();
    const run = startServer(env, await closedPort());
    try {
      await Promise.race([run.exited, new Promise(r => setTimeout(r, 8000))]);
      assert.equal(run.child.exitCode, null, '8 秒内进程不应退出');
      assert.equal(levels(run, 'fatal').length, 0);
      assert.ok(levels(run, 'warn').length >= 3, `warn 应 ≥ 3 条，实际 ${levels(run, 'warn').length}`);
    } finally {
      run.kill();
    }
  });
});
