/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import {
  ASSISTANT_CARDS_WITHOUT_CHANGE,
  ASSISTANT_DEBIT_SOURCE_PREFIX,
  ASSISTANT_PAGE_PATTERN,
} from "@ringee/database";
import {
  admin,
  build,
  calls,
  FakeTools,
  PRIYA,
  says,
} from "../../../test/assistant-harness";
import type { AssistantDoneCard } from "./assistant.types";
import { AssistantUsageService } from "./assistant-usage.service";

(apiConfiguration as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY =
  "test-only";

/** What a stored JSON has at a path, as the queries read it. */
const at = (json: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (node, key) => (node as Record<string, unknown> | null)?.[key],
    json,
  );

/**
 * The backoffice counts these rows with SQL, which no type checker follows into
 * the JSON (`assistant-usage.postgres.spec` runs it on rows of this shape). A
 * change to what the assistant writes stops here, before the page goes quiet.
 */
describe("What the assistant leaves written, where the backoffice looks", () => {
  it("the page, the ending, the topic, each step, each card and each charge", async () => {
    const app = build();
    app.tools.answer("add_contact_note", {
      ok: true,
      note: { id: "note-1", contactId: PRIYA },
    });
    app.claude.will(
      calls([
        {
          name: "add_contact_note",
          input: { contactId: PRIYA, content: "Wants 12 seats" },
        },
        { name: "offer_call", input: { contactId: PRIYA } },
        { name: "remind_priya_of_12_seats", input: {} },
        {
          name: "delete_contact",
          input: { contactId: PRIYA, confirmPhoneNumber: "+13055550164" },
        },
      ]),
      says("Done."),
    );
    const { conversation, thread } = await app.ask(admin(), "Note it", {
      page: { path: "/dashboard/ai-voice-agents/abc", contactId: PRIYA },
    });

    const row = app.tables.conversations.get(conversation.id)!;
    assert.equal(row.agent, "assistant");
    assert.equal(at(row.agentState, "topic"), "contact");

    const [question] = app.tables.messages;
    const context = String(at(question!.toolPayload, "context"));
    const page = new RegExp(ASSISTANT_PAGE_PATTERN).exec(context);
    assert.equal(page?.[1], "ai voice agents");
    assert.equal(at(question!.toolPayload, "end"), "stop");
    // The conversation is dated just before its message, never long before.
    const ahead = Number(question!.createdAt) - Number(row.lastMessageAt);
    assert.ok(ahead >= 0 && ahead < 60_000);

    const steps = app.tables.messages
      .filter((message) => message.role === "tool")
      .map(({ toolName, toolPayload }) => [
        toolName,
        at(toolPayload, "step", "kind"),
        at(toolPayload, "step", "state"),
      ]);
    assert.deepEqual(steps.sort(), [
      ["add_contact_note", "save_note", "done"],
      ["delete_contact", "prepare_approval", "done"],
      ["offer_call", "offer", "done"],
      // Kept as Claude called it, which is why the report has a list of names.
      ["remind_priya_of_12_seats", "read", "failed"],
    ]);

    const written = (kind: string) =>
      app.tables.events.filter((event) => event.kind === kind);
    const cards = written("tool_result").map((event) =>
      at(event.payload, "card", "type"),
    );
    assert.deepEqual(cards.sort(), ["call_offer", "note_saved"]);
    const without: readonly unknown[] =
      ASSISTANT_CARDS_WITHOUT_CHANGE satisfies readonly AssistantDoneCard["type"][];
    assert.deepEqual(
      cards.filter((type) => !without.includes(type)),
      ["note_saved"],
    );

    const action = (type: string) =>
      thread.turns[0]!.actions.find(
        ({ card, approval }) => (card ?? approval)?.type === type,
      )!.id;
    await app.assistant.undo(admin(), conversation.id, action("note_saved"));
    await app.assistant.decide(
      admin(),
      conversation.id,
      action("delete_contact"),
      true,
    );
    const noted = app.tables.events.find(
      (event) => event.id === action("note_saved"),
    )!;
    assert.equal(at(noted.resolutionData, "state"), "undone");
    const [asked] = written("confirmation_request");
    assert.equal(at(asked!.payload, "tool"), "delete_contact");
    assert.equal(at(asked!.resolutionData, "accepted"), true);
    assert.equal(at(asked!.resolutionData, "state"), "done");

    assert.equal(app.credits.debits.length, 2);
    for (const debit of app.credits.debits)
      assert.ok(debit.source.startsWith(ASSISTANT_DEBIT_SOURCE_PREFIX));
  });
});

describe("The assistant's usage, for the backoffice", () => {
  it("asks for one window, in a zone the database can be given", async () => {
    const asked: unknown[] = [];
    let known: unknown;
    const answers: Record<string, unknown> = {
      totals: { people: 2, messages: 5 },
      reach: { callers: 8, callersUsingIt: 1 },
      changes: { made: 3, undone: 1 },
      credit: 0.0075,
    };
    const service = new AssistantUsageService(
      new Proxy(
        {},
        {
          get:
            (_target, name: string) =>
            async (window: unknown, names: unknown) => {
              asked.push(window);
              if (name === "tools") known = names;
              return answers[name] ?? [name];
            },
        },
      ) as never,
      new FakeTools(),
    );
    const start = new Date("2026-12-01T04:00:00.000Z");
    const end = new Date("2026-12-31T03:59:59.999Z");

    const stats = await service.getStats(start, end, "America/Santo_Domingo");
    const range = { start, end, timeZone: "America/Santo_Domingo" };
    assert.deepEqual(stats, {
      range,
      totals: {
        people: 2,
        messages: 5,
        callers: 8,
        callersUsingIt: 1,
        changes: { made: 3, undone: 1 },
        credit: 0.0075,
      },
      daily: ["daily"],
      endings: ["endings"],
      topics: ["topics"],
      pages: ["pages"],
      tools: ["tools"],
      approvals: ["approvals"],
      people: ["people"],
    });
    for (const window of asked) assert.deepEqual(window, range);
    // The names it may tell: the operations', and the two of the interface.
    assert.deepEqual(known, [
      ...new FakeTools().list().map(({ name }) => name),
      "offer_call",
      "open_page",
    ]);

    const nowhere = await service.getStats(start, end, "Mars/Olympus");
    assert.equal(nowhere.range.timeZone, "UTC");
  });

  it("does not count day by day since a year typed halfway", async () => {
    const service = new AssistantUsageService({} as never, new FakeTools());
    await assert.rejects(
      service.getStats(new Date("1902-12-01"), new Date("2026-12-31")),
      /five years/,
    );
  });
});
