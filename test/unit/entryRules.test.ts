import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEntry, type EntryInput } from '../../src/domain/entryRules.js';

const Y = 2026;
const none = new Set<string>();

function codes(input: EntryInput, existing = none, editing?: string) {
  const r = validateEntry(Y, input, existing, editing);
  return 'problems' in r ? r.problems.map(p => p.code) : [];
}

test('合法：一天、一段、名称去首尾空白', () => {
  const r = validateEntry(Y, { start: '2026-10-01', end: '2026-10-07', type: 'holiday', holidayName: '  国庆节 ' }, none);
  assert.ok('ok' in r);
  if ('ok' in r) {
    assert.equal(r.days.length, 7);
    assert.equal(r.days[0], '2026-10-01');
    assert.equal(r.holidayName, '国庆节');
  }
  const one = validateEntry(Y, { start: '2026-10-10', end: null, type: 'adjusted_workday', holidayName: '国庆节' }, none);
  assert.ok('ok' in one && one.days.length === 1);
  const empty = validateEntry(Y, { start: '2026-10-10', end: '', type: 'adjusted_workday', holidayName: '国庆节' }, none);
  assert.ok('ok' in empty && empty.days.length === 1);
});

test('DATE_REQUIRED / DATE_INVALID', () => {
  assert.deepEqual(codes({ start: '', type: 'holiday', holidayName: '元旦' }), ['DATE_REQUIRED']);
  assert.deepEqual(codes({ start: undefined, type: 'holiday', holidayName: '元旦' }), ['DATE_REQUIRED']);
  const r = validateEntry(Y, { start: '2026-02-30', type: 'holiday', holidayName: '元旦' }, none);
  assert.ok('problems' in r);
  if ('problems' in r) assert.deepEqual(r.problems[0], { code: 'DATE_INVALID', message: '日期不对：2026-02-30。' });
  assert.deepEqual(codes({ start: '2026-02-01', end: 'x', type: 'holiday', holidayName: '元旦' }), ['DATE_INVALID']);
});

test('DATE_OUT_OF_YEAR 与 END_BEFORE_START', () => {
  const r = validateEntry(Y, { start: '2026-12-31', end: '2027-01-02', type: 'holiday', holidayName: '元旦' }, none);
  assert.ok('problems' in r);
  if ('problems' in r) assert.deepEqual(r.problems, [{ code: 'DATE_OUT_OF_YEAR', message: '日期必须在 2026 年内。其他年份请到该年的页面录入。' }]);
  assert.deepEqual(codes({ start: '2026-10-07', end: '2026-10-01', type: 'holiday', holidayName: '国庆节' }), ['END_BEFORE_START']);
});

test('ADJUSTED_WORKDAY_NOT_WEEKEND 列出全部工作日，文字只列前 3 个', () => {
  const r = validateEntry(Y, { start: '2026-11-30', end: '2026-12-05', type: 'adjusted_workday', holidayName: '测试' }, none);
  assert.ok('problems' in r);
  if ('problems' in r) {
    const p = r.problems[0]!;
    assert.equal(p.code, 'ADJUSTED_WORKDAY_NOT_WEEKEND');
    assert.deepEqual(p.dates, ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    assert.equal(p.message, '调休上班只能录在周六或周日；2026-11-30、2026-12-01、2026-12-02 等 本来就是工作日。');
  }
  const two = validateEntry(Y, { start: '2026-11-30', end: '2026-12-01', type: 'adjusted_workday', holidayName: '测试' }, none);
  if ('problems' in two) assert.equal(two.problems[0]!.message, '调休上班只能录在周六或周日；2026-11-30、2026-12-01 本来就是工作日。');
  // 节假日放假可以录在周末
  assert.deepEqual(codes({ start: '2026-12-05', type: 'holiday', holidayName: '测试' }), []);
});

test('DUPLICATE_DATE；修改时排除自身', () => {
  const existing = new Set(['2026-10-01', '2026-10-02']);
  const r = validateEntry(Y, { start: '2026-09-30', end: '2026-10-02', type: 'holiday', holidayName: '国庆节' }, existing);
  assert.ok('problems' in r);
  if ('problems' in r) {
    assert.deepEqual(r.problems[0], {
      code: 'DUPLICATE_DATE', dates: ['2026-10-01', '2026-10-02'],
      message: '2026-10-01、2026-10-02 已经录过，同一天只能有一条。请直接修改那一条。',
    });
  }
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '中秋节' }, existing, '2026-10-01'), []);
  assert.deepEqual(codes({ start: '2026-10-02', type: 'holiday', holidayName: '中秋节' }, existing, '2026-10-01'), ['DUPLICATE_DATE']);
});

test('TYPE_INVALID 与名称规则（10 个字按码点）', () => {
  assert.deepEqual(codes({ start: '2026-10-01', type: 'rest', holidayName: '国庆节' }), ['TYPE_INVALID']);
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '   ' }), ['NAME_REQUIRED']);
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '一二三四五六七八九十' }), []);
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '一二三四五六七八九十一' }), ['NAME_TOO_LONG']);
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '😀😀😀😀😀😀😀😀😀😀' }), []);
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '国庆\n节' }), ['NAME_INVALID']);
  assert.deepEqual(codes({ start: '2026-10-01', type: 'holiday', holidayName: '国庆\u0007' }), ['NAME_INVALID']);
});

test('同一次请求收集多条问题（原型“录入出错”状态）', () => {
  const existing = new Set(['2026-12-01']);
  assert.deepEqual(
    codes({ start: '2026-11-30', end: '2026-12-01', type: 'adjusted_workday', holidayName: '公司年会补班调休安排说明' }, existing),
    ['ADJUSTED_WORKDAY_NOT_WEEKEND', 'DUPLICATE_DATE', 'NAME_TOO_LONG'],
  );
});
