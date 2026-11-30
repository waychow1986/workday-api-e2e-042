import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAccounts, AccountsConfigError } from '../../src/auth/accounts.js';
import { hashPassword, verifyPassword, DUMMY_HASH } from '../../src/auth/password.js';

const SECRET_PW = 'S3cret-不要泄露';

test('散列与校验', async () => {
  const h = await hashPassword(SECRET_PW);
  assert.match(h, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.ok(!h.includes(SECRET_PW));
  assert.equal(await verifyPassword(SECRET_PW, h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(await verifyPassword('x', 'not-a-hash'), false);
  assert.equal(await verifyPassword('x', DUMMY_HASH), false);
});

test('解析合法配置', async () => {
  const h = await hashPassword('pw');
  const accts = parseAccounts(JSON.stringify([
    { account: 'wanglei', name: '王磊', passwordHash: h, maintainer: true },
    { account: 'zhang.san@corp', passwordHash: h, maintainer: false },
  ]));
  assert.equal(accts.size, 2);
  assert.deepEqual(accts.get('wanglei'), { account: 'wanglei', name: '王磊', passwordHash: h, maintainer: true });
  assert.equal(accts.get('zhang.san@corp')!.name, 'zhang.san@corp');
});

test('配置错误：说明第几项哪个字段，不含值', async () => {
  const h = await hashPassword('pw');
  const cases: Array<[string | undefined, RegExp]> = [
    [undefined, /AIDH_SECRET_MAINTAINER_ACCOUNTS 未设置/],
    ['not json {' + SECRET_PW, /不是合法的 JSON/],
    ['{}', /必须是非空数组/],
    ['[]', /必须是非空数组/],
    [JSON.stringify([{ account: 'a b', passwordHash: h, maintainer: true }]), /第 1 项.*account/],
    [JSON.stringify([{ account: 'a', passwordHash: SECRET_PW, maintainer: true }]), /第 1 项.*passwordHash/],
    [JSON.stringify([{ account: 'a', passwordHash: h, maintainer: 'yes' }]), /第 1 项.*maintainer/],
    [JSON.stringify([{ account: 'a', passwordHash: h, maintainer: true }, { account: 'a', passwordHash: h, maintainer: true }]), /第 2 项.*account 重复/],
    [JSON.stringify([{ account: 'a', name: 'x'.repeat(33), passwordHash: h, maintainer: true }]), /第 1 项.*name/],
    [JSON.stringify([{ account: 'a', passwordHash: h, maintainer: true, password: SECRET_PW }]), /第 1 项.*password/],
  ];
  for (const [raw, re] of cases) {
    assert.throws(() => parseAccounts(raw), (e: unknown) => {
      assert.ok(e instanceof AccountsConfigError);
      assert.match(e.message, re);
      assert.ok(!e.message.includes(SECRET_PW), '错误信息不得包含值');
      return true;
    });
  }
});
