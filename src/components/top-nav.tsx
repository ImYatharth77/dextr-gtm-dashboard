import { Suspense } from "react";
import { logOut } from "@/app/(auth)/actions";
import { requireProfile, shortName } from "@/lib/auth";
import { NavLinks } from "./nav-links";
import styles from "./top-nav.module.css";

function RefreshIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 4v5h-5" />
    </svg>
  );
}

async function UserMenu() {
  const profile = await requireProfile();
  return (
    <span className={styles.user}>
      <span>
        {shortName(profile)}
        {profile.role === "admin" && <span className="muted"> (admin)</span>}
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
    <nav aria-label="Main" className={styles.nav}>
      <div className={styles.brand}>Dextr GTM</div>
      <NavLinks />
      <div className={styles.right}>
        <span className={styles.note}>No data synced yet. All times Pacific</span>
        {/* Wired up in phase 2, when the HubSpot sync exists. */}
        <button
          type="button"
          className="btn btn-outline"
          disabled
          title="Available once the HubSpot and Aircall sync is connected"
          aria-label="Refresh data from HubSpot and Aircall now (not connected yet)"
        >
          <RefreshIcon />
          Refresh now
        </button>
        <Suspense fallback={<span className={styles.user} />}>
          <UserMenu />
        </Suspense>
      </div>
    </nav>
  );
}
