import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { monthName } from "@/lib/format";
import { ZONE_LABELS, ZONE_STARTS } from "@/lib/zones/config";
import { daysLeft, nextQuarter, parseQuarter, previousQuarter, quartersOfYear, type Quarter, type RepQuarter } from "@/lib/zones/engine";
import { loadZones, type RepZones, type ZoneBounds } from "@/lib/zones/load";
import styles from "./zones.module.css";

// ACV zones on Home, under Revenue vs ramp target. Its year or quarter
// lives in the address (zv, zy, zq) next to Home's own date range.

export type ZoneSearch = { zv?: string; zy?: string; zq?: string; from?: string; to?: string };
type View = { kind: "year"; year: number } | { kind: "quarter"; quarter: Quarter };

const pct = (r: number) => `${Math.round(r * 100)}%`;
const quarterName = (q: Quarter) => `Q${q.q} ${q.year}`;
const range = (i: number) => (i === 3 ? `${ZONE_STARTS[2] * 100}%+` : `${i === 0 ? 0 : ZONE_STARTS[i - 1] * 100}–${ZONE_STARTS[i] * 100}%`);
type Href = { year: (year: number) => string; quarter: (q: Quarter) => string };

/** Links that change the zones' period and keep Home's date range. */
function hrefs(search: ZoneSearch): Href {
  const keep = search.from && search.to ? `from=${encodeURIComponent(search.from)}&to=${encodeURIComponent(search.to)}&` : "";
  return { year: (year) => `/gtm?${keep}zv=year&zy=${year}#zones`, quarter: (q) => `/gtm?${keep}zv=quarter&zq=${q.key}#zones` };
}

/** "$19.2k", "$132k", "$1.2M": short enough for a grid cell. */
function k(n: number): string {
  if (n >= 1_000_000) return `$${(Math.round(n / 100_000) / 10).toLocaleString("en-US")}M`;
  if (n >= 10_000) return `$${Math.round(n / 1000)}k`;
  if (n >= 1000) return `$${(Math.round(n / 100) / 10).toLocaleString("en-US")}k`;
  return `$${Math.round(n)}`;
}

/** Which year or quarter to show, kept inside the quarters there is data for. */
function chooseView(search: ZoneSearch, b: ZoneBounds): View {
  if (search.zv === "quarter") {
    const asked = parseQuarter(search.zq) ?? b.current;
    const quarter = asked.key < b.first.key ? b.first : asked.key > b.current.key ? b.current : asked;
    return { kind: "quarter", quarter };
  }
  const asked = Number(search.zy) || b.current.year;
  return { kind: "year", year: Math.min(b.current.year, Math.max(b.first.year, asked)) };
}

const blank = (text = "–") => (
  <td className={styles.cell}>
    <span className={text === "–" ? "muted" : styles.sub}>{text}</span>
  </td>
);

/** A quarter's result: its zone as the cell's shade, then the % and won of target. */
function ZoneCell({ r, current, rampStartMonth }: { r: RepQuarter; current: Quarter; rampStartMonth: string | null }) {
  if (r.quarter.key > current.key) return r.target === null ? blank() : blank(`${k(r.target)} target`);
  if (r.zone === null || r.target === null) return blank(rampStartMonth && rampStartMonth.slice(0, 10) > r.quarter.end ? "–" : "No target");
  return (
    <td className={styles.cell} data-zone={r.zone} title={ZONE_LABELS[r.zone - 1]}>
      <span className={styles.pct}>{pct(r.attainment!)}</span>
      <span className="sr-only"> {ZONE_LABELS[r.zone - 1]}</span>
      <span className={styles.sub}>
        {k(r.actual)} of {k(r.target)}
      </span>
    </td>
  );
}

function MonthCell({ r, i, thisMonth }: { r: RepQuarter; i: number; thisMonth: string }) {
  const target = r.monthTargets[i];
  const actual = r.monthActuals[i];
  if (r.quarter.months[i] > thisMonth) return target === null ? blank() : blank(`${k(target)} target`);
  if (target === null && actual === 0) return blank();
  return (
    <td className={styles.cell}>
      <span className={actual ? styles.amount : `${styles.amount} muted`}>{k(actual)}</span>
      <span className={styles.sub}>{target === null ? "before ramp" : `of ${k(target)}`}</span>
    </td>
  );
}

/** The year's won ACV against the targets of its quarters so far. */
function YearCell({ rep, current }: { rep: RepZones; current: Quarter }) {
  const done = rep.quarters.filter((r) => r.quarter.key <= current.key && r.target !== null);
  if (!done.length)
    return (
      <td className={`${styles.cell} ${styles.total}`}>
        <span className="muted">–</span>
      </td>
    );
  const actual = done.reduce((s, r) => s + r.actual, 0);
  const target = done.reduce((s, r) => s + r.target!, 0);
  return (
    <td className={`${styles.cell} ${styles.total}`}>
      <span className={styles.amount}>{pct(actual / target)}</span>
      <span className={styles.sub}>
        {k(actual)} of {k(target)}
      </span>
    </td>
  );
}

