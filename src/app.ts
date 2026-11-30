// 组装 Fastify 应用：查询接口、维护接口、页面与健康检查。
import fastifyCookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { DestinationStream } from 'pino';
import type pg from 'pg';
import type { Accounts } from './auth/accounts.js';
import { registerHealth } from './routes/health.js';
import { registerQueryApi } from './routes/queryApi.js';
import { registerSessionApi } from './routes/sessionApi.js';
import { registerAdminApi } from './routes/adminApi.js';
import { NOT_FOUND_HTML, registerPages } from './routes/pages.js';

export interface AppDeps {
  pool: pg.Pool;
  accounts: Accounts;
  /** 当前时间；测试可注入固定时钟。 */
  now?: () => Date;
  logLevel?: string;
  /** 测试用：捕获日志输出。 */
  logStream?: DestinationStream;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const now = deps.now ?? (() => new Date());
  const app = Fastify({
    routerOptions: { ignoreTrailingSlash: true },
    bodyLimit: 64 * 1024,
    trustProxy: true,
    logger: {
      level: deps.logLevel ?? 'info',
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      formatters: { level: (label: string) => ({ level: label }) },
      redact: {
        paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
        censor: '[redacted]',
      },
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    },
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      req.log.info({ code: err.code }, 'bad request');
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: '请求格式不对。' } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务出错了，请稍后再试。' } });
  });

  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0]!;
    if (req.method === 'GET' && !path.startsWith('/api/') && !path.startsWith('/admin/api/')) {
      return reply.code(404).type('text/html; charset=utf-8').send(NOT_FOUND_HTML);
    }
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '没有这个接口。' } });
  });

  await app.register(fastifyCookie);
  registerHealth(app, deps.pool);
  registerQueryApi(app, deps.pool);
  const auth = { pool: deps.pool, accounts: deps.accounts, now };
  registerSessionApi(app, auth);
  registerAdminApi(app, auth);
  await registerPages(app);

  await app.ready();
  return app;
}
