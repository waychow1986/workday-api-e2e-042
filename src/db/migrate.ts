import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { SCHEMA_SQL_PATH } from '../paths.js';

const MIGRATION_LOCK = 7310001;

/** 在 advisory lock 下执行幂等建表脚本。 */
export async function migrate(pool: pg.Pool): Promise<void> {
  const sql = readFileSync(SCHEMA_SQL_PATH, 'utf8');
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    try {
      await client.query(sql);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]);
    }
  } finally {
    client.release();
  }
}
