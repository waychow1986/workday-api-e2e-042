import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { createTestEnv, login, type TestEnv } from '../helpers/testApp.js';

let env: TestEnv;
let wang: string; // 王磊的 Cookie
let li: string; // 李敏的 Cookie

before(async () => {
  env = await createTestEnv(); // 今天 = 2026-11-30（北京时间），可新建 2025–2028
  wang = await login(env.app, 'wanglei');
  li = await login(env.app, 'limin');
});
after(async () => env.close());

async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string | null, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const res = await env.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: res.body ? res.json() : undefined };
}
const view = (y: number, c = wang) => call('GET', `/admin/api/years/${y}`, c);
const add = (y: number, body: object, c = wang) => call('POST', `/admin/api/years/${y}/draft/entries`, c, body);
const put = (y: number, date: string, body: object, c = wang) => call('PUT', `/admin/api/years/${y}/draft/entries/${date}`, c, body);
const del = (y: number, date: string, c = wang) => call('DELETE', `/admin/api/years/${y}/draft/entries/${date}`, c);
const discard = (y: number, rev: number, c = wang) => call('DELETE', `/admin/api/years/${y}/draft?draftRevision=${rev}`, c);
const publish = (y: number, rev: number, extra: object = {}, c = wang) => call('POST', `/admin/api/years/${y}/publish`, c, { draftRevision: rev, ...extra });
const q = async (date: string) => (await call('GET', `/api/days/${date}`, null)).body;

