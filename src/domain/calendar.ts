// 判断与推算（计划 §5.1；FR-001、FR-005、FR-020–FR-034）。纯逻辑，数据来自 YearSource。
import { addDays, daysBetween, isoWeekday, weekdayName, yearOf, type IsoDate } from './date.js';

export type EntryType = 'holiday' | 'adjusted_workday';
export type DayType = 'workday' | 'weekend' | EntryType;

export interface Entry {
  type: EntryType;
  holidayName: string;
}

export interface YearData {
  /** 是否“已录入”：只看 schedule_year.published（A2、BR-2）。 */
  recorded: boolean;
  entries: Map<IsoDate, Entry>;
}

export interface YearSource {
  load(year: number): Promise<YearData>;
}

export interface Day {
  date: IsoDate;
  weekday: number;
  weekdayName: string;
  isWorkday: boolean;
  type: DayType;
  typeName: string;
  holidayName: string | null;
}

export interface NthResult {
  result: IsoDate;
  resultDay: Day;
  skippedNonWorkdays: number;
}

export const TYPE_NAMES: Record<DayType, string> = {
  workday: '普通工作日',
  weekend: '周末',
  holiday: '节假日放假',
  adjusted_workday: '调休上班',
};

export class YearNotRecordedError extends Error {
  constructor(
    public readonly years: number[],
    public readonly date?: IsoDate,
  ) {
    super(`year not recorded: ${years.join(',')}`);
  }
}

/** 一次请求一个实例：按年懒加载并记住结果，保证一个请求只看同一份数据。 */
export class Calendar {
  private readonly cache = new Map<number, Promise<YearData>>();

  constructor(private readonly source: YearSource) {}

  private year(y: number): Promise<YearData> {
    let p = this.cache.get(y);
    if (!p) {
      p = this.source.load(y);
      this.cache.set(y, p);
    }
    return p;
  }

  async classifyDay(date: IsoDate): Promise<Day> {
    const data = await this.year(yearOf(date));
    if (!data.recorded) throw new YearNotRecordedError([yearOf(date)], date);
    return buildDay(date, data.entries.get(date));
  }

  async queryRange(start: IsoDate, end: IsoDate): Promise<Day[]> {
    const missing: number[] = [];
    for (let y = yearOf(start); y <= yearOf(end); y++) {
      if (!(await this.year(y)).recorded) missing.push(y);
    }
    if (missing.length) throw new YearNotRecordedError(missing);
    const n = daysBetween(start, end);
    const out: Day[] = [];
    for (let i = 0; i <= n; i++) out.push(await this.classifyDay(addDays(start, i)));
    return out;
  }

  /** 不含 from，从次日起数第 n 个工作日（FR-031）。遇到未录入年份立即报错（FR-034）。 */
  async findNthWorkday(from: IsoDate, n: number): Promise<NthResult> {
    let cur = from;
    let count = 0;
    let skipped = 0;
    for (;;) {
      cur = addDays(cur, 1);
      const day = await this.classifyDay(cur);
      if (day.isWorkday) {
        count++;
        if (count === n) return { result: cur, resultDay: day, skippedNonWorkdays: skipped };
      } else {
        skipped++;
      }
    }
  }
}

export function buildDay(date: IsoDate, entry: Entry | undefined): Day {
  const dow = isoWeekday(date);
  let type: DayType;
  if (entry) type = entry.type;
  else type = dow >= 6 ? 'weekend' : 'workday';
  return {
    date,
    weekday: dow,
    weekdayName: weekdayName(dow),
    isWorkday: type === 'workday' || type === 'adjusted_workday',
    type,
    typeName: TYPE_NAMES[type],
    holidayName: entry ? entry.holidayName : null,
  };
}
