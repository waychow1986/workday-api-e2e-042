import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, seedPublished, type TestEnv } from '../helpers/testApp.js';

let env: TestEnv;

before(async () => {
  env = await createTestEnv();
  await seedPublished(env.pool, 2026, [
    ['2026-09-20', 'adjusted_workday', '国庆节'],
    ['2026-10-01', 'holiday', '国庆节'], ['2026-10-02', 'holiday', '国庆节'], ['2026-10-03', 'holiday', '国庆节'],
    ['2026-10-04', 'holiday', '国庆节'], ['2026-10-05', 'holiday', '国庆节'], ['2026-10-06', 'holiday', '国庆节'],
    ['2026-10-07', 'holiday', '国庆节'], ['2026-10-10', 'adjusted_workday', '国庆节'],
  ]);
  // 2025：已录入、0 条（FR-077 保存的空年份）
  await seedPublished(env.pool, 2025, []);
  // 2028：只有草稿，从未保存（仍是未录入）
  await env.pool.query('INSERT INTO schedule_year (year, published, has_draft, draft_revision) VALUES (2028, false, true, 3)');
  await env.pool.query(`INSERT INTO draft_entry (day, year, type, holiday_name) VALUES ('2028-01-03', 2028, 'holiday', '元旦')`);
});
after(async () => env.close());

async function get(url: string, headers: Record<string, string> = {}) {
  const res = await env.app.inject({ method: 'GET', url, headers });
  return { status: res.statusCode, body: res.json(), headers: res.headers };
}

describe('单日查询', () => {
  test('AC1 普通工作日；AC11 不带任何凭据；响应不缓存', async () => {
    const r = await get('/api/days/2026-12-01');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { date: '2026-12-01', weekday: 2, weekdayName: '周二', isWorkday: true, type: 'workday', typeName: '普通工作日', holidayName: null });
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.match(String(r.headers['content-type']), /application\/json; charset=utf-8/);
  });
  test('编码过的地址命中查询接口时同样不缓存', async () => {
    const r = await get('/%61pi/days/2026-12-01');
    assert.equal(r.status, 200);
    assert.equal(r.body.isWorkday, true);
    assert.equal(r.headers['cache-control'], 'no-store');
  });
  test('AC2 周末', async () => {
    const r = await get('/api/days/2026-12-05');
    assert.equal(r.body.isWorkday, false);
    assert.equal(r.body.type, 'weekend');
  });
  test('节假日放假与调休上班带节日名称', async () => {
    let r = await get('/api/days/2026-10-01');
    assert.deepEqual([r.body.isWorkday, r.body.type, r.body.typeName, r.body.holidayName], [false, 'holiday', '节假日放假', '国庆节']);
    r = await get('/api/days/2026-10-10');
    assert.deepEqual([r.body.isWorkday, r.body.type, r.body.typeName, r.body.holidayName], [true, 'adjusted_workday', '调休上班', '国庆节']);
  });
  test('AC6 未录入年份；只有草稿的年份仍是未录入', async () => {
    let r = await get('/api/days/2027-01-04');
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, { error: { code: 'YEAR_NOT_RECORDED', message: '2027 年安排未录入，无法判断 2027-01-04 是不是工作日。', years: [2027] } });
    r = await get('/api/days/2028-01-03');
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, 'YEAR_NOT_RECORDED');
    assert.equal(r.headers['cache-control'], 'no-store');
  });
  test('已录入但 0 条的年份按周规则回答', async () => {
    assert.equal((await get('/api/days/2025-01-06')).body.type, 'workday');
    assert.equal((await get('/api/days/2025-01-04')).body.type, 'weekend');
    assert.equal((await get('/api/days?start=2025-01-01&end=2025-01-07')).body.count, 7);
    assert.equal((await get('/api/workdays/next?date=2025-01-03')).body.result, '2025-01-06');
  });
  test('AC13 日期不合法', async () => {
    let r = await get('/api/days/2026-02-30');
    assert.equal(r.status, 400);
    assert.deepEqual(r.body.error, { code: 'INVALID_DATE', message: '日期不存在：2026-02-30。', field: 'date', value: '2026-02-30' });
    r = await get('/api/days/' + encodeURIComponent('明天'));
    assert.equal(r.status, 400);
    assert.equal(r.body.error.value, '明天');
    r = await get('/api/days/2026%2F10%2F01');
    assert.equal(r.body.error.code, 'INVALID_DATE');
    r = await get('/api/days/');
    assert.equal(r.status, 400);
    assert.deepEqual([r.body.error.code, r.body.error.field], ['INVALID_DATE', 'start']);
    assert.ok(!('isWorkday' in r.body));
  });
});

