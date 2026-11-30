// 纯日历运算（UTC），与服务端 src/domain/date.ts 同样口径。
const DAY = 86_400_000;

export function toDate(s: string): Date {
  return new Date(s + 'T00:00:00Z');
}

export function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  return fmt(new Date(toDate(s).getTime() + n * DAY));
}

/** ISO 星期：1=周一 … 7=周日 */
export function isoWeekday(s: string): number {
  return ((toDate(s).getUTCDay() + 6) % 7) + 1;
}

export function beijingThisYear(): number {
  return new Date(Date.now() + 8 * 3_600_000).getUTCFullYear();
}

/** 某年某月（1–12）第一个 ISO 星期 dow 的日期 */
export function firstWeekdayOfMonth(year: number, month: number, dow: number): string {
  let s = `${year}-${String(month).padStart(2, '0')}-01`;
  while (isoWeekday(s) !== dow) s = addDays(s, 1);
  return s;
}
