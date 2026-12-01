import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDate, checkRange, checkN, yearNotRecorded, type ApiError } from '../../src/domain/queryParams.js';

function err(r: unknown): ApiError {
  assert.ok(r && typeof r === 'object' && 'error' in r, '应为错误');
  return (r as { error: ApiError }).error;
}

test('INVALID_DATE 三种说法与附加字段', () => {
  let e = err(checkDate('2026-02-30', 'date'));
  assert.equal(e.status, 400);
  assert.deepEqual(e.body.error, { code: 'INVALID_DATE', message: '日期不存在：2026-02-30。', field: 'date', value: '2026-02-30' });
  e = err(checkDate('明天', 'date'));
  assert.equal(e.body.error.message, '日期格式不对：“明天”。请用 YYYY-MM-DD，例如 2026-10-01。');
  e = err(checkDate(undefined, 'start'));
  assert.deepEqual(e.body.error, { code: 'INVALID_DATE', message: '缺少日期 start。', field: 'start', value: '' });
  e = err(checkDate('x'.repeat(100), 'end'));
  assert.equal((e.body.error.value as string).length, 40);
});

test('多次出现的查询参数按不合法处理', () => {
  const e = err(checkDate(['2026-01-01', '2026-01-02'], 'start'));
  assert.equal(e.body.error.code, 'INVALID_DATE');
});

test('区间校验顺序：start → end → 先后 → 长度', () => {
  assert.equal(err(checkRange('bad', 'bad')).body.error.field, 'start');
  assert.equal(err(checkRange('2026-01-01', 'bad')).body.error.field, 'end');
  const e = err(checkRange('2026-10-11', '2026-10-01'));
  assert.equal(e.status, 400);
  assert.deepEqual(e.body.error, { code: 'START_AFTER_END', message: '开始日期 2026-10-11 晚于结束日期 2026-10-01。', start: '2026-10-11', end: '2026-10-01' });
  const l = err(checkRange('2026-01-01', '2027-03-01'));
  assert.deepEqual(l.body.error, { code: 'RANGE_TOO_LONG', message: '区间共 425 天，单次最多查 366 天。', days: 425, maxDays: 366 });
});

test('366 天边界', () => {
  assert.deepEqual(checkRange('2024-01-01', '2024-12-31'), { ok: true, start: '2024-01-01', end: '2024-12-31', days: 366 });
  assert.equal(err(checkRange('2025-01-01', '2026-01-02')).body.error.code, 'RANGE_TOO_LONG');
  assert.deepEqual(checkRange('2025-01-01', '2026-01-01'), { ok: true, start: '2025-01-01', end: '2026-01-01', days: 366 });
  assert.deepEqual(checkRange('2026-10-01', '2026-10-01'), { ok: true, start: '2026-10-01', end: '2026-10-01', days: 1 });
});

test('N 合法与不合法写法', () => {
  for (const ok of ['1', '3', '99', '366']) assert.deepEqual(checkN(ok), { ok: true, n: Number(ok) }, ok);
  for (const bad of ['0', '-1', '1.0', '+3', '03', '', '367', '1000', 'abc', ' 3', '1e2']) {
    const e = err(checkN(bad));
    assert.equal(e.status, 400);
    assert.equal(e.body.error.code, 'INVALID_N');
    assert.equal(e.body.error.min, 1);
    assert.equal(e.body.error.max, 366);
    assert.equal(e.body.error.value, bad);
    assert.equal(e.body.error.message, `N 必须是 1 到 366 之间的整数，收到：“${bad}”。`);
  }
  assert.equal(err(checkN(undefined)).body.error.value, '');
});

test('YEAR_NOT_RECORDED 三种说法', () => {
  let e = yearNotRecorded('day', [2027], '2027-01-04');
  assert.equal(e.status, 404);
  assert.deepEqual(e.body.error, { code: 'YEAR_NOT_RECORDED', message: '2027 年安排未录入，无法判断 2027-01-04 是不是工作日。', years: [2027] });
  e = yearNotRecorded('range', [2026, 2027]);
  assert.equal(e.body.error.message, '区间里有 2026、2027 年的日期，该年安排未录入，本次不返回任何一天的结果。');
  e = yearNotRecorded('workday', [2027]);
  assert.equal(e.body.error.message, '推算要用到 2027 年的日期，该年安排未录入，无法给出结果。');
});
