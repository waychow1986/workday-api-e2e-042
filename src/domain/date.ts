// 公历日期的纯日历运算。日期一律用 'YYYY-MM-DD' 字符串表示，计算按 UTC 进行，不经过本地时区（A3）。

export type IsoDate = string;

export type ParseResult =
  | { ok: true; date: IsoDate }
  | { ok: false; reason: 'empty' | 'format' | 'not-exist' };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** 严格解析：只接受 YYYY-MM-DD，年份 0001–9999，且该日真实存在（S5）。 */
export function parseDate(value: unknown): ParseResult {
  if (value === undefined || value === null || value === '') return { ok: false, reason: 'empty' };
  if (typeof value !== 'string' || !DATE_RE.test(value)) return { ok: false, reason: 'format' };
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return { ok: false, reason: 'not-exist' };
  return { ok: true, date: value };
}

export function isValidDate(value: unknown): value is IsoDate {
  return parseDate(value).ok;
}

/** 距 1970-01-01 的天数。 */
export function toDayNumber(date: IsoDate): number {
  const d = new Date(0);
  d.setUTCFullYear(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  d.setUTCHours(0, 0, 0, 0);
  return Math.round(d.getTime() / MS_PER_DAY);
}

export function fromDayNumber(n: number): IsoDate {
  const d = new Date(n * MS_PER_DAY);
  const y = d.getUTCFullYear();
  return `${String(y).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromDayNumber(toDayNumber(date) + days);
}

/** to − from 的天数。 */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return toDayNumber(to) - toDayNumber(from);
}

/** ISO 星期：1=周一 … 7=周日。 */
export function isoWeekday(date: IsoDate): number {
  // 1970-01-01 是周四（ISO 4）
  const n = toDayNumber(date);
  return ((((n + 3) % 7) + 7) % 7) + 1;
}

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function weekdayName(isoDow: number): string {
  return WEEKDAY_NAMES[isoDow - 1]!;
}

export function isWeekend(date: IsoDate): boolean {
  return isoWeekday(date) >= 6;
}

export function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** 按北京时间（UTC+8，无夏令时）取“今天”。 */
export function beijingToday(now: Date): IsoDate {
  return fromDayNumber(Math.floor((now.getTime() + 8 * 3_600_000) / MS_PER_DAY));
}

/** 把时间格式化为 ISO 8601 北京时间，精确到秒：2026-06-18T15:40:00+08:00。 */
export function toBeijingIso(t: Date): string {
  const shifted = new Date(t.getTime() + 8 * 3_600_000);
  return shifted.toISOString().slice(0, 19) + '+08:00';
}
