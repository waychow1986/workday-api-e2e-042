// 启动场景的测试夹具（编码计划 003 §5.3）：以子进程启动真实服务（node --import tsx src/server.ts），
// 在本机构造真实网络条件（沉默监听、拒绝连接、延迟开启的 TCP 转发到 dev 实例），收集 JSON 日志与退出码。
// 不模拟数据库：连库的场景经转发连到真实的 PostgreSQL dev 实例。
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDbConfig } from '../../src/config.js';
import { createPool, quoteIdent } from '../../src/db/pool.js';
import { accountsJson } from './testApp.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** 从子进程环境中去掉、由场景显式给出的变量。 */
const SCENARIO_KEYS = ['WORKDAY_DB_STARTUP_WAIT_SECONDS', 'WORKDAY_DB_SCHEMA', 'PORT', 'LOG_LEVEL'];

export interface LogLine {
  /** 解析后的 JSON；不是 JSON 的行为 undefined。 */
  obj: Record<string, unknown> | undefined;
  raw: string;
  /** 测试进程收到这一行的时刻（毫秒）。 */
  at: number;
}

export interface ServerProc {
  port: number;
  logs: LogLine[];
  stderr: string[];
  /** 标准输出与标准错误的全文（用于“不含某串”的断言，不要直接打印）。 */
  allText(): string;
  exited(): boolean;
  waitExit(timeoutMs: number): Promise<number | null>;
  waitForLog(pred: (o: Record<string, unknown>) => boolean, timeoutMs: number): Promise<LogLine>;
  stop(): Promise<number | null>;
  kill(): void;
}

export async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((res, rej) => {
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => res());
  });
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>(res => s.close(() => res()));
  return port;
}

/** 返回一个当前无人监听的本机端口（连接会被拒绝）。 */
export const refusedPort = freePort;

/** 随机标记串，用于断言日志不含账号、口令、库名。 */
export function marker(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

export async function startServer(env: Record<string, string | undefined>): Promise<ServerProc> {
  const port = await freePort();
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const k of SCENARIO_KEYS) delete childEnv[k];
  childEnv.AIDH_SECRET_MAINTAINER_ACCOUNTS = await accountsJson();
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete childEnv[k];
    else childEnv[k] = v;
  }
  childEnv.PORT = String(port);
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: REPO_ROOT,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs: LogLine[] = [];
  const stderr: string[] = [];
  const waiters = new Set<() => void>();
  const notify = () => { for (const w of [...waiters]) w(); };
  let buf = '';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!raw.trim()) continue;
      let obj: Record<string, unknown> | undefined;
      try { obj = JSON.parse(raw) as Record<string, unknown>; } catch { obj = undefined; }
      logs.push({ obj, raw, at: Date.now() });
    }
    notify();
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => { stderr.push(chunk); });
  let exitCode: number | null | undefined;
  const exitPromise = new Promise<number | null>(res => {
    child.once('exit', code => { exitCode = code; notify(); res(code); });
  });

  const proc: ServerProc = {
    port,
    logs,
    stderr,
    allText: () => logs.map(l => l.raw).join('\n') + '\n' + stderr.join(''),
    exited: () => exitCode !== undefined,
    async waitExit(timeoutMs) {
      let t: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, rej) => {
        t = setTimeout(() => rej(new Error(`服务进程在 ${timeoutMs} 毫秒内没有退出`)), timeoutMs);
      });
      try { return await Promise.race([exitPromise, timeout]); } finally { clearTimeout(t); }
    },
    waitForLog(pred, timeoutMs) {
      return new Promise<LogLine>((res, rej) => {
        const check = () => {
          const hit = logs.find(l => l.obj && pred(l.obj));
          if (hit) { done(); res(hit); return; }
          if (exitCode !== undefined) { done(); rej(new Error(`服务进程已退出（退出码 ${exitCode}），没有等到期望的日志`)); }
        };
        const timer = setTimeout(() => { done(); rej(new Error(`${timeoutMs} 毫秒内没有等到期望的日志`)); }, timeoutMs);
        const done = () => { clearTimeout(timer); waiters.delete(check); };
        waiters.add(check);
        check();
      });
    },
    async stop() {
      if (exitCode !== undefined) return exitCode;
      child.kill('SIGTERM');
      return proc.waitExit(15_000);
    },
    kill() {
      if (exitCode === undefined) child.kill('SIGKILL');
    },
  };
  return proc;
}

/** 只接受 TCP 连接、从不读写的监听（构造“连接在时限内无响应”）。 */
export interface SilentListener {
  port: number;
  accepts: number[];
  close(): Promise<void>;
}

export async function silentListener(): Promise<SilentListener> {
  const sockets = new Set<net.Socket>();
  const accepts: number[] = [];
  const server = net.createServer(sock => {
    accepts.push(Date.now());
    sockets.add(sock);
    sock.pause();
    sock.on('error', () => {});
    sock.on('close', () => sockets.delete(sock));
  });
  await new Promise<void>((res, rej) => {
    server.once('error', rej);
    server.listen(0, '127.0.0.1', () => res());
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    accepts,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>(res => server.close(() => res()));
    },
  };
}

