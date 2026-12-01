// 年份、共享草稿与保存并生效（计划 §3.1、§4.2.2–§4.2.5、§5.2；FR-060–FR-079、S1）。
import type pg from 'pg';
import type { Account } from '../auth/accounts.js';
import { withTransaction } from '../db/pool.js';
import type { Entry, EntryType } from '../domain/calendar.js';
import { beijingToday, isoWeekday, toBeijingIso, yearOf, type IsoDate } from '../domain/date.js';
import { computeDiff, sameEntry } from '../domain/diff.js';
import { validateEntry, type EntryInput } from '../domain/entryRules.js';
import { apiError, type ApiError } from '../domain/queryParams.js';

type Db = pg.Pool | pg.PoolClient;
type EntryMap = Map<IsoDate, Entry>;

export class AdminError extends Error {
  constructor(public readonly api: ApiError) {
    super(api.body.error.code);
  }
}

interface YearRow {
  year: number;
  published: boolean;
  last_saved_at: Date | null;
  last_saved_by_name: string | null;
  has_draft: boolean;
  draft_revision: number;
}

export type YearStatus = 'recorded' | 'draft' | 'unrecorded';

export interface YearEntry {
  date: IsoDate;
  weekday: number;
  type: EntryType;
  holidayName: string;
  draftState: null | 'added' | 'modified' | 'deleted';
  published: Entry | null;
}

export interface YearView {
  year: number;
  status: YearStatus;
  creatable: boolean;
  hasDraft: boolean;
  draftRevision: number;
  pendingChangeCount: number;
  lastSavedBy: string | null;
  lastSavedAt: string | null;
  counts: { total: number; holidayDays: number; adjustedWorkdays: number };
  entries: YearEntry[];
}

export interface HolidayCount {
  name: string;
  holidayDays: number;
  adjustedWorkdays: number;
}

export interface YearSummary {
  year: number;
  status: 'recorded' | 'draft';
  hasUnsavedChanges: boolean;
  holidayDays: number;
  adjustedWorkdays: number;
  countsIncludeDraft: boolean;
  byHoliday: HolidayCount[];
  lastSavedBy: string | null;
  lastSavedAt: string | null;
}

export interface YearList {
  today: IsoDate;
  thisYear: number;
  creatableYears: number[];
  years: YearSummary[];
}

export interface PublishResult {
  batchId: number;
  kind: 'first_save' | 'update';
  changeCount: number;
  year: YearView;
}

const YEAR_COLS = 'year, published, last_saved_at, last_saved_by_name, has_draft, draft_revision';

export function thisYearOf(now: Date): number {
  return yearOf(beijingToday(now));
}

export function inCreatableRange(year: number, now: Date): boolean {
  const t = thisYearOf(now);
  return year >= t - 1 && year <= t + 2;
}

function statusOf(row: YearRow | undefined): YearStatus {
  if (!row) return 'unrecorded';
  if (row.published) return 'recorded';
  return row.has_draft ? 'draft' : 'unrecorded';
}

function operable(row: YearRow | undefined, year: number, now: Date): boolean {
  return !!row && (row.published || row.has_draft) ? true : inCreatableRange(year, now);
}

const notCreatable = (year: number) =>
  new AdminError(apiError(409, 'YEAR_NOT_CREATABLE', `${year} 年不在可新建的范围内（今年的前一年至后两年），不能录入。`));

async function loadEntries(db: Db, table: 'published_entry' | 'draft_entry', years: number[]): Promise<Map<number, EntryMap>> {
  const out = new Map<number, EntryMap>();
  for (const y of years) out.set(y, new Map());
  if (!years.length) return out;
  const r = await db.query<{ day: string; year: number; type: EntryType; holiday_name: string }>(
    `SELECT day, year, type, holiday_name FROM ${table} WHERE year = ANY($1::smallint[]) ORDER BY day`,
    [years],
  );
  for (const row of r.rows) out.get(row.year)!.set(row.day, { type: row.type, holidayName: row.holiday_name });
  return out;
}

