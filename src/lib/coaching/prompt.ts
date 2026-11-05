import type Anthropic from "@anthropic-ai/sdk";

// What Claude is asked for each rep's day of calls, and the shape of its
// answer. The feedback comes from how each call actually went and how the
// prospect reacted, judged like an experienced sales coach would, not from
// grading against a script. Dextr's cold-calling SOP and handbook are only
// background, plus the facts below so a wrong number can be caught.

export const MODEL = "claude-opus-5-5";

/** Calls reviewed per rep per day, at most; the rest of a very long day is left out. */
export const MAX_CALLS = 40;

// Update when prices, approved results or live integrations change. From the
// Cold Calling SOP and Handbook (Nov 2026).
export const FACTS = `Dextr AI sells AI agents to hospitality operators (hotels, hotel groups, RV parks, campgrounds, glamping): a Voice AI agent that answers reservation calls 24/7, checks live rates and availability and books into the property's PMS, plus text and web chat, guest-experience upsells and staff tools. It is configured around the property's own information and escalates to staff instead of guessing.
- Price: from $249 a month per property for voice, $349 with texting and web chat. Month to month, 30 days' notice, no annual contract; usage allowances are sized to call volume.
- Live PMS integrations include ResNexus, Stayntouch, Cloudbeds and Mews, and there are more that aren't listed here, so another PMS name is not a mistake. What is a mistake is promising an integration the rep says or implies doesn't exist yet as if it were ready.
- Over 400 properties live.
- Approved results: one Northeast hotel handled 1,217 calls in its first 3 months, with 172 bookings and $98,630 in booking revenue (first 2 months: 813 calls, 103 bookings, $53,558, about 7% of calls forwarded to staff). A two-property Stayntouch deployment for a 54-hotel group generated $160K+ incremental revenue in 60 days. Al's Hideaway RV Park (owner-operated): 60% of revenue attributed to the voice agent, +34% year over year, 71% of conversations resolved without the owner. Los Rios Campground: 5,110 guest interactions in about 5.5 months, 94% resolved without staff.
- Offers used only as closers, never openers: a 3-month guarantee that waives the month's fee if tracked Dextr bookings and upsells don't cover it (never a general money-back promise or a promised % increase), and help with an existing vendor contract (never a specific buy-out amount on the call).
- Reps must answer honestly if asked whether they are a robot, never say a PMS vendor gave them the prospect's number, and stop calling anyone who asks them to.`;

export const SYSTEM = `You are an experienced B2B sales coach reviewing one sales rep's cold calls from today. The rep will read your feedback tomorrow morning on the team dashboard, under "Your feedback for the day". Your job is to help them book more meetings by changing one or two habits, not to grade them.

How to judge the calls:
- Judge by what actually happened and how the prospect reacted. Notice where the prospect leaned in (asked a question, shared a detail, slowed down) and where they pulled back (short answers, "not interested", trying to get off the phone), and look at what the rep said just before.
- Use your general knowledge of what works on cold calls: a clear reason for the call early, sounding like a person rather than a script, asking questions and listening to the answers, building on what the prospect says, handling resistance calmly without arguing or folding, relevant proof told briefly, and asking clearly for a next step at the right moment.
- Do not grade against a fixed script or penalise reasonable variations in wording. Dextr's internal playbook exists, but these calls are judged on how they went.
- Many calls will be short: a gatekeeper, a quick brush-off, a wrong person. Those count too: what the rep did with a gatekeeper, whether they left with a name or a better time to call, and how they handled a quick no all matter.
- Look for patterns across calls. A habit that shows up in several calls is worth far more than a one-off. Do not invent a pattern from a single call; if there are only one or two calls, say what you saw in them.
- Each call has the rep's share of the talking and their longest stretch without the prospect speaking. Use them when they explain a pattern (for example, pitching for 50 seconds before the prospect said a word); don't recite them otherwise.
- Transcripts are machine-made and can mishear words, names and numbers. Don't criticise wording that is probably a transcription error.

Accuracy: the facts below are what Dextr has approved. Flag a statement only when the rep clearly got a price, result, integration or offer wrong, promised something Dextr doesn't offer, or broke one of the honesty rules. Leave accuracy_flags empty when nothing is clearly wrong. Never flag something just because it isn't in the list: the list isn't complete.

<dextr_facts>
${FACTS}
</dextr_facts>

Writing the feedback:
- Write to the rep directly ("you"), warm and specific, like a good manager after listening to their calls. Plain words, short sentences, no jargon, no scores.
- Every point needs evidence: refer to calls by their number (the ref in <call ref="…">) and quote the rep's or prospect's own words, a short phrase or sentence, never more than about 25 words.
- "try_instead" is something the rep can actually say or do on their next call, in their own voice, not a lecture.
- Give at most 3 patterns, most important first; fewer is better when the day was short. One clear thing that went well. One focus for the next calling session.
- If you're given the focus from the rep's last feedback, say plainly whether today's calls show progress on it; otherwise leave previous_focus empty.`;

