// 会话与维护人守卫（AC12、FR-050–FR-052；计划 §5.5）。
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Account, Accounts } from './accounts.js';
import { apiError, type ApiError } from '../domain/queryParams.js';
import { deleteSession, findSession } from '../repo/sessionRepo.js';

export const SESSION_COOKIE = 'wd_session';
export const SESSION_HOURS = 12;

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export const NOT_LOGGED_IN = (): ApiError => apiError(401, 'NOT_LOGGED_IN', '请先登录。');
export const NOT_MAINTAINER = (): ApiError =>
  apiError(403, 'NOT_MAINTAINER', '你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。');

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.setCookie(SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 0 });
}

export interface AuthDeps {
  pool: pg.Pool;
  accounts: Accounts;
  now: () => Date;
}

/** 按 Cookie 令牌核对会话；账号必须仍在配置中且 maintainer=true（每个请求都按当前配置核对）。 */
export async function resolveMaintainer(req: FastifyRequest, deps: AuthDeps): Promise<{ account: Account } | { error: ApiError }> {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return { error: NOT_LOGGED_IN() };
  const session = await findSession(deps.pool, tokenHash(token), deps.now());
  if (!session) return { error: NOT_LOGGED_IN() };
  const account = deps.accounts.get(session.account);
  if (!account) return { error: NOT_LOGGED_IN() };
  if (!account.maintainer) return { error: NOT_MAINTAINER() };
  return { account };
}

export async function logout(req: FastifyRequest, deps: AuthDeps): Promise<void> {
  const token = req.cookies[SESSION_COOKIE];
  if (token) await deleteSession(deps.pool, tokenHash(token));
}
