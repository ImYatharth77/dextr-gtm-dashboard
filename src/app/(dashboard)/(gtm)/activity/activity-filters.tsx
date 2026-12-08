"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { FilterDates, FilterSelect, MultiPick, type PickOption } from "@/components/filter-bar";
import bar from "@/components/filter-bar.module.css";
import { FEED_RANGES, FEED_TYPE_LABELS, FEED_TYPES, feedHref, type FeedQuery, type FeedRange, type FeedType } from "@/lib/activity/feed";

// The Activity tab's filters. They live in the address bar; changing one loads
// the first page again from the server.

export function ActivityFilters({ query, team, personCounts, typeCounts, deal }: { query: FeedQuery; team: { id: number; name: string }[]; personCounts: Record<number, number>; typeCounts: Record<FeedType, number> | null; deal: { id: number; name: string } | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (patch: Partial<FeedQuery>) => start(() => router.push(feedHref({ ...query, ...patch, page: 1 }), { scroll: false }));

  const people: PickOption[] = team.map((t) => ({ value: String(t.id), label: t.name, count: personCounts[t.id] ?? 0 }));
  const types: PickOption[] = FEED_TYPES.map((t) => ({ value: t, label: FEED_TYPE_LABELS[t], count: typeCounts?.[t] }));
  const set = query.people.length + query.types.length + (query.deal ? 1 : 0) + (query.range !== "7d" ? 1 : 0);

  return (
    <div className={bar.toolbar} aria-busy={pending}>
      <MultiPick label="Person" options={people} chosen={query.people.map(String)} onChange={(v) => go({ people: v.map(Number) })} />
      <MultiPick label="Type" options={types} chosen={query.types} onChange={(v) => go({ types: v as FeedType[] })} />
      <FilterSelect<FeedRange>
        label="When"
        value={query.range}
        options={[...FEED_RANGES].sort((a, b) => (a[0] === "7d" ? -1 : b[0] === "7d" ? 1 : 0)) as [FeedRange, string][]}
        onChange={(range) => go({ range, from: query.from, to: query.to })}
      />
      {query.range === "custom" && <FilterDates label="Dates" from={query.from ?? ""} to={query.to ?? ""} onChange={(from, to) => go({ from: from || null, to: to || null })} />}
      {deal && (
        <span className={`${bar.select} ${bar.pickActive}`}>
          <span className={bar.pickLabel}>Deal</span>
          <span>{deal.name}</span>
          <button type="button" className="btn-link" aria-label={`Show every deal, not just ${deal.name}`} onClick={() => go({ deal: null })}>
            Remove
          </button>
        </span>
      )}
      {set > 0 && (
        <Link href="/activity" className="btn-link">
          Clear filters
        </Link>
      )}
      {pending && <span className="muted small">Loading…</span>}
    </div>
  );
}
