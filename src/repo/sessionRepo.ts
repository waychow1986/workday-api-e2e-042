import type pg from 'pg';

export async function createSession(pool: pg.Pool, hash: Buffer, account: string, now: Date, hours: number): Promise<void> {
  // 登录时顺带删除已过期的会话
  await pool.query('DELETE FROM maintainer_session WHERE expires_at <= $1', [now]);
  await pool.query(
    'INSERT INTO maintainer_session (token_hash, account, created_at, expires_at) VALUES ($1, $2, $3, $4)',
    [hash, account, now, new Date(now.getTime() + hours * 3600_000)],
  );
}

export async function findSession(pool: pg.Pool, hash: Buffer, now: Date): Promise<{ account: string } | null> {
  const r = await pool.query<{ account: string }>(
    'SELECT account FROM maintainer_session WHERE token_hash = $1 AND expires_at > $2',
    [hash, now],
  );
  return r.rows[0] ?? null;
}

export async function deleteSession(pool: pg.Pool, hash: Buffer): Promise<void> {
  await pool.query('DELETE FROM maintainer_session WHERE token_hash = $1', [hash]);
}
