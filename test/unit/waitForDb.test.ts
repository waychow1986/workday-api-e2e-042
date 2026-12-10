// 启动日志字段的纯函数（编码计划 003 §4.1；AC7、FR-020、FR-021）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorCodeOf, redactCredentials, startupDbTarget } from '../../src/db/waitForDb.js';

test('errorCodeOf：取错误自身的非空字符串 code', () => {
  assert.equal(errorCodeOf(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' })), 'ECONNREFUSED');
  assert.equal(errorCodeOf(Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' })), 'ECONNREFUSED');
  assert.equal(errorCodeOf(new Error('Connection terminated due to connection timeout')), undefined);
  assert.equal(errorCodeOf(Object.assign(new Error('x'), { code: 42 })), undefined);
  assert.equal(errorCodeOf(Object.assign(new Error('x'), { code: '' })), undefined);
  assert.equal(errorCodeOf('ECONNREFUSED'), undefined);
  assert.equal(errorCodeOf(null), undefined);
  assert.equal(errorCodeOf(undefined), undefined);
});

test('redactCredentials：账号与口令替换为 [redacted]，其他原样', () => {
  const cfg = { user: 'svc_user', password: 'S3cret!' };
  assert.equal(redactCredentials('password authentication failed for user "svc_user"', cfg), 'password authentication failed for user "[redacted]"');
  // 口令先于账号替换：口令中含账号时不会留下口令的残片
  assert.equal(redactCredentials('x pw_svc_user_1 y svc_user', { user: 'svc_user', password: 'pw_svc_user_1' }), 'x [redacted] y [redacted]');
  assert.equal(redactCredentials('a S3cret! b S3cret!', cfg), 'a [redacted] b [redacted]');
  assert.equal(redactCredentials('Connection terminated due to connection timeout', cfg), 'Connection terminated due to connection timeout');
  assert.equal(redactCredentials('abc', { user: '', password: '' }), 'abc');
});

test('startupDbTarget：只取主机名与端口', () => {
  const t = startupDbTarget({ host: 'pg.example.test', port: 5432, database: 'd', user: 'u', password: 'p', ssl: false, schema: 'public' });
  assert.deepEqual(t, { host: 'pg.example.test', port: 5432 });
});
