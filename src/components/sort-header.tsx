"use client";

export type SortState<K extends string> = { key: K; dir: "asc" | "desc" };

/**
 * A column header that sorts the table when clicked; clicking again reverses
 * it. Numbers sort biggest first on the first click.
 */
export function SortHeader<K extends string>({ k, sort, onSort, children, numeric, className }: { k: K; sort: SortState<K>; onSort: (next: SortState<K>) => void; children: React.ReactNode; numeric?: boolean; className?: string }) {
  const active = sort.key === k;
  return (
    <th aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`sortable${numeric ? " sortable-num" : ""}${className ? ` ${className}` : ""}`}>
      <button type="button" onClick={() => onSort(active ? { key: k, dir: sort.dir === "asc" ? "desc" : "asc" } : { key: k, dir: numeric ? "desc" : "asc" })}>
        {children}
        <span aria-hidden="true" className={active ? "sort-arrow on" : "sort-arrow"}>
          {active && sort.dir === "asc" ? "↑" : "↓"}
        </span>
      </button>
    </th>
  );
}