async function loadYearData(db: Db, year: number) {
  const r = await db.query<YearRow>(`SELECT ${YEAR_COLS} FROM schedule_year WHERE year = $1`, [year]);
  const row = r.rows[0];
  const published = (await loadEntries(db, 'published_entry', [year])).get(year)!;
  const draft = row?.has_draft ? (await loadEntries(db, 'draft_entry', [year])).get(year)! : undefined;
  return { row, published, draft };
}

function countEntries(entries: Iterable<Entry>) {
  let holidayDays = 0;
  let adjustedWorkdays = 0;
  for (const e of entries) {
    if (e.type === 'holiday') holidayDays++;
    else adjustedWorkdays++;
  }
  return { holidayDays, adjustedWorkdays };
}

function byHoliday(entries: EntryMap): HolidayCount[] {
  const groups = new Map<string, HolidayCount & { first: IsoDate }>();
  for (const [date, e] of [...entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let g = groups.get(e.holidayName);
    if (!g) {
      g = { name: e.holidayName, holidayDays: 0, adjustedWorkdays: 0, first: date };
      groups.set(e.holidayName, g);
    }
    if (e.type === 'holiday') g.holidayDays++;
    else g.adjustedWorkdays++;
  }
  return [...groups.values()].sort((a, b) => (a.first < b.first ? -1 : 1)).map(({ first: _f, ...rest }) => rest);
}

function buildView(year: number, row: YearRow | undefined, published: EntryMap, draft: EntryMap | undefined, now: Date): YearView {
  const entries: YearEntry[] = [];
  let pending = 0;
  if (draft) {
    const dates = [...new Set([...published.keys(), ...draft.keys()])].sort();
    for (const date of dates) {
      const p = published.get(date);
      const d = draft.get(date);
      if (d && !p) {
        entries.push({ date, weekday: isoWeekday(date), ...d, draftState: 'added', published: null });
        pending++;
      } else if (d && p) {
        const same = sameEntry(p, d);
        entries.push({ date, weekday: isoWeekday(date), ...d, draftState: same ? null : 'modified', published: same ? null : { ...p } });
        if (!same) pending++;
      } else if (p) {
        entries.push({ date, weekday: isoWeekday(date), ...p, draftState: 'deleted', published: null });
        pending++;
      }
    }
  } else {
    for (const [date, p] of [...published].sort(([a], [b]) => (a < b ? -1 : 1))) {
      entries.push({ date, weekday: isoWeekday(date), ...p, draftState: null, published: null });
    }
  }
  const live = entries.filter(e => e.draftState !== 'deleted');
  const c = countEntries(live);
  return {
    year,
    status: statusOf(row),
    creatable: operable(row, year, now),
    hasDraft: !!row?.has_draft,
    draftRevision: row?.draft_revision ?? 0,
    pendingChangeCount: pending,
    lastSavedBy: row?.last_saved_by_name ?? null,
    lastSavedAt: row?.last_saved_at ? toBeijingIso(row.last_saved_at) : null,
    counts: { total: live.length, ...c },
    entries,
  };
}

export async function getYearView(db: Db, year: number, now: Date): Promise<YearView> {
  const { row, published, draft } = await loadYearData(db, year);
  return buildView(year, row, published, draft, now);
}

export async function listYears(pool: pg.Pool, now: Date): Promise<YearList> {
  return withTransaction(pool, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', async c => {
    const r = await c.query<YearRow>(`SELECT ${YEAR_COLS} FROM schedule_year WHERE published OR has_draft ORDER BY year DESC`);
    const ys = r.rows.map(x => x.year);
    const pub = await loadEntries(c, 'published_entry', ys);
    const dr = await loadEntries(c, 'draft_entry', r.rows.filter(x => x.has_draft).map(x => x.year));
    const today = beijingToday(now);
    const thisYear = yearOf(today);
    const years: YearSummary[] = r.rows.map(row => {
      const published = pub.get(row.year)!;
      const draft = row.has_draft ? dr.get(row.year)! : undefined;
      const current = draft ?? published;
      const pending = draft ? computeDiff(published, draft).length : 0;
      const hasUnsaved = row.published && !!draft && pending > 0;
      return {
        year: row.year,
        status: row.published ? 'recorded' : 'draft',
        hasUnsavedChanges: hasUnsaved,
        ...countEntries(current.values()),
        countsIncludeDraft: hasUnsaved,
        byHoliday: byHoliday(current),
        lastSavedBy: row.last_saved_by_name,
        lastSavedAt: row.last_saved_at ? toBeijingIso(row.last_saved_at) : null,
      };
    });
    const recorded = new Set(r.rows.filter(x => x.published).map(x => x.year));
    const creatableYears = [thisYear - 1, thisYear, thisYear + 1, thisYear + 2].filter(y => !recorded.has(y));
    return { today, thisYear, creatableYears, years };
  });
}

