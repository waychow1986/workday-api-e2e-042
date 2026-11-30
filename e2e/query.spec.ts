// 查询接口端到端用例（AC1、AC2、AC6–AC11、AC13、AC14）。
import { expect, test, type APIRequestContext } from '@playwright/test';
import { anonymousApi, D, maintainerApi, QUERY_FIXTURE, setPublished, U, Y } from './support/fixtures.js';

let anon: APIRequestContext;
let admin: APIRequestContext;

test.beforeAll(async () => {
  admin = await maintainerApi();
  await setPublished(admin, Y, QUERY_FIXTURE);
  anon = await anonymousApi();
});

test.afterAll(async () => {
  await setPublished(admin, Y, {});
  await admin.dispose();
  await anon.dispose();
});

async function get(path: string) {
  const r = await anon.get(path);
  return { status: r.status(), body: await r.json(), headers: r.headers() };
}

test('AC11 不带任何凭据调用四个端点都能拿到结果', async () => {
  for (const path of [`/api/days/${D(-6)}`, `/api/days?start=${D(-7)}&end=${D(-1)}`, `/api/workdays/next?date=${D(-7)}`, `/api/workdays/nth?date=${D(-7)}&n=2`]) {
    const r = await get(path);
    expect(r.status, path).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
  }
});

test('AC1 普通工作日、AC2 周末', async () => {
  const w = await get(`/api/days/${D(-6)}`);
  expect(w.body).toEqual({ date: D(-6), weekday: 2, weekdayName: '周二', isWorkday: true, type: 'workday', typeName: '普通工作日', holidayName: null });
  const s = await get(`/api/days/${D(-2)}`);
  expect(s.body).toMatchObject({ date: D(-2), weekday: 6, isWorkday: false, type: 'weekend', holidayName: null });
});

test('节假日放假与调休上班带节日名称', async () => {
  expect((await get(`/api/days/${D(2)}`)).body).toMatchObject({ isWorkday: false, type: 'holiday', typeName: '节假日放假', holidayName: '测试节' });
  expect((await get(`/api/days/${D(12)}`)).body).toMatchObject({ isWorkday: true, type: 'adjusted_workday', typeName: '调休上班', holidayName: '测试节' });
});

test('AC6 未录入年份：明确提示，不给结论', async () => {
  const r = await get(`/api/days/${U}-01-04`);
  expect(r.status).toBe(404);
  expect(r.body.error.code).toBe('YEAR_NOT_RECORDED');
  expect(r.body.error.years).toEqual([U]);
  expect(r.body.error.message).toContain(`${U} 年安排未录入`);
  expect(r.body).not.toHaveProperty('isWorkday');
});

test('AC7 区间结果与逐日单查一致；跨到未录入年份时整体报未录入', async () => {
  const r = await get(`/api/days?start=${D(-7)}&end=${D(13)}`);
  expect(r.status).toBe(200);
  expect(r.body.count).toBe(21);
  expect(r.body.days).toHaveLength(21);
  for (const d of r.body.days) expect(d).toEqual((await get(`/api/days/${d.date}`)).body);
  const x = await get(`/api/days?start=${Y}-12-30&end=${U}-01-02`);
  expect(x.status).toBe(404);
  expect(x.body.error.code).toBe('YEAR_NOT_RECORDED');
  expect(x.body.error.years).toEqual([U]);
  expect(x.body).not.toHaveProperty('days');
});

test('AC8 放假前最后一个工作日的下一个工作日是放假后第一个工作日', async () => {
  const r = await get(`/api/workdays/next?date=${D(1)}`);
  expect(r.body).toMatchObject({ from: D(1), result: D(7), skippedNonWorkdays: 5 });
  expect(r.body.resultDay.isWorkday).toBe(true);
});

test('AC9 第 N 个工作日：周一 N=3 → 周四；N=1 与 next 相同；计入调休、跳过周末', async () => {
  expect((await get(`/api/workdays/nth?date=${D(-7)}&n=3`)).body).toMatchObject({ from: D(-7), n: 3, result: D(-4) });
  const n1 = await get(`/api/workdays/nth?date=${D(-7)}&n=1`);
  const next = await get(`/api/workdays/next?date=${D(-7)}`);
  expect(n1.body.result).toBe(next.body.result);
  expect(n1.body.resultDay).toEqual(next.body.resultDay);
  const r = await get(`/api/workdays/nth?date=${D(10)}&n=3`);
  expect(r.body).toMatchObject({ result: D(14), skippedNonWorkdays: 1 });
});

test('AC10 推算用到未录入年份时不给结果', async () => {
  const r = await get(`/api/workdays/nth?date=${Y}-12-28&n=10`);
  expect(r.status).toBe(404);
  expect(r.body.error.code).toBe('YEAR_NOT_RECORDED');
  expect(r.body.error.years).toEqual([U]);
  expect(r.body).not.toHaveProperty('result');
});

test('AC13 日期不合法；FR-032 N 不合法', async () => {
  for (const bad of [`${Y}-02-30`, encodeURIComponent('明天'), `${Y}1001`]) {
    const r = await get(`/api/days/${bad}`);
    expect(r.status, bad).toBe(400);
    expect(r.body.error.code).toBe('INVALID_DATE');
    expect(r.body).not.toHaveProperty('isWorkday');
  }
  expect((await get('/api/days?start=&end=')).body.error).toMatchObject({ code: 'INVALID_DATE', field: 'start' });
  for (const n of ['0', '367', '1.5', 'abc']) {
    const r = await get(`/api/workdays/nth?date=${D(-7)}&n=${n}`);
    expect(r.status, n).toBe(400);
    expect(r.body.error.code).toBe('INVALID_N');
  }
  expect((await get(`/api/days?start=${D(5)}&end=${D(1)}`)).body.error.code).toBe('START_AFTER_END');
  expect((await get(`/api/days?start=${Y}-01-01&end=${U}-03-01`)).body.error.code).toBe('RANGE_TOO_LONG');
});

test('AC14 两个调用方同一时刻查询同一日期结论相同', async () => {
  const other = await anonymousApi();
  try {
    const calls = [];
    for (let i = 0; i < 20; i++) {
      calls.push(anon.get(`/api/days/${D(3)}`).then(r => r.json()));
      calls.push(other.get(`/api/days/${D(3)}`).then(r => r.json()));
    }
    const all = await Promise.all(calls);
    for (const b of all) expect(b).toEqual(all[0]);
    expect(all[0]).toMatchObject({ type: 'holiday', holidayName: '测试节' });
  } finally {
    await other.dispose();
  }
});
