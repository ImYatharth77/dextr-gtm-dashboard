// Reads and checks the Settings form. Pure, so every rule is unit-tested.
// Percentages are typed as 0–100 and stored as 0–1.

import type { ForecastSettings, Role } from "@/lib/forecast/engine";
import { FUNNEL_LABELS, type FunnelBaselines, type RigorSettings } from "@/lib/settings";

// counted: false marks a stage (or timing) that Expected and Ceiling leave out,
// since they count from Demo Scheduled onwards. Its stored value is kept.
export const STAGE_FIELDS = [
  { key: "qualified_opp", label: "Qualified Opp", hasDays: false, counted: false },
  { key: "demo_scheduled", label: "Demo Scheduled", hasDays: false, counted: true },
  { key: "demo_held", label: "Demo Held", hasDays: true, counted: true },
  { key: "negotiations", label: "Negotiations", hasDays: true, counted: true },
  { key: "contract_sent", label: "Contract Sent", hasDays: true, counted: true },
] as const;

export const TIMING_FIELDS = [
  { key: "on_pace", label: "On pace" },
  { key: "first_week_next_month", label: "First week next month" },
  { key: "later_next_month", label: "Later next month" },
  { key: "past_pace", label: "Past pace" },
  { key: "stalled", label: "Stalled" },
  { key: "pushed_inactive", label: "Pushed / inactive" },
  { key: "early_qualified_opp", label: "Early: Qualified Opp", counted: false },
  { key: "early_demo_scheduled", label: "Early: Demo Scheduled" },
] as const;

export const ROLES: { value: Role; label: string }[] = [
  { value: "rep", label: "Sales rep" },
  { value: "enterprise", label: "Enterprise" },
  { value: "leadership", label: "Leadership" },
  { value: "onboarding", label: "Onboarding team" },
  { value: "cs", label: "Customer Success team" },
  { value: "excluded", label: "Not on dashboard" },
];

/** Roles whose sales emails Home's data check looks at. */
export const SELLER_ROLES: readonly Role[] = ["rep", "enterprise", "leadership"];

export type TeamChange = {
  ownerId: number;
  fullName: string;
  displayName: string;
  /** From HubSpot; used to match Aircall users and logins. */
  email: string | null;
  role: Role;
  /** "YYYY-MM-01" or null. */
  rampStartMonth: string | null;
  /** Whether Home's email data check covers them. */
  emailCheck: boolean;
};

export type ParsedSettings = {
  forecast: ForecastSettings;
  funnel: FunnelBaselines;
  rigor: RigorSettings;
  team: TeamChange[];
};

type Fields = Record<string, string | undefined>;

/** Which tab of Settings is being saved: the team list, the forecast rules, or both. */
export type SettingsScope = "team" | "rules" | "all";

export type ScopedSettings = { forecast: ForecastSettings | null; funnel: FunnelBaselines | null; rigor: RigorSettings | null; team: TeamChange[] | null };

/** Reads one tab of the form. The other tab's fields aren't looked at, and come back null. */
export function parseSettingsScope(fields: Fields, scope: SettingsScope): { ok: true; value: ScopedSettings } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const rules = scope === "team" ? null : parseRules(fields, errors);
  const team = scope === "rules" ? null : parseTeam(fields, errors);
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { forecast: rules?.forecast ?? null, funnel: rules?.funnel ?? null, rigor: rules?.rigor ?? null, team } };
}

