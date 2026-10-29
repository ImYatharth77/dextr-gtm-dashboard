"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Section } from "@/lib/access";
import styles from "./top-nav.module.css";

// The main tabs, each in a section; people see the tabs for their sections.
// Settings is a gear next to the account menu (SettingsLink).
const LINKS: { href: string; label: string; section: Section }[] = [
  { href: "/company", label: "Company", section: "company" },
  { href: "/", label: "Home", section: "sales" },
  { href: "/deals", label: "Deals", section: "sales" },
  { href: "/pipeline", label: "Pipeline", section: "sales" },
  { href: "/delivery", label: "Delivery", section: "delivery" },
  { href: "/customers", label: "Customers", section: "customers" },
];

const isActive = (pathname: string, href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

export function NavLinks({ sections }: { sections: Section[] }) {
  const pathname = usePathname();
  return (
    <>
      {LINKS.filter((l) => sections.includes(l.section)).map(({ href, label }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            className={active ? `${styles.link} ${styles.active}` : styles.link}
            aria-current={active ? "page" : undefined}
          >
            {label}
          </Link>
        );
      })}
    </>
  );
}

/** Settings as a gear icon beside the account menu. */
export function SettingsLink() {
  const active = isActive(usePathname(), "/settings");
  return (
    <Link href="/settings" className={active ? `${styles.iconLink} ${styles.iconActive}` : styles.iconLink} aria-label="Settings" title="Settings" aria-current={active ? "page" : undefined}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </Link>
  );
}
