import { apiConfiguration } from "@ringee/configuration";
import { describe, expect, it, vi } from "vitest";
import type { AiStreamEvent, AiStreamRequest } from "../types";
import { AnthropicProvider } from "./anthropic.provider";

/**
 * `@ringee/configuration` validates the whole app environment on import and
 * exits when anything is missing; the adapter reads only these values.
 */
vi.mock("@ringee/configuration", () => ({
  apiConfiguration: {
    ANTHROPIC_API_KEY: "test-only-key",
    ANTHROPIC_DEFAULT_MODEL: "claude-opus-5-5",
    AI_PROMPT_CACHE_ENABLED: false,
  },
}));

type ReplyBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };

interface SentRequest {
  model: string;
  max_tokens: number;
  system: Array<{ type: "text"; text: string }>;
  messages: Array<{ role: string; content: unknown[] }>;
  tool_choice?: unknown;
  output_config?: unknown;
}

/** A Claude client that answers `content`, recording every request it gets. */
function build(content: ReplyBlock[], stopReason: string) {
  const sent: SentRequest[] = [];
  const client = {
    messages: {
      stream: (params: SentRequest) => {
        sent.push(params);
        return {
          // The events the SDK streams for those blocks, then the message.
          async *[Symbol.asyncIterator]() {
            for (const block of content) {
              yield block.type === "text"
                ? {
                    type: "content_block_delta",
                    delta: { type: "text_delta", text: block.text },
                  }
                : { type: "content_block_start", content_block: block };
            }
          },
          finalMessage: async () => ({
            content,
            stop_reason: stopReason,
            usage: { input_tokens: 900, output_tokens: 400 },
          }),
        };
      },
    },
  };
  const provider = new AnthropicProvider();
  Object.assign(provider, { clientInstance: client });
  return { provider, sent };
}

async function collect(
  provider: AnthropicProvider,
  request: AiStreamRequest,
): Promise<AiStreamEvent[]> {
  const events: AiStreamEvent[] = [];
  for await (const event of provider.stream(request)) events.push(event);
  return events;
}

const VERDICT: ReplyBlock = {
  type: "tool_use",
  id: "toolu_1",
  name: "submit_demo_request_review",
  input: { decision: "approve", summary: "Real business.", issues: [] },
};

const REQUIRED: AiStreamRequest = {
  system: "You review demo requests for Ringee.",
  messages: [{ role: "user", content: "The request." }],
  tools: [
    {
      name: "submit_demo_request_review",
      description: "Record the verdict on this demo request.",
      parameters: {
        type: "object",
        properties: { decision: { type: "string" } },
        required: ["decision"],
      },
    },
  ],
  toolChoice: "required",
  maxOutputTokens: 1500,
};

describe("AnthropicProvider.stream with a required tool call", () => {
  it("asks for the call in the prompt instead of forcing a tool_choice", async () => {
    const { provider, sent } = build([VERDICT], "tool_use");

    await collect(provider, REQUIRED);

    // `any` / `tool` are a 400 on Opus 5.5, Sonnet 5.5 and Fable 5.1+.
    expect(sent[0].tool_choice).toEqual({ type: "auto" });
    expect(sent[0].system[0].text).toBe(
      "You review demo requests for Ringee.\n\n" +
        "Reply only with a call to the submit_demo_request_review tool, and nothing else.",
    );
  });

  it("gives the thinking room on top of the answer's own budget", async () => {
    const { provider, sent } = build([VERDICT], "tool_use");

    await collect(provider, REQUIRED);

    expect(sent[0].max_tokens).toBe(1500 + 16_000);
  });

  it("never lifts a budget past what every model accepts", async () => {
    const { provider, sent } = build([VERDICT], "tool_use");

    await collect(provider, { ...REQUIRED, maxOutputTokens: 60_000 });
    await collect(provider, { ...REQUIRED, maxOutputTokens: 120_000 });

    // Haiku 4.5 stops at 64K; a budget asked above that is left as asked.
    expect(sent.map((request) => request.max_tokens)).toEqual([
      64_000, 120_000,
    ]);
  });

  it("passes the call on with its arguments", async () => {
    const { provider } = build([VERDICT], "tool_use");

    const events = await collect(provider, REQUIRED);

    expect(events).toContainEqual({
      type: "tool_call_completed",
      id: "toolu_1",
      name: "submit_demo_request_review",
      arguments: { decision: "approve", summary: "Real business.", issues: [] },
    });
    expect(events.some((event) => event.type === "error")).toBe(false);
  });

  it("reports a plain-text answer as an error, never as an empty call", async () => {
    const { provider } = build(
      [{ type: "text", text: "This looks like a real business." }],
      "end_turn",
    );

    const events = await collect(provider, REQUIRED);

    expect(events).toContainEqual({
      type: "error",
      error:
        "claude-opus-5-5 answered without calling the required tool (stop reason: end_turn)",
    });
    expect(events.some((event) => event.type === "tool_call_completed")).toBe(
      false,
    );
  });

  it("reports a reply that ran out before the call, with why", async () => {
    const { provider } = build([], "max_tokens");

    const events = await collect(provider, REQUIRED);

    expect(events[0]).toEqual({
      type: "error",
      error:
        "claude-opus-5-5 answered without calling the required tool (stop reason: max_tokens)",
    });
  });
});

