import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { InfoTip } from "@/components/info-tip";
import { Loading } from "@/components/loading";
import { FEED_PAGE_SIZE, FEED_RANGES, FEED_TYPE_LABELS, FEED_TYPES, feedHref, readFeedQuery, type FeedLine, type FeedQuery, type FeedType } from "@/lib/activity/feed";
import { loadFeed } from "@/lib/activity/feed-load";
import { shortDate } from "@/lib/format";
import { pacificDateKey, PACIFIC } from "@/lib/time/pacific";
import { ActivityFilters } from "./activity-filters";
import styles from "./activity.module.css";

export const metadata: Metadata = { title: "Activity" };

type Search = Promise<Record<string, string | string[] | undefined>>;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "Monday, Dec 7" from YYYY-MM-DD. */
const dayLabel = (day: string) => `${WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]}, ${shortDate(day)}`;
const TIME = new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, hour: "numeric", minute: "2-digit" });

/** The page's lines in runs of one Pacific day each. */
function byDay(lines: FeedLine[]): [string, FeedLine[]][] {
  const out: [string, FeedLine[]][] = [];
  for (const l of lines) {
    const day = pacificDateKey(l.at);
    if (out.at(-1)?.[0] !== day) out.push([day, []]);
    out.at(-1)![1].push(l);
  }
  return out;
}

function rangeText(q: FeedQuery, range: { start: string; end: string }): string {
  const first = pacificDateKey(range.start);
  const last = pacificDateKey(new Date(Date.parse(range.end) - 1));
  const label = FEED_RANGES.find(([r]) => r === q.range)?.[1];
  const dates = first === last ? shortDate(first) : `${shortDate(first)} to ${shortDate(last)}`;
  return q.range === "custom" ? dates : `${label}, ${dates}`;
}

