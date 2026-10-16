import Link from "next/link";
import { Suspense } from "react";
import { logOut } from "@/app/(auth)/actions";
import { requireProfile, shortName } from "@/lib/auth";
import { lastSyncedAt } from "@/lib/sync/status";
import { formatPacificStamp } from "@/lib/time/pacific";
import { BrandLockup } from "./logo";
import { RefreshButton } from "./refresh-button";
import { NavLinks } from "./nav-links";
import styles from "./top-nav.module.css";

async function SyncNote() {
  // The older of the two sources, so "last synced" never overstates freshness.
  const times = (await Promise.all([lastSyncedAt("hubspot"), lastSyncedAt("aircall")])).filter((t): t is string => t !== null);
  const at = times.length ? times.sort()[0] : null;
  return (
    <span className={styles.note}>
      <span className={at ? styles.dot : `${styles.dot} ${styles.dotOff}`} aria-hidden="true" />
      {at ? `Last synced ${formatPacificStamp(at)}` : "Not synced yet"}. All times Pacific
    </span>
  );
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

async function UserMenu() {
  const profile = await requireProfile();
  const name = shortName(profile);
  return (
    <span className={styles.user}>
      <span className={styles.avatar} aria-hidden="true">
        {initials(name)}
      </span>
      <span className={styles.userName}>
        {name}
        {profile.role === "admin" && <span className={styles.role}>Admin</span>}
      </span>
      <form action={logOut}>
        <button type="submit" className="btn-link">
          Log out
        </button>
      </form>
    </span>
  );
}

export function TopNav() {
  return (
    <header className={styles.header}>
      <nav aria-label="Main" className={styles.nav}>
        <Link href="/" className={styles.brand} aria-label="Dextr GTM home">
          <BrandLockup height={17} />
        </Link>
        <div className={styles.links}>
          <NavLinks />
        </div>
        <div className={styles.noteSlot}>
          <Suspense fallback={<span className={styles.note}>All times Pacific</span>}>
            <SyncNote />
          </Suspense>
        </div>
        <div className={styles.right}>
          <RefreshButton />
          <Suspense fallback={<span className={styles.user} />}>
            <UserMenu />
          </Suspense>
        </div>
      </nav>
    </header>
  );
}
