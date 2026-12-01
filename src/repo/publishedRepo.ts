// 查询侧的数据读取（计划 §5.1）：一个请求一个 REPEATABLE READ READ ONLY 事务，按年懒加载。
// “已录入”只看 schedule_year.published，不看 published_entry 里有没有这一年的行。
import type pg from 'pg';
import { withTransaction } from '../db/pool.js';
import { Calendar, type Entry, type EntryType, type YearData } from '../domain/calendar.js';

export async function withPublishedSnapshot<T>(pool: pg.Pool, fn: (cal: Calendar) => Promise<T>): Promise<T> {
  return withTransaction(pool, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', async client => {
    const cal = new Calendar({ load: year => loadYear(client, year) });
    return fn(cal);
  });
}

async function loadYear(client: pg.PoolClient, year: number): Promise<YearData> {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return { recorded: false, entries: new Map() };
  const y = await client.query<{ published: boolean }>('SELECT published FROM schedule_year WHERE year = $1', [year]);
  const recorded = y.rows.length > 0 && y.rows[0]!.published === true;
  const entries = new Map<string, Entry>();
  if (recorded) {
    const r = await client.query<{ day: string; type: EntryType; holiday_name: string }>(
      'SELECT day, type, holiday_name FROM published_entry WHERE year = $1',
      [year],
    );
    for (const row of r.rows) entries.set(row.day, { type: row.type, holidayName: row.holiday_name });
  }
  return { recorded, entries };
}
