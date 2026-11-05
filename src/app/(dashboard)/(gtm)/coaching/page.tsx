import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { requireSection } from "@/lib/auth";
import { loadCoaching, type CallLine, type Day } from "@/lib/coaching/load";
import type { Quote } from "@/lib/coaching/prompt";
import { duration, shortDate } from "@/lib/format";
import { formatPacificDateTime } from "@/lib/time/pacific";
import styles from "./coaching.module.css";

export const metadata: Metadata = { title: "Coaching" };

type Search = Promise<{ rep?: string; day?: string }>;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "Wednesday, Nov 4" from YYYY-MM-DD. */
const dayLabel = (day: string) => `${WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]}, ${shortDate(day)}`;

function href(rep: string | null, day: string | null) {
  const p = new URLSearchParams();
  if (rep) p.set("rep", rep);
  if (day) p.set("day", day);
  const s = p.toString();
  return s ? `/coaching?${s}` : "/coaching";
}

function Quotes({ list }: { list: Quote[] }) {
  if (!list.length) return null;
  return (
    <ul className={styles.quotes}>
      {list.map((q, i) => (
        <li key={i}>
          <a href={`#call-${q.call}`} className={styles.callRef}>
            Call {q.call}
          </a>
          <q>{q.quote}</q>
        </li>
      ))}
    </ul>
  );
}

function CallList({ calls }: { calls: CallLine[] }) {
  return (
    <section className="section">
      <h2>Calls reviewed</h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Call</th>
              <th>Time (PT)</th>
              <th>Length</th>
              <th>Rep talked</th>
              <th>Longest stretch</th>
              <th>Deal</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => (
              <tr key={c.id} id={`call-${c.ref}`} className={styles.callRow}>
                <td>Call {c.ref}</td>
                <td>{formatPacificDateTime(c.startedAt)}</td>
                <td>{duration(c.talkS)}</td>
                <td>{c.repShare === null ? "–" : `${Math.round(c.repShare * 100)}%`}</td>
                <td>{duration(c.longestMonologueS)}</td>
                <td>{c.dealId ? <Link href={`/deals?deal=${c.dealId}`}>{c.dealName ?? "Open deal"}</Link> : <span className="muted">Not matched</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Answered outbound calls over a minute, from Aircall&apos;s transcripts. &quot;Rep talked&quot; is the rep&apos;s share of the talking; the longest stretch is the most the rep said before the prospect spoke. Recordings are in Aircall.
      </p>
    </section>
  );
}

function FeedbackDay({ shown, isMe }: { shown: Day; isMe: boolean }) {
  const f = shown.feedback;
  if (!f) {
    return (
      <p className="notice">
        {shown.error
          ? `Couldn't prepare the feedback for ${dayLabel(shown.day)}: ${shown.error}`
          : `The feedback for ${dayLabel(shown.day)} is being prepared from ${shown.calls.length} call${shown.calls.length === 1 ? "" : "s"}. It's usually ready within an hour.`}
      </p>
    );
  }
  const you = isMe ? "your" : `${shown.repName.split(" ")[0]}'s`;
  return (
    <>
      <section className="section">
        <p className={styles.summary}>{f.summary}</p>
        {f.previous_focus && (
          <div className={styles.previous}>
            <div className={styles.label}>On {you} last focus</div>
            <p>{f.previous_focus}</p>
          </div>
        )}
        <div className={styles.focus}>
          <div className={styles.label}>Focus for the next calls</div>
          <p>{f.focus}</p>
        </div>
      </section>

      {f.patterns.map((p, i) => (
        <section key={i} className="section">
          <h2>{p.title}</h2>
          <p>{p.what_happened}</p>
          <p className="muted">{p.why_it_matters}</p>
          <div className={styles.tryInstead}>
            <div className={styles.label}>Try instead</div>
            <p>{p.try_instead}</p>
          </div>
          <Quotes list={p.examples} />
        </section>
      ))}

      <section className="section">
        <h2>
          <span className={styles.wellTag}>Went well</span> {f.went_well.title}
        </h2>
        <p>{f.went_well.detail}</p>
        <Quotes list={f.went_well.examples} />
      </section>

      {f.accuracy_flags.length > 0 && (
        <section className="section">
          <h2>Check these facts</h2>
          <p className="muted small">Things said on calls that don&apos;t match what Dextr has approved. Worth getting right before the next call.</p>
          <ul className={styles.flags}>
            {f.accuracy_flags.map((a, i) => (
              <li key={i}>
                <a href={`#call-${a.call}`} className={styles.callRef}>
                  Call {a.call}
                </a>
                <q>{a.quote}</q>
                <div>{a.issue}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

async function Coaching({ searchParams }: { searchParams: Search }) {
  const want = await searchParams;
  await connection();
  const profile = await requireSection("sales");
  const view = await loadCoaching(profile, want);
  if (view.state === "not_set_up") {
    return <p className="notice">Coaching isn&apos;t set up yet: run supabase/migrations/20261105000000_coaching.sql in Supabase.</p>;
  }
  const { rep, reps, days, shown, isAdmin } = view;
  const title = !rep || rep.isMe ? "Your feedback for the day" : `${rep.name}'s feedback for the day`;

  return (
    <>
      <section className="section">
        <div className={styles.head}>
          <div>
            <h1>{title}</h1>
            {shown && <div className="muted">{dayLabel(shown.day)}. {shown.calls.length} call{shown.calls.length === 1 ? "" : "s"} reviewed.</div>}
          </div>
          {isAdmin && reps.length > 0 && (
            <form method="get" action="/coaching" className={styles.picker}>
              <label htmlFor="rep" className="small muted">
                Rep
              </label>
              <select id="rep" name="rep" className="input" defaultValue={rep?.email}>
                {reps.map((r) => (
                  <option key={r.email} value={r.email}>
                    {r.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn">
                Show
              </button>
            </form>
          )}
        </div>
        {days.length > 1 && (
          <nav aria-label="Earlier days" className={styles.days}>
            {days.slice(0, 15).map((d) => (
              <Link key={d} href={href(isAdmin ? (rep?.email ?? null) : null, d)} className={styles.day} aria-current={d === shown?.day ? "page" : undefined}>
                {dayLabel(d)}
              </Link>
            ))}
          </nav>
        )}
        {!shown && (
          <p className="muted">
            No feedback yet. Each weekday evening, Claude reviews {isAdmin ? "each rep's" : "your"} answered outbound calls of a minute or more from Aircall, and the feedback appears here the next morning.
          </p>
        )}
      </section>
      {shown && <FeedbackDay shown={shown} isMe={rep?.isMe ?? false} />}
      {shown && shown.calls.length > 0 && <CallList calls={shown.calls} />}
    </>
  );
}

export default function CoachingPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading your feedback" lines={6} />}>
      <Coaching searchParams={searchParams} />
    </Suspense>
  );
}
