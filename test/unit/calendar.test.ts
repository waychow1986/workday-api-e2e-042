import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calendar, YearNotRecordedError, type YearSource, type EntryType } from '../../src/domain/calendar.js';

type Data = Record<number, Record<string, [EntryType, string]>>;
function source(data: Data): YearSource & { loads: number[] } {
  const loads: number[] = [];
  return {
    loads,
    async load(year: number) {
      loads.push(year);
      const y = data[year];
      if (!y) return { recorded: false, entries: new Map() };
      return { recorded: true, entries: new Map(Object.entries(y).map(([d, [type, holidayName]]) => [d, { type, holidayName }])) };
    },
  };
}

// 2026 年（节选）：国庆 10-01..10-07 放假，10-10（周六）调休；另把 10-17（周六）录成放假测试优先级
const Y2026: Data[number] = {
  '2026-09-20': ['adjusted_workday', '国庆节'],
  '2026-10-01': ['holiday', '国庆节'], '2026-10-02': ['holiday', '国庆节'], '2026-10-03': ['holiday', '国庆节'],
  '2026-10-04': ['holiday', '国庆节'], '2026-10-05': ['holiday', '国庆节'], '2026-10-06': ['holiday', '国庆节'],
  '2026-10-07': ['holiday', '国庆节'], '2026-10-10': ['adjusted_workday', '国庆节'], '2026-10-17': ['holiday', '测试节'],
};

test('FR-001 四种类型', async () => {
  const cal = new Calendar(source({ 2026: Y2026 }));
  assert.deepEqual(await cal.classifyDay('2026-12-01'), { date: '2026-12-01', weekday: 2, weekdayName: '周二', isWorkday: true, type: 'workday', typeName: '普通工作日', holidayName: null });
  assert.deepEqual(await cal.classifyDay('2026-12-05'), { date: '2026-12-05', weekday: 6, weekdayName: '周六', isWorkday: false, type: 'weekend', typeName: '周末', holidayName: null });
  assert.deepEqual(await cal.classifyDay('2026-10-01'), { date: '2026-10-01', weekday: 4, weekdayName: '周四', isWorkday: false, type: 'holiday', typeName: '节假日放假', holidayName: '国庆节' });
  assert.deepEqual(await cal.classifyDay('2026-10-10'), { date: '2026-10-10', weekday: 6, weekdayName: '周六', isWorkday: true, type: 'adjusted_workday', typeName: '调休上班', holidayName: '国庆节' });
  // 周六录成放假 → holiday
  assert.equal((await cal.classifyDay('2026-10-17')).type, 'holiday');
});

test('已录入但没有任何条目的年份按周规则回答', async () => {
  const cal = new Calendar(source({ 2030: {} }));
  assert.equal((await cal.classifyDay('2030-01-07')).type, 'workday');
  assert.equal((await cal.classifyDay('2030-01-05')).type, 'weekend');
});

test('未录入年份报错（FR-005）', async () => {
  const cal = new Calendar(source({ 2026: Y2026 }));
  await assert.rejects(cal.classifyDay('2027-01-04'), (e: unknown) => e instanceof YearNotRecordedError && e.years.join() === '2027' && e.date === '2027-01-04');
});

test('同一 Calendar 每年只加载一次', async () => {
  const src = source({ 2026: Y2026 });
  const cal = new Calendar(src);
  await cal.queryRange('2026-09-28', '2026-10-11');
  await cal.classifyDay('2026-10-01');
  assert.deepEqual(src.loads, [2026]);
});

test('区间含首尾，与逐日一致（AC7）', async () => {
  const cal = new Calendar(source({ 2026: Y2026 }));
  const r = await cal.queryRange('2026-09-28', '2026-10-11');
  assert.equal(r.length, 14);
  assert.equal(r[0]!.date, '2026-09-28');
  assert.equal(r[13]!.date, '2026-10-11');
  for (const d of r) assert.deepEqual(d, await cal.classifyDay(d.date));
  assert.equal(r.filter(d => d.isWorkday).length, 6);
});

test('区间跨两年都未录入时列出全部未录入年份（FR-024）', async () => {
  const cal = new Calendar(source({}));
  await assert.rejects(cal.queryRange('2026-12-28', '2027-01-05'), (e: unknown) => e instanceof YearNotRecordedError && e.years.join() === '2026,2027');
  const cal2 = new Calendar(source({ 2026: Y2026 }));
  await assert.rejects(cal2.queryRange('2026-12-28', '2027-01-05'), (e: unknown) => e instanceof YearNotRecordedError && e.years.join() === '2027');
});

test('next = nth(1)；放假前最后一个工作日的下一个工作日（AC8）', async () => {
  const cal = new Calendar(source({ 2026: Y2026 }));
  const next = await cal.findNthWorkday('2026-09-30', 1);
  assert.equal(next.result, '2026-10-08');
  assert.equal(next.skippedNonWorkdays, 7);
  assert.equal(next.resultDay.type, 'workday');
});

test('AC9：普通周一 N=3 → 周四；跨放假计入调休', async () => {
  const cal = new Calendar(source({ 2026: Y2026 }));
  const r = await cal.findNthWorkday('2026-11-30', 3);
  assert.equal(r.result, '2026-12-03');
  assert.equal(r.skippedNonWorkdays, 0);
  // 09-30 起：10-08(1) 10-09(2) 10-10 调休(3)
  const r2 = await cal.findNthWorkday('2026-09-30', 3);
  assert.equal(r2.result, '2026-10-10');
  assert.equal(r2.resultDay.type, 'adjusted_workday');
  assert.equal(r2.skippedNonWorkdays, 7);
});

test('FR-034：给出日期所在年份未录入不影响推算', async () => {
  const cal = new Calendar(source({ 2025: {} }));
  const r = await cal.findNthWorkday('2024-12-31', 1);
  assert.equal(r.result, '2025-01-01');
});

test('AC10：数到未录入年份停止，只报那一年', async () => {
  const cal = new Calendar(source({ 2026: Y2026 }));
  await assert.rejects(cal.findNthWorkday('2026-12-28', 4), (e: unknown) => e instanceof YearNotRecordedError && e.years.join() === '2027');
  // S2：结果之后的日期不要求已录入
  const ok = await cal.findNthWorkday('2026-12-28', 3);
  assert.equal(ok.result, '2026-12-31');
});

test('一整年都录成放假时推算止于下一未录入年份', async () => {
  const all: Data[number] = {};
  for (let m = 1; m <= 12; m++) for (let d = 1; d <= 31; d++) {
    const s = `2028-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s)) all[s] = ['holiday', '全年'];
  }
  const cal = new Calendar(source({ 2028: all }));
  await assert.rejects(cal.findNthWorkday('2027-12-31', 1), (e: unknown) => e instanceof YearNotRecordedError && e.years.join() === '2029');
});