/** 取得并锁住该年行；在可新建范围内时先插入（行永不删除）。 */
async function lockYear(c: pg.PoolClient, year: number, now: Date, insertIfCreatable: boolean): Promise<YearRow | undefined> {
  if (insertIfCreatable && inCreatableRange(year, now)) {
    await c.query('INSERT INTO schedule_year (year) VALUES ($1) ON CONFLICT DO NOTHING', [year]);
  }
  const r = await c.query<YearRow>(`SELECT ${YEAR_COLS} FROM schedule_year WHERE year = $1 FOR UPDATE`, [year]);
  return r.rows[0];
}

type DraftOp = (draft: EntryMap, year: number) => void;

async function draftOperation(pool: pg.Pool, year: number, now: Date, op: DraftOp): Promise<YearView> {
  return withTransaction(pool, 'BEGIN', async c => {
    const row = await lockYear(c, year, now, true);
    if (!row || !operable(row, year, now)) throw notCreatable(year);
    const { published, draft: existingDraft } = await loadYearData(c, year);
    const draft: EntryMap = existingDraft ?? new Map(published);
    op(draft, year); // 校验不过时抛 AdminError，事务回滚
    // 把草稿表改成 draft 的内容
    await c.query('DELETE FROM draft_entry WHERE year = $1', [year]);
    await insertEntries(c, 'draft_entry', year, draft);
    await c.query('UPDATE schedule_year SET has_draft = true, draft_revision = draft_revision + 1 WHERE year = $1', [year]);
    return getYearView(c, year, now);
  });
}

async function insertEntries(c: pg.PoolClient, table: 'published_entry' | 'draft_entry', year: number, entries: EntryMap): Promise<void> {
  if (!entries.size) return;
  const days: string[] = [];
  const types: string[] = [];
  const names: string[] = [];
  for (const [d, e] of entries) {
    days.push(d);
    types.push(e.type);
    names.push(e.holidayName);
  }
  await c.query(
    `INSERT INTO ${table} (day, year, type, holiday_name)
     SELECT d, $1, t, n FROM unnest($2::date[], $3::text[], $4::text[]) AS x(d, t, n)`,
    [year, days, types, names],
  );
}

function entryInvalid(problems: Array<{ code: string; message: string; dates?: string[] }>): AdminError {
  return new AdminError(apiError(422, 'ENTRY_INVALID', problems.map(p => p.message).join(' '), { problems }));
}

const entryNotFound = (date: string) => new AdminError(apiError(404, 'ENTRY_NOT_FOUND', `${date} 没有安排，可能已被其他维护人删除，请刷新后再试。`));

export function addDraftEntries(pool: pg.Pool, year: number, input: EntryInput, now: Date): Promise<YearView> {
  return draftOperation(pool, year, now, draft => {
    const r = validateEntry(year, input, new Set(draft.keys()));
    if ('problems' in r) throw entryInvalid(r.problems);
    for (const d of r.days) draft.set(d, { type: r.type, holidayName: r.holidayName });
  });
}