describe("AnthropicProvider.stream with tool_choice auto", () => {
  it("is left as it was: no instruction, no extra room, text is an answer", async () => {
    const { provider, sent } = build(
      [{ type: "text", text: "Hello." }],
      "end_turn",
    );

    const events = await collect(provider, { ...REQUIRED, toolChoice: "auto" });

    expect(sent[0].tool_choice).toEqual({ type: "auto" });
    expect(sent[0].system[0].text).toBe("You review demo requests for Ringee.");
    expect(sent[0].max_tokens).toBe(1500);
    expect(events).toContainEqual({ type: "text_delta", delta: "Hello." });
    expect(events.some((event) => event.type === "error")).toBe(false);
  });
});

/** A client that plays `events`, then ends with `final` or fails. */
function play(events: unknown[], end: { final: unknown } | { error: Error }) {
  const sent: SentRequest[] = [];
  const client = {
    messages: {
      stream: (params: SentRequest) => {
        sent.push(structuredClone(params));
        return {
          async *[Symbol.asyncIterator]() {
            yield* events;
            if ("error" in end) throw end.error;
          },
          finalMessage: async () => ("final" in end ? end.final : null),
        };
      },
    },
  };
  const provider = new AnthropicProvider();
  Object.assign(provider, { clientInstance: client });
  return { provider, sent };
}

const QUESTION: AiStreamRequest = {
  system: "You are Ringee.",
  messages: [{ role: "user", content: "How am I doing today?" }],
};

describe("AnthropicProvider.stream with its own model and effort", () => {
  it("sends the request's model and effort, and bills that model", async () => {
    const { provider, sent } = build(
      [{ type: "text", text: "Hi." }],
      "end_turn",
    );

    const events = await collect(provider, {
      ...QUESTION,
      model: "claude-haiku-5-5",
      effort: "medium",
      maxOutputTokens: 16_000,
    });

    expect(sent[0].model).toBe("claude-haiku-5-5");
    expect(sent[0].output_config).toEqual({ effort: "medium" });
    expect(sent[0].max_tokens).toBe(16_000);
    // All four are a 400 on Haiku 5.5.
    for (const field of ["temperature", "top_p", "top_k", "thinking"]) {
      expect(sent[0]).not.toHaveProperty(field);
    }
    expect(events.at(-1)).toMatchObject({
      type: "completed",
      usage: { model: "claude-haiku-5-5" },
    });
  });

  it("without them sends exactly what it sent before", async () => {
    const { provider, sent } = build(
      [{ type: "text", text: "Hi." }],
      "end_turn",
    );

    await collect(provider, QUESTION);

    expect(sent[0]).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 8192,
      system: [{ type: "text", text: "You are Ringee." }],
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "How am I doing today?" }],
        },
      ],
    });
  });

  it("keeps a prompt out of the cache only when it is told to", async () => {
    const config = apiConfiguration as { AI_PROMPT_CACHE_ENABLED: boolean };
    config.AI_PROMPT_CACHE_ENABLED = true;
    try {
      const { provider, sent } = build(
        [{ type: "text", text: "Hi." }],
        "end_turn",
      );
      await collect(provider, QUESTION);
      await collect(provider, { ...QUESTION, cache: false });
      expect(
        sent.map((one) => /cache_control/.test(JSON.stringify(one))),
      ).toEqual([true, false]);
    } finally {
      config.AI_PROMPT_CACHE_ENABLED = false;
    }
  });
});

