import { Suspense } from "react";
import { logOut } from "@/app/(auth)/actions";
import { requireProfile, shortName } from "@/lib/auth";
import { lastSyncedAt } from "@/lib/sync/status";
import { formatPacificStamp } from "@/lib/time/pacific";
import { RefreshButton } from "./refresh-button";
import { NavLinks } from "./nav-links";
import styles from "./top-nav.module.css";

async function SyncNote() {
  const at = await lastSyncedAt("hubspot");
  return (
    <span className={styles.note}>
      {at ? `Last synced ${formatPacificStamp(at)}` : "Not synced yet"}. All times Pacific
    </span>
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
        <Suspense fallback={<span className={styles.note}>All times Pacific</span>}>
          <SyncNote />
        </Suspense>
        <RefreshButton />
        <Suspense fallback={<span className={styles.user} />}>
          <UserMenu />
        </Suspense>
      </div>
    </nav>
  );
}
