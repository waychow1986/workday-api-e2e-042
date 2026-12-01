import pg from 'pg';

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  /** 只供集成测试与本地端到端脚本隔离用（WORKDAY_DB_SCHEMA）。 */
  schema: string;
}

// date 列按字符串返回，避免经过本地时区
pg.types.setTypeParser(pg.types.builtins.DATE, (v: string) => v);
// bigint（int8）在本应用中都远小于 2^53
pg.types.setTypeParser(pg.types.builtins.INT8, (v: string) => Number(v));

export function createPool(cfg: DbConfig): pg.Pool {
  const pool = new pg.Pool({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    ssl: cfg.ssl ? { rejectUnauthorized: true } : false,
    max: 10,
    connectionTimeoutMillis: 5000,
    options: `-c search_path=${quoteIdent(cfg.schema)}`,
    application_name: 'workday',
  });
  // 空闲连接出错时不让进程崩溃；查询时会再报错
  pool.on('error', () => {});
  return pool;
}

export function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

export async function withTransaction<T>(
  pool: pg.Pool,
  begin: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(begin);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
