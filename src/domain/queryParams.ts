// 查询参数校验与错误响应（计划 §4.1.5；FR-011、FR-021、FR-022、FR-032、FR-041）。
import { daysBetween, parseDate, type IsoDate } from './date.js';

export interface ApiError {
  status: number;
  body: { error: { code: string; message: string; [k: string]: unknown } };
}

export const MAX_RANGE_DAYS = 366;
export const MAX_N = 366;

export function apiError(status: number, code: string, message: string, extra: Record<string, unknown> = {}): ApiError {
  return { status, body: { error: { code, message, ...extra } } };
}

function raw(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map(String).join(',');
  return String(value);
}

function truncate(s: string): string {
  const chars = Array.from(s);
  return chars.length > 40 ? chars.slice(0, 40).join('') : s;
}

export function checkDate(value: unknown, field: string): { ok: true; date: IsoDate } | { error: ApiError } {
  const r = parseDate(Array.isArray(value) ? raw(value) || 'x' : value);
  if (r.ok) return { ok: true, date: r.date };
  const v = truncate(raw(value));
  let message: string;
  if (r.reason === 'empty') message = `缺少日期 ${field}。`;
  else if (r.reason === 'not-exist') message = `日期不存在：${v}。`;
  else message = `日期格式不对：“${v}”。请用 YYYY-MM-DD，例如 2026-10-01。`;
  return { error: apiError(400, 'INVALID_DATE', message, { field, value: v }) };
}

export function checkRange(start: unknown, end: unknown): { ok: true; start: IsoDate; end: IsoDate; days: number } | { error: ApiError } {
  const s = checkDate(start, 'start');
  if ('error' in s) return s;
  const e = checkDate(end, 'end');
  if ('error' in e) return e;
  if (s.date > e.date) {
    return { error: apiError(400, 'START_AFTER_END', `开始日期 ${s.date} 晚于结束日期 ${e.date}。`, { start: s.date, end: e.date }) };
  }
  const days = daysBetween(s.date, e.date) + 1;
  if (days > MAX_RANGE_DAYS) {
    return { error: apiError(400, 'RANGE_TOO_LONG', `区间共 ${days} 天，单次最多查 ${MAX_RANGE_DAYS} 天。`, { days, maxDays: MAX_RANGE_DAYS }) };
  }
  return { ok: true, start: s.date, end: e.date, days };
}

const N_RE = /^[1-9]\d{0,2}$/;

export function checkN(value: unknown): { ok: true; n: number } | { error: ApiError } {
  const v = raw(value);
  if (typeof value === 'string' && N_RE.test(value) && Number(value) <= MAX_N) return { ok: true, n: Number(value) };
  const shown = truncate(v);
  return { error: apiError(400, 'INVALID_N', `N 必须是 1 到 ${MAX_N} 之间的整数，收到：“${shown}”。`, { value: shown, min: 1, max: MAX_N }) };
}

export function yearNotRecorded(kind: 'day' | 'range' | 'workday', years: number[], date?: IsoDate): ApiError {
  const ys = [...years].sort((a, b) => a - b);
  let message: string;
  if (kind === 'day') message = `${ys[0]} 年安排未录入，无法判断 ${date} 是不是工作日。`;
  else if (kind === 'range') message = `区间里有 ${ys.join('、')} 年的日期，该年安排未录入，本次不返回任何一天的结果。`;
  else message = `推算要用到 ${ys.join('、')} 年的日期，该年安排未录入，无法给出结果。`;
  return apiError(404, 'YEAR_NOT_RECORDED', message, { years: ys });
}
