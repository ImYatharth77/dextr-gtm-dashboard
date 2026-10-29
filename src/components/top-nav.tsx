import Link from "next/link";
import { Suspense } from "react";
import { mySections, requireProfile, shortName } from "@/lib/auth";
import { canViewLogs } from "@/lib/logs";
import { createClient } from "@/lib/supabase/server";
import { lastSyncedAt } from "@/lib/sync/status";
import { formatPacificDateTime, formatPacificStamp, pacificDateKey } from "@/lib/time/pacific";
import { AccountMenu } from "./account-menu";
import { HeaderShell } from "./header-shell";
import { BrandLockup, DextrMark } from "./logo";
import { NavLinks, SettingsLink } from "./nav-links";
import { SyncButton } from "./sync-button";
import styles from "./top-nav.module.css";

// The top bar: logo, tabs, one sync button, and your account menu.

async function Sync() {
  // The older of the two sources, so "synced" never overstates freshness.
  let at: string | null = null;
  let failed = false;
  try {
    const times = (await Promise.all([lastSyncedAt("hubspot"), lastSyncedAt("aircall")])).filter((t): t is string => t !== null);
    at = times.length ? times.sort()[0] : null;
  } catch {
    failed = true;
  }
  const now = new Date();
  const time = at ? formatPacificStamp(at).split(", ")[0].replace(" PT", "") : null; // "2:00 PM"
  const sameDay = at ? pacificDateKey(at) === pacificDateKey(now) : false;
  // Times say PT, so nobody reads them in their own time zone.
  const label = failed ? "Sync status unavailable" : !at ? "Not synced yet" : sameDay ? `Synced ${time} PT` : `Synced ${formatPacificDateTime(at)} PT`;
  const detail = failed ? "Couldn't read when data last synced." : `${at ? `Last synced ${formatPacificStamp(at)}` : "Not synced yet"}. All times Pacific.`;
  // Syncs run every 15 minutes; older than 45 minutes means something is wrong.
  const stale = failed || !at || now.getTime() - Date.parse(at) > 45 * 60_000;
  return <SyncButton label={label} shortLabel={failed || !at ? "Sync" : sameDay ? `${time} PT` : "Sync"} detail={detail} stale={stale} />;
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

async function Account() {
  const [profile, logs] = await Promise.all([requireProfile(), canViewLogs()]);
  let dbShare: number | null = null;
  if (logs) {
    const { data } = await (await createClient()).rpc("db_usage_share");
    dbShare = data === null || data === undefined ? null : Number(data);
  }
  const name = profile.full_name || shortName(profile);
  return <AccountMenu name={name} email={profile.email} initials={initials(name)} isAdmin={profile.role === "admin"} logs={{ show: logs, dbShare }} />;
}

// Account search, for anyone who sees GTM, Onboarding or Customer success.
async function Search() {
  const sections = await mySections();
  if (!sections.some((s) => s === "sales" || s === "delivery" || s === "customers")) return null;
  return (
    <>
      <form action="/search" role="search" className={styles.search}>
        <label htmlFor="top-search" className="sr-only">
          Search accounts
        </label>
        <input id="top-search" name="q" type="search" placeholder="Search accounts" className={styles.searchInput} />
      </form>
      <Link href="/search" className={`${styles.iconLink} ${styles.searchIcon}`} aria-label="Search accounts" title="Search accounts">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      </Link>
    </>
  );
}

// No tabs row at all for someone with no sections yet.
async function Links() {
  const sections = await mySections();
  if (!sections.length) return null;
  return (
    <div className={styles.links}>
      <NavLinks sections={sections} />
    </div>
  );
}

export function TopNav() {
  return (
    <HeaderShell>
      <nav aria-label="Main" className={styles.nav}>
        <Link href="/" className={styles.brand} aria-label="Dextr GTM home">
          <span className={styles.brandFull}>
            <BrandLockup height={17} />
          </span>
          <span className={styles.brandMark}>
            <DextrMark size={20} />
            <span>GTM</span>
          </span>
        </Link>
        <Suspense fallback={null}>
          <Links />
        </Suspense>
        <div className={styles.right}>
          <Suspense fallback={null}>
            <Search />
          </Suspense>
          <Suspense fallback={<span className={`sync-button ${styles.placeholder}`}>Syncing…</span>}>
            <Sync />
          </Suspense>
          <SettingsLink />
          <Suspense fallback={<span className={styles.avatar} aria-hidden="true" />}>
            <Account />
          </Suspense>
        </div>
      </nav>
    </HeaderShell>
  );
}
