import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { MAX_TOOL_RESULT, runChat, type ChatEvent, type ClaudeLike } from "./engine";
import { chatTitle, contextBlock, OFF_TOPIC_REPLY, RULES } from "./prompt";

type Turn = { text?: string; tools?: { name: string; input: Record<string, unknown> }[] };

/** A stand-in for Claude that plays back scripted turns and records what it was sent. */
function fakeClaude(turns: Turn[]) {
  const sent: Anthropic.MessageStreamParams[] = [];
  let i = 0;
  const client: ClaudeLike = {
    messages: {
      stream(params) {
        sent.push(structuredClone(params));
        const turn = turns[Math.min(i++, turns.length - 1)];
        const listeners: ((d: string) => void)[] = [];
        return {
          on(_e: "text", cb: (d: string) => void) {
            listeners.push(cb);
            return this;
          },
          async finalMessage() {
            for (const word of (turn.text ?? "").split(/(?<= )/)) listeners.forEach((l) => l(word));
            const content: Anthropic.ContentBlock[] = [
              ...(turn.text ? [{ type: "text", text: turn.text, citations: null } as Anthropic.TextBlock] : []),
              ...(turn.tools ?? []).map((t, n) => ({ type: "tool_use", id: `tu_${i}_${n}`, name: t.name, input: t.input }) as Anthropic.ToolUseBlock),
            ];
            return {
              id: "m",
              type: "message",
              role: "assistant",
              model: "x",
              content,
              stop_reason: turn.tools?.length ? "tool_use" : "end_turn",
              stop_sequence: null,
              usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 80 },
            } as unknown as Anthropic.Message;
          },
        };
      },
    },
  };
  return { client, sent };
}

const base = { model: "m", system: [{ type: "text" as const, text: "rules" }], tools: [{ name: "find_deals", input_schema: { type: "object" as const } }] };

describe("runChat", () => {
  it("runs the tools it asks for, sends the results back, and streams the answer", async () => {
    const { client, sent } = fakeClaude([{ text: "Let me check.", tools: [{ name: "find_deals", input: { query: "harbor" } }] }, { text: "Harbor Inn is in Demo Held." }]);
    const runTool = vi.fn(async () => ({ matching: 1, deals: [{ id: 1 }] }));
    const events: ChatEvent[] = [];
    const r = await runChat({ ...base, client, messages: [{ role: "user", content: "What about Harbor Inn?" }], runTool, toolStatus: { find_deals: "Searching deals" }, onEvent: (e) => events.push(e) });

    expect(runTool).toHaveBeenCalledWith("find_deals", { query: "harbor" });
    expect(r).toMatchObject({ text: "Let me check.\n\nHarbor Inn is in Demo Held.", rounds: 2, toolCalls: ["find_deals"], usage: { input: 200, output: 40, cacheRead: 160 } });
    expect(events).toContainEqual({ type: "status", text: "Searching deals" });
    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toBe(r.text);
    const second = sent[1].messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(second[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_1_0", content: JSON.stringify({ matching: 1, deals: [{ id: 1 }] }) });
    expect(second[0].is_error).toBeUndefined();
  });

  it("marks tool errors so the assistant explains them", async () => {
    const { client, sent } = fakeClaude([{ tools: [{ name: "find_deals", input: {} }] }, { text: "No owner by that name." }]);
    await runChat({ ...base, client, messages: [{ role: "user", content: "q" }], runTool: async () => ({ error: "No deal owner matches \"Zed\"." }), onEvent: () => {} });
    expect((sent[1].messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0].is_error).toBe(true);
  });

  it("stops offering tools after the round limit, so it must answer", async () => {
    const { client, sent } = fakeClaude([{ tools: [{ name: "find_deals", input: {} }] }]);
    const r = await runChat({ ...base, client, messages: [{ role: "user", content: "q" }], runTool: async () => ({}), onEvent: () => {}, maxRounds: 2 });
    expect(sent).toHaveLength(3);
    expect(sent[2].tools).toBeUndefined();
    expect(r.rounds).toBe(3);
  });

  it("cuts a huge tool result", async () => {
    const { client, sent } = fakeClaude([{ tools: [{ name: "find_deals", input: {} }] }, { text: "ok" }]);
    await runChat({ ...base, client, messages: [{ role: "user", content: "q" }], runTool: async () => ({ blob: "x".repeat(100_000) }), onEvent: () => {} });
    const content = (sent[1].messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0].content as string;
    expect(content.length).toBeLessThan(MAX_TOOL_RESULT + 60);
    expect(content).toMatch(/\[cut: ask for fewer results\]$/);
  });

  it("answers without tools when none are needed", async () => {
    const { client } = fakeClaude([{ text: OFF_TOPIC_REPLY }]);
    const runTool = vi.fn();
    const r = await runChat({ ...base, client, messages: [{ role: "user", content: "Write me a poem" }], runTool, onEvent: () => {} });
    expect(runTool).not.toHaveBeenCalled();
    expect(r.text).toBe(OFF_TOPIC_REPLY);
  });
});

describe("prompt", () => {
  it("the rules quote the off-topic reply word for word", () => {
    expect(RULES).toContain(OFF_TOPIC_REPLY);
  });
  it("context names the page and the deal on screen", () => {
    const c = contextBlock({ userName: "Divya", sections: "Sales and Delivery", now: "Oct 19, 9:00 AM", lastSync: "Oct 19, 8:45 AM PT", page: { path: "/deals?deal=12", dealId: 12, dealName: "Harbor Inn" } });
    expect(c).toContain("Deals (the Needs attention, All deals and Reconnect views");
    expect(c).toContain("Harbor Inn (deal_id 12)");
    expect(c).toContain("Sections they can see: Sales and Delivery.");
    expect(contextBlock({ userName: "D", sections: "Delivery", now: "n", lastSync: null, page: { path: "/somewhere" } })).toContain("They are on: /somewhere.");
  });
  it("chat titles are the first question on one line, at most 60 characters", () => {
    expect(chatTitle("  What's going on\nwith Harbor Inn? ")).toBe("What's going on with Harbor Inn?");
    expect(chatTitle("x".repeat(100))).toHaveLength(60);
    expect(chatTitle("   ")).toBe("New chat");
  });
});
