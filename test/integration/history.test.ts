import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProtectionTriggers } from '../../src/db/selfCheck.js';
import { migrate } from '../../src/db/migrate.js';
import { createTestEnv, login, type TestEnv } from '../helpers/testApp.js';

let env: TestEnv;
let wang: string;
let li: string;

async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string | null, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const res = await env.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: res.body ? res.json() : undefined };
}

before(async () => {
  env = await createTestEnv();
  wang = await login(env.app, 'wanglei');
  li = await login(env.app, 'limin');
  // 第 1 笔：王磊首次保存 2026（3 天）
  env.clock.now = new Date('2026-11-06T01:30:00Z');
  await call('POST', '/admin/api/years/2026/draft/entries', wang, { start: '2026-10-01', end: '2026-10-02', type: 'holiday', holidayName: '国庆节' });
  let r = await call('POST', '/admin/api/years/2026/draft/entries', wang, { start: '2026-10-08', type: 'holiday', holidayName: '国庆节' });
  await call('POST', '/admin/api/years/2026/publish', wang, { draftRevision: r.body.draftRevision });
  // 草稿改了又放弃：不记
  r = await call('POST', '/admin/api/years/2026/draft/entries', li, { start: '2026-12-31', type: 'holiday', holidayName: '元旦' });
  await call('DELETE', `/admin/api/years/2026/draft?draftRevision=${r.body.draftRevision}`, li);
  // 第 2 笔：李敏删 10-08、加 09-20（改了又改回原样的 10-01 不算）
  env.clock.now = new Date('2026-11-18T07:40:00Z');
  await call('DELETE', '/admin/api/years/2026/draft/entries/2026-10-08', li);
  await call('PUT', '/admin/api/years/2026/draft/entries/2026-10-01', li, { date: '2026-10-01', type: 'holiday', holidayName: '临时' });
  await call('PUT', '/admin/api/years/2026/draft/entries/2026-10-01', li, { date: '2026-10-01', type: 'holiday', holidayName: '国庆节' });
  r = await call('POST', '/admin/api/years/2026/draft/entries', li, { start: '2026-09-20', type: 'adjusted_workday', holidayName: '国庆节' });
  await call('POST', '/admin/api/years/2026/publish', li, { draftRevision: r.body.draftRevision });
  // 第 3 笔：王磊首次保存空的 2025
  env.clock.now = new Date('2026-11-20T02:00:00Z');
  await call('POST', '/admin/api/years/2025/publish', wang, { draftRevision: 0, confirmEmpty: true });
});
after(async () => env.close());

describe('修改历史（FR-090–FR-093）', () => {
  test('全部历史：按时间降序，首次保存/修改，逐天改动', async () => {
    const r = await call('GET', '/admin/api/history', wang);
    assert.equal(r.status, 200);
    const h = r.body;
    assert.deepEqual(h.filters, { years: [2026, 2025], people: [{ account: 'limin', name: '李敏' }, { account: 'wanglei', name: '王磊' }] });
    assert.deepEqual(h.batches.map((b: { year: number; kind: string; changeCount: number }) => [b.year, b.kind, b.changeCount]), [[2025, 'first_save', 0], [2026, 'update', 2], [2026, 'first_save', 3]]);
    assert.equal(h.matchedChangeCount, 5);
    const upd = h.batches[1];
    assert.equal(upd.savedAt, '2026-11-18T15:40:00+08:00');
    assert.deepEqual(upd.savedBy, { account: 'limin', name: '李敏' });
    assert.deepEqual(upd.changes, [
      { date: '2026-09-20', weekday: 7, action: 'add', before: null, after: { type: 'adjusted_workday', holidayName: '国庆节' } },
      { date: '2026-10-08', weekday: 4, action: 'delete', before: { type: 'holiday', holidayName: '国庆节' }, after: null },
    ]);
    assert.equal(h.batches[0].changes.length, 0);
    assert.equal(h.batches[0].matchedCount, 0);
  });

  test('筛选：年份、日期、修改人、操作', async () => {
    let h = (await call('GET', '/admin/api/history?year=2025', wang)).body;
    assert.deepEqual(h.batches.map((b: { year: number }) => b.year), [2025]);
    h = (await call('GET', '/admin/api/history?date=2026-10-08', wang)).body;
    assert.equal(h.matchedChangeCount, 2);
    assert.deepEqual(h.batches.map((b: { kind: string; changes: Array<{ action: string }> }) => [b.kind, b.changes.map(c => c.action)]), [['update', ['delete']], ['first_save', ['add']]]);
    assert.equal(h.batches[0].changeCount, 2);
    assert.equal(h.batches[0].matchedCount, 1);
    h = (await call('GET', '/admin/api/history?by=limin', wang)).body;
    assert.equal(h.batches.length, 1);
    h = (await call('GET', '/admin/api/history?action=delete', wang)).body;
    assert.equal(h.matchedChangeCount, 1);
    h = (await call('GET', '/admin/api/history?date=2026-03-01', wang)).body;
    assert.deepEqual([h.matchedChangeCount, h.batches.length], [0, 0]);
    // 选项不受筛选影响
    assert.deepEqual(h.filters.years, [2026, 2025]);
  });

  test('参数不合法 400；未登录 401', async () => {
    for (const qs of ['year=26', 'date=2026-02-30', 'action=remove', 'foo=1']) {
      assert.equal((await call('GET', '/admin/api/history?' + qs, wang)).status, 400, qs);
    }
    assert.equal((await call('GET', '/admin/api/history', null)).status, 401);
  });
});

