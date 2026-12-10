// 启动等待数据库的场景测试（IR-362 复现与期望路径，编码计划 003 §6.2）。
// 被测对象是真实服务进程；数据库是真实的 PostgreSQL dev 实例；不可达由本机真实网络条件构造（沉默监听、拒绝连接、延迟开启的转发）。
// “不含某串”的断言只给布尔结果与固定说明，不回显日志原文或机密。
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import {
  byMsg,
  delayedForward,
  everListened,
  getHealth,
  levelIs,
  refusedPort,
  silentListener,
  startServer,
  unreachableDbEnv,
  withSchema,
  type ServerProc,
} from '../helpers/startupHarness.js';

const FATAL_MSG = 'database unavailable at startup';
const WARN_MSG = 'database not reachable yet, retrying';
const PG_TIMEOUT_MSG = 'Connection terminated due to connection timeout';

const procs = new Set<ServerProc>();
after(() => { for (const p of procs) p.kill(); });
async function start(env: Record<string, string | undefined>): Promise<ServerProc> {
  const p = await startServer(env);
  procs.add(p);
  return p;
}

const fatals = (p: ServerProc) => p.logs.filter(l => levelIs(l, 'fatal'));
const warns = (p: ServerProc) => p.logs.filter(l => levelIs(l, 'warn') && l.obj?.msg === WARN_MSG);
const time = (l: { obj: Record<string, unknown> | undefined }) => l.obj!.time as number;
const devPassword = () => process.env.AIDH_DEP_POSTGRES_PASSWORD ?? '';
function assertNotContains(p: ServerProc, secrets: string[], what: string) {
  const text = p.allText();
  const leaked = secrets.filter(s => s && text.includes(s)).length;
  assert.equal(leaked, 0, `日志中出现了${what}`);
}
function inRange(v: number, lo: number, hi: number, what: string) {
  assert.ok(v >= lo && v <= hi, `${what} = ${v}，应在 [${lo}, ${hi}]`);
}

