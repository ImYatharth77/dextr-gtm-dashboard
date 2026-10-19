"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * A small (i) that opens how a card's numbers are counted, so the rules are
 * there when wanted instead of a paragraph under every card. Closes on
 * Escape, a click outside, or a second click.
 */
export function InfoTip({ label = "How it's counted", children }: { label?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <span className="info-tip" ref={box}>
      <button ref={button} type="button" className="info-tip-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 11v6M12 7.5v.01" />
        </svg>
        <span>{label}</span>
      </button>
      {open && (
        <span id={id} role="note" className="info-tip-panel">
          {children}
        </span>
      )}
    </span>
  );
}
