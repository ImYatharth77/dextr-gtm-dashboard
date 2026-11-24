import type { TimelineItem } from "./account";

// Emails on a timeline, grouped into conversations. HubSpot logs each email
// on its own and we don't sync its thread id, so a thread is the emails that
// share a subject once "Re:" and "Fwd:" are taken off. Each email keeps only
// what it adds: the earlier messages it quotes are cut. Newsletters,
// automated mail (DocuSign notices, Substack posts) and calendar notices
// ("Accepted: …", "Invitation: …") go in a list of their own, so the real
// conversations come first.

export type EmailMessage = {
  key: string;
  /** The HubSpot email's id, for summarizing. */
  id: number;
  at: string;
  /** Sent by someone at Dextr. HubSpot's direction can't tell: a teammate's email logged from Sajid's inbox shows as incoming. */
  fromUs: boolean;
  from: string | null;
  to: string | null;
  /** The text this email adds, without the messages it quotes. */
  text: string;
  /** The whole email, quotes and all. */
  full: string;
};

export type EmailThread = {
  key: string;
  subject: string;
  /** Oldest first. */
  messages: EmailMessage[];
  firstAt: string;
  lastAt: string;
  /** Everyone who wrote in the thread, in the order they first wrote. */
  senders: string[];
  /** A newsletter, automated email or calendar notice: not a conversation. */
  other: boolean;
};

const US = /@dextr\.ai$/i;
const PREFIX = /^\s*((re|fw|fwd|aw|sv|antw)\s*(\[\d+\])?\s*:\s*)+/i;
// A gap this long starts a new thread, so two "Payment" conversations months apart stay apart.
const THREAD_GAP_MS = 60 * 86_400_000;

/** "Re: Fwd: The Henderson: payment update" → "the henderson: payment update". */
export function threadSubject(subject: string | null): string {
  return (subject ?? "").replace(PREFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
}

const isReply = (subject: string | null) => PREFIX.test(subject ?? "");

/** The first line where an email starts quoting earlier ones, or -1. */
function quoteStart(lines: string[]): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    // Gmail: "On Tue, Oct 27, 2026 at 10:23 AM Sydnie <sydnie@dextr.ai> wrote:", sometimes over two lines.
    if (/^On\b/.test(line) && [line, lines[i + 1] ?? ""].some((l) => /wrote:\s*$/.test(l.trim()))) return i;
    if (/^-{2,}\s*(Original|Forwarded) Message\s*-{2,}/i.test(line)) return i;
    if (/^_{10,}$/.test(line)) return i;
    // Outlook: "From: …" followed by "Sent:" or "Date:".
    if (/^From:\s/.test(line) && lines.slice(i + 1, i + 5).some((l) => /^(Sent|Date):\s/.test(l.trim()))) return i;
    if (line.startsWith(">")) return i;
  }
  return -1;
}

/** An email's own text: the quoted history and the blank lines around it cut. */
export function ownText(body: string | null): string {
  const full = (body ?? "").trim();
  const lines = full.split("\n");
  const cut = quoteStart(lines);
  const own = (cut < 0 ? full : lines.slice(0, cut).join("\n")).replace(/\n{3,}/g, "\n\n").trim();
  // An email that is all quote (or that we cut wrongly) shows in full.
  return own || full;
}

const AUTOMATED_SENDER = /^(no-?reply|do-?not-?reply|notifications?|newsletters?|news|marketing|mailer|updates|dse_[a-z0-9]+)@|@([a-z0-9-]+\.)*(docusign\.net|substack\.com|mailchimp\.com|constantcontact\.com|hubspotemail\.net|linkedin\.com)$/i;
const BULK_BODY = /view (this|the|it|this post|this email) (on the web|in (your|a) browser)|view in browser|unsubscribe\s*\|\s*update profile|constant contact data notice|mailchimp|list-manage\.com/i;

// What Google Calendar and Outlook put before an event's name. "Cancellation:"
// is left out: a hotel may use it for a real booking problem.
const CALENDAR = /^\s*(accepted|declined|tentative|tentatively accepted|invitation|updated invitation|canceled|cancelled|canceled event|cancelled event)( with note)?\s*:/i;

/** A calendar notice (an invitation, or someone accepting, declining or cancelling), from anyone. */
export function isCalendarNotice(subject: string | null): boolean {
  return CALENDAR.test(subject ?? "");
}

/** A newsletter or automated email: never a reply, never from Dextr, and sent by a mailer or carrying a mailer's footer. */
export function isBulk(m: { fromUs: boolean; from: string | null; subject: string | null; body: string | null }): boolean {
  if (m.fromUs || isReply(m.subject)) return false;
  const body = m.body ?? "";
  // Mailers send HTML that arrives as one long line ending in an unsubscribe link.
  const flattened = !body.includes("\n") && body.length > 400 && /unsubscribe/i.test(body);
  return AUTOMATED_SENDER.test(m.from ?? "") || BULK_BODY.test(body) || flattened;
}

/** The timeline's emails as threads, newest conversation first. */
export function emailThreads(items: TimelineItem[]): EmailThread[] {
  const emails = items.filter((i) => i.kind === "email").sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const open = new Map<string, EmailThread>();
  const threads: EmailThread[] = [];

  for (const e of emails) {
    const from = e.details.from ?? null;
    const fromUs = from ? US.test(from) : e.direction !== "INCOMING_EMAIL";
    const subjectKey = threadSubject(e.title);
    const message: EmailMessage = { key: e.key, id: Number(e.key.split(":")[1]), at: e.at, fromUs, from, to: e.details.to ?? null, text: ownText(e.body), full: (e.body ?? "").trim() };
    const bulk = isCalendarNotice(e.title) || isBulk({ fromUs, from, subject: e.title, body: e.body });

    // Newsletters and calendar notices never thread: each is its own.
    const current = bulk ? undefined : open.get(subjectKey);
    if (current && !current.other && Date.parse(e.at) - Date.parse(current.lastAt) <= THREAD_GAP_MS) {
      current.messages.push(message);
      current.lastAt = e.at;
      const sender = from ?? (fromUs ? "Dextr" : "Unknown sender");
      if (!current.senders.includes(sender)) current.senders.push(sender);
      continue;
    }
    const thread: EmailThread = {
      key: `thread:${e.key}`,
      subject: (e.title ?? "").replace(PREFIX, "").trim() || "(no subject)",
      messages: [message],
      firstAt: e.at,
      lastAt: e.at,
      senders: [from ?? (fromUs ? "Dextr" : "Unknown sender")],
      other: bulk,
    };
    threads.push(thread);
    if (!bulk) open.set(subjectKey, thread);
  }
  return threads.sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}

/** The email a ticket should come from: the customer's latest in the thread, or the latest if Dextr wrote them all. */
export function latestFromCustomer(t: EmailThread): EmailMessage {
  return t.messages.findLast((m) => !m.fromUs) ?? t.messages.at(-1)!;
}
