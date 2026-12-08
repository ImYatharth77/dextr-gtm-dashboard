"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./gtm-tabs.module.css";

// GTM's own tabs: the overview (calls, emails, funnel, revenue), Deals,
// Pipeline, Coaching (each rep's daily call feedback) and Activity (everything
// the team did, filterable by person, type, date and deal).
const TABS = [
  { href: "/gtm", label: "Overview" },
  { href: "/deals", label: "Deals" },
  { href: "/pipeline", label: "Pipeline" },
  { href: "/coaching", label: "Coaching" },
  { href: "/activity", label: "Activity" },
];

export function GtmTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="GTM" className={styles.tabs}>
      {TABS.map((t) => {
        const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
        return (
          <Link key={t.href} href={t.href} className={styles.tab} aria-current={active ? "page" : undefined}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
