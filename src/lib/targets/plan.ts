// The sales plan: each seller's (and channel's) new-ARR target per month,
// from the company's financial model. Pure, so the rules are tested
// (plan.test.ts):
// - reading the model's seller table, pasted from its Revenue sheet,
// - matching each line to the HubSpot owners who sell it,
// - a seller's and the company's target for a month,
// - how far short closed-won is, and what would close the gap.
//
// Months are "YYYY-MM", like the forecast's. Targets are new ARR (ACV) won
// in the month, the same measure as the forecast's closed and expected.

export type PlanLine = {
  /** Stable within one import: the line's name, lower-cased. */
  key: string;
  /** As the model names it: "Alexandra Woolsey", "Offshore AE 3", "Sajid / Angel — PMS & Direct". */
  name: string;
  segment: string | null;
  /** The HubSpot owners whose deals count for it. None: an unhired seat. */
  ownerIds: number[];
  /** "YYYY-MM-DD", when the seller starts (ramp begins). */
  startDate: string | null;
  /** Average new ARR per customer, to turn a gap into customers. */
  avgArr: number | null;
  /** Demos held that become customers (0.2 = 20%), the model's assumption. */
  demoToClose: number | null;
  /** Target new ARR by month. */
  months: Record<string, number>;
  /** Sellers set by an admin in Settings, kept when the plan is imported again. */
  manual?: boolean;
};

export type SalesPlan = {
  lines: PlanLine[];
  /** ISO time and who imported it, for Settings. */
  importedAt: string | null;
  importedBy: string | null;
};

export const EMPTY_PLAN: SalesPlan = { lines: [], importedAt: null, importedBy: null };

/** A seller the import can match a line to. */
export type TeamPerson = { ownerId: number; fullName: string };

// ---- Reading the paste ----

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "Sep-26", "Sep 2026", "September 2026", "9/1/2026", "2026-09-01" or "2026-09" as "2026-09"; null otherwise. */
export function readMonth(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  let m = /^(\d{4})-(\d{1,2})(?:-\d{1,2}(?:[ t][\d:.]+z?)?)?$/.exec(s);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}-${pad(Number(m[2]))}` : null;
  m = /^(\d{1,2})\/\d{1,2}\/(\d{2}|\d{4})$/.exec(s);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${pad(Number(m[1]))}` : null;
  m = /^([a-z]{3})[a-z]*[\s\-']+(\d{2}|\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[1])) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${pad(MONTHS.indexOf(m[1]) + 1)}`;
  return null;
}

/** "$21,125", "21125", "-" (zero), "(500)" (negative) as a number; null when it isn't one. */
export function readMoney(raw: string): number | null {
  const s = raw.trim().replace(/[$,\s]/g, "");
  if (s === "-" || s === "") return s === "-" ? 0 : null;
  const neg = /^\(.*\)$/.test(s);
  const n = Number(neg ? s.slice(1, -1) : s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** "20%" or "0.2" as 0.2; null when it isn't a rate between 0 and 1. */
export function readRate(raw: string): number | null {
  const s = raw.trim();
  const n = s.endsWith("%") ? Number(s.slice(0, -1)) / 100 : Number(s);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : null;
}

/** "09/16/2026", "9/16/26", "Sep 16, 2026" or "2026-09-16" as "2026-09-16"; null otherwise. */
export function readDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(Number(m[1]))}-${pad(Number(m[2]))}`;
  m = /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[1].toLowerCase())) return `${m[3]}-${pad(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${pad(Number(m[2]))}`;
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();

/**
 * The owners a line's name means: each part ("Sajid / Angel — PMS & Direct"
 * is Sajid and Angel) matches one person by full name, by last name with a
 * matching first name ("Alexandra Woolsey" is Alex Woolsey), or by a first
 * name only one person has. A name that matches nobody is an unhired seat.
 * If any part matches nobody, the whole line matches nobody: a shared line
 * must never quietly become one person's own target.
 */
export function matchOwners(name: string, team: TeamPerson[]): number[] {
  // The description after a dash or in brackets isn't a name.
  const label = name.split(/\s*[—–]\s*|\s+-\s+|\s*\(/)[0];
  const parts = label.split(/\s*(?:\/|&|,|\band\b)\s*/i).map(norm).filter(Boolean);
  const people = team.map((p) => ({ id: p.ownerId, words: norm(p.fullName).split(" ") }));
  const found: number[] = [];
  for (const part of parts) {
    const words = part.split(" ");
    const first = words[0];
    const last = words.length > 1 ? words[words.length - 1] : null;
    const exact = people.filter((p) => p.words.join(" ") === part);
    const byLast = last ? people.filter((p) => p.words[p.words.length - 1] === last && (p.words[0].startsWith(first) || first.startsWith(p.words[0]))) : [];
    const byFirst = !last ? people.filter((p) => p.words[0] === first) : [];
    const pick = [exact, byLast, byFirst].find((list) => list.length === 1)?.[0];
    if (!pick) return [];
    if (!found.includes(pick.id)) found.push(pick.id);
  }
  return found;
}

/**
 * Rows and cells of tab-separated text as Excel and Google Sheets copy it: a
 * cell holding a tab, a line break or a quote is wrapped in quotes, with
 * quotes inside doubled.
 */
export function readTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === "\t") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** A line that totals others ("Total", "Company total"), not a seller. */
const TOTAL_ROW = /^(total|sub-?total|sum|company)\b|\btotal$/i;

/** The first owner on more than one line, as a message; null when nobody is. */
export function ownerClash(lines: PlanLine[], nameOf: (id: number) => string): string | null {
  const seen = new Map<number, string>();
  for (const l of lines) {
    for (const id of l.ownerIds) {
      const other = seen.get(id);
      if (other !== undefined) return `${nameOf(id)} is on two lines, "${other}" and "${l.name}". A seller can be on one line only, so their deals aren't counted twice.`;
      seen.set(id, l.name);
    }
  }
  return null;
}

