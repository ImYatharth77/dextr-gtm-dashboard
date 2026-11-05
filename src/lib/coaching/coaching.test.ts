import { describe, expect, it } from "vitest";
import { buildRequest, readFeedback, type Feedback } from "./prompt";
import { dueDay } from "./run";
import { callStats, transcriptText, type Utterance } from "./transcript";

const u = (who: "internal" | "external", start: number, end: number, text: string): Utterance => ({ participant_type: who, start_time: start, end_time: end, text });

describe("callStats", () => {
  it("measures the rep's share and longest run before the prospect speaks", () => {
    const stats = callStats([u("external", 0, 4, "Front desk."), u("internal", 5, 20, "Hi"), u("internal", 21, 40, "and"), u("external", 41, 45, "Ok"), u("internal", 46, 50, "Great")]);
    expect(stats.repShare).toBeCloseTo((15 + 19 + 4) / (15 + 19 + 4 + 8));
    expect(stats.longestMonologueS).toBe(35); // 5s to 40s
  });

  it("has no share when nobody spoke", () => {
    expect(callStats([])).toEqual({ repShare: null, longestMonologueS: 0 });
  });
});

describe("transcriptText", () => {
  it("labels speakers, joins a speaker's consecutive lines and leaves out phone numbers", () => {
    const text = transcriptText([
      { ...u("external", 9.2, 10, "Front desk,"), phone_number: "+15550001111" } as Utterance,
      u("external", 10, 11, "how can I help?"),
      u("internal", 72.5, 75, "Hi, this is Divya."),
    ]);
    expect(text).toBe("[0:09] Prospect: Front desk, how can I help?\n[1:12] Rep: Hi, this is Divya.");
    expect(text).not.toContain("555");
  });
});

describe("dueDay", () => {
  it("is today's Pacific date on weekdays from 6 PM Pacific", () => {
    expect(dueDay(new Date("2026-11-05T02:30:00Z"))).toBe("2026-11-04"); // Wed 6:30 PM PST
    expect(dueDay(new Date("2026-11-05T01:30:00Z"))).toBeNull(); // Wed 5:30 PM PST
  });

  it("skips weekends", () => {
    expect(dueDay(new Date("2026-11-08T03:00:00Z"))).toBeNull(); // Sat 7 PM PST
  });
});

describe("buildRequest", () => {
  it("caches the shared instructions and asks for the feedback schema", () => {
    const req = buildRequest({ repName: "Divya", dayLabel: "Wednesday, November 4", callBlocks: ["<call ref=\"1\">…</call>"], previousFocus: "Ask for the demo" });
    expect(req.system).toEqual([expect.objectContaining({ cache_control: { type: "ephemeral" } })]);
    expect(req.output_config?.format?.type).toBe("json_schema");
    expect(JSON.stringify(req.messages)).toContain("Ask for the demo");
  });
});

describe("readFeedback", () => {
  const good: Feedback = {
    summary: "Solid day.",
    patterns: [{ title: "T", what_happened: "W", why_it_matters: "Y", try_instead: "I", examples: [{ call: 1, quote: "a" }, { call: 9, quote: "b" }] }],
    went_well: { title: "G", detail: "D", examples: [{ call: 2, quote: "c" }] },
    focus: "F",
    previous_focus: "",
    accuracy_flags: [{ call: 7, quote: "x", issue: "y" }],
  };
  const message = (text: string, stop: "end_turn" | "refusal" | "max_tokens" = "end_turn") => ({ stop_reason: stop, content: [{ type: "text" as const, text, citations: null }] });

  it("drops quotes from calls that weren't reviewed", () => {
    const read = readFeedback(message(JSON.stringify(good)), new Set([1, 2]));
    expect("feedback" in read && read.feedback.patterns[0].examples).toEqual([{ call: 1, quote: "a" }]);
    expect("feedback" in read && read.feedback.accuracy_flags).toEqual([]);
  });

  it("turns refusals, cut-offs and bad JSON into an error", () => {
    expect(readFeedback(message("", "refusal"), new Set())).toHaveProperty("error");
    expect(readFeedback(message("{", "max_tokens"), new Set())).toHaveProperty("error");
    expect(readFeedback(message("not json"), new Set())).toHaveProperty("error");
    expect(readFeedback(message("{}"), new Set())).toHaveProperty("error");
  });
});
