// 已部署环境的健康检查（IR-362 修复，编码计划 003 §6.4；AC1）：服务已连上数据库并在监听。
// 不需要测试身份，不造数据。
import { expect, test } from '@playwright/test';
import { baseURL } from './support/env.js';

test('GET /healthz → 200 {"status":"ok"}', async ({ request }) => {
  const res = await request.get(`${baseURL()}/healthz`);
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});
