import Link from "next/link";
import { Suspense } from "react";
import { logOut } from "@/app/(auth)/actions";
import { requireProfile, shortName } from "@/lib/auth";
import { canViewLogs } from "@/lib/logs";
import { createClient } from "@/lib/supabase/server";
import { lastSyncedAt } from "@/lib/sync/status";
import { formatPacificDateTime, formatPacificStamp, pacificDateKey } from "@/lib/time/pacific";
import { BrandLockup } from "./logo";
import { RefreshButton } from "./refresh-button";
import { NavLinks } from "./nav-links";
import styles from "./top-nav.module.css";

async function SyncNote() {
  // The older of the two sources, so "last synced" never overstates freshness.
  const times = (await Promise.all([lastSyncedAt("hubspot"), lastSyncedAt("aircall")])).filter((t): t is string => t !== null);
  const at = times.length ? times.sort()[0] : null;
  // Short on screen ("Synced 8:30 AM PT"), the full wording on hover.
  const short = !at ? "Not synced yet" : pacificDateKey(at) === pacificDateKey(new Date()) ? `Synced ${formatPacificStamp(at).split(", ")[0]}` : `Synced ${formatPacificDateTime(at)} PT`;
  const full = `${at ? `Last synced ${formatPacificStamp(at)}` : "Not synced yet"}. All times Pacific.`;
  return (
    <span className={styles.note} title={full}>
      <span className={at ? styles.dot : `${styles.dot} ${styles.dotOff}`} aria-hidden="true" />
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{full}</span>
    </span>
  );
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

// The Logs link, with a warning when the database nears the Free Plan's
// 500 MB limit (70% and up). Only shown to log viewers.
async function LogsLink() {
  const db = await createClient();
  const { data } = await db.rpc("db_usage_share");
  const share = typeof data === "number" ? data : Number(data ?? 0);
  if (share >= 0.7) {
    return (
      <Link href="/logs#usage" className={`btn-link ${styles.usageWarn}`} title="The database is nearing Supabase's Free Plan limit">
        Logs · DB {Math.round(share * 100)}% full
      </Link>
    );
  }
  return (
    <Link href="/logs" className="btn-link">
      Logs
    </Link>
  );
}

async function UserMenu() {
  const profile = await requireProfile();
  const name = shortName(profile);
  return (
    <span className={styles.user}>
      <span className={styles.avatar} aria-hidden="true">
        {initials(name)}
      </span>
      <span className={styles.userName} title={name}>
        {name.includes("@") ? name.split("@")[0] : name}
        {profile.role === "admin" && <span className={styles.role}>Admin</span>}
      </span>
      {canViewLogs(profile.email) && (
        <Suspense fallback={<Link href="/logs" className="btn-link">Logs</Link>}>
          <LogsLink />
        </Suspense>
      )}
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
