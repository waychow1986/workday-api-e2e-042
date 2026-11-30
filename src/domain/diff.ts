// 草稿与已生效安排的差异（计划 §5.4；FR-075、FR-090、FR-091）。
import type { Entry } from './calendar.js';
import type { IsoDate } from './date.js';

export type ChangeAction = 'add' | 'update' | 'delete';

export interface Change {
  date: IsoDate;
  action: ChangeAction;
  before: Entry | null;
  after: Entry | null;
}

export function sameEntry(a: Entry, b: Entry): boolean {
  return a.type === b.type && a.holidayName === b.holidayName;
}

export function computeDiff(published: ReadonlyMap<IsoDate, Entry>, draft: ReadonlyMap<IsoDate, Entry>): Change[] {
  const dates = new Set<IsoDate>([...published.keys(), ...draft.keys()]);
  const out: Change[] = [];
  for (const date of [...dates].sort()) {
    const before = published.get(date);
    const after = draft.get(date);
    if (before && !after) out.push({ date, action: 'delete', before: { ...before }, after: null });
    else if (!before && after) out.push({ date, action: 'add', before: null, after: { ...after } });
    else if (before && after && !sameEntry(before, after)) out.push({ date, action: 'update', before: { ...before }, after: { ...after } });
  }
  return out;
}
