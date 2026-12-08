import { defineConfig, devices } from '@playwright/test';

// 端到端用例（计划 §6.6、§7.3）：对 AIDH_SERVICE_WORKDAY_URL 运行。共享草稿，单 worker 串行；
// 同一测试环境上同时启动的多组运行（平台把 functionalTests 与冒烟集同时执行）由 globalSetup 的运行锁排队。
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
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
