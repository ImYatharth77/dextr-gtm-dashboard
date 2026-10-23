"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./filter-bar.module.css";

// One filter bar for every deal list (Deals, Pipeline): a search
// box, pill pickers and selects in a wrapping row. On phones the pickers fold
// away behind a Filters button.

export type PickOption = { value: string; label: string; count?: number };

export function FilterBar({ search, onSearch, searchLabel, count, onClear, children }: { search: string; onSearch: (q: string) => void; searchLabel: string; count: number; onClear: (() => void) | null; children: React.ReactNode }) {
  const [open, setOpen] = useState(false); // phones only
  return (
    <div className={styles.toolbar} data-open={open}>
      <label className={styles.search}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <span className="sr-only">{searchLabel}</span>
        <input type="search" placeholder={searchLabel} value={search} onChange={(e) => onSearch(e.target.value)} />
      </label>
      <button type="button" className={count ? `${styles.filterToggle} ${styles.pickActive}` : styles.filterToggle} aria-expanded={open} onClick={() => setOpen(!open)}>
        Filters{count ? ` (${count})` : ""}
      </button>
      {children}
      {onClear && (
        <button type="button" className="btn-link" onClick={onClear}>
          Clear filters
        </button>
      )}
    </div>
  );
}

/** A pill that opens a list of checkboxes, each with its count. Closes on Escape or a click outside. */
export function MultiPick({ label, options, chosen, onChange }: { label: string; options: PickOption[]; chosen: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const summary = chosen.length === 0 ? "All" : chosen.length === 1 ? (options.find((o) => o.value === chosen[0])?.label ?? chosen[0]) : `${chosen.length} chosen`;
  return (
    <div className={styles.pick} ref={box}>
      <button type="button" className={chosen.length ? `${styles.pickButton} ${styles.pickActive}` : styles.pickButton} aria-expanded={open} aria-haspopup="true" aria-label={`${label}: ${summary}`} onClick={() => setOpen(!open)}>
        <span className={styles.pickLabel}>{label}</span>
        <span>{summary}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className={styles.menu} role="group" aria-label={label}>
          {options.map((o) => (
            <label key={o.value} className={styles.option}>
              <input type="checkbox" checked={chosen.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.value] : chosen.filter((c) => c !== o.value))} />
              <span>{o.label}</span>
              <span className="muted small">{o.count ?? ""}</span>
            </label>
          ))}
          {chosen.length > 0 && (
            <button type="button" className="btn-link" style={{ minHeight: 36, padding: "4px 10px" }} onClick={() => onChange([])}>
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A pill holding a native select; highlighted when not on its first option. */
export function FilterSelect<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className={value !== options[0][0] ? `${styles.select} ${styles.pickActive}` : styles.select}>
      <span className={styles.pickLabel}>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A from–to pair of date inputs in one pill. */
export function FilterDates({ label, from, to, onChange }: { label: string; from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <label className={`${styles.select} ${styles.dates}${from || to ? ` ${styles.pickActive}` : ""}`}>
      <span className={styles.pickLabel}>{label}</span>
      <input type="date" aria-label={`${label} on or after`} value={from} max={to || undefined} onChange={(e) => onChange(e.target.value, to)} />
      <span className="muted">–</span>
      <input type="date" aria-label={`${label} on or before`} value={to} min={from || undefined} onChange={(e) => onChange(from, e.target.value)} />
    </label>
  );
}

/** A pill with a checkbox, for an on/off choice such as grouping. */
export function FilterToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={checked ? `${styles.select} ${styles.pickActive}` : styles.select}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
