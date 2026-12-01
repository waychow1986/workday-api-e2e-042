import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

export function registerHealth(app: FastifyInstance, pool: pg.Pool): void {
  app.get('/healthz', { logLevel: 'warn' }, async (req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ok' };
    } catch (err) {
      req.log.error({ err: { message: (err as Error).message } }, 'database unavailable');
      return reply.code(503).send({ status: 'db-unavailable' });
    }
  });
}
