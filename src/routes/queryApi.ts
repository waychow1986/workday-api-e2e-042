// 查询接口（计划 §4.1）：内网调用，不需要任何凭据（FR-040、AC11）。
import type { FastifyInstance, FastifyReply } from 'fastify';
import type pg from 'pg';
import { YearNotRecordedError } from '../domain/calendar.js';
import { checkDate, checkN, checkRange, yearNotRecorded, type ApiError } from '../domain/queryParams.js';
import { withPublishedSnapshot } from '../repo/publishedRepo.js';

type Q = Record<string, unknown>;

function sendError(reply: FastifyReply, e: ApiError) {
  return reply.code(e.status).send(e.body);
}

export function registerQueryApi(app: FastifyInstance, pool: pg.Pool): void {
  app.addHook('onSend', async (req, reply) => {
    // 按命中的路由模式判断（原始地址可能带编码或主机名）；未命中路由的 /api/ 地址也不缓存。
    const route = req.routeOptions.url;
    if (route !== undefined ? route.startsWith('/api/') : req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.get<{ Params: { date: string } }>('/api/days/:date', async (req, reply) => {
    const d = checkDate(req.params.date, 'date');
    if ('error' in d) return sendError(reply, d.error);
    try {
      return await withPublishedSnapshot(pool, cal => cal.classifyDay(d.date));
    } catch (e) {
      if (e instanceof YearNotRecordedError) return sendError(reply, yearNotRecorded('day', e.years, d.date));
      throw e;
    }
  });

  app.get<{ Querystring: Q }>('/api/days', async (req, reply) => {
    const r = checkRange(req.query.start, req.query.end);
    if ('error' in r) return sendError(reply, r.error);
    try {
      const days = await withPublishedSnapshot(pool, cal => cal.queryRange(r.start, r.end));
      return { start: r.start, end: r.end, count: days.length, workdayCount: days.filter(x => x.isWorkday).length, days };
    } catch (e) {
      if (e instanceof YearNotRecordedError) return sendError(reply, yearNotRecorded('range', e.years));
      throw e;
    }
  });

  app.get<{ Querystring: Q }>('/api/workdays/next', async (req, reply) => {
    const d = checkDate(req.query.date, 'date');
    if ('error' in d) return sendError(reply, d.error);
    try {
      const r = await withPublishedSnapshot(pool, cal => cal.findNthWorkday(d.date, 1));
      return { from: d.date, result: r.result, resultDay: r.resultDay, skippedNonWorkdays: r.skippedNonWorkdays };
    } catch (e) {
      if (e instanceof YearNotRecordedError) return sendError(reply, yearNotRecorded('workday', e.years));
      throw e;
    }
  });

  app.get<{ Querystring: Q }>('/api/workdays/nth', async (req, reply) => {
    const d = checkDate(req.query.date, 'date');
    if ('error' in d) return sendError(reply, d.error);
    const n = checkN(req.query.n);
    if ('error' in n) return sendError(reply, n.error);
    try {
      const r = await withPublishedSnapshot(pool, cal => cal.findNthWorkday(d.date, n.n));
      return { from: d.date, n: n.n, result: r.result, resultDay: r.resultDay, skippedNonWorkdays: r.skippedNonWorkdays };
    } catch (e) {
      if (e instanceof YearNotRecordedError) return sendError(reply, yearNotRecorded('workday', e.years));
      throw e;
    }
  });
}