/**
 * The model's seller table, pasted from its Revenue sheet: a header row
 * ("Seller / Channel", "Segment", "Start Date", …, then one column per
 * month), then one row per seller or channel. Tabs separate cells, as when
 * copying from Excel or Google Sheets. Rows below the table (a blank row,
 * then "Capacity KPI") are ignored.
 */
export function parsePlan(text: string, team: TeamPerson[]): { lines: PlanLine[] } | { error: string } {
  const rows = readTsv(text);
  const headerAt = rows.findIndex((r) => r.some((c) => /seller/i.test(c)) && r.filter((c) => readMonth(c)).length >= 2);
  if (headerAt < 0) return { error: "Couldn't find the header row. Copy from the \"Seller / Channel\" row of the Revenue sheet, including the month headings." };
  const header = rows[headerAt].map((c) => c.trim());
  const col = (re: RegExp) => header.findIndex((c) => re.test(c));
  const nameCol = col(/seller/i);
  const segmentCol = col(/^segment$/i);
  const startCol = col(/start/i);
  const avgCol = col(/average arr|arr ?\/ ?customer/i);
  const rateCol = col(/demo.?to.?close/i);
  const monthCols = header.map((c, i) => [i, readMonth(c)] as const).filter((x): x is readonly [number, string] => x[1] !== null);
  const twice = monthCols.find(([, m], i) => monthCols.findIndex(([, n]) => n === m) !== i);
  if (twice) return { error: `The month ${twice[1]} has two columns. Copy each month once.` };
  const lastCol = Math.max(...monthCols.map(([i]) => i));

  const lines: PlanLine[] = [];
  for (const row of rows.slice(headerAt + 1)) {
    const name = (row[nameCol] ?? "").trim();
    // The table ends at a blank row or a total row.
    if (!name || TOTAL_ROW.test(name)) break;
    if (row.length <= lastCol) return { error: `"${name}" stops before the last month. If a cell has a line break in it, remove it in the model and copy again.` };
    // The capacity table below repeats the sellers without month targets.
    const months: Record<string, number> = {};
    let any = false;
    for (const [i, month] of monthCols) {
      // A blank cell is no target that month, like the model's "-".
      const v = (row[i] ?? "").trim() === "" ? 0 : readMoney(row[i]);
      if (v === null) return { error: `"${name}" has something that isn't an amount under ${month}: "${(row[i] ?? "").trim()}".` };
      if (v < 0) return { error: `"${name}" has a negative target in ${month}.` };
      months[month] = v;
      if (v > 0) any = true;
    }
    if (!any) continue;
    const key = name.toLowerCase();
    if (lines.some((l) => l.key === key)) return { error: `"${name}" appears twice.` };
    lines.push({
      key,
      name,
      segment: segmentCol >= 0 ? (row[segmentCol] ?? "").trim() || null : null,
      ownerIds: matchOwners(name, team),
      startDate: startCol >= 0 ? readDate(row[startCol] ?? "") : null,
      avgArr: avgCol >= 0 ? (readMoney(row[avgCol] ?? "") || null) : null,
      demoToClose: rateCol >= 0 ? readRate(row[rateCol] ?? "") : null,
      months,
    });
  }
  if (!lines.length) return { error: "Found the header but no sellers with targets under it." };
  return { lines };
}