describe('2026：首次录入、草稿不影响查询、保存后生效（AC3、AC4、AC5、FR-002）', () => {
  test('未录入的年份视图', async () => {
    const r = await view(2026);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, {
      year: 2026, status: 'unrecorded', creatable: true, hasDraft: false, draftRevision: 0, pendingChangeCount: 0,
      lastSavedBy: null, lastSavedAt: null, counts: { total: 0, holidayDays: 0, adjustedWorkdays: 0 }, entries: [],
    });
  });

  test('录入一段放假 + 一天调休，草稿中查询仍是未录入', async () => {
    let r = await add(2026, { start: '2026-10-01', end: '2026-10-07', type: 'holiday', holidayName: '国庆节' });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'draft');
    assert.equal(r.body.hasDraft, true);
    assert.equal(r.body.draftRevision, 1);
    assert.equal(r.body.pendingChangeCount, 7);
    assert.ok(r.body.entries.every((e: { draftState: string }) => e.draftState === 'added'));
    r = await add(2026, { start: '2026-10-10', end: null, type: 'adjusted_workday', holidayName: '国庆节' });
    assert.equal(r.body.draftRevision, 2);
    assert.deepEqual(r.body.counts, { total: 8, holidayDays: 7, adjustedWorkdays: 1 });
    assert.equal((await q('2026-10-01')).error.code, 'YEAR_NOT_RECORDED');
  });

  test('首次保存：已录入，查询立即按新安排返回', async () => {
    const v = (await view(2026)).body;
    env.clock.now = new Date('2026-11-30T07:40:00Z');
    const r = await publish(2026, v.draftRevision);
    assert.equal(r.status, 200);
    assert.equal(r.body.kind, 'first_save');
    assert.equal(r.body.changeCount, 8);
    assert.equal(typeof r.body.batchId, 'number');
    assert.equal(r.body.year.status, 'recorded');
    assert.equal(r.body.year.hasDraft, false);
    assert.equal(r.body.year.lastSavedBy, '王磊');
    assert.equal(r.body.year.lastSavedAt, '2026-11-30T15:40:00+08:00');
    const h = await q('2026-10-01');
    assert.deepEqual([h.isWorkday, h.type, h.holidayName], [false, 'holiday', '国庆节']);
    const w = await q('2026-10-10');
    assert.deepEqual([w.isWorkday, w.type, w.holidayName], [true, 'adjusted_workday', '国庆节']);
    assert.equal((await q('2026-12-01')).type, 'workday');
  });

  test('AC5：修改名称、删除、补录 → 草稿标记 → 保存后按新安排', async () => {
    let r = await put(2026, '2026-10-07', { date: '2026-10-07', type: 'holiday', holidayName: '中秋节' });
    assert.equal(r.status, 200);
    const mod = r.body.entries.find((e: { date: string }) => e.date === '2026-10-07');
    assert.deepEqual(mod, { date: '2026-10-07', weekday: 3, type: 'holiday', holidayName: '中秋节', draftState: 'modified', published: { type: 'holiday', holidayName: '国庆节' } });
    r = await del(2026, '2026-10-10');
    const gone = r.body.entries.find((e: { date: string }) => e.date === '2026-10-10');
    assert.equal(gone.draftState, 'deleted');
    assert.deepEqual(r.body.counts, { total: 7, holidayDays: 7, adjustedWorkdays: 0 });
    r = await add(2026, { start: '2026-12-31', type: 'holiday', holidayName: '元旦' });
    assert.equal(r.body.pendingChangeCount, 3);
    assert.equal(r.body.status, 'recorded');
    // 草稿不影响查询
    assert.equal((await q('2026-10-07')).holidayName, '国庆节');
    assert.equal((await q('2026-10-10')).type, 'adjusted_workday');
    assert.equal((await q('2026-12-31')).type, 'workday');
    const list = (await call('GET', '/admin/api/years', wang)).body;
    const y26 = list.years.find((y: { year: number }) => y.year === 2026);
    assert.equal(y26.hasUnsavedChanges, true);
    assert.equal(y26.countsIncludeDraft, true);
    const p = await publish(2026, r.body.draftRevision);
    assert.equal(p.body.kind, 'update');
    assert.equal(p.body.changeCount, 3);
    assert.equal((await q('2026-10-07')).holidayName, '中秋节');
    assert.equal((await q('2026-10-10')).type, 'weekend');
    const nye = await q('2026-12-31');
    assert.deepEqual([nye.type, nye.holidayName], ['holiday', '元旦']);
  });

  test('FR-076：没有未保存修改时不能保存', async () => {
    const v = (await view(2026)).body;
    const r = await publish(2026, v.draftRevision);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'NOTHING_TO_SAVE');
  });

  test('改了又改回原样：pendingChangeCount 为 0，不能保存', async () => {
    await put(2026, '2026-10-07', { date: '2026-10-07', type: 'holiday', holidayName: '国庆节' });
    const r = await put(2026, '2026-10-07', { date: '2026-10-07', type: 'holiday', holidayName: '中秋节' });
    assert.equal(r.body.pendingChangeCount, 0);
    assert.equal(r.body.hasDraft, true);
    assert.equal((await publish(2026, r.body.draftRevision)).body.error.code, 'NOTHING_TO_SAVE');
    const list = (await call('GET', '/admin/api/years', wang)).body;
    assert.equal(list.years.find((y: { year: number }) => y.year === 2026).hasUnsavedChanges, false);
  });

  test('修改日期 = 删旧加新；ENTRY_NOT_FOUND', async () => {
    let r = await put(2026, '2026-12-31', { date: '2026-12-30', type: 'holiday', holidayName: '元旦' });
    assert.equal(r.status, 200);
    const states = Object.fromEntries(r.body.entries.map((e: { date: string; draftState: string }) => [e.date, e.draftState]));
    assert.equal(states['2026-12-31'], 'deleted');
    assert.equal(states['2026-12-30'], 'added');
    r = await put(2026, '2026-06-01', { date: '2026-06-01', type: 'holiday', holidayName: 'x' });
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, 'ENTRY_NOT_FOUND');
    assert.equal((await del(2026, '2026-06-01')).body.error.code, 'ENTRY_NOT_FOUND');
    const v = (await view(2026)).body;
    assert.equal((await discard(2026, v.draftRevision)).status, 200);
  });
});

