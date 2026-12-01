import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDiff } from '../../src/domain/diff.js';
import type { Entry } from '../../src/domain/calendar.js';

const m = (o: Record<string, [Entry['type'], string]>) => new Map(Object.entries(o).map(([d, [type, holidayName]]) => [d, { type, holidayName }]));

test('增、删、改，按日期升序', () => {
  const pub = m({ '2026-10-08': ['holiday', '国庆节'], '2026-02-28': ['adjusted_workday', '春节调休'], '2026-10-01': ['holiday', '国庆节'] });
  const draft = m({ '2026-09-20': ['adjusted_workday', '国庆节'], '2026-02-28': ['adjusted_workday', '春节'], '2026-10-01': ['holiday', '国庆节'] });
  assert.deepEqual(computeDiff(pub, draft), [
    { date: '2026-02-28', action: 'update', before: { type: 'adjusted_workday', holidayName: '春节调休' }, after: { type: 'adjusted_workday', holidayName: '春节' } },
    { date: '2026-09-20', action: 'add', before: null, after: { type: 'adjusted_workday', holidayName: '国庆节' } },
    { date: '2026-10-08', action: 'delete', before: { type: 'holiday', holidayName: '国庆节' }, after: null },
  ]);
});

test('改回原样不算改动；改类型算修改', () => {
  const pub = m({ '2026-10-01': ['holiday', '国庆节'] });
  assert.deepEqual(computeDiff(pub, m({ '2026-10-01': ['holiday', '国庆节'] })), []);
  assert.equal(computeDiff(m({ '2026-10-10': ['holiday', 'x'] }), m({ '2026-10-10': ['adjusted_workday', 'x'] }))[0]!.action, 'update');
});

test('改日期 = 旧日期删除 + 新日期新增', () => {
  const d = computeDiff(m({ '2026-10-08': ['holiday', '国庆节'] }), m({ '2026-10-09': ['holiday', '国庆节'] }));
  assert.deepEqual(d.map(x => [x.date, x.action]), [['2026-10-08', 'delete'], ['2026-10-09', 'add']]);
});