describe("AnthropicProvider.stream in a tool loop", () => {
  const reply = [
    { type: "thinking", thinking: "", signature: "sig-1" },
    { type: "text", text: "Checking." },
    { type: "tool_use", id: "toolu_1", name: "list_calls", input: {} },
    { type: "tool_use", id: "toolu_2", name: "list_callbacks", input: {} },
  ];

  it("hands the reply over whole, and sends it back untouched", async () => {
    const first = play([], {
      final: {
        content: reply,
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      },
    });
    const events = await collect(first.provider, QUESTION);
    const completed = events.at(-1);
    if (completed?.type !== "completed" || !completed.replay)
      throw new Error("no replay");
    expect(
      events.filter((event) => event.type === "tool_call_completed"),
    ).toHaveLength(2);

    const second = build([{ type: "text", text: "Done." }], "end_turn");
    await collect(second.provider, {
      ...QUESTION,
      messages: [
        ...QUESTION.messages,
        { role: "assistant", replay: completed.replay },
        {
          role: "tool",
          toolCallId: "toolu_1",
          toolName: "list_calls",
          content: { total: 18 },
        },
        {
          role: "tool",
          toolCallId: "toolu_2",
          toolName: "list_callbacks",
          content: { error: "unavailable" },
          isError: true,
        },
      ],
    });

    const [, assistant, results, ...rest] = second.sent[0].messages;
    expect(assistant).toEqual({ role: "assistant", content: reply });
    // Every result in one message: split, the model stops calling in parallel.
    expect(results).toEqual({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_1",
          content: '{"total":18}',
        },
        {
          type: "tool_result",
          tool_use_id: "toolu_2",
          content: '{"error":"unavailable"}',
          is_error: true,
        },
      ],
    });
    expect(rest).toEqual([]);
  });
});

describe("AnthropicProvider.stream when the reply is cut short", () => {
  const started = {
    type: "message_start",
    message: {
      usage: {
        input_tokens: 40,
        output_tokens: 3,
        cache_read_input_tokens: 21_000,
        cache_creation_input_tokens: 500,
      },
    },
  };

  it("reports what Claude had counted, apart from the billed usage", async () => {
    const { provider } = play(
      [
        started,
        {
          type: "content_block_delta",
          delta: { type: "text_delta", text: "You have" },
        },
      ],
      { error: new Error("Request was aborted.") },
    );

    const events = await collect(provider, {
      ...QUESTION,
      model: "claude-haiku-5-5",
    });

    expect(events.at(-1)).toEqual({
      type: "completed",
      finishReason: "error",
      interruptedUsage: {
        inputTokens: 40,
        outputTokens: 3,
        cachedInputTokens: 21_000,
        cacheWriteTokens: 500,
        model: "claude-haiku-5-5",
      },
    });
  });

  it("takes the last count when one arrived", async () => {
    const { provider } = play(
      [
        started,
        { type: "message_delta", delta: {}, usage: { output_tokens: 812 } },
      ],
      { error: new Error("socket hang up") },
    );

    const completed = (await collect(provider, QUESTION)).at(-1);

    expect(completed).toMatchObject({
      interruptedUsage: { outputTokens: 812, cachedInputTokens: 21_000 },
    });
  });

  it("reports nothing when Claude never answered", async () => {
    const { provider } = play([], { error: new Error("overloaded") });

    expect((await collect(provider, QUESTION)).at(-1)).toEqual({
      type: "completed",
      finishReason: "error",
    });
  });
});

describe("AnthropicProvider.stream when Claude declines", () => {
  const decline = (category: string | null, content: unknown[]) =>
    play(
      [
        {
          type: "message_delta",
          delta: { stop_reason: "refusal", stop_details: { category } },
          usage: { output_tokens: 0 },
        },
      ],
      {
        final: {
          content,
          stop_reason: "refusal",
          usage: { input_tokens: 900, output_tokens: 0 },
        },
      },
    );

  it.each([
    ["cyber", [], false],
    ["general_harms", [], false],
    [null, [], false],
    ["bio", [], true],
    ["frontier_llm", [], true],
    ["reasoning_extraction", [], true],
    ["cyber", [{ type: "text", text: "First," }], true],
    // Opened, and declined before a single word went into it.
    ["cyber", [{ type: "text", text: "" }], false],
    ["cyber", [{ type: "thinking", thinking: "", signature: "s" }], true],
  ])("%s with %j is billed: %s", async (category, content, billed) => {
    const { provider } = decline(category, content);

    expect((await collect(provider, QUESTION)).at(-1)).toMatchObject({
      type: "completed",
      // Consumers that predate refusals keep reading an ordinary end.
      finishReason: "stop",
      refusal: { category, billed },
    });
  });
});
