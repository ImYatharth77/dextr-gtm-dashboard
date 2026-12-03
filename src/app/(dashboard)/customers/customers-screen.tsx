"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useActionState, useEffect, useMemo, useState } from "react";
import { FilterBar, FilterSelect, FilterToggle, MultiPick, type PickOption } from "@/components/filter-bar";
import { InfoTip } from "@/components/info-tip";
import { ASK_STATUS_LABELS, ASKS, FOLLOW_UP_DAYS, WARNING_LABELS, type Ask, type AskKey, type Customer, type Stage, type Waiting, type Warning } from "@/lib/customers/build";
import type { Checklist, ChecklistTask } from "@/lib/customers/checklist";
import type { Suggestion } from "@/lib/customers/suggestions";
import type { TicketCount } from "@/lib/customers/tickets";
import { shortDate } from "@/lib/format";
import { suggestedCsName } from "@/lib/customers/cs-name";
import { hubspotDealUrl } from "@/lib/hubspot/links";
import { DEFAULT_SEGMENT, SEGMENTS, type SegmentId } from "@/lib/customers/segments";
import { startCustomerSuccessAction, type StartCsState } from "./actions";
import delivery from "../onboarding/delivery.module.css";
import { LIST_KEY } from "./back-link";
import { ChecklistCount, CustomerChecklist, TaskEditor } from "./checklist";
import { SuggestionCard } from "./suggestions";
import { CreatedNote, Notice, type OwnerOption } from "./ticket-form";
import styles from "./customers.module.css";

// Customers: every deal in HubSpot's CS Pipeline, one per live customer, with
// its checklist of asks and its quarterly checklist. List is the customers;
// Suggested tickets is what Claude found in customers' emails, waiting for a
// decision; Waiting is the onboarding deals handed to CS that nobody has made
// a CS deal for yet; Checklist edits the quarterly tasks. The view and
// filters live in the address bar, as on Onboarding. The SMB / Enterprise
// switch reloads the page for that segment (lib/customers/segments.ts): every
// list and count here is already that segment's.

type View = "list" | "suggested" | "waiting" | "checklist";
type Sort = "attention" | "name" | "live";

const NONE = "none"; // "No owner" in the owner picker
const SORTS: [Sort, string][] = [
  ["attention", "Needs attention first"],
  ["name", "Customer name"],
  ["live", "Live longest"],
];

type Filters = { view: View; q: string; owners: string[]; stages: string[]; todo: string[]; warns: string[]; unfinished: boolean; churned: boolean; sort: Sort };

function readFilters(p: URLSearchParams): Filters {
  const list = (k: string) => (p.get(k) ?? "").split(",").filter(Boolean);
  const view = (["list", "suggested", "waiting", "checklist"] as const).find((v) => v === p.get("view")) ?? "list";
  const sort = SORTS.find(([s]) => s === p.get("sort"))?.[0] ?? "attention";
  return { view, q: p.get("q") ?? "", owners: list("owner"), stages: list("stage"), todo: list("todo"), warns: list("warn"), unfinished: p.get("unfinished") === "1", churned: p.get("churned") === "1", sort };
}

