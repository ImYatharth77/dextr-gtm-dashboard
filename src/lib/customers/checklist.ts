// Customer Success's quarterly checklist. Pure, so it's unit-tested
// (checklist.test.ts); lib/customers/load.ts reads the rows.
//
// One list of tasks (edited on the Customer Success page) that every CS deal
// works through each quarter. A deal's quarters run from the Pacific date its
// CS deal was created, three months at a time: created Nov 2 means quarters
// starting Nov 2, Feb 2, May 2 and so on. Each quarter starts with nothing
// ticked; what was ticked before stays in the database.

export type ChecklistTask = { id: number; label: string };

export type TaskRow = { id: number; label: string; position: number; archived_at: string | null };
export type DoneRow = { deal_id: number; task_id: number; quarter_start: string; done_by_name: string | null; done_at: string };

export type Quarter = {
  /** First day, YYYY-MM-DD. */
  start: string;
  /** Last day, YYYY-MM-DD. */
  end: string;
  /** 1 for the deal's first quarter. */
  number: number;
  /** Days left, counting today and the last day. */
  daysLeft: number;
};

export type ChecklistItem = { taskId: number; label: string; done: boolean; doneBy: string | null; doneAt: string | null };

export type Checklist = { quarter: Quarter; items: ChecklistItem[]; done: number; total: number };

const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(key: string): [number, number, number] {
  const m = KEY.exec(key);
  if (!m) throw new Error(`Expected YYYY-MM-DD, got ${key}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

const toKey = (d: Date) => d.toISOString().slice(0, 10);

/** The date `months` months after `key`, on the same day or the month's last day if it's shorter (Jan 31 + 1 = Feb 28). */
export function addMonthsKey(key: string, months: number): string {
  const [y, m, d] = parts(key);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return toKey(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))));
}

const dayNumber = (key: string) => {
  const [y, m, d] = parts(key);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/**
 * The quarter containing `today` for a deal whose quarters start on `anchor`.
 * Each start is counted from the anchor (not from the previous quarter), so a
 * deal created on the 31st keeps returning to the 31st when the month has one.
 * Before the anchor, it's the first quarter.
 */
export function quarterFor(anchor: string, today: string): Quarter {
  let n = 0;
  if (today > anchor) {
    // A first guess from whole months, then step to the right quarter.
    const [ay, am] = parts(anchor);
    const [ty, tm] = parts(today);
    n = Math.max(0, Math.floor(((ty - ay) * 12 + (tm - am)) / 3) - 1);
    while (addMonthsKey(anchor, 3 * (n + 1)) <= today) n++;
  }
  const start = addMonthsKey(anchor, 3 * n);
  const next = addMonthsKey(anchor, 3 * (n + 1));
  const end = toKey(new Date((dayNumber(next) - 1) * 86_400_000));
  return { start, end, number: n + 1, daysLeft: dayNumber(end) - Math.max(dayNumber(today), dayNumber(start)) + 1 };
}

/** The tasks still in use, in order. */
export function activeTasks(rows: TaskRow[]): ChecklistTask[] {
  return rows
    .filter((t) => !t.archived_at)
    .sort((a, b) => a.position - b.position || a.id - b.id)
    .map((t) => ({ id: t.id, label: t.label }));
}

/** A deal's checklist for the quarter containing `today`. Ticks from other quarters, or for removed tasks, don't count. */
export function checklistFor(anchor: string, today: string, tasks: ChecklistTask[], done: DoneRow[]): Checklist {
  const quarter = quarterFor(anchor, today);
  const ticked = new Map(done.filter((d) => d.quarter_start === quarter.start).map((d) => [d.task_id, d]));
  const items = tasks.map((t) => {
    const d = ticked.get(t.id);
    return { taskId: t.id, label: t.label, done: !!d, doneBy: d?.done_by_name ?? null, doneAt: d?.done_at ?? null };
  });
  return { quarter, items, done: items.filter((i) => i.done).length, total: items.length };
}
