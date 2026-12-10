"use client";

import { useActionState, useState, useTransition } from "react";
import { shortDate } from "@/lib/format";
import { createLinkedinConnectLink, refreshLinkedinAccounts, setLinkedinOwner, type LinkedinResult } from "./linkedin-actions";

export type LinkedinAccountRow = { accountId: string; name: string | null; status: string | null; ownerId: number | null; connectedAt: string | null };
export type LinkedinPanelData =
  | { state: "not_configured" | "not_set_up"; webhookPath: string }
  | { state: "ready"; accounts: LinkedinAccountRow[]; sellers: { id: number; name: string }[]; webhookPath: string; tracked: Record<string, boolean> };

function Result({ r }: { r: LinkedinResult }) {
  if (r.error) return <p role="alert" className="notice">{r.error}</p>;
  if (r.message) return <p className="notice notice-good">{r.message}</p>;
  return null;
}

/** One account's rep picker. */
function OwnerPicker({ account, sellers, canEdit }: { account: LinkedinAccountRow; sellers: { id: number; name: string }[]; canEdit: boolean }) {
  const [result, action, pending] = useActionState(setLinkedinOwner, {});
  const current = sellers.find((s) => s.id === account.ownerId);
  if (!canEdit) return <>{current?.name ?? <span className="muted">Not mapped</span>}</>;
  return (
    <form action={action} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <input type="hidden" name="accountId" value={account.accountId} />
      <select name="ownerId" className="input" defaultValue={account.ownerId ?? ""} aria-label={`Rep for ${account.name ?? account.accountId}`} style={{ width: "auto", minWidth: 180 }}>
        <option value="">Not mapped (nothing kept)</option>
        {sellers.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
        {account.ownerId !== null && !current && <option value={account.ownerId}>{`Owner ${account.ownerId} (no selling role)`}</option>}
      </select>
      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      <Result r={result} />
    </form>
  );
}

function ConnectLink({ sellers }: { sellers: { id: number; name: string }[] }) {
  const [result, action, pending] = useActionState(createLinkedinConnectLink, {});
  const [copied, setCopied] = useState(false);
  return (
    <form action={action} className="section" style={{ gap: 8 }}>
      <h3>Connect a rep&apos;s LinkedIn</h3>
      <p className="muted small">Makes a Unipile link the rep opens to sign in to LinkedIn. Their account is then linked to them here automatically. Nothing they type goes through the dashboard.</p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select name="ownerId" className="input" aria-label="Rep" required defaultValue="" style={{ width: "auto", minWidth: 200 }}>
          <option value="" disabled>
            Choose a rep…
          </option>
          {sellers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Making the link…" : "Create connect link"}
        </button>
      </div>
      {result.link && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input className="input" readOnly value={result.link} aria-label="Connect link" onFocus={(e) => e.target.select()} style={{ flex: "1 1 320px" }} />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(result.link!);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      <Result r={{ ...result, message: result.message }} />
    </form>
  );
}

export function LinkedinPanel({ data, canEdit }: { data: LinkedinPanelData; canEdit: boolean }) {
  const [pending, start] = useTransition();
  const [refreshed, setRefreshed] = useState<LinkedinResult>({});

  if (data.state !== "ready") {
    if (data.state === "not_set_up") {
      return <p className="notice">LinkedIn is configured, but its tables don&apos;t exist yet: run supabase/migrations/20261210000000_linkedin.sql in Supabase.</p>;
    }
    return (
      <div className="section" style={{ gap: 8 }}>
        <p className="notice">LinkedIn isn&apos;t connected yet.</p>
        <p className="muted small">
          Add UNIPILE_API_KEY and UNIPILE_WEBHOOK_SECRET (and UNIPILE_DSN if Unipile gives you one) in Vercel, then register the webhook <code>{data.webhookPath}</code> in Unipile. SETUP.md has the steps.
        </p>
      </div>
    );
  }

  return (
    <div className="section" style={{ gap: 16 }}>
      <div style={{ display: "grid", gap: 6 }}>
        <p className="muted small">
          Each connected LinkedIn account, and the rep it belongs to. Only a mapped account&apos;s messages and connections are kept, and only for people with a selling role who aren&apos;t excluded. Owner merges apply. Unipile sends new messages to <code>{data.webhookPath}</code>; a check every 15 minutes fills any gap.
        </p>
        {canEdit && (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setRefreshed(await refreshLinkedinAccounts()))}>
              {pending ? "Checking Unipile…" : "Refresh accounts"}
            </button>
            <Result r={refreshed} />
          </div>
        )}
      </div>
      <div className="table-scroll">
        <table className="wrap-first">
          <thead>
            <tr>
              <th>LinkedIn account</th>
              <th>Status</th>
              <th>Connected</th>
              <th>Rep</th>
              <th>Tracked</th>
            </tr>
          </thead>
          <tbody>
            {data.accounts.map((a) => (
              <tr key={a.accountId}>
                <td>{a.name ?? <span className="muted">{a.accountId}</span>}</td>
                <td className={a.status && !["running", "ok"].includes(a.status.toLowerCase()) ? "warn" : undefined}>{a.status ?? "–"}</td>
                <td>{a.connectedAt ? shortDate(a.connectedAt.slice(0, 10)) : "–"}</td>
                <td>
                  <OwnerPicker account={a} sellers={data.sellers} canEdit={canEdit} />
                </td>
                <td>{data.tracked[a.accountId] ? "Yes" : <span className="muted">No</span>}</td>
              </tr>
            ))}
            {data.accounts.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No LinkedIn accounts yet. Create a connect link below, or connect one in Unipile and press Refresh accounts.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {canEdit && <ConnectLink sellers={data.sellers} />}
    </div>
  );
}
