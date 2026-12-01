// 维护人登录 / 当前会话 / 退出（计划 §4.2.1）。
import type { FastifyInstance } from 'fastify';
import { DUMMY_HASH, verifyPassword } from '../auth/password.js';
import {
  clearSessionCookie, logout, newToken, NOT_MAINTAINER, resolveMaintainer, setSessionCookie, SESSION_HOURS, tokenHash,
  type AuthDeps,
} from '../auth/session.js';
import { apiError } from '../domain/queryParams.js';
import { createSession } from '../repo/sessionRepo.js';
import { invalidRequest, requireJsonBody } from './adminCommon.js';

export function registerSessionApi(app: FastifyInstance, deps: AuthDeps): void {
  app.post('/admin/api/session', async (req, reply) => {
    const body = requireJsonBody(req, ['account', 'password']);
    if (!body) return invalidRequest(reply);
    const { account, password } = body;
    if (typeof account !== 'string' || account.length < 1 || account.length > 64
      || typeof password !== 'string' || password.length < 1 || password.length > 256) {
      return invalidRequest(reply);
    }
    const acct = deps.accounts.get(account);
    const ok = await verifyPassword(password, acct ? acct.passwordHash : DUMMY_HASH);
    if (!acct || !ok) {
      const e = apiError(401, 'INVALID_CREDENTIALS', '账号或密码不对，请重新输入。');
      return reply.code(e.status).send(e.body);
    }
    if (!acct.maintainer) {
      const e = NOT_MAINTAINER();
      return reply.code(e.status).send(e.body);
    }
    const token = newToken();
    await createSession(deps.pool, tokenHash(token), acct.account, deps.now(), SESSION_HOURS);
    setSessionCookie(reply, token);
    req.log.info({ account: acct.account }, 'maintainer logged in');
    return { account: acct.account, name: acct.name };
  });

  app.get('/admin/api/session', async (req, reply) => {
    const r = await resolveMaintainer(req, deps);
    if ('error' in r) return reply.code(r.error.status).send(r.error.body);
    return { account: r.account.account, name: r.account.name };
  });

  app.delete('/admin/api/session', async (req, reply) => {
    await logout(req, deps);
    clearSessionCookie(reply);
    return reply.code(204).send();
  });
}
