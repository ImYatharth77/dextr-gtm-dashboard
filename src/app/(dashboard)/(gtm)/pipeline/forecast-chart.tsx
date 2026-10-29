import type { MemberForecast } from "@/lib/forecast/engine";
import { money, percentOf } from "@/lib/format";
import styles from "./forecast-chart.module.css";

/**
 * Each rep's month as a bullet chart: closed (dark) inside expected (mid)
 * inside ceiling (light). Bars are drawn as a share of the rep's own target,
 * so every target tick lines up and an enterprise target doesn't squash the
 * rest; the scale stretches to fit the furthest ceiling.
 */
export function ForecastChart({ members, month }: { members: MemberForecast[]; month: string }) {
  const rows = members.filter((m) => m.target);
  if (!rows.length) return null;
  // How far past target the scale reaches: the biggest ceiling's share, at least 100%, at most 200%.
  const reach = Math.min(2, Math.max(1, ...rows.map((m) => Math.max(m.ceiling, m.expected, m.closed) / m.target!)));
  const pct = (n: number, target: number) => `${Math.min(100, (n / target / reach) * 100)}%`;
  return (
    <div className={styles.chart}>
      <div className={styles.legend} aria-hidden="true">
        <span>
          <i className={styles.keyClosed} /> Closed
        </span>
        <span>
          <i className={styles.keyExpected} /> Expected
        </span>
        <span>
          <i className={styles.keyCeiling} /> Ceiling
        </span>
        <span>
          <i className={styles.keyTarget} /> Their {month} target
        </span>
      </div>
      <ul className={styles.rows}>
        {rows.map((m) => (
          <li key={m.ownerId} className={styles.row} aria-label={`${m.name}: closed ${money(m.closed)}, expected ${money(m.expected)}, ceiling ${money(m.ceiling)}, target ${money(m.target!)}`}>
            <span className={styles.name}>{m.name}</span>
            <span className={styles.track} aria-hidden="true">
              <span className={styles.ceiling} style={{ width: pct(m.ceiling, m.target!) }} />
              <span className={styles.expected} style={{ width: pct(m.expected, m.target!) }} />
              <span className={styles.closed} style={{ width: pct(m.closed, m.target!) }} />
              <span className={styles.target} style={{ left: pct(m.target!, m.target!) }} />
            </span>
            <span className={styles.value} aria-hidden="true">
              <strong>{money(m.expected)}</strong>
              <span className="muted">
                <span className={styles.wide}> expected,</span> {percentOf(m.expected, m.target)} of {money(m.target!)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
