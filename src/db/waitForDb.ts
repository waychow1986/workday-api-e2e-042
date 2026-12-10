// 启动时等待数据库可达（编码计划 003 §4.1）：每次 SELECT 1，失败后等 2 秒再试；
// 从开始等待起超过时限后的那次失败抛出。单次连接超时 5 秒由 pool.ts 决定。
import type pg from 'pg';
import type { DbConfig } from './pool.js';

const RETRY_INTERVAL_MS = 2000;

export interface DbTarget {
  host: string;
  port: number;
}

/** 启动日志中的目标数据库：只含主机名与端口，不含库名、账号、口令。 */
export function startupDbTarget(cfg: DbConfig): DbTarget {
  return { host: cfg.host, port: cfg.port };
}

/** 错误自身的 code（非空字符串时），例如 ECONNREFUSED、ENOTFOUND、SQLSTATE 28P01；没有时 undefined。 */
export function errorCodeOf(e: unknown): string | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' && code !== '' ? code : undefined;
}

/** 把消息中与所配置的口令、账号相同的子串替换为 [redacted]（先口令后账号，空串跳过）。 */
export function redactCredentials(message: string, cfg: Pick<DbConfig, 'user' | 'password'>): string {
  let out = message;
  for (const s of [cfg.password, cfg.user]) {
    if (s) out = out.split(s).join('[redacted]');
  }
  return out;
}

export async function waitForDb(
  pool: Pick<pg.Pool, 'query'>,
  opts: { timeoutMs: number; onRetry: (e: unknown) => void },
): Promise<void> {
  const deadline = Date.now() + opts.timeoutMs;
  for (;;) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      opts.onRetry(e);
      await new Promise(r => setTimeout(r, RETRY_INTERVAL_MS));
    }
  }
}