describe('录入校验（FR-073）', () => {
  test('ENTRY_INVALID 返回全部问题，不改草稿', async () => {
    const before = (await view(2026)).body;
    const r = await add(2026, { start: '2026-11-30', end: '2026-12-01', type: 'adjusted_workday', holidayName: '公司年会补班调休安排说明' });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'ENTRY_INVALID');
    assert.deepEqual(r.body.error.problems.map((p: { code: string }) => p.code), ['ADJUSTED_WORKDAY_NOT_WEEKEND', 'NAME_TOO_LONG']);
    const dup = await add(2026, { start: '2026-10-01', type: 'holiday', holidayName: '国庆节' });
    assert.equal(dup.body.error.problems[0].code, 'DUPLICATE_DATE');
    const after = (await view(2026)).body;
    assert.deepEqual(after, before);
  });

  test('请求体格式不对', async () => {
    assert.equal((await add(2026, { start: 20261001, type: 'holiday', holidayName: 'x' })).status, 400);
    assert.equal((await add(2026, { start: '2026-10-01', type: 'holiday', holidayName: 'x', extra: true })).status, 400);
    const form = await env.app.inject({ method: 'POST', url: '/admin/api/years/2026/draft/entries', headers: { cookie: wang, 'content-type': 'text/plain' }, payload: 'x' });
    assert.equal(form.statusCode, 400);
    assert.equal((await view(26 as unknown as number)).status, 400);
    assert.equal((await call('GET', '/admin/api/years/abcd', wang)).body.error.code, 'INVALID_YEAR');
  });
});

describe('可新建范围与年份状态（FR-060–FR-062、FR-077、FR-078、BR-2）', () => {
  test('范围外的年份不可操作（YEAR_NOT_CREATABLE），视图 creatable=false', async () => {
    const v = await view(2030);
    assert.equal(v.body.creatable, false);
    assert.equal((await add(2030, { start: '2030-01-01', type: 'holiday', holidayName: '元旦' })).body.error.code, 'YEAR_NOT_CREATABLE');
    assert.equal((await publish(2030, 0, { confirmEmpty: true })).body.error.code, 'YEAR_NOT_CREATABLE');
    assert.equal((await env.pool.query('SELECT count(*)::int AS n FROM schedule_year WHERE year = 2030')).rows[0].n, 0);
    // 放弃不返回 YEAR_NOT_CREATABLE
    const d = await discard(2030, 0);
    assert.equal(d.status, 200);
    assert.equal(d.body.hasDraft, false);
  });

  test('FR-077：首次保存 0 条需再确认；确认后为已录入，查询按周规则回答', async () => {
    let r = await publish(2025, 0);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'EMPTY_YEAR_CONFIRM_REQUIRED');
    assert.equal((await q('2025-03-03')).error.code, 'YEAR_NOT_RECORDED');
    r = await publish(2025, 0, { confirmEmpty: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.kind, 'first_save');
    assert.equal(r.body.changeCount, 0);
    assert.equal((await q('2025-03-03')).type, 'workday');
    assert.equal((await q('2025-03-01')).type, 'weekend');
    assert.equal((await call('GET', '/api/days?start=2025-03-01&end=2025-03-07', null)).body.workdayCount, 5);
    assert.equal((await call('GET', '/api/workdays/nth?date=2025-03-01&n=2', null)).body.result, '2025-03-04');
  });

  test('BR-2：已录入年份删光后仍是已录入', async () => {
    let r = await add(2025, { start: '2025-01-01', type: 'holiday', holidayName: '元旦' });
    let p = await publish(2025, r.body.draftRevision);
    assert.equal(p.status, 200);
    r = await del(2025, '2025-01-01');
    p = await publish(2025, r.body.draftRevision);
    assert.equal(p.status, 200);
    assert.equal(p.body.year.status, 'recorded');
    assert.equal((await q('2025-01-01')).type, 'workday');
  });

  test('FR-078：放弃从未保存过的年份 → 未录入，行保留且版本号增加', async () => {
    let r = await add(2027, { start: '2027-01-01', type: 'holiday', holidayName: '元旦' });
    const rev = r.body.draftRevision;
    r = await discard(2027, rev);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'unrecorded');
    assert.equal(r.body.hasDraft, false);
    assert.equal(r.body.draftRevision, rev + 1);
    assert.deepEqual(r.body.entries, []);
    const row = (await env.pool.query('SELECT draft_revision FROM schedule_year WHERE year = 2027')).rows[0];
    assert.equal(Number(row.draft_revision), rev + 1);
    assert.equal((await q('2027-01-01')).error.code, 'YEAR_NOT_RECORDED');
    // 年份列表不列出 unrecorded 的年份
    const list = (await call('GET', '/admin/api/years', wang)).body;
    assert.ok(!list.years.some((y: { year: number }) => y.year === 2027));
    // 没有草稿时放弃：200，不改版本号
    const again = await discard(2027, rev + 1);
    assert.equal(again.status, 200);
    assert.equal(again.body.draftRevision, rev + 1);
  });

  test('FR-078：放弃已录入年份的草稿 → 恢复上次保存的样子', async () => {
    let r = await del(2026, '2026-10-01');
    r = await discard(2026, r.body.draftRevision);
    assert.equal(r.body.status, 'recorded');
    assert.equal(r.body.pendingChangeCount, 0);
    assert.ok(r.body.entries.some((e: { date: string; draftState: null }) => e.date === '2026-10-01' && e.draftState === null));
  });

  test('年份列表：状态、天数、按节日核对、可新建年份', async () => {
    await add(2028, { start: '2028-01-01', type: 'holiday', holidayName: '元旦' });
    const r = await call('GET', '/admin/api/years', wang);
    assert.equal(r.status, 200);
    assert.equal(r.body.today, '2026-11-30');
    assert.equal(r.body.thisYear, 2026);
    assert.deepEqual(r.body.creatableYears, [2027, 2028]);
    assert.deepEqual(r.body.years.map((y: { year: number; status: string }) => [y.year, y.status]), [[2028, 'draft'], [2026, 'recorded'], [2025, 'recorded']]);
    const y26 = r.body.years.find((y: { year: number }) => y.year === 2026);
    assert.deepEqual(y26.byHoliday, [{ name: '国庆节', holidayDays: 6, adjustedWorkdays: 0 }, { name: '中秋节', holidayDays: 1, adjustedWorkdays: 0 }, { name: '元旦', holidayDays: 1, adjustedWorkdays: 0 }]);
    assert.equal(y26.holidayDays, 8);
    assert.equal(y26.lastSavedBy, '王磊');
    const y28 = r.body.years[0];
    assert.deepEqual([y28.hasUnsavedChanges, y28.countsIncludeDraft, y28.lastSavedBy, y28.lastSavedAt, y28.holidayDays], [false, false, null, null, 1]);
  });
});

