import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, addDays, isoWeekday, weekdayName, daysBetween, toDayNumber, fromDayNumber, yearOf, beijingToday } from '../../src/domain/date.js';

test('合法日期按原样解析', () => {
  for (const s of ['2026-10-01', '2024-02-29', '0001-01-01', '9999-12-31', '2026-12-31']) {
    const r = parseDate(s);
    assert.equal(r.ok, true, s);
    if (r.ok) assert.equal(r.date, s);
  }
});

test('不存在的日期返回 not-exist', () => {
  for (const s of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-01-00']) {
    const r = parseDate(s);
    assert.deepEqual(r, { ok: false, reason: 'not-exist' }, s);
  }
});

test('年份 0000 不合法', () => {
  assert.equal(parseDate('0000-01-01').ok, false);
});

test('空值与缺失返回 empty', () => {
  assert.deepEqual(parseDate(''), { ok: false, reason: 'empty' });
  assert.deepEqual(parseDate(undefined), { ok: false, reason: 'empty' });
  assert.deepEqual(parseDate(null), { ok: false, reason: 'empty' });
});

test('其他写法一律 format（S5）', () => {
  for (const s of ['2026/10/01', '20261001', '2026-1-1', '明天', ' 2026-10-01', '2026-10-01 ', '２０２６-10-01', '2026-10-01T00:00']) {
    assert.deepEqual(parseDate(s), { ok: false, reason: 'format' }, s);
  }
});

test('加减天数跨月、跨年、跨闰年', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2024-02-29', 1), '2024-03-01');
  assert.equal(addDays('2025-02-28', 1), '2025-03-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('0001-01-01', 365), '0002-01-01');
  assert.equal(fromDayNumber(toDayNumber('2026-10-01')), '2026-10-01');
});

test('区间天数含首尾', () => {
  assert.equal(daysBetween('2026-01-01', '2026-12-31') + 1, 365);
  assert.equal(daysBetween('2024-01-01', '2024-12-31') + 1, 366);
  assert.equal(daysBetween('2026-10-11', '2026-10-01'), -10);
});

test('ISO 星期与中文名', () => {
  assert.equal(isoWeekday('2026-11-30'), 1);
  assert.equal(isoWeekday('2026-12-05'), 6);
  assert.equal(isoWeekday('2026-12-06'), 7);
  assert.equal(isoWeekday('0001-01-01'), 1);
  assert.equal(weekdayName(1), '周一');
  assert.equal(weekdayName(7), '周日');
  assert.equal(yearOf('2026-10-01'), 2026);
});

test('北京时间今天：UTC 16:00 之后已经是第二天', () => {
  assert.equal(beijingToday(new Date('2026-12-31T15:59:59Z')), '2026-12-31');
  assert.equal(beijingToday(new Date('2026-12-31T16:00:00Z')), '2027-01-01');
});
