"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { logOut } from "@/app/(auth)/actions";
import styles from "./top-nav.module.css";

/**
 * Your initials, opening a small menu with who you are, Change password,
 * Logs (for log viewers) and Log out. Closes on Escape or a click outside.
 */
export function AccountMenu(props: { name: string; email: string; initials: string; isAdmin: boolean; logs: { show: boolean; dbShare: number | null } }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dbWarn = props.logs.show && props.logs.dbShare !== null && props.logs.dbShare >= 0.7;

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("[data-first]")?.focus();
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
    <div className={styles.account} ref={box}>
      <button ref={button} type="button" className={styles.avatarButton} aria-expanded={open} aria-haspopup="true" aria-label={`Account menu for ${props.name}`} onClick={() => setOpen(!open)}>
        <span className={styles.avatar} aria-hidden="true">
          {props.initials}
        </span>
        {dbWarn && <span className={styles.badgeDot} aria-hidden="true" />}
      </button>
      {open && (
        <div className={styles.menu}>
          <div className={styles.menuHead}>
            <strong>{props.name}</strong>
            <span className="muted small">{props.email}</span>
            {props.isAdmin && <span className={styles.role}>Admin</span>}
          </div>
          <Link href="/change-password" className={styles.menuItem} data-first onClick={() => setOpen(false)}>
            Change password
          </Link>
          {props.logs.show && (
            <Link href={dbWarn ? "/logs#usage" : "/logs"} className={styles.menuItem} onClick={() => setOpen(false)}>
              Logs
              {dbWarn && <span className={styles.menuWarn}>Database {Math.round(props.logs.dbShare! * 100)}% full</span>}
            </Link>
          )}
          <form action={logOut}>
            <button type="submit" className={styles.menuItem}>
              Log out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