describe('共享草稿与版本号（S1、FR-076、FR-078）', () => {
  test('两名维护人交替改同一份草稿，改动都在；保存记在点保存的人名下', async () => {
    await add(2026, { start: '2026-05-01', type: 'holiday', holidayName: '劳动节' }, wang);
    const r = await add(2026, { start: '2026-05-02', type: 'holiday', holidayName: '劳动节' }, li);
    assert.equal(r.body.pendingChangeCount, 2);
    const p = await publish(2026, r.body.draftRevision, {}, li);
    assert.equal(p.status, 200);
    assert.equal(p.body.year.lastSavedBy, '李敏');
  });

  test('版本号过期时保存返回 DRAFT_CHANGED 并附最新视图', async () => {
    const a = await add(2026, { start: '2026-05-03', type: 'holiday', holidayName: '劳动节' }, wang);
    await add(2026, { start: '2026-05-04', type: 'holiday', holidayName: '劳动节' }, li);
    const r = await publish(2026, a.body.draftRevision, {}, wang);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'DRAFT_CHANGED');
    assert.equal(r.body.error.message, '这份草稿刚被其他维护人改过，请看一下最新内容后再保存。');
    assert.equal(r.body.error.year.pendingChangeCount, 2);
    assert.equal((await q('2026-05-03')).type, 'weekend'); // 周日，草稿未生效
    assert.equal((await discard(2026, r.body.error.year.draftRevision)).status, 200);
  });

  test('从未保存过的年份：A 看到版本 r → B 放弃 → B 新增 → A 带 r 保存被拒', async () => {
    let r = await add(2028, { start: '2028-01-03', type: 'holiday', holidayName: '元旦' }, wang);
    const seen = r.body.draftRevision;
    r = await discard(2028, seen, li);
    r = await add(2028, { start: '2028-01-04', type: 'holiday', holidayName: '测试' }, li);
    assert.notEqual(r.body.draftRevision, seen);
    const p = await publish(2028, seen, {}, wang);
    assert.equal(p.status, 409);
    assert.equal(p.body.error.code, 'DRAFT_CHANGED');
    assert.equal((await q('2028-01-04')).error.code, 'YEAR_NOT_RECORDED');
  });

  test('已录入年份同样的顺序也被拒', async () => {
    let r = await add(2026, { start: '2026-06-01', type: 'holiday', holidayName: '测试' }, wang);
    const seen = r.body.draftRevision;
    await discard(2026, seen, li);
    r = await add(2026, { start: '2026-06-02', type: 'holiday', holidayName: '测试' }, li);
    assert.equal((await publish(2026, seen, {}, wang)).body.error.code, 'DRAFT_CHANGED');
    // 放弃带过期版本号：DRAFT_CHANGED，草稿不变
    const d = await discard(2026, seen, wang);
    assert.equal(d.status, 409);
    assert.equal(d.body.error.code, 'DRAFT_CHANGED');
    const v = (await view(2026)).body;
    assert.ok(v.entries.some((e: { date: string; draftState: string }) => e.date === '2026-06-02' && e.draftState === 'added'));
    assert.equal((await discard(2026, v.draftRevision)).status, 200);
  });

  test('放弃缺少或非法的 draftRevision：400', async () => {
    assert.equal((await call('DELETE', '/admin/api/years/2026/draft', wang)).status, 400);
    assert.equal((await call('DELETE', '/admin/api/years/2026/draft?draftRevision=-1', wang)).status, 400);
    assert.equal((await call('POST', '/admin/api/years/2026/publish', wang, {})).status, 400);
    assert.equal((await call('POST', '/admin/api/years/2026/publish', wang, { draftRevision: 1.5 })).status, 400);
  });
});

