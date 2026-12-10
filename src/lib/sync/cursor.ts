// Where each sync resumes. Pure, so the rules that prevent missed or
// endlessly re-read records are unit-tested (cursor.test.ts).

/** HubSpot: re-read the last 10 minutes each run, in case a change landed while the last run was reading. */
export const HUBSPOT_OVERLAP_MS = 10 * 60 * 1000;
/** Aircall: the first sync starts this far back (Aircall keeps six months). */
export const AIRCALL_HISTORY_DAYS = 183;
/** Aircall: calls change after they start (they end, get tags), so each run re-reads the last day. */
export const AIRCALL_OVERLAP_SEC = 24 * 60 * 60;

/**
 * HubSpot, after saving a page: resume from the page's latest change, but never
 * later than just before this run began. For recent changes that keeps the
 * overlap; for a backlog it moves forward, so a big import whose records share
 * near-identical times isn't re-read forever. Null if the page has no usable times.
 */
export function hubspotPageCursor(modifiedTimes: (string | null | undefined)[], runStartedAt: number): Date | null {
  const times = modifiedTimes.map((t) => Date.parse(t ?? "")).filter(Number.isFinite);
  if (!times.length) return null;
  return new Date(Math.min(Math.max(...times), runStartedAt - HUBSPOT_OVERLAP_MS));
}

/** HubSpot, after a complete run: next time, start a little before this run began. */
export function hubspotFinishedCursor(runStartedAt: number): Date {
  return new Date(runStartedAt - HUBSPOT_OVERLAP_MS);
}

/** Aircall: where a run starts, in Unix seconds. */
export function aircallStartSec(cursor: Date | null, runStartedAt: number): number {
  return cursor ? cursor.getTime() / 1000 : runStartedAt / 1000 - AIRCALL_HISTORY_DAYS * 86400;
}

/**
 * Aircall, after saving a page: the latest call seen, minus the overlap once
 * caught up to the present. Null when that wouldn't move the cursor forward.
 */
export function aircallPageResumeSec(callStartedSecs: (number | null | undefined)[], runStartedAt: number, sinceSec: number): number | null {
  const lastStarted = Math.max(...callStartedSecs.map((s) => s ?? 0));
  const resume = Math.min(lastStarted, runStartedAt / 1000 - AIRCALL_OVERLAP_SEC);
  return resume > sinceSec ? resume : null;
}

/** LinkedIn (Unipile): the first sync of an account reads this far back. */
export const LINKEDIN_HISTORY_DAYS = 30;
/** LinkedIn: each run re-reads the last hour, in case a message landed while the last run was reading. */
export const LINKEDIN_OVERLAP_MS = 60 * 60 * 1000;
/**
 * LinkedIn: Unipile allows 100 requests a day per account and endpoint, so an
 * account is read at most once in this long, though the job runs every 15 minutes.
 */
export const LINKEDIN_EVERY_MS = 55 * 60 * 1000;

/** LinkedIn: where an account's run starts reading. */
export function linkedinStart(cursor: Date | null, runStartedAt: number): Date {
  return cursor ?? new Date(runStartedAt - LINKEDIN_HISTORY_DAYS * 86_400_000);
}

/** LinkedIn: whether an account is due, from when its cursor was last saved. */
export function linkedinDue(lastSavedAt: Date | null, now: number): boolean {
  return !lastSavedAt || now - lastSavedAt.getTime() >= LINKEDIN_EVERY_MS;
}

/** LinkedIn, after a complete read of an account: next time, start an hour before this run began. */
export function linkedinFinishedCursor(runStartedAt: number): Date {
  return new Date(runStartedAt - LINKEDIN_OVERLAP_MS);
}
