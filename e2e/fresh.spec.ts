// 仅新库实例（E2E_FRESH_INSTANCE=1，由 npm run test:e2e:local 设置）：空状态、首次保存空年份、放弃从未保存的年份
// （FR-061、FR-076–FR-078、LF-003）。这些状态在测试环境跑过一次后无法重现（BR-2、BR-4），见计划 §6.3。
import { expect, test } from '@playwright/test';
import { beijingThisYear } from './support/dates.js';
import { freshInstance, maintainer } from './support/env.js';
import { anonymousApi, loginInPage } from './support/fixtures.js';

const TY = beijingThisYear();

test.skip(!freshInstance(), '只在新库实例上运行（npm run test:e2e:local）');

test('新库：空状态 → 放弃从未保存的年份 → 首次保存一条都没有的年份', async ({ page }) => {
  const anon = await anonymousApi();
  const m = maintainer();
  await loginInPage(page, m.account, m.password);
  await expect(page).toHaveURL(/\/years$/);

  // FR-061 / LF-003 空状态
  await expect(page.getByText('还没有录入任何年份')).toBeVisible();
  await expect(page.getByText('现在查询接口对所有日期都会回答“该年安排未录入”')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await page.getByRole('link', { name: `录入 ${TY} 年安排` }).click();
  await expect(page).toHaveURL(new RegExp(`/years/${TY}$`));
  await expect(page.getByRole('status').filter({ hasText: `${TY} 年还没有录入。` })).toBeVisible();

  // FR-078：从未保存的年份放弃 → 回到未录入，回到年份列表
  await page.getByRole('button', { name: '＋ 新增' }).first().click();
  const add = page.getByRole('dialog', { name: '新增安排' });
  await add.getByLabel('开始日期').fill(`${TY}-01-01`);
  await add.getByRole('combobox', { name: '节日名称' }).fill('元旦');
  await add.getByRole('button', { name: '确定' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('草稿 · 未生效');
  await page.getByRole('button', { name: '放弃修改' }).click();
  const dis = page.getByRole('dialog', { name: '放弃所有未保存的修改？' });
  await expect(dis).toContainText('回到“未录入”');
  await dis.getByRole('button', { name: '放弃修改' }).click();
  await expect(page).toHaveURL(/\/years$/);
  await expect(page.getByText('还没有录入任何年份')).toBeVisible();
  expect((await (await anon.get(`/api/days/${TY}-01-01`)).json()).error.code).toBe('YEAR_NOT_RECORDED');

  // FR-076 / FR-077：一条不录直接保存，确认框额外警示，确认后成为已录入
  await page.goto(`/years/${TY}`);
  await page.getByRole('button', { name: '保存并生效' }).click();
  const save = page.getByRole('dialog', { name: '保存并生效' });
  await expect(save).toContainText(`保存后，${TY} 年变为“已录入”，查询接口立即按这份安排回答 ${TY} 年的所有日期。`);
  await expect(save).toContainText('共 0 天：节假日放假 0 天，调休上班 0 天。');
  await expect(save.getByRole('alert')).toContainText('这一年一条都没有录');
  await save.getByRole('button', { name: '确认保存并生效' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('已录入 · 查询已生效');
  const r = await (await anon.get(`/api/days?start=${TY}-03-01&end=${TY}-03-31`)).json();
  expect(r.count).toBe(31);
  expect(r.days.every((d: { type: string }) => d.type === 'workday' || d.type === 'weekend')).toBe(true);

  await page.goto('/history');
  await expect(page.getByText(`${TY} 年 · 首次保存并生效`)).toBeVisible();
  await anon.dispose();
});
