/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  admin,
  build,
  calls,
  member,
  says,
} from "../../../test/assistant-harness";
import { groupTurns } from "./assistant-history";

const config = apiConfiguration as {
  AI_ASSISTANT_ENABLED: boolean;
  AI_ASSISTANT_MODEL: string;
  AI_TOKEN_MARGIN: number;
  ANTHROPIC_API_KEY?: string;
};
const saved = { ...config };
config.ANTHROPIC_API_KEY = "test-only";

/** The four kinds of token, on either side of the 100,000-token prompt. */
const SHORT = {
  inputTokens: 20_000,
  outputTokens: 1_500,
  cachedInputTokens: 60_000,
  cacheWriteTokens: 20_000,
};
const SHORT_COST = 0.00585;
const LONG = { ...SHORT, cachedInputTokens: 60_001 };
const LONG_COST = 0.02925005;

describe("The assistant charges exactly what Claude charges (BILL-024)", () => {
  afterEach(() => {
    config.AI_TOKEN_MARGIN = saved.AI_TOKEN_MARGIN;
    config.AI_ASSISTANT_MODEL = saved.AI_ASSISTANT_MODEL;
    config.AI_ASSISTANT_ENABLED = saved.AI_ASSISTANT_ENABLED;
    config.ANTHROPIC_API_KEY = "test-only";
  });

  for (const margin of [1, 3]) {
    it(`both price tiers, with AI_TOKEN_MARGIN at ${margin}`, async () => {
      config.AI_TOKEN_MARGIN = margin;
      const app = build();
      app.claude.will(says("Short.", SHORT), says("Long.", LONG));

      const first = await app.ask(admin(), "How am I doing?");
      await app.ask(admin(), "And before?", {
        conversationId: first.conversation.id,
      });

      assert.deepEqual(
        app.credits.debits.map((debit) => debit.amount),
        [SHORT_COST, LONG_COST],
      );
    });
  }

  it("each reply of a turn is a debit of its own, kept with its message", async () => {
    const app = build();
    app.claude.will(
      calls([{ name: "list_calls" }], SHORT),
      says("18 calls.", { ...SHORT, outputTokens: 40 }),
    );

    const { conversation } = await app.ask(admin(), "How many calls today?");

    const keys = app.credits.debits.map((debit) => debit.key);
    assert.equal(new Set(keys).size, 2);
    assert.ok(
      keys.every((key) => key.startsWith(`ai-assistant:${conversation.id}:`)),
    );
    const replies = app.tables.messages.filter(
      (row) => row.role === "assistant",
    );
    assert.deepEqual(
      replies.map((row) => [row.model, row.cachedTokens, row.costCredits]),
      [
        ["claude-haiku-5-5", 60_000, SHORT_COST],
        ["claude-haiku-5-5", 60_000, 0.00512],
      ],
    );
    assert.equal(
      app.tables.conversations.get(conversation.id)!.totalCostCredits,
      app.credits.spent,
    );
    const usage = app.events.flatMap(({ event }) =>
      event.type === "usage" ? [event.costCredits] : [],
    );
    assert.deepEqual(usage, [SHORT_COST, 0.00512]);
  });

  it("debits the organization, whoever in it is asking", async () => {
    const app = build();
    app.claude.will(says("Hello."));
    await app.ask(member(), "Hi");
    assert.equal(
      app.credits.debits[0]!.ctx.organizationId,
      member().organizationId,
    );
  });

  it("charges a reply that fails halfway for what Claude had counted", async () => {
    const app = build();
    app.claude.will(() => [
      { type: "text_delta", delta: "You have" },
      { type: "error", error: "socket hang up" },
      {
        type: "completed",
        finishReason: "error",
        interruptedUsage: { ...SHORT, model: "claude-haiku-5-5" },
      },
    ]);

    const { thread } = await app.ask(admin(), "How am I doing?");

    assert.equal(app.credits.spent, SHORT_COST);
    assert.equal(thread.turns[0]!.end, "error");
    const reply = app.tables.messages.find((row) => row.role === "assistant")!;
    assert.deepEqual([reply.status, reply.costCredits], ["failed", SHORT_COST]);
  });

  it("charges a refusal only when Claude does", async () => {
    const refuses = (billed: boolean) => () => [
      {
        type: "completed" as const,
        finishReason: "stop" as const,
        usage: { ...SHORT, model: "claude-haiku-5-5" },
        refusal: { category: billed ? "bio" : "cyber", billed },
      },
    ];
    const app = build();
    app.claude.will(refuses(false), refuses(true));

    const free = await app.ask(admin(), "First");
    assert.equal(app.credits.spent, 0);
    await app.ask(admin(), "Second", {
      conversationId: free.conversation.id,
    });
    assert.equal(app.credits.spent, SHORT_COST);
  });

  it("charges the summary of a long conversation", async () => {
    const app = build();
    app.claude.summary = says("They asked about Priya.", {
      inputTokens: 9_000,
      outputTokens: 300,
    });
    const long = "word ".repeat(700);
    let conversationId: string | undefined;
    for (let turn = 0; turn < 24; turn++) {
      app.claude.will(says(long, { inputTokens: 0, outputTokens: 0 }));
      const { conversation } = await app.ask(admin(), long, {
        conversationId,
      });
      conversationId = conversation.id;
    }

    assert.ok(app.claude.summaries.length >= 1);
    // Nobody sends that prompt again, so its place in the cache is not paid.
    assert.equal(app.claude.summaries[0]!.cache, false);
    const [summary] = app.credits.debits;
    assert.equal(summary!.source, "ai.assistant.summary");
    assert.equal(summary!.amount, 0.00105);
    // Only what came after the summary is sent again, behind the summary.
    const last = app.claude.requests.at(-1)!;
    assert.match(JSON.stringify(last.messages[0]), /They asked about Priya/);
    assert.ok(last.messages.length < 24 * 3);
  });

  it("pays for a summary, and keeps it, only when there is no newer one", async () => {
    const app = build();
    app.claude.will(says("Hello."));
    const { conversation } = await app.ask(admin(), "Hi");
    const asItWas = { ...app.tables.conversations.get(conversation.id)! };
    const [turn] = groupTurns(app.tables.messages);
    const compact = () =>
      app.summaries.compactIfLong(
        admin(),
        asItWas,
        Array.from({ length: 6 }, () => turn!),
        [{ role: "user", content: "word ".repeat(20_000) }],
      );
    const summary = () =>
      app.tables.conversations.get(conversation.id)!.summary;

    // A later turn writes its own while Claude is still on this one.
    const { summary: written } = app.claude;
    app.claude.summary = async function* (request) {
      await app.tables.conversationRepository.saveSummary(
        conversation.id,
        { text: "Newer.", tokens: 1, through: "2027-01-01T00:00:00.000Z" },
        null,
      );
      yield* written(request);
    };
    await compact();
    assert.equal(app.claude.summaries.length, 1);
    assert.equal(summary(), "Newer.");

    // One that starts behind it is not even asked for.
    await compact();
    assert.equal(app.claude.summaries.length, 1);
    assert.equal(summary(), "Newer.");
  });

  it("charges a summary that was cut short for what Claude had counted, and does not keep it", async () => {
    const app = build();
    app.claude.will(says("Hello."));
    const { conversation } = await app.ask(admin(), "Hi");
    app.credits.debits.length = 0;
    app.claude.summary = () => [
      { type: "text_delta", delta: "They asked about" },
      { type: "error", error: "Request was aborted." },
      {
        type: "completed",
        finishReason: "error",
        interruptedUsage: { ...SHORT, model: "claude-haiku-5-5" },
      },
    ];
    const [turn] = groupTurns(app.tables.messages);
    await app.summaries.compactIfLong(
      admin(),
      { ...app.tables.conversations.get(conversation.id)! },
      Array.from({ length: 6 }, () => turn!),
      [{ role: "user", content: "word ".repeat(20_000) }],
    );
    assert.deepEqual(
      app.credits.debits.map(({ amount, source }) => [amount, source]),
      [[SHORT_COST, "ai.assistant.summary"]],
    );
    assert.equal(app.tables.conversations.get(conversation.id)!.summary, null);
  });

  it("does not start a turn on a model without a price", async () => {
    config.AI_ASSISTANT_MODEL = "claude-haiku-9";
    const app = build();

    await assert.rejects(
      app.ask(admin(), "Hi"),
      (error: HttpException) => error.getStatus() === 503,
    );
    assert.equal((await app.assistant.access(admin())).available, false);
    assert.equal(app.claude.requests.length, 0);
    assert.equal(app.tables.messages.length, 0);
  });

  it("is not offered without a key, nor when it is switched off", async () => {
    const app = build();
    assert.equal((await app.assistant.access(admin())).available, true);
    config.ANTHROPIC_API_KEY = undefined;
    assert.equal((await app.assistant.access(admin())).available, false);
    config.ANTHROPIC_API_KEY = "test-only";
    config.AI_ASSISTANT_ENABLED = false;
    assert.equal((await app.assistant.access(admin())).available, false);
  });

  it("does not start a turn without credit, and never says how much there is", async () => {
    const app = build();
    app.credits.balance = 0;

    await assert.rejects(app.ask(member(), "Hi"), (error: HttpException) => {
      assert.equal(error.getStatus(), 402);
      assert.equal(
        (error.getResponse() as { code: string }).code,
        "INSUFFICIENT_CREDIT",
      );
      return true;
    });
    assert.deepEqual(await app.assistant.access(member()), {
      available: true,
      outOfCredit: true,
      canAddCredit: false,
    });
    assert.equal((await app.assistant.access(admin())).canAddCredit, true);
  });

  it("stops when the credit runs out halfway", async () => {
    const app = build();
    app.credits.balance = 0.000_01;
    app.claude.will(calls([{ name: "list_calls" }], SHORT), says("Never."));

    const { thread } = await app.ask(admin(), "How many calls?");

    assert.equal(app.claude.requests.length, 1);
    assert.equal(thread.turns[0]!.end, "insufficient_credit");
  });

  it("a total that cannot be written takes away neither the answer nor its cost", async () => {
    const app = build();
    app.tables.conversationRepository.incrementCost = async () => {
      throw new Error("The database is away");
    };
    app.claude.will(says("18 calls.", SHORT));
    const { thread } = await app.ask(admin(), "How many calls today?");
    assert.equal(thread.turns[0]!.end, "stop");
    assert.equal(thread.turns[0]!.replies[0]!.text, "18 calls.");
    assert.equal(app.credits.debits.length, 1);
    const reply = app.tables.messages.find((row) => row.role === "assistant")!;
    assert.equal(reply.costCredits, SHORT_COST);
    // The cost of one reply is not passed off as that of the conversation.
    const usage = app.events
      .map(({ event }) => event)
      .find((event) => event.type === "usage");
    assert.deepEqual(
      usage?.type === "usage" && [
        usage.costCredits,
        usage.conversationTotalCost,
      ],
      [SHORT_COST, undefined],
    );
  });

  it("tries a debit again under the same key, and stops if it never lands", async () => {
    const app = build();
    app.credits.failures = 2;
    app.claude.will(says("Hello.", SHORT));
    await app.ask(admin(), "Hi");
    assert.equal(app.credits.debits.length, 1);

    app.credits.failures = 3;
    app.claude.will(calls([{ name: "create_callback" }], SHORT));
    const { thread } = await app.ask(admin(), "Call her back tomorrow");
    assert.equal(thread.turns[0]!.end, "error");
    assert.equal(app.tools.runs.length, 0);
  });
});