export function updateDraftEntry(pool: pg.Pool, year: number, date: IsoDate, input: EntryInput, now: Date): Promise<YearView> {
  return draftOperation(pool, year, now, draft => {
    if (!draft.has(date)) throw entryNotFound(date);
    const r = validateEntry(year, { ...input, end: null }, new Set(draft.keys()), date);
    if ('problems' in r) throw entryInvalid(r.problems);
    draft.delete(date);
    draft.set(r.days[0]!, { type: r.type, holidayName: r.holidayName });
  });
}

export function deleteDraftEntry(pool: pg.Pool, year: number, date: IsoDate, now: Date): Promise<YearView> {
  return draftOperation(pool, year, now, draft => {
    if (!draft.has(date)) throw entryNotFound(date);
    draft.delete(date);
  });
}

function draftChanged(view: YearView): AdminError {
  return new AdminError(apiError(409, 'DRAFT_CHANGED', '这份草稿刚被其他维护人改过，请看一下最新内容后再保存。', { year: view }));
}

export async function discardDraft(pool: pg.Pool, year: number, revision: number, now: Date): Promise<YearView> {
  return withTransaction(pool, 'BEGIN', async c => {
    const row = await lockYear(c, year, now, false);
    const current = row?.draft_revision ?? 0;
    if (revision !== current) throw draftChanged(await getYearView(c, year, now));
    if (row?.has_draft) {
      await c.query('DELETE FROM draft_entry WHERE year = $1', [year]);
      await c.query('UPDATE schedule_year SET has_draft = false, draft_revision = draft_revision + 1 WHERE year = $1', [year]);
    }
    return getYearView(c, year, now);
  });
}

export async function publishYear(pool: pg.Pool, year: number, revision: number, confirmEmpty: boolean, who: Account, now: Date): Promise<PublishResult> {
  return withTransaction(pool, 'BEGIN', async c => {
    const row = await lockYear(c, year, now, true);
    if (!row || !operable(row, year, now)) throw notCreatable(year);
    if (revision !== row.draft_revision) throw draftChanged(await getYearView(c, year, now));
    const { published, draft } = await loadYearData(c, year);
    const target = draft ?? published;
    const diff = computeDiff(published, target);
    if (row.published && diff.length === 0) {
      throw new AdminError(apiError(409, 'NOTHING_TO_SAVE', '没有未保存的修改，不需要保存。'));
    }
    if (!row.published && target.size === 0 && !confirmEmpty) {
      throw new AdminError(apiError(409, 'EMPTY_YEAR_CONFIRM_REQUIRED',
        `${year} 年一条都没有录。确认这一年没有任何放假和调休后，请再确认一次。`));
    }
    await c.query('DELETE FROM published_entry WHERE year = $1', [year]);
    await insertEntries(c, 'published_entry', year, target);
    await c.query(
      `UPDATE schedule_year
          SET published = true, has_draft = false, draft_revision = draft_revision + 1,
              last_saved_at = $2, last_saved_by_account = $3, last_saved_by_name = $4
        WHERE year = $1`,
      [year, now, who.account, who.name],
    );
    await c.query('DELETE FROM draft_entry WHERE year = $1', [year]);
    const kind = row.published ? 'update' : 'first_save';
    const b = await c.query<{ id: number }>(
      `INSERT INTO change_batch (year, saved_at, saved_by_account, saved_by_name, kind, change_count)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [year, now, who.account, who.name, kind, diff.length],
    );
    const batchId = b.rows[0]!.id;
    if (diff.length) {
      await c.query(
        `INSERT INTO change_item (batch_id, day, action, before_type, before_name, after_type, after_name)
         SELECT $1, d, a, bt, bn, at, an
           FROM unnest($2::date[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS x(d, a, bt, bn, at, an)`,
        [
          batchId,
          diff.map(x => x.date),
          diff.map(x => x.action),
          diff.map(x => x.before?.type ?? null),
          diff.map(x => x.before?.holidayName ?? null),
          diff.map(x => x.after?.type ?? null),
          diff.map(x => x.after?.holidayName ?? null),
        ],
      );
    }
    return { batchId, kind, changeCount: diff.length, year: await getYearView(c, year, now) };
  });
}