describe('权限（AC12、FR-052）', () => {
  test('所有维护端点无会话时 401 且数据不变', async () => {
    const before = await env.pool.query('SELECT * FROM schedule_year ORDER BY year');
    const calls: Array<[Parameters<typeof call>[0], string, unknown?]> = [
      ['GET', '/admin/api/years'],
      ['GET', '/admin/api/years/2026'],
      ['POST', '/admin/api/years/2026/draft/entries', { start: '2026-07-01', type: 'holiday', holidayName: 'x' }],
      ['PUT', '/admin/api/years/2026/draft/entries/2026-10-02', { date: '2026-10-02', type: 'holiday', holidayName: 'x' }],
      ['DELETE', '/admin/api/years/2026/draft/entries/2026-10-02'],
      ['DELETE', '/admin/api/years/2026/draft?draftRevision=0'],
      ['POST', '/admin/api/years/2026/publish', { draftRevision: 0 }],
      ['GET', '/admin/api/history'],
    ];
    for (const [m, u, b] of calls) {
      const r = await call(m, u, null, b);
      assert.equal(r.status, 401, `${m} ${u}`);
      assert.equal(r.body.error.code, 'NOT_LOGGED_IN');
    }
    const afterRows = await env.pool.query('SELECT * FROM schedule_year ORDER BY year');
    assert.deepEqual(afterRows.rows, before.rows);
  });

  test('编码过的地址、带主机名的完整地址也要登录（AI 评审缺陷：守卫按原始地址判断被绕过）', async () => {
    // 先由维护人建一份草稿，确保“放弃草稿”“改/删条目”有对象可动
    const seeded = await add(2026, { start: '2026-07-06', type: 'holiday', holidayName: '评审复现' });
    assert.equal(seeded.status, 200);
    const snapshot = async () => ({
      years: (await env.pool.query('SELECT * FROM schedule_year ORDER BY year')).rows,
      draft: (await env.pool.query('SELECT * FROM draft_entry ORDER BY day')).rows,
      published: (await env.pool.query('SELECT * FROM published_entry ORDER BY day')).rows,
      batches: (await env.pool.query('SELECT count(*)::int AS n FROM change_batch')).rows,
    });
    const before = await snapshot();
    const rev = (await view(2026)).body.draftRevision;
    const entry = { start: '2026-07-08', type: 'holiday', holidayName: 'x' };
    const calls: Array<[Parameters<typeof call>[0], string, unknown?]> = [
      ['GET', '/admin/%61pi/history'],
      ['GET', '/admin/%61pi/years'],
      ['GET', '/admin/%61pi/years/2026'],
      ['GET', '/%61dmin/api/years/2026'],
      ['POST', '/admin/%61pi/years/2026/draft/entries', entry],
      ['PUT', '/admin/%61pi/years/2026/draft/entries/2026-07-06', { date: '2026-07-06', type: 'holiday', holidayName: 'y' }],
      ['DELETE', '/admin/%61pi/years/2026/draft/entries/2026-07-06'],
      ['DELETE', `/admin/%61pi/years/2026/draft?draftRevision=${rev}`],
      ['POST', '/admin/%61pi/years/2026/publish', { draftRevision: rev }],
    ];
    for (const [m, u, b] of calls) {
      const r = await call(m, u, null, b);
      assert.equal(r.status, 401, `${m} ${u}`);
      assert.equal(r.body.error.code, 'NOT_LOGGED_IN', `${m} ${u}`);
    }
    // 带主机名的完整地址（absolute-form 请求行）走真实 HTTP 连接发送
    await env.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const { port } = env.app.server.address() as AddressInfo;
      const raw = async (method: string, target: string, body?: object) => {
        const payload = body ? JSON.stringify(body) : '';
        const head = `${method} ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n`
          + (body ? `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(payload)}\r\n` : '') + '\r\n';
        const text = await new Promise<string>((resolve, reject) => {
          const s = connect(port, '127.0.0.1', () => s.write(head + payload));
          let buf = '';
          s.on('data', d => { buf += d; });
          s.on('end', () => resolve(buf));
          s.on('error', reject);
        });
        return Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1]);
      };
      const abs = `http://127.0.0.1:${port}`;
      assert.equal(await raw('GET', `${abs}/admin/api/history`), 401, 'absolute GET history');
      assert.equal(await raw('GET', `${abs}/admin/api/years/2026`), 401, 'absolute GET year');
      assert.equal(await raw('POST', `${abs}/admin/api/years/2026/draft/entries`, entry), 401, 'absolute POST entry');
      assert.equal(await raw('DELETE', `${abs}/admin/api/years/2026/draft?draftRevision=${rev}`), 401, 'absolute DELETE draft');
    } finally {
      await env.rebuild();
      wang = await login(env.app, 'wanglei');
      li = await login(env.app, 'limin');
    }
    assert.deepEqual(await snapshot(), before);
    // 清理：放弃本条测试建的草稿
    assert.equal((await discard(2026, (await view(2026)).body.draftRevision)).status, 200);
  });
});

