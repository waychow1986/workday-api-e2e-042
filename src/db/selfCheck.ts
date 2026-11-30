import type pg from 'pg';

export const PROTECTION_TRIGGERS: ReadonlyArray<[table: string, trigger: string]> = [
  ['change_batch', 'change_batch_no_update_delete'],
  ['change_batch', 'change_batch_no_truncate'],
  ['change_item', 'change_item_no_update_delete'],
  ['change_item', 'change_item_no_truncate'],
  ['schedule_year', 'schedule_year_guard'],
  ['schedule_year', 'schedule_year_no_truncate'],
];

/** 返回缺失或未以 ENABLE ALWAYS 启用的保护触发器（计划 §3.4 第 2 条）；空数组表示正常。 */
export async function checkProtectionTriggers(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ relname: string; tgname: string; tgenabled: string }>(
    `SELECT c.relname, t.tgname, t.tgenabled::text AS tgenabled
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND NOT t.tgisinternal`,
  );
  const problems: string[] = [];
  for (const [table, trigger] of PROTECTION_TRIGGERS) {
    const row = rows.find(r => r.relname === table && r.tgname === trigger);
    if (!row) problems.push(`${table}.${trigger} missing`);
    else if (row.tgenabled !== 'A') problems.push(`${table}.${trigger} not enabled always (${row.tgenabled})`);
  }
  return problems;
}
