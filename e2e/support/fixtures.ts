// 测试用年份与造数（计划 §6.3）：只录入 Y = 北京时间今年 + 2；U = Y + 1 永远不在可新建范围内，始终未录入。
// 造数与清理都走维护接口（与维护页面用的是同一组接口），不直接改库、不用测试专用端点。
import { expect, request, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, beijingThisYear, firstWeekdayOfMonth } from './dates.js';
import { baseURL, maintainer } from './env.js';

export const Y = beijingThisYear() + 2;
export const U = Y + 1;

export type EntryType = 'holiday' | 'adjusted_workday';
export type Fixture = Record<string, [EntryType, string]>;

/** 查询夹具：M = Y 年 10 月第一个周一；M+2…M+6 放假“测试节”，M+12（周六）调休“测试节”；M−7…M−1 是普通周。 */
export const M = firstWeekdayOfMonth(Y, 10, 1);
export const D = (n: number) => addDays(M, n);
export const QUERY_FIXTURE: Fixture = {
  [D(2)]: ['holiday', '测试节'],
  [D(3)]: ['holiday', '测试节'],
  [D(4)]: ['holiday', '测试节'],
  [D(5)]: ['holiday', '测试节'],
  [D(6)]: ['holiday', '测试节'],
  [D(12)]: ['adjusted_workday', '测试节'],
};

/** 不带任何头与 Cookie 的请求上下文（AC11）。 */
export async function anonymousApi(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: baseURL() });
}

/** 以维护人身份登录的接口上下文。Cookie 手工带上（Secure Cookie 在 http://localhost 上同样可用）。 */
export async function maintainerApi(): Promise<APIRequestContext> {
  const m = maintainer();
  const anon = await request.newContext({ baseURL: baseURL() });
  const res = await anon.post('/admin/api/session', { data: { account: m.account, password: m.password } });
  if (res.status() !== 200) {
    await anon.dispose();
    throw new Error(`维护人测试账号登录失败（HTTP ${res.status()}；检查 MAINTAINER_ACCOUNTS 与 E2E_MAINTAINER_* 是否配套）`);
  }
  const setCookie = res.headers()['set-cookie'] ?? '';
  const token = /wd_session=([^;]+)/.exec(setCookie)?.[1];
  await anon.dispose();
  if (!token) throw new Error('登录响应里没有会话 Cookie');
  return request.newContext({ baseURL: baseURL(), extraHTTPHeaders: { cookie: `wd_session=${token}` } });
}

interface YearEntry { date: string; type: EntryType; holidayName: string; draftState: string | null }
interface YearView { status: string; hasDraft: boolean; draftRevision: number; pendingChangeCount: number; entries: YearEntry[] }

async function getView(api: APIRequestContext, year: number): Promise<YearView> {
  const r = await api.get(`/admin/api/years/${year}`);
  expect(r.status(), `GET /admin/api/years/${year}`).toBe(200);
  return r.json();
}

/**
 * 让 year 的“已生效安排”恰好等于 wanted：先放弃残留草稿，再删多余、加缺少、改不同的条目，有改动或尚未录入时保存。
 */
export async function setPublished(api: APIRequestContext, year: number, wanted: Fixture): Promise<void> {
  let v = await getView(api, year);
  if (v.hasDraft) {
    const d = await api.delete(`/admin/api/years/${year}/draft?draftRevision=${v.draftRevision}`);
    expect(d.status(), '放弃残留草稿').toBe(200);
    v = await getView(api, year);
  }
  const current = new Map(v.entries.map(e => [e.date, e]));
  for (const [date, e] of current) {
    const w = wanted[date];
    if (!w) {
      const r = await api.delete(`/admin/api/years/${year}/draft/entries/${date}`);
      expect(r.status(), `删除 ${date}`).toBe(200);
    } else if (w[0] !== e.type || w[1] !== e.holidayName) {
      const r = await api.put(`/admin/api/years/${year}/draft/entries/${date}`, { data: { date, type: w[0], holidayName: w[1] } });
      expect(r.status(), `修改 ${date}`).toBe(200);
    }
  }
  for (const [date, [type, holidayName]] of Object.entries(wanted)) {
    if (current.has(date)) continue;
    const r = await api.post(`/admin/api/years/${year}/draft/entries`, { data: { start: date, end: null, type, holidayName } });
    expect(r.status(), `新增 ${date}：${await r.text()}`).toBe(200);
  }
  v = await getView(api, year);
  if (v.status !== 'recorded' || v.pendingChangeCount > 0) {
    const p = await api.post(`/admin/api/years/${year}/publish`, { data: { draftRevision: v.draftRevision, confirmEmpty: true } });
    expect(p.status(), `保存 ${year}：${await p.text()}`).toBe(200);
  } else if (v.hasDraft) {
    await api.delete(`/admin/api/years/${year}/draft?draftRevision=${v.draftRevision}`);
  }
}

/** 在页面上用维护人账号登录。 */
export async function loginInPage(page: Page, account: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('账号').fill(account);
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '登录' }).click();
}