describe('区间查询', () => {
  test('AC7 每天与单查一致，含首尾，附汇总', async () => {
    const r = await get('/api/days?start=2026-09-28&end=2026-10-11');
    assert.equal(r.status, 200);
    assert.equal(r.body.start, '2026-09-28');
    assert.equal(r.body.end, '2026-10-11');
    assert.equal(r.body.count, 14);
    assert.equal(r.body.days.length, 14);
    assert.equal(r.body.workdayCount, 6);
    for (const d of r.body.days) assert.deepEqual(d, (await get('/api/days/' + d.date)).body);
  });
  test('AC7 跨到未录入年份：不返回任何一天', async () => {
    const r = await get('/api/days?start=2026-12-28&end=2027-01-05');
    assert.equal(r.status, 404);
    assert.deepEqual(r.body.error.years, [2027]);
    assert.ok(!('days' in r.body));
  });
  test('错误：缺参数、先后、过长', async () => {
    assert.equal((await get('/api/days?end=2026-10-01')).body.error.field, 'start');
    assert.equal((await get('/api/days?start=2026-10-11&end=2026-10-01')).body.error.code, 'START_AFTER_END');
    const l = await get('/api/days?start=2026-01-01&end=2027-03-01');
    assert.deepEqual(l.body.error, { code: 'RANGE_TOO_LONG', message: '区间共 425 天，单次最多查 366 天。', days: 425, maxDays: 366 });
    assert.equal((await get('/api/days?start=2026-01-01&start=2026-01-02&end=2026-01-05')).body.error.code, 'INVALID_DATE');
  });
});

describe('工作日推算', () => {
  test('AC8 放假前最后一个工作日 → 放假后第一个工作日', async () => {
    const r = await get('/api/workdays/next?date=2026-09-30');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ['from', 'result', 'resultDay', 'skippedNonWorkdays']);
    assert.equal(r.body.from, '2026-09-30');
    assert.equal(r.body.result, '2026-10-08');
    assert.equal(r.body.skippedNonWorkdays, 7);
    assert.equal(r.body.resultDay.isWorkday, true);
  });
  test('AC9 周一 N=3 → 周四；N=1 = next；跨放假计入调休', async () => {
    let r = await get('/api/workdays/nth?date=2026-11-30&n=3');
    assert.deepEqual([r.body.from, r.body.n, r.body.result, r.body.skippedNonWorkdays], ['2026-11-30', 3, '2026-12-03', 0]);
    const n1 = await get('/api/workdays/nth?date=2026-11-30&n=1');
    const next = await get('/api/workdays/next?date=2026-11-30');
    assert.equal(n1.body.result, next.body.result);
    assert.deepEqual(n1.body.resultDay, next.body.resultDay);
    r = await get('/api/workdays/nth?date=2026-09-30&n=3');
    assert.equal(r.body.result, '2026-10-10');
    assert.equal(r.body.resultDay.type, 'adjusted_workday');
  });
  test('AC10 推算用到未录入年份', async () => {
    const r = await get('/api/workdays/nth?date=2026-12-28&n=5');
    assert.equal(r.status, 404);
    assert.deepEqual(r.body.error, { code: 'YEAR_NOT_RECORDED', message: '推算要用到 2027 年的日期，该年安排未录入，无法给出结果。', years: [2027] });
    assert.equal((await get('/api/workdays/next?date=2026-12-31')).body.error.code, 'YEAR_NOT_RECORDED');
  });
  test('FR-034 给出日期所在年份未录入不影响', async () => {
    const r = await get('/api/workdays/next?date=2024-12-31');
    assert.equal(r.status, 200);
    assert.equal(r.body.result, '2025-01-01');
  });
  test('FR-032 N 不合法；日期不合法', async () => {
    for (const n of ['0', '-1', '1.5', '367', 'abc', '']) {
      const r = await get('/api/workdays/nth?date=2026-11-30&n=' + encodeURIComponent(n));
      assert.equal(r.status, 400, n);
      assert.equal(r.body.error.code, 'INVALID_N');
    }
    assert.equal((await get('/api/workdays/nth?date=2026-11-30')).body.error.code, 'INVALID_N');
    assert.equal((await get('/api/workdays/nth?date=bad&n=0')).body.error.code, 'INVALID_DATE');
    assert.equal((await get('/api/workdays/next')).body.error.code, 'INVALID_DATE');
  });
  test('从 9999-12-31 推算报未录入而不是出错', async () => {
    const r = await get('/api/workdays/next?date=9999-12-31');
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, 'YEAR_NOT_RECORDED');
  });
});

test('AC14 并发查询同一日期结果相同', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, () => get('/api/days/2026-10-05')));
  for (const r of results) assert.deepEqual(r.body, results[0]!.body);
});

test('未知路径返回 NOT_FOUND', async () => {
  const r = await get('/api/nope');
  assert.equal(r.status, 404);
  assert.equal(r.body.error.code, 'NOT_FOUND');
});

test('健康检查', async () => {
  const r = await get('/healthz');
  assert.deepEqual([r.status, r.body], [200, { status: 'ok' }]);
});
