// 计划 §3.4 第 3 条：建表脚本与应用代码里没有删改历史、清空、关触发器的语句。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';

const FORBIDDEN: Array<[string, RegExp]> = [
  ['TRUNCATE', /\btruncate\s+(?!on\b)(table\s+)?[a-z_"]/i], // “BEFORE TRUNCATE ON” 是保护触发器的定义，不算
  ['DROP TABLE', /\bdrop\s+table\b/i],
  ['DROP TRIGGER', /\bdrop\s+trigger\b/i],
  ['DISABLE TRIGGER', /\bdisable\s+trigger\b/i],
  ['session_replication_role', /session_replication_role/i],
  ['DELETE FROM schedule_year', /\bdelete\s+from\s+schedule_year\b/i],
  ['UPDATE change_batch', /\bupdate\s+change_batch\b/i],
  ['UPDATE change_item', /\bupdate\s+change_item\b/i],
  ['DELETE FROM change_batch', /\bdelete\s+from\s+change_batch\b/i],
  ['DELETE FROM change_item', /\bdelete\s+from\s+change_item\b/i],
];

test('src/**/*.ts 与 schema.sql 不含删改历史的语句', () => {
  const files = [...globSync('src/**/*.ts'), 'src/db/schema.sql'];
  assert.ok(files.length > 10);
  const hits: string[] = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const [name, re] of FORBIDDEN) if (re.test(text)) hits.push(`${f}: ${name}`);
  }
  assert.deepEqual(hits, []);
});

test('扫描规则本身能识别违规写法', () => {
  const sample = 'await c.query("TRUNCATE change_batch"); DELETE FROM schedule_year; update change_item set x=1';
  const found = FORBIDDEN.filter(([, re]) => re.test(sample)).map(([n]) => n);
  assert.deepEqual(found.sort(), ['DELETE FROM schedule_year', 'TRUNCATE', 'UPDATE change_item'].sort());
});
