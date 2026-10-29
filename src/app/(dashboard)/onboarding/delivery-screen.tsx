"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FilterBar, FilterSelect, FilterToggle, MultiPick, type PickOption } from "@/components/filter-bar";
import { InfoTip } from "@/components/info-tip";
import { QUIET_DAYS, WARNING_LABELS, type Project, type Stage, type Waiting, type Warning } from "@/lib/delivery/build";
import { money, shortDate } from "@/lib/format";
import { hubspotDealUrl } from "@/lib/hubspot/links";
import { LIST_KEY } from "./back-link";
import styles from "./delivery.module.css";

// Onboarding: every onboarding deal (a "project") from HubSpot's Onboarding
// Pipeline. Board shows one column per stage; List is the same projects in a
// table; Waiting is the won sales deals nobody has started onboarding yet.
// The view and filters live in the address bar, as on Deals.

type View = "board" | "list" | "waiting";
type Sort = "attention" | "stage" | "won" | "target" | "name";

const NONE = "none"; // "No delivery owner" in the owner picker
const SORTS: [Sort, string][] = [
  ["attention", "Needs attention first"],
  ["stage", "Longest in stage"],
  ["won", "Longest since won"],
  ["target", "Target date"],
  ["name", "Property name"],
];
const HEALTHS = ["On track", "At risk", "Off track"];

type Filters = { view: View; q: string; owners: string[]; stages: string[]; health: string[]; warns: string[]; done: boolean; sort: Sort };

function readFilters(p: URLSearchParams): Filters {
  const list = (k: string) => (p.get(k) ?? "").split(",").filter(Boolean);
  const view = (["board", "list", "waiting"] as const).find((v) => v === p.get("view")) ?? "board";
  const sort = SORTS.find(([s]) => s === p.get("sort"))?.[0] ?? "attention";
  return { view, q: p.get("q") ?? "", owners: list("owner"), stages: list("stage"), health: list("health"), warns: list("warn"), done: p.get("done") === "1", sort };
}

function writeFilters(f: Filters): string {
  const p = new URLSearchParams();
  if (f.view !== "board") p.set("view", f.view);
  if (f.q) p.set("q", f.q);
  if (f.owners.length) p.set("owner", f.owners.join(","));
  if (f.stages.length) p.set("stage", f.stages.join(","));
  if (f.health.length) p.set("health", f.health.join(","));
  if (f.warns.length) p.set("warn", f.warns.join(","));
  if (f.done) p.set("done", "1");
  if (f.sort !== "attention") p.set("sort", f.sort);
  const s = p.toString();
  return s ? `?${s}` : "";
}

