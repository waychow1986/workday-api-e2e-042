// 只有指定维护人能修改安排（AC12、FR-051、FR-052、LF-010）。
import { expect, test } from '@playwright/test';
import { maintainer, nonMaintainer } from './support/env.js';
import { anonymousApi, loginInPage, Y } from './support/fixtures.js';

test('未登录打开维护页面只见“请先登录”', async ({ page }) => {
  for (const path of ['/years', `/years/${Y}`, '/history']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: '请先登录' }), path).toBeVisible();
    await expect(page.getByRole('link', { name: '去登录' })).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
  }
});

test('未登录直接调写接口：401，查询结果不变', async () => {
  const anon = await anonymousApi();
  try {
    const date = `${Y}-03-01`;
    const before = await (await anon.get(`/api/days/${date}`)).json();
    const calls = [
      anon.post(`/admin/api/years/${Y}/draft/entries`, { data: { start: date, end: null, type: 'holiday', holidayName: '越权' } }),
      anon.put(`/admin/api/years/${Y}/draft/entries/${date}`, { data: { date, type: 'holiday', holidayName: '越权' } }),
      anon.delete(`/admin/api/years/${Y}/draft/entries/${date}`),
      anon.delete(`/admin/api/years/${Y}/draft?draftRevision=0`),
      anon.post(`/admin/api/years/${Y}/publish`, { data: { draftRevision: 0, confirmEmpty: true } }),
      anon.get('/admin/api/history'),
    ];
    for (const r of await Promise.all(calls)) {
      expect(r.status()).toBe(401);
      expect((await r.json()).error.code).toBe('NOT_LOGGED_IN');
    }
    expect(await (await anon.get(`/api/days/${date}`)).json()).toEqual(before);
  } finally {
    await anon.dispose();
  }
});

test('口令错：提示“账号或密码不对”，进不了维护页面', async ({ page }) => {
  await loginInPage(page, maintainer().account, 'wrong-' + Date.now());
  await expect(page.getByRole('alert')).toHaveText('账号或密码不对，请重新输入。');
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/years');
  await expect(page.getByRole('heading', { name: '请先登录' })).toBeVisible();
});

test('不是指定维护人的账号：提示不是维护人，进不了维护页面', async ({ page }) => {
  const n = nonMaintainer();
  await loginInPage(page, n.account, n.password);
  await expect(page.getByRole('alert')).toHaveText('你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。');
  await page.goto('/years');
  await expect(page.getByRole('heading', { name: '请先登录' })).toBeVisible();
});

test('指定维护人登录后可以进入并操作；退出后回到登录页', async ({ page }) => {
  const m = maintainer();
  await loginInPage(page, m.account, m.password);
  await expect(page).toHaveURL(/\/years$/);
  await expect(page.getByRole('heading', { name: '节假日安排 · 按年份' })).toBeVisible();
  await expect(page.getByRole('button', { name: '新建该年安排' })).toBeVisible();
  await page.getByRole('link', { name: '退出' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/years');
  await expect(page.getByRole('heading', { name: '请先登录' })).toBeVisible();
});
