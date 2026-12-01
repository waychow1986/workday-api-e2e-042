// 修改历史读取（计划 §4.2.6；FR-090–FR-093）。只有 SELECT；写入在 scheduleRepo.publishYear 中（只 INSERT）。
import type pg from 'pg';
import type { EntryType } from '../domain/calendar.js';
import { isoWeekday, toBeijingIso, type IsoDate } from '../domain/date.js';
import type { ChangeAction } from '../domain/diff.js';

export interface HistoryFilter {
  year?: number;
  date?: IsoDate;
  by?: string;
  action?: ChangeAction;
}

export interface Person {
  account: string;
  name: string;
}

export interface HistoryChange {
  date: IsoDate;
  weekday: number;
  action: ChangeAction;
  before: { type: EntryType; holidayName: string } | null;
  after: { type: EntryType; holidayName: string } | null;
}

export interface HistoryBatch {
  id: number;
  year: number;
  kind: 'first_save' | 'update';
  savedAt: string;
  savedBy: Person;
  changeCount: number;
  matchedCount: number;
  changes: HistoryChange[];
}

export interface History {
  matchedChangeCount: number;
  filters: { years: number[]; people: Person[] };
  batches: HistoryBatch[];
}

interface BatchRow {
  id: number;
  year: number;
  saved_at: Date;
  saved_by_account: string;
  saved_by_name: string;
  kind: 'first_save' | 'update';
  change_count: number;
}

interface ItemRow {
  batch_id: number;
  day: string;
  action: ChangeAction;
  before_type: EntryType | null;
  before_name: string | null;
  after_type: EntryType | null;
  after_name: string | null;
}

export async function readHistory(pool: pg.Pool, f: HistoryFilter): Promise<History> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const batches = (await client.query<BatchRow>(
      'SELECT id, year, saved_at, saved_by_account, saved_by_name, kind, change_count FROM change_batch ORDER BY saved_at DESC, id DESC',
    )).rows;
    const items = (await client.query<ItemRow>(
      'SELECT batch_id, day, action, before_type, before_name, after_type, after_name FROM change_item ORDER BY batch_id, day',
    )).rows;
    await client.query('COMMIT');

    const byBatch = new Map<number, ItemRow[]>();
    for (const it of items) {
      let list = byBatch.get(it.batch_id);
      if (!list) byBatch.set(it.batch_id, (list = []));
      list.push(it);
    }

    const years = [...new Set(batches.map(b => b.year))].sort((a, b) => b - a);
    const people = new Map<string, string>();
    for (const b of batches) if (!people.has(b.saved_by_account)) people.set(b.saved_by_account, b.saved_by_name); // 已按时间降序
    const peopleList = [...people].map(([account, name]) => ({ account, name })).sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : 0));

    const out: HistoryBatch[] = [];
    let matched = 0;
    for (const b of batches) {
      if (f.year !== undefined && b.year !== f.year) continue;
      if (f.by !== undefined && b.saved_by_account !== f.by) continue;
      const changes = (byBatch.get(b.id) ?? [])
        .filter(it => (f.date === undefined || it.day === f.date) && (f.action === undefined || it.action === f.action))
        .map(it => ({
          date: it.day,
          weekday: isoWeekday(it.day),
          action: it.action,
          before: it.before_type ? { type: it.before_type, holidayName: it.before_name! } : null,
          after: it.after_type ? { type: it.after_type, holidayName: it.after_name! } : null,
        }));
      const emptyFirstSave = b.change_count === 0 && f.date === undefined && f.action === undefined;
      if (!changes.length && !emptyFirstSave) continue;
      matched += changes.length;
      out.push({
        id: b.id,
        year: b.year,
        kind: b.kind,
        savedAt: toBeijingIso(b.saved_at),
        savedBy: { account: b.saved_by_account, name: b.saved_by_name },
        changeCount: b.change_count,
        matchedCount: changes.length,
        changes,
      });
    }
    return { matchedChangeCount: matched, filters: { years, people: peopleList }, batches: out };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
