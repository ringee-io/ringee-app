/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import { ANA, build, FakeClaude, ORG } from "../../../test/assistant-harness";
import { AiChatOrchestrator } from "./ai-chat.orchestrator";
import { AiContextBuilder } from "./ai-context.builder";

const config = apiConfiguration as {
  AI_PROVIDER: string;
  AI_TOKEN_MARGIN: number;
};
const saved = { ...config };

/** 0.006 USD: Claude Sonnet 4.6 at 3 / 15 per million tokens. */
const USAGE = {
  model: "claude-sonnet-4-6",
  inputTokens: 1_000,
  outputTokens: 200,
};

const tool = (name: string) => ({
  id: `call-${name}`,
  name,
  arguments: { query: name },
});

/** AI Agents over the same in-memory tables the assistant is tested with. */
function aiAgents() {
  const app = build();
  const claude = new FakeClaude();
  const asked: string[] = [];
  const ran: string[] = [];
  let finished: () => void = () => {};
  const orchestrator = new AiChatOrchestrator(
    app.conversationService,
    app.tables.conversationRepository as never,
    {
      ...app.tables.messageRepository,
      recent: app.tables.messageRepository.listForConversation,
      attachToolCall: app.tables.messageRepository.finalize,
    } as never,
    app.tables.eventRepository as never,
    {
      get: (name: string) => {
        asked.push(name);
        return claude;
      },
    } as never,
    {
      isActive: (agent: string) => agent === "prospecting_expert",
      getRunnable: () => ({
        id: "prospecting_expert",
        systemPrompt: () => "You find leads.",
        toolSchemas: () => [],
        tools: () =>
          ["search", "reveal"].map((name) => ({
            name,
            execute: async () => {
              ran.push(name);
              return { ok: true };
            },
          })),
      }),
    } as never,
    new AiContextBuilder({
      recent: app.tables.messageRepository.listForConversation,
    } as never),
    { shouldSummarize: () => false } as never,
    {
      emit: (_channel: string, _event: string, data: { type: string }) => {
        if (data.type === "completed") finished();
      },
    } as never,
    app.credits as never,
  );
  return {
    app,
    asked,
    claude,
    ran,
    async ask(text: string) {
      const ctx = { userId: ANA, organizationId: ORG };
      const conversation = await app.conversationService.create(ctx, {
        agent: "prospecting_expert",
      });
      const done = new Promise<void>((resolve) => (finished = resolve));
      await orchestrator.sendMessage(ctx, {
        conversationId: conversation.id,
        text,
      });
      await done;
    },
    orchestrator,
  };
}

describe("AI Agents is untouched by the assistant", () => {
  afterEach(() => Object.assign(config, saved));

  it("asks the configured provider for its own default model", async () => {
    config.AI_PROVIDER = "openai";
    const { ask, asked, claude } = aiAgents();
    claude.will(() => [
      { type: "text_delta", delta: "Dentists in Miami." },
      { type: "completed", finishReason: "stop", usage: USAGE },
    ]);

    await ask("Find me dentists");

    assert.deepEqual(asked, ["openai"]);
    assert.deepEqual(Object.keys(claude.requests[0]!).sort(), [
      "messages",
      "system",
      "toolChoice",
      "tools",
    ]);
  });

  it("still sells its tokens with AI_TOKEN_MARGIN", async () => {
    config.AI_TOKEN_MARGIN = 3;
    const { app, ask, claude } = aiAgents();
    claude.will(() => [
      { type: "text_delta", delta: "Dentists in Miami." },
      { type: "completed", finishReason: "stop", usage: USAGE },
    ]);

    await ask("Find me dentists");

    assert.deepEqual(
      app.credits.debits.map(({ amount, source }) => [amount, source]),
      [[0.018, "ai.chat.turn"]],
    );
  });

  it("still runs the first tool of a reply, and does not bill a cut one", async () => {
    const { app, ask, claude, ran } = aiAgents();
    claude.will(
      () => [
        { type: "tool_call_completed", ...tool("search") },
        { type: "tool_call_completed", ...tool("reveal") },
        { type: "completed", finishReason: "tool_calls" },
      ],
      () => [
        {
          type: "completed",
          finishReason: "cancelled",
          interruptedUsage: USAGE,
        },
      ],
    );

    await ask("Find me dentists");

    assert.deepEqual(ran, ["search"]);
    assert.deepEqual(app.credits.debits, []);
  });

  it("does not answer in a conversation of the assistant", async () => {
    const { app, claude, orchestrator } = aiAgents();
    const ctx = { userId: ANA, organizationId: ORG };
    const conversation = await app.conversationService.create(ctx, {
      agent: "assistant",
    });
    await assert.rejects(
      orchestrator.sendMessage(ctx, {
        conversationId: conversation.id,
        text: "Hi",
      }),
      /not enabled/,
    );
    assert.equal(claude.requests.length, 0);
  });
});
