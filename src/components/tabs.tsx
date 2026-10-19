"use client";

import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

export type Tab = { id: string; label: string; content: React.ReactNode };

/**
 * Tabs that keep every panel mounted (hidden when not chosen), so edits in a
 * form survive switching tabs. The chosen tab is kept in the address (?tab=)
 * so it can be linked to and survives a refresh. Arrow keys move between tabs.
 */
export function Tabs({ tabs, label }: { tabs: Tab[]; label: string }) {
  const params = useSearchParams();
  const initial = tabs.find((t) => t.id === params.get("tab"))?.id ?? tabs[0].id;
  const [current, setCurrent] = useState(initial);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const choose = (id: string, focus = false) => {
    setCurrent(id);
    const url = new URL(window.location.href);
    if (id === tabs[0].id) url.searchParams.delete("tab");
    else url.searchParams.set("tab", id);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    if (focus) buttons.current[tabs.findIndex((t) => t.id === id)]?.focus();
  };

  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} className="tab-list">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={current === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={current === t.id ? 0 : -1}
            className="tab"
            onClick={() => choose(t.id)}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              choose(tabs[(i + step + tabs.length) % tabs.length].id, true);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={current !== t.id} className="tab-panel">
          {t.content}
        </div>
      ))}
    </div>
  );
}
