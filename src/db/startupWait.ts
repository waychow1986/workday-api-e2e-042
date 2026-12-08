// 启动时等待数据库可连接（编码计划 §4.1、§4.2）：在等待时长内反复尝试，每次失败写一条 warn；
// 到点后的那次尝试仍失败才抛出，由调用方写 fatal 并退出。日志字段由 describeDbError 统一整理。
import pg from 'pg';
import type { Logger } from 'pino';

/** 两次尝试之间的间隔（不改，意图“不做的事”第 4 条）。单次连接时限 5 秒见 pool.ts。 */
export const DB_RETRY_INTERVAL_MS = 2000;

export interface DbTarget {
  host: string;
  port: number;
  user: string;
  password: string;
}

export interface DbErrorFields {
  error: { message: string; code: string | null };
  db: { host: string; port: number };
}

function rawMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (e instanceof AggregateError && Array.isArray(e.errors)) {
    const parts = e.errors.map(x => (x instanceof Error ? x.message : String(x))).filter(Boolean);
    if (parts.length) return parts.join('; ');
  }
  return String(e);
}

/** 把连接错误整理成固定的日志字段；去掉口令（及数据库返回消息中的账号），不放库名、账号、口令。 */
export function describeDbError(e: unknown, t: DbTarget): DbErrorFields {
  const c = (e as { code?: unknown } | null | undefined)?.code;
  const code = typeof c === 'string' && c !== '' ? c : null;
  let message = rawMessage(e);
  if (t.password) message = message.split(t.password).join('[redacted]');
  if (t.user && e instanceof pg.DatabaseError) message = message.split(t.user).join('[redacted]');
  return { error: { message, code }, db: { host: t.host, port: t.port } };
}

export async function waitForDb(
  pool: pg.Pool,
  opts: { waitMs: number; target: DbTarget; log: Logger },
): Promise<void> {
  const deadline = Date.now() + opts.waitMs;
  for (;;) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (Date.now() >= deadline) throw e;
      opts.log.warn(describeDbError(e, opts.target), 'database not reachable yet, retrying');
      await new Promise(r => setTimeout(r, DB_RETRY_INTERVAL_MS));
    }
  }
}