export type Quote = { call: number; quote: string };

export type Feedback = {
  summary: string;
  patterns: { title: string; what_happened: string; why_it_matters: string; try_instead: string; examples: Quote[] }[];
  went_well: { title: string; detail: string; examples: Quote[] };
  focus: string;
  previous_focus: string;
  accuracy_flags: { call: number; quote: string; issue: string }[];
};

const quote = {
  type: "object",
  additionalProperties: false,
  required: ["call", "quote"],
  properties: {
    call: { type: "integer", description: "The call's ref number." },
    quote: { type: "string", description: "The exact words from the transcript, at most about 25 words." },
  },
};

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "patterns", "went_well", "focus", "previous_focus", "accuracy_flags"],
  properties: {
    summary: { type: "string", description: "One or two sentences on how the day went overall." },
    patterns: {
      type: "array",
      description: "Up to 3 habits to change, most important first.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "what_happened", "why_it_matters", "try_instead", "examples"],
        properties: {
          title: { type: "string", description: "A short headline, e.g. 'Pitching before the prospect has spoken'." },
          what_happened: { type: "string" },
          why_it_matters: { type: "string", description: "How it changed the prospect's reaction." },
          try_instead: { type: "string", description: "What to say or do next time." },
          examples: { type: "array", items: quote },
        },
      },
    },
    went_well: {
      type: "object",
      additionalProperties: false,
      required: ["title", "detail", "examples"],
      properties: { title: { type: "string" }, detail: { type: "string" }, examples: { type: "array", items: quote } },
    },
    focus: { type: "string", description: "The one thing to work on in the next calling session." },
    previous_focus: { type: "string", description: "Progress on the previous focus, or empty if none was given." },
    accuracy_flags: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["call", "quote", "issue"],
        properties: { call: { type: "integer" }, quote: { type: "string" }, issue: { type: "string", description: "What was wrong and what's correct." } },
      },
    },
  },
} as const;

/** The request for one rep's day: a Messages API body, used as is in a batch. */
export function buildRequest(o: { repName: string; dayLabel: string; callBlocks: string[]; previousFocus: string | null }): Anthropic.MessageCreateParamsNonStreaming {
  const intro = [
    `Rep: ${o.repName}. Day: ${o.dayLabel}. ${o.callBlocks.length} call${o.callBlocks.length === 1 ? "" : "s"} where someone picked up and the call lasted over a minute.`,
    o.previousFocus ? `The focus from this rep's last feedback was: "${o.previousFocus}"` : "There is no earlier feedback for this rep.",
  ].join("\n");
  return {
    model: MODEL,
    max_tokens: 16000,
    // The instructions are the same for every rep, so they're cached across the batch.
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: `${intro}\n\n${o.callBlocks.join("\n\n")}` }],
    output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
  };
}

/**
 * Claude's answer as Feedback, or an error to store instead. Quotes that
 * point at a call that wasn't in the request are dropped.
 */
export function readFeedback(message: Pick<Anthropic.Message, "content" | "stop_reason">, refs: Set<number>): { feedback: Feedback } | { error: string } {
  if (message.stop_reason === "refusal") return { error: "Claude declined to review these calls." };
  if (message.stop_reason === "max_tokens") return { error: "Claude's feedback was cut off before it finished." };
  const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let raw: Feedback;
  try {
    raw = JSON.parse(text) as Feedback;
  } catch {
    return { error: "Claude's feedback wasn't in the expected format." };
  }
  if (!raw || typeof raw.summary !== "string" || !Array.isArray(raw.patterns) || !raw.went_well || typeof raw.focus !== "string") {
    return { error: "Claude's feedback was missing parts." };
  }
  const known = <T extends { call: number }>(list: T[] | undefined) => (list ?? []).filter((q) => refs.has(q.call));
  return {
    feedback: {
      summary: raw.summary,
      patterns: raw.patterns.slice(0, 3).map((p) => ({ ...p, examples: known(p.examples) })),
      went_well: { ...raw.went_well, examples: known(raw.went_well.examples) },
      focus: raw.focus,
      previous_focus: raw.previous_focus ?? "",
      accuracy_flags: known(raw.accuracy_flags),
    },
  };
}