describe('启动等待数据库（现有行为，AC1–AC3、AC5）', { concurrency: true }, () => {
  test('S1 数据库可达：开始监听，/healthz 200，无 fatal（AC1）', { timeout: 60_000 }, async () => {
    await withSchema(async schema => {
      const p = await start({ WORKDAY_DB_SCHEMA: schema });
      try {
        const h = await getHealth(p.port, 30_000);
        assert.equal(h.status, 200);
        assert.deepEqual(h.body, { status: 'ok' });
        assert.equal(fatals(p).length, 0, '不应有 fatal 日志');
        assert.equal(await p.stop(), 0);
        assertNotContains(p, [devPassword()], ' dev 口令');
      } finally { p.kill(); }
    });
  });

  test('S2 复现 IR-362：连接持续无响应 → 约 30 秒后 fatal、退出码 1、不监听（AC2、AC5）', { timeout: 90_000 }, async () => {
    const l = await silentListener();
    const { env, markers } = unreachableDbEnv(`127.0.0.1:${l.port}`);
    const p = await start(env);
    try {
      const listened = everListened(p, 60_000);
      const code = await p.waitExit(60_000);
      assert.equal(code, 1, '退出码应为 1');
      assert.equal(await listened, false, '端口上不应有服务监听');
      const f = fatals(p);
      assert.equal(f.length, 1, '应恰有一条 fatal');
      assert.equal(f[0]!.obj!.msg, FATAL_MSG);
      assert.equal((f[0]!.obj!.err as { message?: string })?.message, PG_TIMEOUT_MSG);
      assert.ok(l.accepts.length >= 2, '应至少有两次连接尝试');
      inRange(f[0]!.at - l.accepts[0]!, 30_000, 37_000, '第一次连接到 fatal 的毫秒数');
      for (let i = 1; i < l.accepts.length; i++) {
        inRange(l.accepts[i]! - l.accepts[i - 1]!, 6_500, 7_800, `第 ${i} 与第 ${i + 1} 次连接的间隔毫秒数`);
      }
      assert.ok(warns(p).length >= 1, '应至少有一条重试 warn');
      assertNotContains(p, markers, '数据库账号、口令或库名');
    } finally { p.kill(); await l.close(); }
  });

  test('S3 连接被拒绝：每 2 秒重试，30 秒后 fatal、退出码 1（AC5）', { timeout: 90_000 }, async () => {
    const port = await refusedPort();
    const { env, markers } = unreachableDbEnv(`127.0.0.1:${port}`);
    const p = await start(env);
    try {
      const listened = everListened(p, 60_000);
      assert.equal(await p.waitExit(60_000), 1, '退出码应为 1');
      assert.equal(await listened, false, '端口上不应有服务监听');
      const w = warns(p);
      assert.ok(w.length >= 10, `重试 warn 条数 ${w.length} 过少`);
      for (let i = 1; i < w.length; i++) inRange(time(w[i]!) - time(w[i - 1]!), 2_000, 2_600, `第 ${i} 与第 ${i + 1} 条 warn 的间隔毫秒数`);
      const f = fatals(p);
      assert.equal(f.length, 1, '应恰有一条 fatal');
      assert.equal(f[0]!.obj!.msg, FATAL_MSG);
      inRange(time(f[0]!) - time(w[0]!), 29_900, 37_000, 'fatal 与第一条 warn 的毫秒差');
      assertNotContains(p, markers, '数据库账号、口令或库名');
    } finally { p.kill(); }
  });

  test('S4 启动时暂不可达、30 秒内恢复：正常启动，/healthz 200；运行中断开后 503 且 error 日志不变（AC3、AC5）', { timeout: 90_000 }, async () => {
    await withSchema(async schema => {
      const fwd = await delayedForward();
      const p = await start({ AIDH_DEP_POSTGRES_HOST: `127.0.0.1:${fwd.port}`, WORKDAY_DB_SCHEMA: schema });
      try {
        await p.waitForLog(byMsg(WARN_MSG), 20_000);
        await new Promise(r => setTimeout(r, 6_000));
        await fwd.open();
        const h = await getHealth(p.port, 30_000);
        assert.equal(h.status, 200);
        assert.deepEqual(h.body, { status: 'ok' });
        assert.ok(warns(p).length >= 1, '应至少有一条重试 warn');
        assert.equal(p.logs.filter(l => l.obj?.msg === FATAL_MSG).length, 0, '不应有启动 fatal');

        await fwd.stop();
        const h2 = await getHealth(p.port, 15_000);
        assert.equal(h2.status, 503);
        assert.deepEqual(h2.body, { status: 'db-unavailable' });
        const e = await p.waitForLog(o => o.level === 'error' && o.msg === 'database unavailable', 5_000);
        assert.equal('db' in e.obj!, false, '运行中 /healthz 的 error 日志不应带 db 字段');
        // 现状：Fastify 的 err 序列化器写出 type、message、stack；本次不应多出 code 等字段（FR-022）
        assert.deepEqual(Object.keys(e.obj!.err as object).sort(), ['message', 'stack', 'type'], '运行中 /healthz 的 error 日志 err 字段应与现状一致');
        assert.equal(fatals(p).length, 0, '不应有 fatal');
        assert.equal(await p.stop(), 0);
        assertNotContains(p, [devPassword()], ' dev 口令');
      } finally { p.kill(); await fwd.stop(); }
    });
  });
});

const CONFIG_ERR_MSG = 'configuration error: WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。';
type Obj = Record<string, unknown>;
const errOf = (o: Obj) => o.err as Obj | undefined;