/**
 * A fresh import, keeping the sellers an admin picked by hand for lines
 * still in the plan (an unhired seat that has since been filled, say).
 */
export function keepManualSellers(lines: PlanLine[], previous: SalesPlan): PlanLine[] {
  const manual = new Map(previous.lines.filter((l) => l.manual).map((l) => [l.key, l.ownerIds]));
  return lines.map((l) => (manual.has(l.key) ? { ...l, ownerIds: manual.get(l.key)!, manual: true } : l));
}

// ---- Targets ----

/** A line's target for a month, or null when the plan has none that month. */
export function lineTarget(line: PlanLine, month: string): number | null {
  return month in line.months ? line.months[month] : null;
}

/** One seller's own target: the lines that are theirs alone (a shared channel line isn't). Null when they have none. */
export function sellerTarget(plan: SalesPlan, ownerId: number, month: string): number | null {
  const own = plan.lines.filter((l) => l.ownerIds.length === 1 && l.ownerIds[0] === ownerId).map((l) => lineTarget(l, month));
  return own.some((t) => t !== null) ? own.reduce<number>((s, t) => s + (t ?? 0), 0) : null;
}

/** The company's target: every line, shared channels and unhired seats included. */
export function companyTarget(plan: SalesPlan, month: string): number {
  return plan.lines.reduce((s, l) => s + (lineTarget(l, month) ?? 0), 0);
}

/** The months the plan covers, in order. */
export function planMonths(plan: SalesPlan): string[] {
  return [...new Set(plan.lines.flatMap((l) => Object.keys(l.months)))].sort();
}

// ---- Shortfall ----

/** A demo-to-close rate needs at least this many demos behind it to be trusted over the model's. */
export const MIN_DEMOS_FOR_RATE = 20;

export type CloseRate = { rate: number; from: "actual" | "model"; demos: number };

/** The seller's own rate when they've held enough demos, otherwise the model's. Null when neither is known. */
export function closeRate(actual: { demos: number; won: number }, modelRate: number | null): CloseRate | null {
  // Enough demos and none won is a real 0%, not a reason to fall back to the model.
  if (actual.demos >= MIN_DEMOS_FOR_RATE) return { rate: actual.won / actual.demos, from: "actual", demos: actual.demos };
  return modelRate ? { rate: modelRate, from: "model", demos: actual.demos } : null;
}

export type Gap = {
  target: number;
  closed: number;
  /** Target minus closed, never below zero. */
  short: number;
  /** Customers to close the gap, at the line's average ARR; null without one. */
  customers: number | null;
  /** Demos to hold for that many customers; null without a rate, or at a 0% rate. */
  demos: number | null;
  /** Demos a working day for the rest of the month; null when no working days are left. */
  demosPerDay: number | null;
  rate: CloseRate | null;
};

/** How far closed-won is from the target, and the customers and demos it would take to close the gap. */
export function gap(o: { target: number; closed: number; avgArr: number | null; rate: CloseRate | null; workingDaysLeft: number }): Gap {
  const short = Math.max(0, o.target - o.closed);
  const customers = short > 0 && o.avgArr ? Math.ceil(short / o.avgArr) : short > 0 ? null : 0;
  const demos = customers === null ? null : customers === 0 ? 0 : o.rate && o.rate.rate > 0 ? Math.ceil(customers / o.rate.rate) : null;
  const demosPerDay = demos === null ? null : o.workingDaysLeft > 0 ? demos / o.workingDaysLeft : null;
  return { target: o.target, closed: o.closed, short, customers, demos, demosPerDay, rate: o.rate };
}

/** Monday to Friday from `today` ("YYYY-MM-DD", counted) to the end of its month. */
export function workingDaysLeft(today: string): number {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let n = 0;
  for (let day = d; day <= last; day++) {
    const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return n;
}
