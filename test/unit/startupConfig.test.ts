// 启动等待时长 WORKDAY_DB_STARTUP_WAIT_SECONDS 的解析（编码计划 003 §3.1、§4.2；AC6、FR-010、FR-011）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, loadConfig } from '../../src/config.js';

const MSG = 'WORKDAY_DB_STARTUP_WAIT_SECONDS 不合格（正整数，单位秒）。';
const base = {
  AIDH_DEP_POSTGRES_HOST: 'db.example.test:5432',
  AIDH_DEP_POSTGRES_DATABASE: 'd',
  AIDH_DEP_POSTGRES_USERNAME: 'u',
  AIDH_DEP_POSTGRES_PASSWORD: 'p',
  AIDH_SECRET_MAINTAINER_ACCOUNTS: JSON.stringify([{ account: 'a', passwordHash: 'scrypt$16384$8$1$c2FsdA$aGFzaA', maintainer: true }]),
};
const load = (v: string | undefined) => loadConfig({ ...base, WORKDAY_DB_STARTUP_WAIT_SECONDS: v });

test('未设置或空串时为 30 秒', () => {
  assert.equal(load(undefined).dbStartupWaitSeconds, 30);
  assert.equal(load('').dbStartupWaitSeconds, 30);
});

test('合法取值：45、前导 0 的 045', () => {
  assert.equal(load('45').dbStartupWaitSeconds, 45);
  assert.equal(load('045').dbStartupWaitSeconds, 45);
  assert.equal(load('1').dbStartupWaitSeconds, 1);
});

test('不合格取值抛 ConfigError，消息只含变量名', () => {
  for (const v of ['0', '-5', '1.5', 'abc', ' 30', '1e3', '30s', '00']) {
    assert.throws(() => load(v), (e: unknown) => e instanceof ConfigError && e.message === MSG, `取值 ${JSON.stringify(v)}`);
  }
});
