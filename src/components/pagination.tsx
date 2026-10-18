"use client";

import { useRef, useState } from "react";

export const PAGE_SIZE = 15;

/**
 * Splits a list into pages of PAGE_SIZE. Goes back to page 1 whenever `key`
 * changes (pass the filters and sort, so a new filter starts at the top).
 */
export function usePages<T>(items: T[], key: string) {
  const [state, setState] = useState({ key, page: 1 });
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = state.key === key ? Math.min(state.page, pages) : 1;
  const start = (page - 1) * PAGE_SIZE;
  return {
    page,
    pages,
    rows: items.slice(start, start + PAGE_SIZE),
    from: items.length ? start + 1 : 0,
    to: Math.min(start + PAGE_SIZE, items.length),
    total: items.length,
    setPage: (p: number) => setState({ key, page: Math.max(1, Math.min(p, pages)) }),
  };
}

/** Page numbers to show: the first, the last, and two either side of the current page. */
export function pageList(page: number, pages: number): (number | "gap")[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const out: (number | "gap")[] = [];
  let last = 0;
  for (const p of [...keep].sort((a, b) => a - b)) {
    if (p - last > 1) out.push("gap");
    out.push(p);
    last = p;
  }
  return out;
}

/** "Showing 16–30 of 97" with Previous, page numbers and Next. Hidden for a single page. */
export function Pagination({ paged, label }: { paged: ReturnType<typeof usePages<unknown>>; label: string }) {
  const nav = useRef<HTMLElement>(null);
  if (paged.pages <= 1) return null;
  const go = (p: number) => {
    paged.setPage(p);
    // Bring the top of the list back into view.
    nav.current?.closest("section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <nav ref={nav} className="pagination" aria-label={`${label} pages`}>
      <span className="muted small" aria-live="polite">
        Showing {paged.from}–{paged.to} of {paged.total}
      </span>
      <div className="pagination-buttons">
        <button type="button" className="chip" disabled={paged.page === 1} onClick={() => go(paged.page - 1)}>
          Previous
        </button>
        {pageList(paged.page, paged.pages).map((p, i) =>
          p === "gap" ? (
            <span key={`gap-${i}`} className="muted" aria-hidden="true">
              …
            </span>
          ) : (
            <button key={p} type="button" className="chip page-number" aria-pressed={p === paged.page} aria-label={`Page ${p}`} aria-current={p === paged.page ? "page" : undefined} onClick={() => go(p)}>
              {p}
            </button>
          ),
        )}
        <button type="button" className="chip" disabled={paged.page === paged.pages} onClick={() => go(paged.page + 1)}>
          Next
        </button>
      </div>
    </nav>
  );
}
