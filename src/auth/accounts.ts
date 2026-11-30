// 维护人账号配置（A5；计划 §5.5）。只在启动时读入；错误信息只写第几项哪个字段，不写值。
import { HASH_RE } from './password.js';

export interface Account {
  account: string;
  name: string;
  passwordHash: string;
  maintainer: boolean;
}

export type Accounts = ReadonlyMap<string, Account>;

export class AccountsConfigError extends Error {}

const VAR = 'AIDH_SECRET_MAINTAINER_ACCOUNTS';
const ACCOUNT_RE = /^[A-Za-z0-9._@-]{1,64}$/;
const ALLOWED_KEYS = new Set(['account', 'name', 'passwordHash', 'maintainer']);

export function parseAccounts(raw: string | undefined): Accounts {
  if (raw === undefined || raw.trim() === '') throw new AccountsConfigError(`${VAR} 未设置。`);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new AccountsConfigError(`${VAR} 不是合法的 JSON。`);
  }
  if (!Array.isArray(data) || data.length === 0) throw new AccountsConfigError(`${VAR} 必须是非空数组。`);
  const out = new Map<string, Account>();
  data.forEach((item: unknown, i: number) => {
    const where = `${VAR} 第 ${i + 1} 项`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new AccountsConfigError(`${where} 不是对象。`);
    const o = item as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (!ALLOWED_KEYS.has(k)) {
        throw new AccountsConfigError(`${where} 有不认识的字段 ${k.slice(0, 32)}（只允许 account、name、passwordHash、maintainer）。`);
      }
    }
    if (typeof o.account !== 'string' || !ACCOUNT_RE.test(o.account)) {
      throw new AccountsConfigError(`${where} 的 account 不合格（1–64 个字母、数字或 ._@-）。`);
    }
    if (out.has(o.account)) throw new AccountsConfigError(`${where} 的 account 重复。`);
    if (o.name !== undefined && (typeof o.name !== 'string' || o.name.trim().length === 0 || Array.from(o.name.trim()).length > 32)) {
      throw new AccountsConfigError(`${where} 的 name 不合格（1–32 个字）。`);
    }
    if (typeof o.passwordHash !== 'string' || !HASH_RE.test(o.passwordHash)) {
      throw new AccountsConfigError(`${where} 的 passwordHash 不合格（应为 npm run hash-password 生成的 scrypt$… 散列）。`);
    }
    if (typeof o.maintainer !== 'boolean') throw new AccountsConfigError(`${where} 的 maintainer 必须是 true 或 false。`);
    out.set(o.account, {
      account: o.account,
      name: typeof o.name === 'string' ? o.name.trim() : o.account,
      passwordHash: o.passwordHash,
      maintainer: o.maintainer,
    });
  });
  return out;
}
