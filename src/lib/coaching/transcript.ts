import { AircallError, type AircallClient } from "@/lib/aircall/client";
import { formatPacificDateTime } from "@/lib/time/pacific";

// Aircall's transcript of a call (it transcribes calls over a minute), turned
// into plain text for Claude, plus the numbers worth computing exactly rather
// than asking Claude to judge: how much of the talking the rep did and their
// longest stretch without letting the prospect speak.

export type Utterance = {
  start_time: number; // seconds from the start of the call
  end_time: number;
  participant_type: "internal" | "external" | string; // internal is the rep
  text: string;
};

type TranscriptResponse = { transcription?: { content?: { language?: string; utterances?: Utterance[] } } };

/** The call's utterances, or null when Aircall has no transcript for it. */
export async function fetchUtterances(client: AircallClient, callId: number): Promise<Utterance[] | null> {
  try {
    const res = await client.get<TranscriptResponse>(`/v1/calls/${callId}/transcription`);
    const list = res.transcription?.content?.utterances ?? [];
    return list.filter((u) => typeof u.text === "string" && u.text.trim() !== "");
  } catch (err) {
    if (err instanceof AircallError && err.status === 404) return null;
    throw err;
  }
}

export type CallStats = {
  /** Share of the talking done by the rep, 0 to 1; null when nobody spoke. */
  repShare: number | null;
  /** The rep's longest run of speech before the prospect said anything, in seconds. */
  longestMonologueS: number;
};

export function callStats(utterances: Utterance[]): CallStats {
  let rep = 0;
  let prospect = 0;
  let longest = 0;
  let runStart: number | null = null;
  for (const u of utterances) {
    const length = Math.max(0, u.end_time - u.start_time);
    if (u.participant_type === "internal") {
      rep += length;
      if (runStart === null) runStart = u.start_time;
      longest = Math.max(longest, u.end_time - runStart);
    } else {
      prospect += length;
      runStart = null;
    }
  }
  const total = rep + prospect;
  return { repShare: total > 0 ? rep / total : null, longestMonologueS: Math.round(longest) };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * One call as text, with consecutive lines from the same speaker joined:
 *   [0:09] Prospect: Front desk, how can I help?
 *   [0:12] Rep: Hi, this is …
 * Phone numbers stay out; Claude doesn't need them.
 */
export function transcriptText(utterances: Utterance[]): string {
  const lines: { at: number; who: string; text: string }[] = [];
  for (const u of utterances) {
    const who = u.participant_type === "internal" ? "Rep" : "Prospect";
    const last = lines.at(-1);
    if (last && last.who === who) last.text += ` ${u.text.trim()}`;
    else lines.push({ at: u.start_time, who, text: u.text.trim() });
  }
  return lines.map((l) => `[${clock(l.at)}] ${l.who}: ${l.text}`).join("\n");
}

export type ReviewedCall = {
  /** "Call 3" in the feedback: the order the rep made them in. */
  ref: number;
  id: number;
  startedAt: string;
  talkS: number;
  dealId: number | null;
  repShare: number | null;
  longestMonologueS: number;
};

/** The block for one call in the request to Claude. */
export function callBlock(call: ReviewedCall, utterances: Utterance[]): string {
  const share = call.repShare === null ? "unknown" : `${Math.round(call.repShare * 100)}%`;
  return [
    `<call ref="${call.ref}">`,
    `Call ${call.ref}, ${formatPacificDateTime(call.startedAt)} Pacific, ${clock(call.talkS)} long. Rep did ${share} of the talking; longest stretch without the prospect speaking ${call.longestMonologueS}s.`,
    transcriptText(utterances),
    "</call>",
  ].join("\n");
}