function parseRules(fields: Fields, errors: string[]): Omit<ParsedSettings, "team"> {

  const percent = (name: string, label: string): number => {
    const raw = (fields[name] ?? "").trim().replace(/%$/, "");
    const n = Number(raw);
    if (raw === "" || !Number.isFinite(n) || n < 0 || n > 100) {
      errors.push(`${label} must be a percentage from 0 to 100.`);
      return 0;
    }
    return Math.round(n * 100) / 10000; // keeps up to two decimal places of a percent
  };
  const wholeAtLeast = (name: string, label: string, min: number): number => {
    const raw = (fields[name] ?? "").trim();
    const n = Number(raw);
    if (raw === "" || !Number.isInteger(n) || n < min) {
      errors.push(`${label} must be a whole number of at least ${min}.`);
      return min;
    }
    return n;
  };
  const dollars = (name: string, label: string): number => {
    const raw = (fields[name] ?? "").trim().replace(/[$,\s]/g, "");
    const n = Number(raw);
    if (raw === "" || !Number.isFinite(n) || n < 0) {
      errors.push(`${label} must be a dollar amount of 0 or more.`);
      return 0;
    }
    return Math.round(n);
  };

  const stages = Object.fromEntries(
    STAGE_FIELDS.map((s) => [
      s.key,
      s.hasDays
        ? {
            probability: percent(`stage.${s.key}.probability`, `${s.label} chance of closing`),
            typicalDays: wholeAtLeast(`stage.${s.key}.typicalDays`, `${s.label} typical days to close`, 1),
          }
        : { probability: percent(`stage.${s.key}.probability`, `${s.label} chance of closing`) },
    ]),
  ) as ForecastSettings["stages"];

  const timing = Object.fromEntries(
    TIMING_FIELDS.map((t) => [t.key, percent(`timing.${t.key}`, `${t.label} (lands this month)`)]),
  ) as ForecastSettings["timing"];

  const ramp = (role: "rep" | "enterprise", label: string) => {
    const values = [1, 2, 3, 4, 5, 6].map((m) => dollars(`ramp.${role}.${m}`, `${label} month ${m === 6 ? "6 onward" : m} target`));
    if (values.some((v, i) => i > 0 && v < values[i - 1])) errors.push(`${label} ramp targets shouldn't go down from one month to the next.`);
    return values;
  };
  const rampTargets = { rep: ramp("rep", "Sales rep"), enterprise: ramp("enterprise", "Enterprise") };
  const missingAmountMonthly = dollars("missingAmountMonthly", "Monthly fee for a deal with no Amount");

  const funnel = Object.fromEntries(
    (Object.keys(FUNNEL_LABELS) as (keyof FunnelBaselines)[]).map((k) => [k, percent(`funnel.${k}`, `${FUNNEL_LABELS[k]} baseline`)]),
  ) as FunnelBaselines;

  const touch = [1, 2, 3].map((i) => wholeAtLeast(`rigor.touch.${i}`, `Last touch warning level ${i}`, 1)) as [number, number, number];
  if (!(touch[0] < touch[1] && touch[1] < touch[2])) errors.push("Last touch warning levels must go up, for example 3, 7, 10.");
  const rigor: RigorSettings = {
    touchWarningDays: touch,
    stuckDays: wholeAtLeast("rigor.stuckDays", "Days in one stage before a deal is stuck", 1),
    pastDueDaysAfterDemoHeld: wholeAtLeast("rigor.pastDueDays", "Days after Demo Held before a deal is past due", 1),
  };

  return { forecast: { stages, timing, rampTargets, missingAmountMonthly }, funnel, rigor };
}

function parseTeam(fields: Fields, errors: string[]): TeamChange[] {
  const ownerIds = [...new Set(Object.keys(fields).map((k) => /^team\.(\d+)\.role$/.exec(k)?.[1]).filter(Boolean))] as string[];
  const team: TeamChange[] = [];
  for (const id of ownerIds) {
    // A new HubSpot person with no role chosen yet is left as they are, so
    // the "New person found" notice stays until an admin sets them up.
    if ((fields[`team.${id}.role`] ?? "") === "") continue;
    const fullName = (fields[`team.${id}.fullName`] ?? "").trim();
    const displayName = (fields[`team.${id}.displayName`] ?? "").trim() || fullName.split(/\s+/)[0] || "";
    const role = fields[`team.${id}.role`] as Role;
    const rampRaw = (fields[`team.${id}.rampStart`] ?? "").trim();
    if (!fullName) errors.push(`Someone in the team list has no name.`);
    if (!ROLES.some((r) => r.value === role)) errors.push(`${fullName || "Someone"} has an unknown role.`);
    let rampStartMonth: string | null = null;
    if (rampRaw) {
      const m = /^(\d{4})-(\d{2})$/.exec(rampRaw);
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) errors.push(`${fullName}'s ramp start must be a month like 2026-10.`);
      else rampStartMonth = `${rampRaw}-01`;
    }
    if ((role === "rep" || role === "enterprise") && !rampStartMonth) {
      errors.push(`${fullName} is a ${role === "rep" ? "sales rep" : "enterprise seller"}, so they need a ramp start month.`);
    }
    const email = (fields[`team.${id}.email`] ?? "").trim().toLowerCase() || null;
    // An unticked checkbox isn't sent, so "on" means checked and anything else unchecked.
    // Only sellers have the box; for everyone else it stays on, as it's never checked.
    const emailCheck = !SELLER_ROLES.includes(role) ? true : fields[`team.${id}.emailCheck`] === "on";
    team.push({ ownerId: Number(id), fullName, displayName, email, role, rampStartMonth: role === "rep" || role === "enterprise" ? rampStartMonth : null, emailCheck });
  }

  return team;
}
