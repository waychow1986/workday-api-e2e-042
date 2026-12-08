// 启动等待时长配置 WORKDAY_DB_STARTUP_WAIT_SECONDS（编码计划 §3.1、§6.1 U1–U4）
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword } from '../../src/auth/password.js';
import { ConfigError, DEFAULT_DB_STARTUP_WAIT_SECONDS, loadConfig } from '../../src/config.js';

let base: NodeJS.ProcessEnv;
before(async () => {
  base = {
    AIDH_DEP_POSTGRES_HOST: 'db.example.invalid:5432',
    AIDH_DEP_POSTGRES_DATABASE: 'd',
    AIDH_DEP_POSTGRES_USERNAME: 'u',
    AIDH_DEP_POSTGRES_PASSWORD: 'p',
    AIDH_SECRET_MAINTAINER_ACCOUNTS: JSON.stringify([
      { account: 'wanglei', name: '王磊', passwordHash: await hashPassword('unit-test-pw-1'), maintainer: true },
    ]),
  };
});

test('U1 未设置或为空串 → 缺省 5 分钟', () => {
  assert.equal(DEFAULT_DB_STARTUP_WAIT_SECONDS, 300);
  assert.equal(loadConfig(base).dbStartupWaitMs, 300_000);
  assert.equal(loadConfig({ ...base, WORKDAY_DB_STARTUP_WAIT_SECONDS: '' }).dbStartupWaitMs, 300_000);
});

test('U2 正整数秒 → 换算为毫秒', () => {
  assert.equal(loadConfig({ ...base, WORKDAY_DB_STARTUP_WAIT_SECONDS: '3' }).dbStartupWaitMs, 3000);
  assert.equal(loadConfig({ ...base, WORKDAY_DB_STARTUP_WAIT_SECONDS: '600' }).dbStartupWaitMs, 600_000);
  assert.equal(loadConfig({ ...base, WORKDAY_DB_STARTUP_WAIT_SECONDS: '010' }).dbStartupWaitMs, 10_000);
});

test('U3 不合法的取值 → ConfigError，消息含变量名、不含取值', () => {
  for (const v of ['0', '00', '-5', '+5', '30s', '1.5', 'abc', ' 5']) {
    assert.throws(
      () => loadConfig({ ...base, WORKDAY_DB_STARTUP_WAIT_SECONDS: v }),
      (e: unknown) => {
        assert.ok(e instanceof ConfigError, `取值 ${JSON.stringify(v)} 应抛 ConfigError`);
        assert.ok(e.message.includes('WORKDAY_DB_STARTUP_WAIT_SECONDS'));
        assert.ok(!e.message.includes(v.trim()) || v.trim() === '', `消息不应包含取值 ${JSON.stringify(v)}`);
        return true;
      },
    );
  }
});

test('U4 其他配置项的缺省值不变', () => {
  const c = loadConfig(base);
  assert.equal(c.port, 8080);
  assert.equal(c.logLevel, 'info');
});
