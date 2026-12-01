// 录入校验（计划 §5.3；FR-073、FR-074、BR-1）。按固定顺序收集全部问题。
import { addDays, daysBetween, isWeekend, parseDate, yearOf, type IsoDate } from './date.js';
import type { EntryType } from './calendar.js';

export interface EntryInput {
  start: unknown;
  end?: unknown;
  type: unknown;
  holidayName: unknown;
}

export interface Problem {
  code: string;
  message: string;
  dates?: IsoDate[];
}

export type ValidationResult =
  | { ok: true; days: IsoDate[]; type: EntryType; holidayName: string }
  | { problems: Problem[] };

export const NAME_MAX = 10;
// 控制字符（含换行、制表）与 Unicode 行/段分隔符
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function listDates(dates: IsoDate[]): string {
  return dates.slice(0, 3).join('、') + (dates.length > 3 ? ' 等' : '');
}

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

/**
 * @param existing 当前草稿中已有的日期
 * @param editing  修改时被修改的那一条的日期（重复检查时排除）
 */
export function validateEntry(year: number, input: EntryInput, existing: ReadonlySet<IsoDate>, editing?: IsoDate): ValidationResult {
  const problems: Problem[] = [];
  let start: IsoDate | undefined;
  let end: IsoDate | undefined;

  if (isEmpty(input.start)) {
    problems.push({ code: 'DATE_REQUIRED', message: '请选择日期。' });
  } else {
    const s = parseDate(input.start);
    if (s.ok) start = s.date;
    else problems.push({ code: 'DATE_INVALID', message: `日期不对：${String(input.start).slice(0, 40)}。` });
  }
  if (!isEmpty(input.end)) {
    const e = parseDate(input.end);
    if (e.ok) end = e.date;
    else problems.push({ code: 'DATE_INVALID', message: `日期不对：${String(input.end).slice(0, 40)}。` });
  }

  let days: IsoDate[] = [];
  if (start && problems.length === 0) {
    const last = end ?? start;
    if (yearOf(start) !== year || yearOf(last) !== year) {
      problems.push({ code: 'DATE_OUT_OF_YEAR', message: `日期必须在 ${year} 年内。其他年份请到该年的页面录入。` });
    } else if (last < start) {
      problems.push({ code: 'END_BEFORE_START', message: '结束日期不能早于开始日期。' });
    } else {
      const n = daysBetween(start, last);
      for (let i = 0; i <= n; i++) days.push(addDays(start, i));
    }
  }

  const typeOk = input.type === 'holiday' || input.type === 'adjusted_workday';
  if (typeOk && input.type === 'adjusted_workday' && days.length) {
    const bad = days.filter(d => !isWeekend(d));
    if (bad.length) {
      problems.push({
        code: 'ADJUSTED_WORKDAY_NOT_WEEKEND',
        message: `调休上班只能录在周六或周日；${listDates(bad)} 本来就是工作日。`,
        dates: bad,
      });
    }
  }
  const dup = days.filter(d => d !== editing && existing.has(d));
  if (dup.length) {
    problems.push({ code: 'DUPLICATE_DATE', message: `${listDates(dup)} 已经录过，同一天只能有一条。请直接修改那一条。`, dates: dup });
  }
  if (!typeOk) problems.push({ code: 'TYPE_INVALID', message: '请选择类型。' });

  const name = typeof input.holidayName === 'string' ? input.holidayName.trim() : '';
  if (!name) problems.push({ code: 'NAME_REQUIRED', message: '请填写节日名称。' });
  else if (Array.from(name).length > NAME_MAX) problems.push({ code: 'NAME_TOO_LONG', message: `节日名称最多 ${NAME_MAX} 个字。` });
  else if (CONTROL_RE.test(name)) problems.push({ code: 'NAME_INVALID', message: '节日名称不能包含换行或控制字符。' });

  if (problems.length) return { problems };
  return { ok: true, days, type: input.type as EntryType, holidayName: name };
}
