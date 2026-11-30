// 维护人在页面上录入、修改、删除、补录并保存后，查询按新安排返回（AC3、AC4、AC5、FR-073、FR-074、FR-090）。
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, firstWeekdayOfMonth } from './support/dates.js';
import { maintainer } from './support/env.js';
import { anonymousApi, loginInPage, maintainerApi, setPublished, Y } from './support/fixtures.js';

const W = firstWeekdayOfMonth(Y, 11, 3); // Y 年 11 月第一个周三
const S = addDays(W, 3); // 同一周的周六
const T = addDays(W, 1); // 同一周的周四（补录）

let admin: APIRequestContext;
let anon: APIRequestContext;

test.beforeAll(async () => {
  admin = await maintainerApi();
  anon = await anonymousApi();
  await setPublished(admin, Y, {}); // 从“已录入、无条目”开始
});

test.afterAll(async () => {
  await setPublished(admin, Y, {}); // 删掉自己加的条目并保存
  await admin.dispose();
  await anon.dispose();
});

const day = async (d: string) => (await anon.get(`/api/days/${d}`)).json();

async function openYear(page: Page) {
  await page.goto(`/years/${Y}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`${Y} 年节假日安排`);
}

async function saveAndConfirm(page: Page) {
  await page.getByRole('button', { name: '保存并生效' }).click();
  const dlg = page.getByRole('dialog', { name: '保存并生效' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('记进修改历史');
  await dlg.getByRole('button', { name: '确认保存并生效' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已保存并生效' })).toBeVisible();
}

test('维护人在页面上录入、修改、删除、补录，保存后查询立即按新安排返回', async ({ page }) => {
  const m = maintainer();
  await loginInPage(page, m.account, m.password);
  await expect(page).toHaveURL(/\/years$/);
  await openYear(page);

  // AC3：周三录为节假日放假“国庆节”
  await page.getByRole('button', { name: '＋ 新增' }).first().click();
  const add = page.getByRole('dialog', { name: '新增安排' });
  await add.getByLabel('开始日期').fill(W);
  await add.getByLabel('节假日放假（这天不上班）').check();
  await add.getByRole('combobox', { name: '节日名称' }).fill('国庆节');
  await add.getByRole('button', { name: '确定' }).click();
  await expect(add).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText: W })).toContainText('新增，未保存');

  // AC4：点日历上的周六，录为调休上班（周末预选调休上班）
  await page.getByRole('button', { name: S, exact: true }).click();
  await expect(add).toBeVisible();
  await expect(add.getByLabel('调休上班（这天要上班）')).toBeChecked();
  await add.getByRole('combobox', { name: '节日名称' }).fill('国庆节');
  await add.getByRole('button', { name: '确定' }).click();
  await expect(add).toBeHidden();

  // 保存前查询不变
  expect(await day(W)).toMatchObject({ type: 'workday', isWorkday: true });
  expect(await day(S)).toMatchObject({ type: 'weekend', isWorkday: false });

  await saveAndConfirm(page);
  expect(await day(W)).toMatchObject({ isWorkday: false, type: 'holiday', holidayName: '国庆节' });
  expect(await day(S)).toMatchObject({ isWorkday: true, type: 'adjusted_workday', holidayName: '国庆节' });

  // AC5：修改名称
  await page.getByRole('button', { name: `修改 ${W}` }).click();
  const edit = page.getByRole('dialog', { name: new RegExp(`修改 ${W}`) });
  await edit.getByRole('combobox', { name: '节日名称' }).fill('中秋节');
  await edit.getByRole('button', { name: '确定' }).click();
  await expect(page.getByRole('row').filter({ hasText: W })).toContainText('已修改，未保存');

  // AC5：删除调休（确认框写明删除后按什么算）
  await page.getByRole('button', { name: `删除 ${S}` }).click();
  const del = page.getByRole('dialog', { name: '删除这条安排？' });
  await expect(del).toContainText('删除并保存后，这一天按默认规则算：周末（不是工作日）');
  await del.getByRole('button', { name: '删除' }).click();
  await expect(page.getByRole('row').filter({ hasText: S })).toContainText('已删除，未保存');

  // AC5：补录一天
  await page.getByRole('button', { name: '＋ 新增' }).first().click();
  await add.getByLabel('开始日期').fill(T);
  await add.getByRole('combobox', { name: '节日名称' }).fill('补录节');
  await add.getByRole('button', { name: '确定' }).click();
  await expect(add).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: '有 3 处修改还没保存' })).toBeVisible();

  await saveAndConfirm(page);
  expect(await day(W)).toMatchObject({ type: 'holiday', holidayName: '中秋节' });
  expect(await day(S)).toMatchObject({ type: 'weekend', holidayName: null });
  expect(await day(T)).toMatchObject({ type: 'holiday', holidayName: '补录节' });
  await expect(page.getByRole('status').filter({ hasText: '查询接口正在按这份安排返回' })).toBeVisible();

  // FR-090：修改历史能按日期查到这几笔
  await page.goto(`/history?date=${W}`);
  await expect(page.getByText('修改').first()).toBeVisible();
  const cards = page.locator('.card').filter({ hasText: `${Y} 年 · 修改` });
  await expect(cards.first()).toContainText(W);
  await expect(cards.first()).toContainText('中秋节');
});

test('FR-073 录入校验：错误显示在录入框内，不进草稿', async ({ page }) => {
  const m = maintainer();
  await loginInPage(page, m.account, m.password);
  await expect(page).toHaveURL(/\/years$/);
  await openYear(page);
  const before = await (await admin.get(`/admin/api/years/${Y}`)).json();

  await page.getByRole('button', { name: '＋ 新增' }).first().click();
  const add = page.getByRole('dialog', { name: '新增安排' });
  await add.getByLabel('开始日期').fill(addDays(W, 5)); // 周一
  await add.getByLabel('调休上班（这天要上班）').check();
  await add.getByRole('combobox', { name: '节日名称' }).fill('公司年会补班调休安排说明');
  await add.getByRole('button', { name: '确定' }).click();
  const alert = add.getByRole('alert');
  await expect(alert).toContainText('调休上班只能录在周六或周日');
  await expect(alert).toContainText('节日名称最多 10 个字。');

  await add.getByLabel('开始日期').fill(`${Y + 1}-01-01`);
  await add.getByLabel('节假日放假（这天不上班）').check();
  await add.getByRole('combobox', { name: '节日名称' }).fill('元旦');
  await add.getByRole('button', { name: '确定' }).click();
  await expect(alert).toContainText(`日期必须在 ${Y} 年内`);
  await add.getByRole('button', { name: '取消' }).click();

  const after = await (await admin.get(`/admin/api/years/${Y}`)).json();
  expect(after.entries).toEqual(before.entries);
  expect(after.draftRevision).toBe(before.draftRevision);
});
