"use client";

import { useState } from "react";
import type { TimelineItem } from "@/lib/activity/account";
import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { LinkedText } from "@/components/linked-text";

const FILTERS: { key: string; label: string; kinds: TimelineItem["kind"][] }[] = [
  { key: "all", label: "All", kinds: ["call", "email", "meeting", "note", "task", "stage"] },
  { key: "call", label: "Calls", kinds: ["call"] },
  { key: "email", label: "Emails", kinds: ["email"] },
  { key: "meeting", label: "Meetings", kinds: ["meeting"] },
  { key: "note", label: "Notes and tasks", kinds: ["note", "task"] },
  { key: "stage", label: "Stage changes", kinds: ["stage"] },
];
const KIND_LABEL: Record<TimelineItem["kind"], string> = { call: "Call", email: "Email", meeting: "Meeting", note: "Note", task: "Task", stage: "Stage change" };

function what(i: TimelineItem): string {
  switch (i.kind) {
    case "call": {
      const parts = [i.direction?.toLowerCase(), i.details.disposition ? CALL_OUTCOMES[i.details.disposition]?.toLowerCase() : undefined, callLength(i.durationMs)].filter(Boolean);
      // Calls only in Aircall (not logged in HubSpot) say so.
      if (i.details.source === "aircall") parts.push("from Aircall, not in HubSpot");
      return parts.length ? `, ${parts.join(", ")}` : "";
    }
    case "email":
      return `${i.direction === "INCOMING_EMAIL" ? " received" : " sent"} "${i.title ?? "(no subject)"}"${i.details.to && i.direction !== "INCOMING_EMAIL" ? ` to ${i.details.to}` : ""}`;
    case "meeting":
      return `: ${i.title ?? "Meeting"}${i.durationMs ? `, ${Math.round(i.durationMs / 60000)} min` : ""}`;
    case "task":
      return `: ${i.title ?? "Task"}${i.status ? ` (${i.status.toLowerCase().replace(/_/g, " ")})` : ""}`;
    case "note":
      return "";
    case "stage":
      return i.fromStage ? ` moved the ${i.dealLabel ?? "deal"} from ${i.fromStage} to ${i.toStage}` : ` created the ${i.dealLabel ?? "deal"} at ${i.toStage}`;
  }
}

export function Timeline({ items }: { items: TimelineItem[] }) {
  const [filter, setFilter] = useState("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const kinds = FILTERS.find((f) => f.key === filter)!.kinds;
  const shown = items.filter((i) => kinds.includes(i.kind));

  return (
    <section className="section" style={{ gap: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h2>Activity</h2>
        <div role="group" aria-label="Activity type" className="chip-row">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, borderTop: "1px solid var(--line)" }}>
        {shown.map((i) => {
          const expandable = Boolean(i.body);
          const isOpen = openKey === i.key;
          return (
            <li key={i.key} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 150px) minmax(80px, 120px) minmax(0, 1fr)", gap: "4px 20px", padding: "14px 4px", borderBottom: "1px solid var(--line-soft)" }}>
              <div className="muted" style={{ whiteSpace: "nowrap" }}>
                {formatPacificDateTime(i.at)}
              </div>
              <div>
                <span className="badge">{KIND_LABEL[i.kind]}</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                <div style={{ overflowWrap: "anywhere" }}>
                  <span style={{ fontWeight: 500 }}>{i.who ?? (i.kind === "stage" ? "HubSpot" : "Someone")}</span>
                  <span style={{ color: "var(--ink-2)" }}>{what(i)}</span>
                </div>
                {expandable && (
                  <>
                    <button type="button" className="btn-link" style={{ alignSelf: "flex-start", minHeight: 32, padding: 0 }} aria-expanded={isOpen} onClick={() => setOpenKey(isOpen ? null : i.key)}>
                      {isOpen ? "Hide details" : i.kind === "email" ? "Show email" : "Show details"}
                    </button>
                    {isOpen && <div style={{ whiteSpace: "pre-line", overflowWrap: "anywhere", color: "var(--ink)", background: "var(--surface-tint)", border: "1px solid var(--line-soft)", animation: "rise 200ms var(--ease) both", borderRadius: "var(--radius)", padding: "12px 14px" }}><LinkedText text={i.body ?? ""} /></div>}
                  </>
                )}
              </div>
            </li>
          );
        })}
        {shown.length === 0 && <li className="muted" style={{ padding: "14px 4px" }}>Nothing of this type logged.</li>}
      </ol>
    </section>
  );
}