function writeFilters(f: Filters, segment: SegmentId): string {
  const p = new URLSearchParams();
  if (segment !== DEFAULT_SEGMENT) p.set("segment", segment);
  if (f.view !== "list") p.set("view", f.view);
  if (f.q) p.set("q", f.q);
  if (f.owners.length) p.set("owner", f.owners.join(","));
  if (f.stages.length) p.set("stage", f.stages.join(","));
  if (f.todo.length) p.set("todo", f.todo.join(","));
  if (f.warns.length) p.set("warn", f.warns.join(","));
  if (f.unfinished) p.set("unfinished", "1");
  if (f.churned) p.set("churned", "1");
  if (f.sort !== "attention") p.set("sort", f.sort);
  const s = p.toString();
  return s ? `?${s}` : "";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sorted(list: Customer[], sort: Sort): Customer[] {
  if (sort === "attention") return list; // already worst first (lib/customers/build.ts)
  const out = [...list];
  if (sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "live") out.sort((a, b) => (a.liveSince ?? "9999").localeCompare(b.liveSince ?? "9999"));
  return out;
}

export function CustomersScreen({
  segment,
  noSegment,
  customers,
  waiting,
  stages,
  tasks,
  checklists,
  ticketCounts,
  suggestions,
  suggestionTotal,
  ticketOwners,
  canSeeDelivery,
}: {
  segment: SegmentId;
  /** CS deals with no segment set: in neither segment. */
  noSegment: number;
  customers: Customer[];
  waiting: Waiting[];
  stages: Stage[];
  tasks: ChecklistTask[];
  checklists: Record<number, Checklist>;
  ticketCounts: Record<number, TicketCount>;
  suggestions: Suggestion[];
  /** How many there are; suggestions holds the newest MAX_LISTED. */
  suggestionTotal: number;
  ticketOwners: OwnerOption[];
  canSeeDelivery: boolean;
}) {
  const params = useSearchParams();
  const [f, setF] = useState<Filters>(() => readFilters(new URLSearchParams(params.toString())));
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    const next = `/customers${writeFilters(f, segment)}`;
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
    try {
      sessionStorage.setItem(LIST_KEY, next);
    } catch {
      // Storage blocked: "Back to Customer Success" goes to the list.
    }
  }, [f, segment]);

  const current = customers.filter((c) => !c.churned);
  const churnedCount = customers.length - current.length;

  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return customers.filter(
      (c) =>
        (f.churned || !c.churned) &&
        (!q || c.name.toLowerCase().includes(q) || c.onboardingDeal?.name.toLowerCase().includes(q)) &&
        (!f.owners.length || f.owners.includes(c.owner ?? NONE)) &&
        (!f.stages.length || f.stages.includes(c.stageId)) &&
        (!f.todo.length || c.asks.some((a) => a.status === "not_yet" && f.todo.includes(a.key))) &&
        (!f.warns.length || c.warnings.some((w) => f.warns.includes(w))) &&
        (!f.unfinished || unfinished(checklists[c.id])),
    );
  }, [customers, checklists, f]);

  const count = (pred: (c: Customer) => boolean) => current.filter(pred).length;
  const ownerOptions: PickOption[] = [
    ...[...new Set(current.map((c) => c.owner).filter((n): n is string => !!n))].sort().map((n) => ({ value: n, label: n, count: count((c) => c.owner === n) })),
    { value: NONE, label: "No owner", count: count((c) => !c.owner) },
  ];
  const stageOptions: PickOption[] = stages.map((s) => ({ value: s.id, label: s.label, count: customers.filter((c) => c.stageId === s.id).length }));
  const todoOptions: PickOption[] = ASKS.map((a) => ({ value: a.key, label: `${a.label} not asked yet`, count: count((c) => c.asks.some((x) => x.key === a.key && x.status === "not_yet")) }));
  const warnOptions: PickOption[] = (Object.keys(WARNING_LABELS) as Warning[]).map((w) => ({ value: w, label: WARNING_LABELS[w], count: count((c) => c.warnings.includes(w)) }));
  const filtersSet = f.owners.length + f.stages.length + f.todo.length + f.warns.length + (f.unfinished ? 1 : 0) + (f.churned ? 1 : 0);
  const clear = () => set({ q: "", owners: [], stages: [], todo: [], warns: [], unfinished: false, churned: false });
  const attention = current.filter((c) => c.warnings.length).length;

  const summary =
    f.view === "checklist"
      ? null
      : f.view === "suggested"
      ? suggestionTotal
        ? `${plural(suggestionTotal, "ticket")} suggested from customers' emails, newest first${suggestionTotal > suggestions.length ? ` (the newest ${suggestions.length} are listed)` : ""}. Review one to create it in HubSpot, or dismiss it.`
        : "No suggested tickets. New emails from customers are checked every 15 minutes."
      : f.view === "waiting"
      ? waiting.length
        ? `${plural(waiting.length, "onboarding deal")} handed to CS with no CS deal yet, longest waiting first.`
        : null // the list says so
        : customers.length === 0
          ? null
          : `${plural(current.length, "customer")}${attention ? `, ${attention} needing attention` : ""}${churnedCount ? `. ${churnedCount} churned` : ""}.`;

  return (
    <section className="section" style={{ gap: 16 }}>
      <div className={delivery.head}>
        <div className={delivery.titleRow}>
          <h1>Customer Success</h1>
          <InfoTip>
            <span>Every deal in HubSpot&apos;s CS Pipeline, one per live customer. Each is linked to the onboarding deal it came from: directly in HubSpot, or else through the company they share.</span>
            <span>
              Customer Success works through a checklist of asks: review, testimonial and upsell. Each has a status (Not yet, Asked, Done or Declined) and the date it was asked, set on the CS deal in HubSpot. A blank status counts as Not yet.
            </span>
            <span>Each customer also has a quarterly checklist: the tasks on the Checklist tab, done every quarter. A customer&apos;s quarters start on the day its CS deal was created, and the checklist starts again empty each quarter.</span>
            <span>Tickets are HubSpot tickets on the customer&apos;s CS deal. Every 15 minutes Claude reads new emails from customers and suggests a ticket when one raises something to act on; nothing is created in HubSpot until someone reviews it and creates it.</span>
            <span>Customers are split by the CS deal&apos;s Deal segment in HubSpot: SMB or Enterprise. A CS deal with no segment set is in neither; the line under the switch counts them. Waiting and the Checklist tab are the same in both.</span>
            <span>A customer needs attention when it&apos;s At risk, an ask has been waiting for an answer for over {FOLLOW_UP_DAYS} days, or it has no owner. Churned customers are never flagged. Days count on Pacific time.</span>
          </InfoTip>
        </div>
        <nav aria-label="Customer segment" className={delivery.tabs} style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          {SEGMENTS.map((s) => (
            <Link key={s.id} href={s.id === DEFAULT_SEGMENT ? "/customers" : `/customers?segment=${s.id}`} className={delivery.tab} aria-current={s.id === segment ? "page" : undefined}>
              {s.label}
            </Link>
          ))}
        </nav>
      </div>
      {noSegment > 0 && <div className="muted small">{noSegment === 1 ? "1 CS deal has no segment set" : `${noSegment} CS deals have no segment set`} in HubSpot.</div>}

      <div role="tablist" aria-label="Customer views" className={delivery.tabs}>
        {(
          [
            ["list", "Customers", current.length],
            ["suggested", "Suggested tickets", suggestionTotal],
            ["waiting", "Waiting", waiting.length],
            ["checklist", "Checklist", tasks.length],
          ] as [View, string, number][]
        ).map(([v, label, n]) => (
          <button key={v} type="button" role="tab" aria-selected={f.view === v} className={delivery.tab} onClick={() => set({ view: v })}>
            {label}
            <span className={delivery.tabCount} data-due={(v === "waiting" || v === "suggested") && n > 0 ? "" : undefined}>
              {n}
            </span>
          </button>
        ))}
      </div>

      {summary && (
        <div className="muted" aria-live="polite">
          {summary}
        </div>
      )}

      {f.view === "checklist" ? (
        <TaskEditor tasks={tasks} />
      ) : f.view === "suggested" ? (
        <SuggestedTickets suggestions={suggestions} customers={customers} owners={ticketOwners} />
      ) : f.view === "waiting" ? (
        <WaitingList waiting={waiting} canSeeDelivery={canSeeDelivery} owners={ticketOwners} />
      ) : customers.length === 0 ? (
        <EmptyPipeline waiting={waiting.length} onWaiting={() => set({ view: "waiting" })} />
      ) : (
        <>
          <FilterBar search={f.q} onSearch={(q) => set({ q })} searchLabel="Search customer" count={filtersSet} onClear={filtersSet || f.q ? clear : null}>
            <MultiPick label="Owner" options={ownerOptions} chosen={f.owners} onChange={(owners) => set({ owners })} />
            <MultiPick label="Stage" options={stageOptions} chosen={f.stages} onChange={(stages) => set({ stages })} />
            <MultiPick label="Still to ask" options={todoOptions} chosen={f.todo} onChange={(todo) => set({ todo })} />
            <MultiPick label="Warning" options={warnOptions} chosen={f.warns} onChange={(warns) => set({ warns })} />
            <FilterSelect label="Sort by" value={f.sort} options={SORTS} onChange={(sort) => set({ sort })} />
            {tasks.length > 0 && <FilterToggle label="Checklist not finished" checked={f.unfinished} onChange={(unfinished) => set({ unfinished })} />}
            {churnedCount > 0 && <FilterToggle label="Show churned" checked={f.churned} onChange={(churned) => set({ churned })} />}
          </FilterBar>
          <List customers={sorted(shown, f.sort)} checklists={checklists} ticketCounts={ticketCounts} canSeeDelivery={canSeeDelivery} onClear={clear} onEditTasks={() => set({ view: "checklist" })} />
        </>
      )}
    </section>
  );
}