function Pager({ view, b, href }: { view: View; b: ZoneBounds; href: Href }) {
  const year = view.kind === "year";
  const label = year ? String(view.year) : quarterName(view.quarter);
  const prev = year ? (view.year > b.first.year ? href.year(view.year - 1) : null) : view.quarter.key > b.first.key ? href.quarter(previousQuarter(view.quarter)) : null;
  const next = year ? (view.year < b.current.year ? href.year(view.year + 1) : null) : view.quarter.key < b.current.key ? href.quarter(nextQuarter(view.quarter)) : null;
  const arrow = (href: string | null, text: string, name: string) =>
    href ? (
      <Link href={href} className={styles.arrow} aria-label={name} scroll={false}>
        {text}
      </Link>
    ) : (
      <span className={styles.arrow} aria-hidden="true" data-off="">
        {text}
      </span>
    );
  return (
    <div className={styles.pager}>
      {arrow(prev, "‹", year ? "Previous year" : "Previous quarter")}
      <span className={styles.period}>{label}</span>
      {arrow(next, "›", year ? "Next year" : "Next quarter")}
    </div>
  );
}

export async function ZonesSection({ search }: { search: ZoneSearch }) {
  const href = hrefs(search);
  const data = await loadZones(new Date(), (b) => {
    const view = chooseView(search, b);
    // A year leaves out quarters before anyone's ramp started: they'd be empty columns.
    return { view, quarters: view.kind === "year" ? quartersOfYear(view.year).filter((q) => q.key >= b.first.key) : [view.quarter] };
  });
  const { view } = data;
  const thisMonth = data.today.slice(0, 7);
  // Switching view keeps you in the same year: a year opens on its latest quarter so far.
  const yearShown = view.kind === "year" ? view.year : view.quarter.year;
  const quarterForYear = yearShown === data.current.year ? data.current : quartersOfYear(yearShown)[3];

  return (
    <section className="section" id="zones">
      <div className={styles.head}>
        <div>
          <div className={styles.titleRow}>
            <h2>ACV zones</h2>
            <InfoTip>
              <span>Won ACV against each rep&apos;s own target. A quarter&apos;s target adds up the rep&apos;s three monthly ramp targets from Settings (in their first quarter, only the months from their ramp start).</span>
              <span>Won ACV is Amount × 12 for deals that reached Closed Won that month, Pacific time. The current quarter counts won ACV so far against the full target. Reps are listed A to Z.</span>
            </InfoTip>
          </div>
        </div>
        <div className={styles.controls}>
          <nav className={styles.toggle} aria-label="View">
            <Link href={href.year(yearShown)} aria-current={view.kind === "year" ? "page" : undefined} scroll={false}>
              Year
            </Link>
            <Link href={href.quarter(view.kind === "quarter" ? view.quarter : quarterForYear)} aria-current={view.kind === "quarter" ? "page" : undefined} scroll={false}>
              Quarter
            </Link>
          </nav>
          <Pager view={view} b={data} href={href} />
        </div>
      </div>

      <ul className={styles.legend} aria-label="Zones">
        {ZONE_LABELS.map((name, i) => (
          <li key={name}>
            <span className={styles.swatch} data-zone={i + 1} aria-hidden="true" />
            {name} <span className="muted">{range(i)}</span>
          </li>
        ))}
      </ul>

      {data.reps.length === 0 ? (
        <p className="muted">No sales reps are on the team yet.</p>
      ) : (
        <div className="table-scroll">
          <table className={styles.grid}>
            <thead>
              <tr>
                <th className={styles.repCol}>Sales rep</th>
                {view.kind === "year" ? (
                  <>
                    {data.quarters.map((q) => (
                      <th key={q.key}>
                        <Link href={href.quarter(q)} className={styles.headLink} scroll={false}>
                          Q{q.q}
                        </Link>
                        {q.key === data.current.key && <span className={styles.now}>now</span>}
                      </th>
                    ))}
                    <th className={styles.total}>{view.year} so far</th>
                  </>
                ) : (
                  <>
                    <th>
                      Quarter
                      {view.quarter.key === data.current.key && <span className={styles.now}>{daysLeft(data.current, data.today)} days left</span>}
                    </th>
                    {view.quarter.months.map((m) => (
                      <th key={m}>{monthName(m).slice(0, 3)}</th>
                    ))}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {data.reps.map((rep) => (
                <tr key={rep.ownerId}>
                  <th scope="row" className={styles.repCol}>
                    {rep.name}
                    {rep.role === "enterprise" && <span className={styles.sub}>Enterprise</span>}
                  </th>
                  {view.kind === "year" ? (
                    <>
                      {rep.quarters.map((r) => (
                        <ZoneCell key={r.quarter.key} r={r} current={data.current} rampStartMonth={rep.rampStartMonth} />
                      ))}
                      <YearCell rep={rep} current={data.current} />
                    </>
                  ) : (
                    <>
                      <ZoneCell r={rep.quarters[0]} current={data.current} rampStartMonth={rep.rampStartMonth} />
                      {[0, 1, 2].map((i) => (
                        <MonthCell key={i} r={rep.quarters[0]} i={i} thisMonth={thisMonth} />
                      ))}
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </section>
  );
}