describe('修改历史不能改、删、清空（BR-4、计划 §3.4）', () => {
  async function counts() {
    const b = await env.pool.query('SELECT count(*)::int AS n FROM change_batch');
    const i = await env.pool.query('SELECT count(*)::int AS n FROM change_item');
    return [b.rows[0].n, i.rows[0].n];
  }

  test('UPDATE / DELETE / TRUNCATE / TRUNCATE CASCADE 都被拒绝', async () => {
    const before = await counts();
    for (const sql of [
      "UPDATE change_batch SET saved_by_name = 'x'",
      'DELETE FROM change_batch',
      "UPDATE change_item SET after_name = 'x'",
      'DELETE FROM change_item',
      'TRUNCATE change_item',
      'TRUNCATE change_batch CASCADE',
      'TRUNCATE change_batch, change_item',
    ]) {
      await assert.rejects(env.pool.query(sql), /append-only|cannot truncate/, sql);
    }
    assert.deepEqual(await counts(), before);
  });

  test('session_replication_role = replica 也绕不过', async () => {
    const before = await counts();
    const c = await env.pool.connect();
    try {
      let set = true;
      try {
        await c.query("SET session_replication_role = 'replica'");
      } catch {
        set = false; // 没有权限设置：同样达成“绕不过”
      }
      if (set) {
        await assert.rejects(c.query('DELETE FROM change_item'), /append-only/);
        await assert.rejects(c.query('TRUNCATE change_item'), /append-only/);
        await assert.rejects(c.query('DELETE FROM schedule_year'), /never deleted/);
        await c.query("SET session_replication_role = 'origin'");
      }
    } finally {
      c.release();
    }
    assert.deepEqual(await counts(), before);
  });

  test('schedule_year：不能删除、清空、published 回退、版本号变小', async () => {
    await assert.rejects(env.pool.query('DELETE FROM schedule_year WHERE year = 2026'), /never deleted/);
    await assert.rejects(env.pool.query('TRUNCATE schedule_year CASCADE'), /never deleted|append-only/);
    await assert.rejects(env.pool.query('UPDATE schedule_year SET published = false WHERE year = 2026'), /cannot become unrecorded/);
    await assert.rejects(env.pool.query('UPDATE schedule_year SET draft_revision = 0 WHERE year = 2026'), /never decreases/);
    const r = await env.pool.query('SELECT published FROM schedule_year WHERE year = 2026');
    assert.equal(r.rows[0].published, true);
  });

  test('触发器被关掉或删掉后：自检报告缺哪个，重新迁移即恢复', async () => {
    assert.deepEqual(await checkProtectionTriggers(env.pool), []);
    await env.pool.query('ALTER TABLE change_item DISABLE TRIGGER change_item_no_update_delete');
    await env.pool.query('DROP TRIGGER change_batch_no_truncate ON change_batch');
    const problems = await checkProtectionTriggers(env.pool);
    assert.deepEqual(problems.sort(), ['change_batch.change_batch_no_truncate missing', 'change_item.change_item_no_update_delete not enabled always (D)']);
    await migrate(env.pool);
    assert.deepEqual(await checkProtectionTriggers(env.pool), []);
    const t = await env.pool.query(
      `SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = current_schema() AND NOT t.tgisinternal AND t.tgenabled = 'A'`,
    );
    assert.equal(t.rows[0].n, 6);
  });
});