test('FR-003 / AC14：反复保存两套安排时，并发区间查询要么全旧要么全新', async () => {
  // 2026-07-06..07-10：A 套全是“甲”放假，B 套全是“乙”放假
  let v = (await view(2026)).body;
  let r = await add(2026, { start: '2026-07-06', end: '2026-07-10', type: 'holiday', holidayName: '甲' });
  await publish(2026, r.body.draftRevision);
  let stop = false;
  const writer = (async () => {
    for (let i = 0; i < 8; i++) {
      const name = i % 2 === 0 ? '乙' : '甲';
      for (const d of ['2026-07-06', '2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10']) {
        r = await put(2026, d, { date: d, type: 'holiday', holidayName: name });
      }
      await publish(2026, r.body.draftRevision);
    }
    stop = true;
  })();
  let checks = 0;
  while (!stop) {
    const [a, b] = await Promise.all([
      call('GET', '/api/days?start=2026-07-06&end=2026-07-10', null),
      call('GET', '/api/days?start=2026-07-06&end=2026-07-10', null),
    ]);
    for (const res of [a, b]) {
      const names = new Set(res.body.days.map((d: { holidayName: string }) => d.holidayName));
      assert.equal(names.size, 1, '一次查询只能看到一套完整的安排');
    }
    checks++;
  }
  await writer;
  assert.ok(checks > 0);
  v = (await view(2026)).body;
  assert.equal(v.hasDraft, false);
});
