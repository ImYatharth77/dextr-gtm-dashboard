// One answer from the assistant: send the conversation, run whatever tools
// it asks for, send the results back, and repeat until it answers. Text is
// passed on as it streams. The Claude client is passed in, so tests can use
// a stand-in (engine.test.ts).

import type Anthropic from "@anthropic-ai/sdk";

export type ChatEvent = { type: "text"; delta: string } | { type: "status"; text: string };

/** The part of the Anthropic client this needs. */
export type ClaudeLike = {
  messages: {
    stream(
      params: Anthropic.MessageStreamParams,
      options?: { signal?: AbortSignal },
    ): { on(event: "text", cb: (delta: string) => void): unknown; finalMessage(): Promise<Anthropic.Message> };
  };
};

export type RunOptions = {
  client: ClaudeLike;
  model: string;
  system: Anthropic.TextBlockParam[];
  tools: Anthropic.Tool[];
  messages: Anthropic.MessageParam[];
  runTool: (name: string, input: Record<string, unknown>) => Promise<unknown>;
  toolStatus?: Record<string, string>;
  onEvent: (e: ChatEvent) => void;
  signal?: AbortSignal;
  /** Tool rounds allowed before it must answer, so an answer can't run past the server's time limit. */
  maxRounds?: number;
  maxTokens?: number;
};

export type RunResult = { text: string; rounds: number; toolCalls: string[]; usage: { input: number; output: number; cacheRead: number } };

/** Tool results are cut to this many characters, so one big result can't crowd out the rest. */
export const MAX_TOOL_RESULT = 30_000;

export async function runChat(o: RunOptions): Promise<RunResult> {
  const messages = [...o.messages];
  const maxRounds = o.maxRounds ?? 6;
  const toolCalls: string[] = [];
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let text = "";

  for (let round = 0; ; round++) {
    // On the last allowed round no tools are offered, so it has to answer with what it has.
    const lastRound = round >= maxRounds;
    const stream = o.client.messages.stream(
      { model: o.model, max_tokens: o.maxTokens ?? 1500, system: o.system, messages, ...(lastRound ? {} : { tools: o.tools }) },
      { signal: o.signal },
    );
    // Text from an earlier round (said before looking something up) is kept apart from the next.
    let roundText = "";
    stream.on("text", (delta) => {
      if (!roundText && text) {
        text += "\n\n";
        o.onEvent({ type: "text", delta: "\n\n" });
      }
      roundText += delta;
      text += delta;
      o.onEvent({ type: "text", delta });
    });
    const message = await stream.finalMessage();
    usage.input += message.usage.input_tokens;
    usage.output += message.usage.output_tokens;
    usage.cacheRead += message.usage.cache_read_input_tokens ?? 0;

    const uses = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (message.stop_reason !== "tool_use" || !uses.length || lastRound) {
      return { text: text.trim(), rounds: round + 1, toolCalls, usage };
    }

    messages.push({ role: "assistant", content: message.content });
    for (const u of uses) {
      toolCalls.push(u.name);
      o.onEvent({ type: "status", text: o.toolStatus?.[u.name] ?? "Looking that up" });
    }
    const results = await Promise.all(
      uses.map(async (u): Promise<Anthropic.ToolResultBlockParam> => {
        const out = await o.runTool(u.name, (u.input ?? {}) as Record<string, unknown>);
        let content = JSON.stringify(out);
        if (content.length > MAX_TOOL_RESULT) content = `${content.slice(0, MAX_TOOL_RESULT)}… [cut: ask for fewer results]`;
        const isError = typeof out === "object" && out !== null && "error" in out && !("deals" in out);
        return { type: "tool_result", tool_use_id: u.id, content, ...(isError ? { is_error: true } : {}) };
      }),
    );
    messages.push({ role: "user", content: results });
  }
}