const days = (n: number | null, none = "") => (n === null ? none : n === 0 ? "today" : `${n}d`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sorted(list: Project[], sort: Sort): Project[] {
  if (sort === "attention") return list; // already worst first (lib/delivery/build.ts)
  const out = [...list];
  if (sort === "stage") out.sort((a, b) => (b.daysInStage ?? -1) - (a.daysInStage ?? -1));
  if (sort === "won") out.sort((a, b) => (b.daysSinceWon ?? -1) - (a.daysSinceWon ?? -1));
  if (sort === "target") out.sort((a, b) => (a.targetDate ?? "9999").localeCompare(b.targetDate ?? "9999"));
  if (sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export function DeliveryScreen({ projects, waiting, stages, canSeeSales }: { projects: Project[]; waiting: Waiting[]; stages: Stage[]; canSeeSales: boolean }) {
  const params = useSearchParams();
  const [f, setF] = useState<Filters>(() => readFilters(new URLSearchParams(params.toString())));
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    const next = `/onboarding${writeFilters(f)}`;
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
    try {
      sessionStorage.setItem(LIST_KEY, next);
    } catch {
      // Storage blocked: "Back to delivery" goes to the board.
    }
  }, [f]);

  const open = projects.filter((p) => !p.done);
  const openStages = stages.filter((s) => !s.closed).sort((a, b) => a.order - b.order);
  const doneCount = projects.length - open.length;

  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return projects.filter(
      (p) =>
        (f.done || f.view === "board" || !p.done) &&
        (!q || p.name.toLowerCase().includes(q) || p.salesDeal?.name.toLowerCase().includes(q)) &&
        (!f.owners.length || f.owners.includes(p.deliveryOwner ?? NONE)) &&
        (f.view !== "list" || !f.stages.length || f.stages.includes(p.stageId)) &&
        (!f.health.length || f.health.includes(p.health ?? NONE)) &&
        (!f.warns.length || p.warnings.some((w) => f.warns.includes(w))),
    );
  }, [projects, f]);

  const count = (pred: (p: Project) => boolean) => open.filter(pred).length;
  const ownerOptions: PickOption[] = [
    ...[...new Set(open.map((p) => p.deliveryOwner).filter((n): n is string => !!n))].sort().map((n) => ({ value: n, label: n, count: count((p) => p.deliveryOwner === n) })),
    { value: NONE, label: "No delivery owner", count: count((p) => !p.deliveryOwner) },
  ];
  const stageOptions: PickOption[] = stages.map((s) => ({ value: s.id, label: s.label, count: projects.filter((p) => p.stageId === s.id).length }));
  const healthOptions: PickOption[] = [...HEALTHS.map((h) => ({ value: h, label: h, count: count((p) => p.health === h) })), { value: NONE, label: "Not set", count: count((p) => !p.health) }];
  const warnOptions: PickOption[] = (Object.keys(WARNING_LABELS) as Warning[]).map((w) => ({ value: w, label: WARNING_LABELS[w], count: count((p) => p.warnings.includes(w)) }));
  // Stage, Sort by and Show finished are List-only, so the board doesn't count them.
  const filtersSet = f.owners.length + f.health.length + f.warns.length + (f.view === "list" ? f.stages.length + (f.done ? 1 : 0) : 0);
  const clear = () => set({ q: "", owners: [], stages: [], health: [], warns: [], done: false });
  const attention = open.filter((p) => p.warnings.length).length;

  const summary =
    f.view === "waiting"
      ? waiting.length
        ? `${plural(waiting.length, "won deal")} with no onboarding deal yet, longest waiting first.`
        : "Every won deal has an onboarding deal."
      : projects.length === 0
        ? null
        : `${plural(open.length, "property", "properties")} in onboarding${attention ? `, ${attention} needing attention` : ""}${doneCount ? `. ${doneCount} finished` : ""}.`;

  return (
    <section className="section" style={{ gap: 16 }}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <h1>Onboarding</h1>
          <InfoTip>
            <span>Every deal in HubSpot&apos;s Onboarding Pipeline, one per property. Each is linked to the won sales deal it came from: directly in HubSpot, or else through the company they share.</span>
            <span>
              A project needs attention when it has no delivery owner, its target date has passed, its health is Off track, it hasn&apos;t had a call, email or meeting for over {QUIET_DAYS} days, or it isn&apos;t linked to a sales deal. Finished projects (Handed to CS or Closed Lost) are never flagged.
            </span>
            <span>Days count on Pacific time. ACV is the Amount (monthly fee) times 12, from the onboarding deal or else the sales deal.</span>
          </InfoTip>
        </div>
      </div>

      <div role="tablist" aria-label="Onboarding views" className={styles.tabs}>
        {(
          [
            ["board", "Board", open.length],
            ["list", "List", projects.length],
            ["waiting", "Waiting", waiting.length],
          ] as [View, string, number][]
        ).map(([v, label, n]) => (
          <button key={v} type="button" role="tab" aria-selected={f.view === v} className={styles.tab} onClick={() => set({ view: v })}>
            {label}
            <span className={styles.tabCount} data-due={v === "waiting" && n > 0 ? "" : undefined}>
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

      {f.view === "waiting" ? (
        <WaitingList waiting={waiting} canSeeSales={canSeeSales} />
      ) : projects.length === 0 ? (
        <EmptyPipeline waiting={waiting.length} onWaiting={() => set({ view: "waiting" })} />
      ) : (
        <>
          <FilterBar search={f.q} onSearch={(q) => set({ q })} searchLabel="Search property" count={filtersSet} onClear={filtersSet || f.q ? clear : null}>
            <MultiPick label="Delivery owner" options={ownerOptions} chosen={f.owners} onChange={(owners) => set({ owners })} />
            {f.view === "list" && <MultiPick label="Stage" options={stageOptions} chosen={f.stages} onChange={(stages) => set({ stages })} />}
            <MultiPick label="Health" options={healthOptions} chosen={f.health} onChange={(health) => set({ health })} />
            <MultiPick label="Warning" options={warnOptions} chosen={f.warns} onChange={(warns) => set({ warns })} />
            {f.view === "list" && <FilterSelect label="Sort by" value={f.sort} options={SORTS} onChange={(sort) => set({ sort })} />}
            {f.view === "list" && doneCount > 0 && <FilterToggle label="Show finished" checked={f.done} onChange={(done) => set({ done })} />}
          </FilterBar>
          {f.view === "board" ? <Board projects={shown.filter((p) => !p.done)} stages={openStages} doneCount={doneCount} onShowDone={() => set({ view: "list", done: true })} /> : <List projects={sorted(shown, f.sort)} onClear={clear} />}
        </>
      )}
    </section>
  );
}

function Board({ projects, stages, doneCount, onShowDone }: { projects: Project[]; stages: Stage[]; doneCount: number; onShowDone: () => void }) {
  return (
    <>
      <div className={styles.board} role="list" aria-label="Projects by stage">
        {stages.map((s) => {
          const here = projects.filter((p) => p.stageId === s.id);
          return (
            <div key={s.id} className={styles.column} role="listitem" aria-label={`${s.label}: ${plural(here.length, "project")}`}>
              <div className={styles.columnHead}>
                <span>{s.label}</span>
                <span className={styles.tabCount}>{here.length}</span>
              </div>
              <ul className={styles.cards}>
                {here.map((p) => (
                  <li key={p.id}>
                    <Card p={p} />
                  </li>
                ))}
                {here.length === 0 && <li className={`muted small ${styles.emptyColumn}`}>Nothing here</li>}
              </ul>
            </div>
          );
        })}
      </div>
      {doneCount > 0 && (
        <p className="muted small">
          {plural(doneCount, "finished project")} (handed to CS or lost) not shown.{" "}
          <button type="button" className="btn-link" onClick={onShowDone}>
            See them in the list
          </button>
        </p>
      )}
    </>
  );
}

function HealthPill({ health }: { health: string | null }) {
  if (!health) return null;
  const key = health.toLowerCase().replace(/\s+/g, "_");
  return <span className={`${styles.health} ${styles[`health_${key}`] ?? ""}`}>{health}</span>;
}

function Card({ p }: { p: Project }) {
  return (
    <Link href={`/onboarding?project=${p.id}`} className={p.warnings.length ? `${styles.card} ${styles.cardWarn}` : styles.card}>
      <div className={styles.cardTop}>
        <span className={styles.cardName}>{p.name}</span>
        <HealthPill health={p.health} />
      </div>
      <div className={p.deliveryOwner ? styles.cardOwner : `${styles.cardOwner} warn`}>{p.deliveryOwner ?? "No delivery owner"}</div>
      <dl className={styles.facts}>
        <div>
          <dt>In stage</dt>
          <dd>{days(p.daysInStage, "–")}</dd>
        </div>
        <div>
          <dt>Since won</dt>
          <dd>{days(p.daysSinceWon, "–")}</dd>
        </div>
        <div>
          <dt>Last touch</dt>
          <dd className={p.warnings.includes("quiet") ? "warn" : undefined}>{days(p.daysSinceTouch, "never")}</dd>
        </div>
        {p.targetDate && (
          <div>
            <dt>Target</dt>
            <dd className={p.warnings.includes("past_target") ? "warn" : undefined}>{shortDate(p.targetDate)}</dd>
          </div>
        )}
      </dl>
      {p.warnings.length > 0 && (
        <ul className={styles.warnings}>
          {p.warnings
            .filter((w) => w !== "no_delivery_owner") // already said above
            .map((w) => (
              <li key={w}>{WARNING_LABELS[w]}</li>
            ))}
        </ul>
      )}
    </Link>
  );
}

function List({ projects, onClear }: { projects: Project[]; onClear: () => void }) {
  if (!projects.length) {
    return (
      <p className="muted" style={{ padding: "16px 4px" }}>
        No projects match these filters.{" "}
        <button type="button" className="btn-link" onClick={onClear}>
          Clear filters
        </button>
      </p>
    );
  }
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Property</th>
            <th>Stage</th>
            <th>Delivery owner</th>
            <th style={{ textAlign: "right" }}>In stage</th>
            <th style={{ textAlign: "right" }}>Since won</th>
            <th style={{ textAlign: "right" }}>Last touch</th>
            <th>Target</th>
            <th>Health</th>
            <th style={{ textAlign: "right" }}>ACV</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => (
            <tr key={p.id}>
              <td>
                <div className={styles.nameCell}>
                  <Link href={`/onboarding?project=${p.id}`} className={styles.nameLink}>
                    {p.name}
                  </Link>
                  {p.warnings.length > 0 && <span className="warn small">{p.warnings.map((w) => WARNING_LABELS[w]).join(", ")}</span>}
                </div>
              </td>
              <td>
                <span className={p.done ? `${styles.stage} ${styles.stageDone}` : styles.stage}>{p.stageLabel}</span>
              </td>
              <td className={p.deliveryOwner ? undefined : "warn"}>{p.deliveryOwner ?? (p.done ? "" : "None")}</td>
              <td style={{ textAlign: "right" }}>{days(p.daysInStage)}</td>
              <td style={{ textAlign: "right" }}>{days(p.daysSinceWon)}</td>
              <td style={{ textAlign: "right" }} className={p.warnings.includes("quiet") ? "warn" : undefined}>
                {days(p.daysSinceTouch, "never")}
              </td>
              <td className={p.warnings.includes("past_target") ? "warn" : undefined}>{p.targetDate ? shortDate(p.targetDate) : ""}</td>
              <td>
                <HealthPill health={p.health} />
              </td>
              <td style={{ textAlign: "right" }}>{p.acv === null ? "" : money(p.acv)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WaitingList({ waiting, canSeeSales }: { waiting: Waiting[]; canSeeSales: boolean }) {
  if (!waiting.length) return <p className="notice notice-good">Every won deal has an onboarding deal.</p>;
  return (
    <>
      <p className={styles.hint}>
        To start one: in HubSpot, create a deal in the Onboarding Pipeline for the property, set its Delivery owner, and link it to the won sales deal (and the same company and contacts). It moves to the board after the next sync.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Won deal</th>
              <th>Sold by</th>
              <th>Won</th>
              <th style={{ textAlign: "right" }}>Waiting</th>
              <th style={{ textAlign: "right" }}>ACV</th>
              <th>
                <span className="sr-only">HubSpot</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {waiting.map((w) => (
              <tr key={w.id}>
                <td>
                  {canSeeSales ? (
                    <Link href={`/deals?deal=${w.id}`} className={styles.nameLink}>
                      {w.name}
                    </Link>
                  ) : (
                    w.name
                  )}
                </td>
                <td>{w.owner ?? ""}</td>
                <td>{w.wonAt ? shortDate(w.wonAt) : ""}</td>
                <td style={{ textAlign: "right" }}>{w.daysSinceWon === null ? "" : plural(w.daysSinceWon, "day")}</td>
                <td style={{ textAlign: "right" }}>{w.acv === null ? "" : money(w.acv)}</td>
                <td style={{ textAlign: "right" }}>
                  <a href={hubspotDealUrl(w.id)} target="_blank" rel="noreferrer" className="btn-link">
                    Open in HubSpot
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function EmptyPipeline({ waiting, onWaiting }: { waiting: number; onWaiting: () => void }) {
  return (
    <div className={styles.empty}>
      <h2>No onboarding deals yet</h2>
      <p className="muted">
        Projects show here once there are deals in HubSpot&apos;s Onboarding Pipeline. Create one per won property, set its Delivery owner, and link it to the won sales deal.
      </p>
      {waiting > 0 && (
        <button type="button" className="btn" onClick={onWaiting}>
          See the {plural(waiting, "won deal")} waiting
        </button>
      )}
    </div>
  );
}