export function AskCell({ ask }: { ask: Ask }) {
  const cls = ask.overdue ? styles.status_overdue : (styles[`status_${ask.status}`] ?? "");
  return (
    <div className={styles.ask}>
      <span className={`${styles.status} ${cls}`}>{ASK_STATUS_LABELS[ask.status]}</span>
      {ask.askedOn && <span className={ask.overdue ? `${styles.askDate} warn` : styles.askDate}>{ask.daysSinceAsked !== null && ask.status === "asked" ? `${shortDate(ask.askedOn)}, ${plural(ask.daysSinceAsked, "day")}` : shortDate(ask.askedOn)}</span>}
    </div>
  );
}

/** Some of this quarter's tasks still to do. */
const unfinished = (c: Checklist | undefined) => !!c && c.done < c.total;

// An open ticket this old is flagged on the list.
const OLD_TICKET_DAYS = 7;

function List({
  customers,
  checklists,
  ticketCounts,
  canSeeDelivery,
  onClear,
  onEditTasks,
}: {
  customers: Customer[];
  checklists: Record<number, Checklist>;
  ticketCounts: Record<number, TicketCount>;
  canSeeDelivery: boolean;
  onClear: () => void;
  onEditTasks: () => void;
}) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  if (!customers.length) {
    return (
      <p className="muted" style={{ padding: "16px 4px" }}>
        No customers match these filters.{" "}
        <button type="button" className="btn-link" onClick={onClear}>
          Clear filters
        </button>
      </p>
    );
  }
  const ask = (c: Customer, key: AskKey) => c.asks.find((a) => a.key === key)!;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Customer</th>
            <th>Stage</th>
            <th>Owner</th>
            <th>Live since</th>
            <th>This quarter</th>
            <th>Tickets</th>
            {ASKS.map((a) => (
              <th key={a.key}>{a.label}</th>
            ))}
            <th>
              <span className="sr-only">HubSpot</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {customers.map((c) => (
            <Fragment key={c.id}>
              <tr>
                <td>
                  <div className={delivery.nameCell}>
                    <Link href={`/customers?customer=${c.id}`} className={delivery.nameLink}>
                      {c.name}
                    </Link>
                    {c.onboardingDeal && (
                      <span className="muted small">
                        {/* The project's page is in Onboarding; without it, the name alone. */}
                        Onboarding: {canSeeDelivery ? <Link href={`/onboarding?project=${c.onboardingDeal.id}`}>{c.onboardingDeal.name}</Link> : c.onboardingDeal.name}
                      </span>
                    )}
                    {c.warnings.length > 0 && <span className="warn small">{c.warnings.map((w) => WARNING_LABELS[w]).join(", ")}</span>}
                  </div>
                </td>
                <td>
                  <span className={c.churned ? `${delivery.stage} ${delivery.stageDone}` : c.warnings.includes("at_risk") ? `${delivery.stage} ${styles.stageRisk}` : delivery.stage}>{c.stageLabel}</span>
                </td>
                <td className={c.owner ? undefined : "warn"}>{c.owner ?? (c.churned ? "" : "None")}</td>
                <td>{c.liveSince ? shortDate(c.liveSince) : <span className="muted">Not set</span>}</td>
                <td>{checklists[c.id] && <ChecklistCount checklist={checklists[c.id]} open={open.has(c.id)} onToggle={() => toggle(c.id)} />}</td>
                <td>
                  {ticketCounts[c.id] ? (
                    <Link href={`/customers?customer=${c.id}`} className={`${styles.status} ${(ticketCounts[c.id].oldestDays ?? 0) >= OLD_TICKET_DAYS ? styles.status_overdue : styles.status_declined}`}>
                      {ticketCounts[c.id].open} open{ticketCounts[c.id].oldestDays ? `, oldest ${ticketCounts[c.id].oldestDays}d` : ""}
                    </Link>
                  ) : (
                    <span className="muted">None</span>
                  )}
                </td>
                {ASKS.map((a) => (
                  <td key={a.key}>
                    <AskCell ask={ask(c, a.key)} />
                  </td>
                ))}
                <td style={{ textAlign: "right" }}>
                  <a href={hubspotDealUrl(c.id)} target="_blank" rel="noreferrer" className="btn-link">
                    Open in HubSpot
                  </a>
                </td>
              </tr>
              {open.has(c.id) && checklists[c.id] && (
                <tr>
                  <td colSpan={7 + ASKS.length} className={styles.checklistCell}>
                    <CustomerChecklist dealId={c.id} checklist={checklists[c.id]} onEdit={onEditTasks} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Today, or an instant's day, as a Pacific "YYYY-MM-DD". */
const pacificDay = (at?: string | null) => new Date(at ?? Date.now()).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** Start Customer Success: pick who owns the customer and when they went live, and the dashboard creates the CS deal in HubSpot. */
function StartCsForm({ w, owners, onDone, onStarted }: { w: Waiting; owners: OwnerOption[]; onDone: () => void; onStarted: () => void }) {
  const [state, action, pending] = useActionState<StartCsState, FormData>(async (prev, formData) => {
    const result = await startCustomerSuccessAction(prev, formData);
    if (result.message) {
      onStarted();
      onDone();
    }
    return result;
  }, {});
  const today = pacificDay();
  return (
    <form action={action} noValidate className={delivery.startForm} aria-label={`Start Customer Success for ${w.name}`}>
      <input type="hidden" name="onboarding_id" value={w.id} />
      <div className="field" style={{ flex: "1 1 220px", maxWidth: 280 }}>
        <label htmlFor={`cs-owner-${w.id}`}>Customer owner</label>
        <select id={`cs-owner-${w.id}`} name="owner_id" required className="input" defaultValue="">
          <option value="" disabled>
            Choose a HubSpot user
          </option>
          {owners.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field" style={{ flex: "2 1 280px", maxWidth: 420 }}>
        <label htmlFor={`cs-name-${w.id}`}>CS deal name</label>
        <input id={`cs-name-${w.id}`} name="name" type="text" required maxLength={200} defaultValue={suggestedCsName(w.name)} className="input" />
      </div>
      <div className="field" style={{ flex: "0 1 170px" }}>
        <label htmlFor={`cs-live-${w.id}`}>Live since</label>
        <input id={`cs-live-${w.id}`} name="live_since" type="date" required max={today} defaultValue={w.handedAt ? pacificDay(w.handedAt) : today} className="input" />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Creating…" : "Create in HubSpot"}
        </button>
        <button type="button" className="btn" onClick={onDone} disabled={pending}>
          Cancel
        </button>
      </div>
      <p className="muted small" style={{ flexBasis: "100%", margin: 0 }}>
        Creates a deal in the CS Pipeline at Active, with this person as Deal owner and this Live since date, linked to the onboarding deal, its company and contacts. Amount stays blank.
      </p>
      {state.error && (
        <p role="alert" className="error-text" style={{ flexBasis: "100%", margin: 0 }}>
          {state.error}
        </p>
      )}
    </form>
  );
}

function WaitingList({ waiting, canSeeDelivery, owners }: { waiting: Waiting[]; canSeeDelivery: boolean; owners: OwnerOption[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  if (!waiting.length) return <p className="notice notice-good">{started ?? "Every onboarding deal handed to CS has a CS deal."}</p>;
  return (
    <>
      {started && <p className="notice notice-good">{started}</p>}
      <p className={delivery.hint}>
        Start Customer Success to pick who owns the customer: the dashboard creates the CS deal in HubSpot, linked to the onboarding deal, its company and contacts, and it moves to the customer list. Onboarding deals show here once they&apos;re at Handed to CS.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Onboarding deal</th>
              <th>Delivered by</th>
              <th>Handed to CS</th>
              <th style={{ textAlign: "right" }}>Waiting</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {waiting.map((w) => (
              <Fragment key={w.id}>
                <tr>
                  <td>
                    {canSeeDelivery ? (
                      <Link href={`/onboarding?project=${w.id}`} className={delivery.nameLink}>
                        {w.name}
                      </Link>
                    ) : (
                      w.name
                    )}
                  </td>
                  <td>{w.deliveryOwner ?? ""}</td>
                  <td>{w.handedAt ? shortDate(w.handedAt) : ""}</td>
                  <td style={{ textAlign: "right" }}>{w.daysSinceHanded === null ? "" : plural(w.daysSinceHanded, "day")}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {open !== w.id && (
                      <button type="button" className="btn" onClick={() => setOpen(w.id)} style={{ marginRight: 12 }}>
                        Start Customer Success
                      </button>
                    )}
                    <a href={hubspotDealUrl(w.id)} target="_blank" rel="noreferrer" className="btn-link">
                      Open in HubSpot
                    </a>
                  </td>
                </tr>
                {open === w.id && (
                  <tr>
                    <td colSpan={5}>
                      <StartCsForm w={w} owners={owners} onDone={() => setOpen(null)} onStarted={() => setStarted(`Customer Success started for ${w.name}. It's on the customer list now.`)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function EmptyPipeline({ waiting, onWaiting }: { waiting: number; onWaiting: () => void }) {
  return (
    <div className={delivery.empty}>
      <h2>No customers yet</h2>
      <p className="muted">
        Customers show here once there are deals in HubSpot&apos;s CS Pipeline. Create one per live customer, set its Deal owner and Live since, and link it to the customer&apos;s company and onboarding deal.
      </p>
      {waiting > 0 && (
        <button type="button" className="btn" onClick={onWaiting}>
          See the {plural(waiting, "onboarding deal")} waiting
        </button>
      )}
    </div>
  );
}

/** Every customer's suggested tickets, newest email first. */
function SuggestedTickets({ suggestions, customers, owners }: { suggestions: Suggestion[]; customers: Customer[]; owners: OwnerOption[] }) {
  // Kept here: a suggestion disappears from the list once its ticket is created.
  const [created, setCreated] = useState<{ id: number; subject: string; warning?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const byId = new Map(customers.map((c) => [c.id, c]));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {created && <CreatedNote ticket={created} onClose={() => setCreated(null)} />}
      {notice && <Notice text={notice} onClose={() => setNotice(null)} />}
      {suggestions.length > 0 && (
        <ul className={styles.suggestionList}>
          {suggestions.map((s) => {
            const c = byId.get(s.dealId);
            return <SuggestionCard key={s.id} suggestion={s} customer={{ id: s.dealId, name: c?.name ?? "A deal no longer in the CS Pipeline" }} owners={owners} defaultOwnerId={c?.ownerId ?? null} onCreated={setCreated} onNotice={setNotice} />;
          })}
        </ul>
      )}
    </div>
  );
}