describe('启动等待时长可配置与启动日志诊断字段（AC6、AC7）', { concurrency: true }, () => {
  test('S5 时长设为 3 秒：连接无响应时约 3 秒后放弃（AC6）', { timeout: 60_000 }, async () => {
    const l = await silentListener();
    const { env } = unreachableDbEnv(`127.0.0.1:${l.port}`);
    const p = await start({ ...env, WORKDAY_DB_STARTUP_WAIT_SECONDS: '3' });
    try {
      const listened = everListened(p, 25_000);
      assert.equal(await p.waitExit(25_000), 1, '退出码应为 1');
      assert.equal(await listened, false, '端口上不应有服务监听');
      const f = fatals(p);
      assert.equal(f.length, 1, '应恰有一条 fatal');
      assert.equal(f[0]!.obj!.msg, FATAL_MSG);
      inRange(f[0]!.at - l.accepts[0]!, 3_000, 10_000, '第一次连接到 fatal 的毫秒数');
    } finally { p.kill(); await l.close(); }
  });

  test('S6 时长设为 45 秒：33 秒后才恢复仍能正常启动（AC6）', { timeout: 120_000 }, async () => {
    await withSchema(async schema => {
      const fwd = await delayedForward();
      const p = await start({ AIDH_DEP_POSTGRES_HOST: `127.0.0.1:${fwd.port}`, WORKDAY_DB_SCHEMA: schema, WORKDAY_DB_STARTUP_WAIT_SECONDS: '45' });
      try {
        await p.waitForLog(byMsg(WARN_MSG), 20_000);
        await new Promise(r => setTimeout(r, 33_000));
        assert.equal(p.exited(), false, '33 秒时服务不应已退出');
        await fwd.open();
        const h = await getHealth(p.port, 30_000);
        assert.equal(h.status, 200);
        assert.deepEqual(h.body, { status: 'ok' });
        const w = warns(p);
        assert.ok(time(w[w.length - 1]!) - time(w[0]!) >= 30_000, '等待应超过缺省的 30 秒');
        assert.equal(fatals(p).length, 0, '不应有 fatal');
        assert.equal(await p.stop(), 0);
      } finally { p.kill(); await fwd.stop(); }
    });
  });

  test('S7 时长取值不合格：configuration error、退出码 1、不连库、不监听（AC6）', { timeout: 180_000 }, async () => {
    for (const v of ['0', '-5', '1.5', 'abc', ' 30', '1e3']) {
      const l = await silentListener();
      const { env } = unreachableDbEnv(`127.0.0.1:${l.port}`);
      const p = await start({ ...env, WORKDAY_DB_STARTUP_WAIT_SECONDS: v });
      try {
        const listened = everListened(p, 20_000);
        assert.equal(await p.waitExit(20_000), 1, `取值 ${JSON.stringify(v)}：退出码应为 1`);
        assert.equal(await listened, false, `取值 ${JSON.stringify(v)}：端口上不应有服务监听`);
        const f = fatals(p);
        assert.equal(f.length, 1, `取值 ${JSON.stringify(v)}：应恰有一条 fatal`);
        assert.equal(f[0]!.obj!.msg, CONFIG_ERR_MSG);
        assert.equal(warns(p).length, 0, `取值 ${JSON.stringify(v)}：不应有重试 warn`);
        assert.equal(l.accepts.length, 0, `取值 ${JSON.stringify(v)}：不应尝试连接数据库`);
      } finally { p.kill(); await l.close(); }
    }
  });

  async function runUnreachable(hostPort: string, waitSeconds = '3') {
    const { env, markers } = unreachableDbEnv(hostPort);
    const p = await start({ ...env, WORKDAY_DB_STARTUP_WAIT_SECONDS: waitSeconds });
    try {
      assert.equal(await p.waitExit(30_000), 1, '退出码应为 1');
      const w = warns(p);
      const f = fatals(p);
      assert.ok(w.length >= 1, '应至少有一条重试 warn');
      assert.equal(f.length, 1, '应恰有一条 fatal');
      assert.equal(f[0]!.obj!.msg, FATAL_MSG);
      assertNotContains(p, markers, '数据库账号、口令或库名');
      return { w: w.map(x => x.obj!), f: f[0]!.obj! };
    } finally { p.kill(); }
  }

  test('S8a 连接被拒绝：warn 与 fatal 带 db 与 err.code=ECONNREFUSED（AC7）', { timeout: 60_000 }, async () => {
    const port = await refusedPort();
    const { w, f } = await runUnreachable(`127.0.0.1:${port}`);
    for (const o of [...w, f]) {
      assert.deepEqual(o.db, { host: '127.0.0.1', port });
      assert.equal(errOf(o)?.code, 'ECONNREFUSED');
    }
    for (const o of w) assert.deepEqual(Object.keys(errOf(o)!), ['code'], 'warn 的 err 只应有 code');
    assert.ok(typeof errOf(f)?.message === 'string' && (errOf(f)!.message as string).length > 0, 'fatal 的 err.message 应非空');
  });

  test('S8b 主机名无法解析：warn 与 fatal 带 db（缺省端口 5432）与 err.code=ENOTFOUND（AC7）', { timeout: 60_000 }, async () => {
    const host = `workday-ir362-${Math.random().toString(16).slice(2, 10)}.invalid`;
    const { w, f } = await runUnreachable(host);
    for (const o of [...w, f]) {
      assert.deepEqual(o.db, { host, port: 5432 });
      assert.equal(errOf(o)?.code, 'ENOTFOUND');
    }
  });

  test('S8c 连接无响应：warn 带 db、无 err；fatal 的 err 无 code（AC7）', { timeout: 60_000 }, async () => {
    const l = await silentListener();
    try {
      // 单次连接超时 5 秒：时长须大于 5 秒才会有一次失败落在时限内、写出重试 warn
      const { w, f } = await runUnreachable(`127.0.0.1:${l.port}`, '8');
      for (const o of w) {
        assert.deepEqual(o.db, { host: '127.0.0.1', port: l.port });
        assert.equal('err' in o, false, '没有错误码时 warn 不应有 err');
      }
      assert.deepEqual(f.db, { host: '127.0.0.1', port: l.port });
      assert.equal(errOf(f)?.message, PG_TIMEOUT_MSG);
      assert.equal('code' in errOf(f)!, false, '没有错误码时 fatal 的 err 不应有 code');
    } finally { await l.close(); }
  });

  // 时长取 20 秒而不是 3 秒：这里连的是真实 dev 实例，它偶尔数秒才回应新连接（测试环境构建中出现过），
  // 3 秒时第一次失败可能已晚于时限、没有重试 warn。20 秒内即使前几次连接超时，仍有口令错误的 warn。
  test('S9 口令错误：err.code=28P01，日志不含账号与口令（AC7）', { timeout: 90_000 }, async () => {
    const wrong = `p_${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
    const p = await start({ AIDH_DEP_POSTGRES_PASSWORD: wrong, WORKDAY_DB_STARTUP_WAIT_SECONDS: '20' });
    try {
      assert.equal(await p.waitExit(60_000), 1, '退出码应为 1');
      const w = warns(p);
      const f = fatals(p);
      assert.equal(f.length, 1, '应恰有一条 fatal');
      assert.equal(f[0]!.obj!.msg, FATAL_MSG);
      assert.equal(errOf(f[0]!.obj!)?.code, '28P01');
      assert.ok(w.some(o => errOf(o.obj!)?.code === '28P01'), '应至少有一条 err.code=28P01 的重试 warn');
      // dev 实例回应慢时，个别 warn 是连接超时：按 AC7 没有错误码时不带 err；不允许出现其他错误码
      for (const o of w) assert.ok(!('err' in o.obj!) || errOf(o.obj!)?.code === '28P01', 'warn 的 err.code 应为 28P01 或没有 err');
      // 去掉 pino 的 hostname 与 db.host（主机名可能恰好含与账号同名的文字）后检查全文
      const text = p.logs.map(l => {
        if (!l.obj) return l.raw;
        const { hostname: _h, db, ...rest } = l.obj as Obj & { db?: Obj };
        const dbRest = db ? { ...db, host: undefined } : undefined;
        return JSON.stringify({ ...rest, db: dbRest });
      }).join('\n') + p.stderr.join('');
      const secrets = [process.env.AIDH_DEP_POSTGRES_USERNAME ?? '', wrong, devPassword()].filter(Boolean);
      assert.equal(secrets.filter(s => text.includes(s)).length, 0, '日志中出现了数据库账号或口令');
    } finally { p.kill(); }
  });
});
