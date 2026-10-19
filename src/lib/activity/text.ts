// One-line descriptions of a call, email or meeting for deal lists.

import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";

export const TYPE_LABEL: Record<string, string> = { call: "Call", email: "Email", meeting: "Meeting", note: "Note", task: "Task" };

/**
 * An email subject or meeting title made fit for one line: repeated "Re:" and
 * "Fwd:" prefixes and email addresses removed, whitespace collapsed.
 */
export function tidyTitle(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/<?[\w.+-]+@[\w-]+(\.[\w-]+)+>?/g, "") // addresses, with or without <>
    .replace(/^(\s*((re|fwd?|aw|wg)\s*(\[\d+\])?\s*:|>+)\s*)+/i, "") // Re: Re: Fwd: >> …
    .replace(/\(\s*\)|\[\s*\]/g, "") // brackets left empty by removed addresses
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, "")
    .trim();
}

export type ActivityLike = { type: string; title?: string | null; direction?: string | null; durationMs?: number | null; disposition?: string | null };

/** "Call, outbound, connected, 6:12" or "Email: Pricing follow-up". */
export function activityLine(a: ActivityLike): string {
  const label = TYPE_LABEL[a.type] ?? a.type;
  if (a.type === "call") {
    const parts = [label];
    if (a.direction) parts.push(a.direction.toLowerCase());
    const outcome = a.disposition ? CALL_OUTCOMES[a.disposition] : undefined;
    if (outcome) parts.push(outcome.toLowerCase());
    const len = callLength(a.durationMs);
    if (len) parts.push(len);
    return parts.join(", ");
  }
  const title = tidyTitle(a.title);
  return title ? `${label}: ${title}` : label;
}
