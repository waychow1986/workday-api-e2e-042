// 维护接口（计划 §4.2.2–§4.2.6）：全部要求维护人会话（AC12、FR-052）。
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Account } from '../auth/accounts.js';
import { resolveMaintainer, type AuthDeps } from '../auth/session.js';
import { parseDate } from '../domain/date.js';
import type { ChangeAction } from '../domain/diff.js';
import { apiError } from '../domain/queryParams.js';
import { readHistory, type HistoryFilter } from '../repo/historyRepo.js';
import {
  AdminError, addDraftEntries, deleteDraftEntry, discardDraft, getYearView, listYears, publishYear, updateDraftEntry,
} from '../repo/scheduleRepo.js';
import { invalidRequest, requireJsonBody, sendApiError } from './adminCommon.js';

declare module 'fastify' {
  interface FastifyRequest {
    maintainer?: Account;
  }
}

const YEAR_RE = /^\d{4}$/;
const REV_RE = /^(0|[1-9]\d{0,15})$/;

function parseYear(raw: string): number | null {
  if (!YEAR_RE.test(raw)) return null;
  const y = Number(raw);
  return y >= 1 ? y : null;
}

const invalidYear = (reply: FastifyReply) => sendApiError(reply, apiError(400, 'INVALID_YEAR', '年份不对，应为 4 位数字。'));

function isDateOrEmpty(v: unknown): boolean {
  return v === undefined || v === null || typeof v === 'string';
}

export function registerAdminApi(app: FastifyInstance, deps: AuthDeps): void {
  const pool = deps.pool;

  // 守卫：/admin/api/*（登录端点 /admin/api/session 由 sessionApi 自行处理）。
  // 按命中的路由模式判断，不看原始地址：原始地址可能带百分号编码或主机名（absolute-form），
  // 路由匹配前会被规范化，用原始地址判断会被绕过。
  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const route = req.routeOptions.url;
    if (route === undefined || !route.startsWith('/admin/api/') || route === '/admin/api/session') return;
    const r = await resolveMaintainer(req, deps);
    if ('error' in r) return sendApiError(reply, r.error);
    req.maintainer = r.account;
  });

  async function run(reply: FastifyReply, fn: () => Promise<unknown>) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AdminError) return sendApiError(reply, e.api);
      throw e;
    }
  }

  app.get('/admin/api/years', async () => listYears(pool, deps.now()));

  app.get<{ Params: { year: string } }>('/admin/api/years/:year', async (req, reply) => {
    const year = parseYear(req.params.year);
    if (year === null) return invalidYear(reply);
    return getYearView(pool, year, deps.now());
  });

  app.post<{ Params: { year: string } }>('/admin/api/years/:year/draft/entries', async (req, reply) => {
    const year = parseYear(req.params.year);
    if (year === null) return invalidYear(reply);
    const b = requireJsonBody(req, ['start', 'end', 'type', 'holidayName']);
    if (!b || !isDateOrEmpty(b.start) || !isDateOrEmpty(b.end) || !isDateOrEmpty(b.type) || !isDateOrEmpty(b.holidayName)) {
      return invalidRequest(reply);
    }
    return run(reply, () => addDraftEntries(pool, year, { start: b.start, end: b.end, type: b.type, holidayName: b.holidayName }, deps.now()));
  });

  app.put<{ Params: { year: string; date: string } }>('/admin/api/years/:year/draft/entries/:date', async (req, reply) => {
    const year = parseYear(req.params.year);
    if (year === null) return invalidYear(reply);
    const d = parseDate(req.params.date);
    if (!d.ok) return invalidRequest(reply, '日期不对。');
    const b = requireJsonBody(req, ['date', 'type', 'holidayName']);
    if (!b || !isDateOrEmpty(b.date) || !isDateOrEmpty(b.type) || !isDateOrEmpty(b.holidayName)) return invalidRequest(reply);
    return run(reply, () => updateDraftEntry(pool, year, d.date, { start: b.date, type: b.type, holidayName: b.holidayName }, deps.now()));
  });

  app.delete<{ Params: { year: string; date: string } }>('/admin/api/years/:year/draft/entries/:date', async (req, reply) => {
    const year = parseYear(req.params.year);
    if (year === null) return invalidYear(reply);
    const d = parseDate(req.params.date);
    if (!d.ok) return invalidRequest(reply, '日期不对。');
    return run(reply, () => deleteDraftEntry(pool, year, d.date, deps.now()));
  });

  app.delete<{ Params: { year: string }; Querystring: Record<string, unknown> }>('/admin/api/years/:year/draft', async (req, reply) => {
    const year = parseYear(req.params.year);
    if (year === null) return invalidYear(reply);
    const rev = req.query.draftRevision;
    if (typeof rev !== 'string' || !REV_RE.test(rev)) return invalidRequest(reply, '缺少 draftRevision。');
    return run(reply, () => discardDraft(pool, year, Number(rev), deps.now()));
  });

  app.post<{ Params: { year: string } }>('/admin/api/years/:year/publish', async (req, reply) => {
    const year = parseYear(req.params.year);
    if (year === null) return invalidYear(reply);
    const b = requireJsonBody(req, ['draftRevision', 'confirmEmpty']);
    if (!b || typeof b.draftRevision !== 'number' || !Number.isSafeInteger(b.draftRevision) || b.draftRevision < 0
      || (b.confirmEmpty !== undefined && typeof b.confirmEmpty !== 'boolean')) {
      return invalidRequest(reply);
    }
    const rev = b.draftRevision;
    const confirmEmpty = b.confirmEmpty === true;
    return run(reply, async () => {
      const r = await publishYear(pool, year, rev, confirmEmpty, req.maintainer!, deps.now());
      req.log.info({ year, batchId: r.batchId, changeCount: r.changeCount }, 'schedule published');
      return r;
    });
  });

  app.get<{ Querystring: Record<string, unknown> }>('/admin/api/history', async (req, reply) => {
    const q = req.query;
    const f: HistoryFilter = {};
    for (const k of Object.keys(q)) if (!['year', 'date', 'by', 'action'].includes(k)) return invalidRequest(reply);
    const str = (v: unknown) => (v === undefined || v === '' ? undefined : typeof v === 'string' ? v : null);
    const year = str(q.year);
    const date = str(q.date);
    const by = str(q.by);
    const action = str(q.action);
    if (year === null || date === null || by === null || action === null) return invalidRequest(reply);
    if (year !== undefined) {
      const y = parseYear(year);
      if (y === null) return invalidRequest(reply);
      f.year = y;
    }
    if (date !== undefined) {
      const d = parseDate(date);
      if (!d.ok) return invalidRequest(reply);
      f.date = d.date;
    }
    if (by !== undefined) {
      if (by.length > 64) return invalidRequest(reply);
      f.by = by;
    }
    if (action !== undefined) {
      if (!['add', 'update', 'delete'].includes(action)) return invalidRequest(reply);
      f.action = action as ChangeAction;
    }
    return readHistory(pool, f);
  });
}
