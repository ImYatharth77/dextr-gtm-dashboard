"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { Checklist, ChecklistTask } from "@/lib/customers/checklist";
import { shortDate } from "@/lib/format";
import { pacificDateKey } from "@/lib/time/pacific";
import { addChecklistTask, moveChecklistTask, removeChecklistTask, renameChecklistTask, setChecklistItem, type ChecklistResult } from "./actions";
import styles from "./customers.module.css";

// The quarterly checklist: one customer's tasks for this quarter, and the
// editor for the list of tasks every customer works through.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Quarter 2: Feb 2 – May 1, 30 days left". */
export function quarterLabel(c: Checklist): string {
  const q = c.quarter;
  return `Quarter ${q.number}: ${shortDate(q.start)} – ${shortDate(q.end)}, ${plural(q.daysLeft, "day")} left`;
}

/** One customer's tasks for this quarter, with a tick box each. */
/** On the list, onEdit switches to the Checklist tab; elsewhere it links there. */
export function CustomerChecklist({ dealId, checklist, onEdit }: { dealId: number; checklist: Checklist; onEdit?: () => void }) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!checklist.items.length) {
    return (
      <p className="muted small" style={{ margin: 0 }}>
        The checklist has no tasks yet.{" "}
        {onEdit ? (
          <button type="button" className="btn-link" onClick={onEdit}>
            Add the tasks
          </button>
        ) : (
          <Link href="/customers?view=checklist">Add the tasks</Link>
        )}
      </p>
    );
  }

  return (
    <div className={styles.checklist}>
      <div className="muted small">{quarterLabel(checklist)}. It starts again empty next quarter.</div>
      <ul className={styles.checkItems}>
        {checklist.items.map((item) => (
          <li key={item.taskId}>
            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={item.done}
                disabled={pending}
                onChange={(e) => {
                  const done = e.target.checked;
                  setError(null);
                  setBusy(item.taskId);
                  start(async () => {
                    const r = await setChecklistItem(dealId, item.taskId, done);
                    if (r.error) setError(r.error);
                    setBusy(null);
                  });
                }}
              />
              <span className={item.done ? styles.checkDone : undefined}>{item.label}</span>
              {busy === item.taskId ? (
                <span className="muted small">Saving…</span>
              ) : (
                item.done && item.doneAt && <span className="muted small">{[item.doneBy, shortDate(pacificDateKey(item.doneAt))].filter(Boolean).join(", ")}</span>
              )}
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <span role="alert" className="error-text small">
          {error}
        </span>
      )}
    </div>
  );
}

/** "3 of 5", coloured once every task is done. */
export function ChecklistCount({ checklist, open, onToggle }: { checklist: Checklist; open: boolean; onToggle: () => void }) {
  const complete = checklist.total > 0 && checklist.done === checklist.total;
  return (
    <button type="button" className={styles.countButton} aria-expanded={open} onClick={onToggle}>
      <span className={`${styles.status} ${complete ? styles.status_done : ""}`}>{checklist.total ? `${checklist.done} of ${checklist.total}` : "No tasks"}</span>
      <span className="muted small">{open ? "Hide" : "Open"}</span>
    </button>
  );
}

/** The list of tasks every customer works through each quarter. */
export function TaskEditor({ tasks }: { tasks: ChecklistTask[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [edits, setEdits] = useState<Record<number, string>>({});

  const forget = (id: number) =>
    setEdits((p) => {
      const next = { ...p };
      delete next[id];
      return next;
    });

  const run = (fn: () => Promise<ChecklistResult>, after?: () => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (r.error) setError(r.error);
      else after?.();
    });
  };

  return (
    <div className={styles.editor}>
      <p className="muted" style={{ margin: 0 }}>
        Every customer works through these tasks each quarter. A customer&apos;s quarters start on the day its CS deal was created, and its checklist starts again empty each quarter. A change here applies to every customer straight away. Removing a task keeps the record of quarters it was ticked in.
      </p>

      {tasks.length === 0 && <p className="notice">No tasks yet. Add the first one below.</p>}

      <ol className={styles.taskList}>
        {tasks.map((t, i) => {
          const value = edits[t.id] ?? t.label;
          const changed = value.trim() !== t.label;
          return (
            <li key={t.id} className={styles.taskRow}>
              <span className={styles.taskNumber}>{i + 1}</span>
              <input
                className="input"
                aria-label={`Task ${i + 1}`}
                value={value}
                maxLength={200}
                onChange={(e) => setEdits((p) => ({ ...p, [t.id]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && changed) run(() => renameChecklistTask(t.id, value), () => forget(t.id));
                }}
              />
              {changed && (
                <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => renameChecklistTask(t.id, value), () => forget(t.id))}>
                  Save
                </button>
              )}
              <button type="button" className="btn btn-outline" aria-label={`Move task ${i + 1} up`} disabled={pending || i === 0} onClick={() => run(() => moveChecklistTask(t.id, "up"))}>
                ↑
              </button>
              <button type="button" className="btn btn-outline" aria-label={`Move task ${i + 1} down`} disabled={pending || i === tasks.length - 1} onClick={() => run(() => moveChecklistTask(t.id, "down"))}>
                ↓
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={pending}
                onClick={() => {
                  if (window.confirm(`Remove "${t.label}" from every customer's checklist?`)) run(() => removeChecklistTask(t.id));
                }}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ol>

      <form
        className={styles.taskRow}
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) run(() => addChecklistTask(draft), () => setDraft(""));
        }}
      >
        <span className={styles.taskNumber}>{tasks.length + 1}</span>
        <input className="input" aria-label="New task" placeholder="A task to do every quarter" value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={pending || !draft.trim()}>
          Add task
        </button>
      </form>

      <div aria-live="polite" className="small">
        {pending ? <span className="muted">Saving…</span> : error && <span role="alert" className="error-text">{error}</span>}
      </div>
    </div>
  );
}