/** 先不监听（连接被拒绝）；open() 后在该端口把每个连接原样转发到 dev 实例。 */
export interface DelayedForward {
  port: number;
  open(): Promise<void>;
  stop(): Promise<void>;
}

export async function delayedForward(): Promise<DelayedForward> {
  const port = await freePort();
  const target = loadDbConfig({ ...process.env, WORKDAY_DB_SCHEMA: undefined });
  const sockets = new Set<net.Socket>();
  let server: net.Server | undefined;
  const track = (s: net.Socket) => {
    sockets.add(s);
    s.on('error', () => {});
    s.on('close', () => sockets.delete(s));
  };
  return {
    port,
    async open() {
      const srv = net.createServer(client => {
        track(client);
        const upstream = net.connect(target.port, target.host);
        track(upstream);
        client.pipe(upstream);
        upstream.pipe(client);
        client.on('close', () => upstream.destroy());
        upstream.on('close', () => client.destroy());
      });
      await new Promise<void>((res, rej) => {
        srv.once('error', e => rej(new Error(`转发端口 ${port} 无法开始监听：${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)));
        srv.listen(port, '127.0.0.1', () => res());
      });
      server = srv;
    },
    async stop() {
      const srv = server;
      server = undefined;
      for (const s of sockets) s.destroy();
      if (srv) await new Promise<void>(res => srv.close(() => res()));
    },
  };
}

async function canConnect(port: number): Promise<boolean> {
  return new Promise(res => {
    const s = net.connect(port, '127.0.0.1');
    const finish = (ok: boolean) => { s.destroy(); res(ok); };
    s.once('connect', () => finish(true));
    s.once('error', () => finish(false));
    s.setTimeout(1000, () => finish(false));
  });
}

/** 每 500 毫秒连一次服务端口，直到子进程退出后再连一次；返回是否曾经连上。 */
export async function everListened(proc: ServerProc, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  let listened = false;
  while (!proc.exited() && Date.now() < until) {
    if (await canConnect(proc.port)) listened = true;
    await new Promise(r => setTimeout(r, 500));
  }
  if (await canConnect(proc.port)) listened = true;
  return listened;
}

/** 夹具自身连 dev 库的总时限：dev 实例偶尔在数秒内接不了新连接（单次连接超时 5 秒），夹具不应因此失败。 */
const ADMIN_CONNECT_BUDGET_MS = 60_000;

/** 只对连接阶段的失败（连接超时、连接被断开或拒绝）重试，直到总时限；SQL 本身的错误直接抛出。 */
async function adminQueryWithRetry(admin: ReturnType<typeof createPool>, sql: string): Promise<void> {
  const until = Date.now() + ADMIN_CONNECT_BUDGET_MS;
  for (;;) {
    try {
      await admin.query(sql);
      return;
    } catch (e) {
      const sqlState = typeof (e as { code?: unknown }).code === 'string' && /^[0-9A-Z]{5}$/.test((e as { code: string }).code);
      if (sqlState || Date.now() > until) throw e;
      await new Promise(r => setTimeout(r, 1_000));
    }
  }
}

/** 在 dev 库建 st_<12 位十六进制> schema，fn 结束（含失败）时删除。 */
export async function withSchema<T>(fn: (schema: string) => Promise<T>): Promise<T> {
  const schema = 'st_' + randomBytes(6).toString('hex');
  const base = loadDbConfig({ ...process.env, WORKDAY_DB_SCHEMA: undefined });
  const admin = createPool(base);
  try {
    await adminQueryWithRetry(admin, `CREATE SCHEMA ${quoteIdent(schema)}`);
    return await fn(schema);
  } finally {
    await admin.query(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`).catch(() => {});
    await admin.end();
  }
}

/** 轮询 GET http://127.0.0.1:PORT/healthz，直到拿到 HTTP 响应或超时。 */
export async function getHealth(port: number, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const until = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < until) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(7000) });
      return { status: r.status, body: await r.json() };
    } catch (e) {
      lastErr = e;
      await new Promise(r => setTimeout(r, 250));
    }
  }
  throw new Error(`${timeoutMs} 毫秒内 /healthz 没有响应：${(lastErr as Error)?.message ?? ''}`);
}

/** 不可达场景的连接参数：主机端口由场景给出，账号、口令、库名为随机标记串。 */
export function unreachableDbEnv(hostPort: string): { env: Record<string, string>; markers: string[] } {
  const user = marker('u');
  const password = marker('p');
  const database = marker('d');
  return {
    env: {
      AIDH_DEP_POSTGRES_HOST: hostPort,
      AIDH_DEP_POSTGRES_USERNAME: user,
      AIDH_DEP_POSTGRES_PASSWORD: password,
      AIDH_DEP_POSTGRES_DATABASE: database,
      AIDH_DEP_POSTGRES_SSLMODE: 'disable',
    },
    markers: [user, password, database],
  };
}

export const byMsg = (msg: string) => (o: Record<string, unknown>) => o.msg === msg;
export const levelIs = (l: LogLine, level: string) => l.obj?.level === level;