async function Feed({ searchParams }: { searchParams: Search }) {
  await connection();
  const q = readFeedQuery(await searchParams);
  const view = await loadFeed(q);

  if (view.state === "error") {
    return (
      <>
        <ActivityFilters query={q} team={view.team} personCounts={{}} typeCounts={null} deal={null} />
        <p className="notice">{view.message}</p>
      </>
    );
  }

  const { lines, total, pages, people, names, deal, range, team } = view;
  const personCounts = Object.fromEntries(people.map((p) => [p.ownerId, p.total]));
  const typeCounts = Object.fromEntries(FEED_TYPES.map((t) => [t, people.reduce((n, p) => n + p.byType[t], 0)])) as Record<FeedType, number>;
  const page = Math.min(q.page, pages);
  const from = total ? (page - 1) * FEED_PAGE_SIZE + 1 : 0;
  const to = Math.min(page * FEED_PAGE_SIZE, total);

  return (
    <>
      <ActivityFilters query={q} team={team} personCounts={personCounts} typeCounts={typeCounts} deal={deal} />
      <div className="muted" aria-live="polite">
        {rangeText(q, range)}. {total === 0 ? "Nothing logged" : `${total.toLocaleString()} ${total === 1 ? "activity" : "activities"}`}
        {deal ? ` on ${deal.name}` : ""}.
      </div>

      {people.length > 0 && (
        <div className="table-scroll">
          <table className={`num-table ${styles.counts}`}>
            <thead>
              <tr>
                <th>Person</th>
                {FEED_TYPES.map((t) => (
                  <th key={t}>
                    {FEED_TYPE_LABELS[t]}
                  </th>
                ))}
                <th>All</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.ownerId}>
                  <td>
                    <Link href={feedHref({ ...q, people: [p.ownerId], page: 1 })}>{p.name}</Link>
                  </td>
                  {FEED_TYPES.map((t) => (
                    <td key={t} className={p.byType[t] ? undefined : "muted"}>
                      {p.byType[t] ? <Link href={feedHref({ ...q, people: [p.ownerId], types: [t], page: 1 })}>{p.byType[t].toLocaleString()}</Link> : 0}
                    </td>
                  ))}
                  <td>
                    <strong>{p.total.toLocaleString()}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lines.length > 0 && (
        <div className="table-scroll">
          <table className={styles.feed}>
            <thead>
              <tr>
                <th>Time (PT)</th>
                <th>Person</th>
                <th>Activity</th>
                <th>Deal</th>
              </tr>
            </thead>
            {byDay(lines).map(([day, list]) => (
              <tbody key={day}>
                <tr className={styles.dayRow}>
                  <th colSpan={4} scope="colgroup">
                    {dayLabel(day)}
                  </th>
                </tr>
                {list.map((l) => (
                  <tr key={l.key}>
                    <td className={styles.time}>{TIME.format(new Date(l.at))}</td>
                    <td className={styles.person}>{l.ownerId !== null ? (names[l.ownerId] ?? `Owner ${l.ownerId}`) : "No owner"}</td>
                    <td>
                      <div className={styles.what}>
                        <span className={styles.kind} data-type={l.type} data-inbound={l.inbound || undefined}>
                          {FEED_TYPE_LABELS[l.type].replace(/s$/, "")}
                        </span>
                        <span>{l.what}</span>
                      </div>
                      {(l.detail || l.dueAt) && (
                        <div className={`muted small ${styles.detail}`}>
                          {[l.detail, l.dueAt ? `Due ${shortDate(pacificDateKey(l.dueAt))}` : null].filter(Boolean).join(". ")}
                        </div>
                      )}
                    </td>
                    <td className={styles.deal}>
                      {l.deal ? (
                        <>
                          <Link href={`/deals?deal=${l.deal.id}`}>{l.deal.name}</Link>
                          {q.deal !== l.deal.id && (
                            <Link href={feedHref({ ...q, people: [], types: [], deal: l.deal.id, page: 1 })} className={`small ${styles.only}`}>
                              Only this deal
                            </Link>
                          )}
                        </>
                      ) : (
                        <span className="muted">Not on a deal</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="pagination" aria-label="Activity pages">
          <span className="muted small">
            Showing {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}
          </span>
          <div className="pagination-buttons">
            {page > 1 ? (
              <Link className="chip" href={feedHref({ ...q, page: page - 1 })}>
                Previous
              </Link>
            ) : (
              <span className={`chip ${styles.off}`} aria-disabled="true">
                Previous
              </span>
            )}
            <span className="muted small">
              Page {page} of {pages}
            </span>
            {page < pages ? (
              <Link className="chip" href={feedHref({ ...q, page: page + 1 })}>
                Next
              </Link>
            ) : (
              <span className={`chip ${styles.off}`} aria-disabled="true">
                Next
              </span>
            )}
          </div>
        </nav>
      )}
    </>
  );
}

export default function ActivityPage({ searchParams }: { searchParams: Search }) {
  return (
    <section className="section" style={{ gap: 16 }}>
      <div className={styles.head}>
        <h1>Activity</h1>
        <InfoTip>
          <span>Everything the GTM team did, newest first: everyone with a selling role in Settings → Team (sales reps, enterprise and leadership).</span>
          <span>Calls are HubSpot calls plus Aircall calls HubSpot doesn&apos;t have; a call in both shows once. Emails are those sent to someone outside Dextr, and replies from outside Dextr; automatic replies, calendar notices and emails only between Dextr people are left out.</span>
          <span>Meetings and notes show when they happened, tasks when they were created. Each is shown on one deal: the deal it&apos;s logged on, or else an open deal of its contact or company. &quot;Only this deal&quot; shows everyone&apos;s activity on the deal, its contacts and its company, as on the deal&apos;s timeline.</span>
          <span>From the dashboard&apos;s copy of HubSpot and Aircall, refreshed every 15 minutes. Times and days are Pacific.</span>
        </InfoTip>
      </div>
      <Suspense fallback={<Loading label="Loading activity" lines={8} />}>
        <Feed searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
