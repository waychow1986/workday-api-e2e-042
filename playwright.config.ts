import { defineConfig, devices } from '@playwright/test';

// 端到端用例（计划 §6.6、§7.3）：对 AIDH_SERVICE_WORKDAY_URL 运行。共享草稿，单 worker 串行。
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.AIDH_SERVICE_WORKDAY_URL,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'off',
    screenshot: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } }],
});
