import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAccounts } from '../../src/auth/accounts.js';
import { accountsJson, createTestEnv, login, PASSWORDS, type TestEnv } from '../helpers/testApp.js';

let env: TestEnv;
before(async () => { env = await createTestEnv(); });
after(async () => env.close());

function post(payload: unknown, headers: Record<string, string> = {}) {
  return env.app.inject({ method: 'POST', url: '/admin/api/session', payload: payload as object, headers });
}

test('维护人登录成功：返回账号与姓名，Cookie 属性正确，库里只存令牌散列', async () => {
  const res = await post({ account: 'wanglei', password: PASSWORDS.wanglei });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { account: 'wanglei', name: '王磊' });
  const setCookie = String(res.headers['set-cookie']);
  assert.match(setCookie, /^wd_session=[A-Za-z0-9_-]{43};/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /Max-Age=43200/);
  const token = /^wd_session=([^;]+)/.exec(setCookie)![1]!;
  const rows = await env.pool.query('SELECT token_hash, account FROM maintainer_session');
  assert.ok(rows.rows.every(r => !Buffer.from(r.token_hash).toString('utf8').includes(token)));
  const me = await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie: `wd_session=${token}` } });
  assert.deepEqual([me.statusCode, me.json()], [200, { account: 'wanglei', name: '王磊' }]);
});

test('口令错、账号不存在：INVALID_CREDENTIALS，不建会话', async () => {
  const before = (await env.pool.query('SELECT count(*)::int AS n FROM maintainer_session')).rows[0].n;
  for (const body of [{ account: 'wanglei', password: 'wrong' }, { account: 'nobody', password: 'x' }]) {
    const res = await post(body);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.json(), { error: { code: 'INVALID_CREDENTIALS', message: '账号或密码不对，请重新输入。' } });
    assert.equal(res.headers['set-cookie'], undefined);
  }
  assert.equal((await env.pool.query('SELECT count(*)::int AS n FROM maintainer_session')).rows[0].n, before);
});

test('FR-051 非维护人：口令对也不建会话', async () => {
  const res = await post({ account: 'zhangsan', password: PASSWORDS.zhangsan });
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.json(), { error: { code: 'NOT_MAINTAINER', message: '你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。' } });
  assert.equal(res.headers['set-cookie'], undefined);
});

test('请求格式不对：INVALID_REQUEST', async () => {
  for (const body of [{}, { account: 'wanglei' }, { account: 'wanglei', password: 1 }, { account: '', password: 'x' }, { account: 'wanglei', password: 'x', extra: 1 }]) {
    const res = await post(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.json().error.code, 'INVALID_REQUEST');
  }
  const form = await env.app.inject({ method: 'POST', url: '/admin/api/session', payload: 'account=wanglei&password=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.statusCode, 400);
  const bad = await env.app.inject({ method: 'POST', url: '/admin/api/session', payload: '{bad', headers: { 'content-type': 'application/json' } });
  assert.equal(bad.statusCode, 400);
});

test('未登录：GET 会话 401', async () => {
  const res = await env.app.inject({ method: 'GET', url: '/admin/api/session' });
  assert.deepEqual([res.statusCode, res.json()], [401, { error: { code: 'NOT_LOGGED_IN', message: '请先登录。' } }]);
  const junk = await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie: 'wd_session=junk' } });
  assert.equal(junk.statusCode, 401);
});

test('退出：会话失效、清 Cookie；无会话也 204', async () => {
  const cookie = await login(env.app, 'limin');
  const out = await env.app.inject({ method: 'DELETE', url: '/admin/api/session', headers: { cookie } });
  assert.equal(out.statusCode, 204);
  assert.match(String(out.headers['set-cookie']), /wd_session=;/);
  assert.equal((await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie } })).statusCode, 401);
  assert.equal((await env.app.inject({ method: 'DELETE', url: '/admin/api/session' })).statusCode, 204);
});

test('会话 12 小时后过期', async () => {
  const cookie = await login(env.app, 'wanglei');
  const t0 = env.clock.now;
  try {
    env.clock.now = new Date(t0.getTime() + 11 * 3600_000);
    assert.equal((await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie } })).statusCode, 200);
    env.clock.now = new Date(t0.getTime() + 12 * 3600_000 + 1000);
    assert.equal((await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie } })).statusCode, 401);
  } finally {
    env.clock.now = t0;
  }
});

test('FR-052 配置改为 maintainer:false 或移除账号后，旧会话立即失效', async () => {
  const cookie = await login(env.app, 'wanglei');
  const list = JSON.parse(await accountsJson()) as Array<{ account: string; maintainer: boolean }>;
  try {
    await env.rebuild(parseAccounts(JSON.stringify(list.map(a => (a.account === 'wanglei' ? { ...a, maintainer: false } : a)))));
    const r = await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie } });
    assert.equal(r.statusCode, 403);
    assert.equal(r.json().error.code, 'NOT_MAINTAINER');
    await env.rebuild(parseAccounts(JSON.stringify(list.filter(a => a.account !== 'wanglei'))));
    assert.equal((await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie } })).statusCode, 401);
  } finally {
    await env.rebuild();
  }
});

test('日志不含口令与会话令牌', async () => {
  env.logs.length = 0;
  const res = await post({ account: 'wanglei', password: PASSWORDS.wanglei });
  const token = /^wd_session=([^;]+)/.exec(String(res.headers['set-cookie']))![1]!;
  await env.app.inject({ method: 'GET', url: '/admin/api/session', headers: { cookie: `wd_session=${token}` } });
  await post({ account: 'wanglei', password: 'wrong-' + PASSWORDS.limin });
  const all = env.logs.join('\n');
  assert.ok(env.logs.length > 0, '应有请求日志');
  assert.ok(!all.includes(PASSWORDS.wanglei));
  assert.ok(!all.includes(PASSWORDS.limin));
  assert.ok(!all.includes(token));
});
