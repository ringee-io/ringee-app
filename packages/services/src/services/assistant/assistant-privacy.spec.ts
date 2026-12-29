/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import type { AiConversation } from "@ringee/database";
import { toOwnershipContext, type ExecutionContext } from "@ringee/platform";
import {
  admin,
  ANA,
  BEN,
  build,
  calls,
  member,
  ORG,
  OTHER_ORG,
  says,
} from "../../../test/assistant-harness";

(apiConfiguration as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY =
  "test-only";

const notFound = (error: HttpException) => error.getStatus() === 404;

/** Ben's conversation, with something waiting for his approval. */
async function bens() {
  const app = build();
  app.claude.will(
    calls([{ name: "cancel_meeting", input: { meetingId: "meeting-1" } }]),
    says("Ready for you."),
  );
  const { conversation, thread } = await app.ask(member(), "Cancel it");
  return {
    app,
    id: conversation.id,
    actionId: thread.turns[0]!.actions[0]!.id,
  };
}

describe("A conversation with the assistant is its author's alone (WRK-008)", () => {
  const others: Array<[string, ExecutionContext]> = [
    ["an administrator of the same organization", admin(ANA)],
    ["its author in their personal workspace", admin(BEN, null)],
    ["its author in another organization", member(BEN, OTHER_ORG)],
    ["somebody in another organization", admin(ANA, OTHER_ORG)],
  ];

  for (const [who, execution] of others) {
    it(`does not exist for ${who}`, async () => {
      const { app, id, actionId } = await bens();
      const ctx = toOwnershipContext(execution);

      assert.deepEqual(await app.assistant.list(execution), []);
      const attempts: Array<() => Promise<unknown>> = [
        () => app.assistant.thread(execution, id),
        () => app.assistant.stop(execution, id),
        () => app.assistant.rename(execution, id, "Mine now"),
        () => app.assistant.archive(execution, id),
        () => app.assistant.action(execution, id, actionId),
        () => app.assistant.decide(execution, id, actionId, true),
        () => app.assistant.decide(execution, id, actionId, false),
        () => app.assistant.undo(execution, id, actionId),
        () => app.assistant.send(execution, { text: "Hi", conversationId: id }),
        // The routes of AI Agents, which the open stream and its ticket use.
        () => app.conversationService.getByIdScoped(ctx, id),
        () => app.conversationService.listMessages(ctx, id),
        () => app.conversationService.listToolEvents(ctx, id),
        () => app.conversationService.rename(ctx, id, "Mine now"),
        () => app.conversationService.archive(ctx, id),
      ];
      for (const attempt of attempts) await assert.rejects(attempt(), notFound);
      assert.equal(app.tools.runs.length, 0);
      assert.equal(app.claude.requests.length, 2);
    });
  }

  it("is listed to its author, and not in the list AI Agents reads", async () => {
    const { app, id } = await bens();
    assert.deepEqual(
      (await app.assistant.list(member())).map((row) => row.id),
      [id],
    );
    for (const execution of [member(), admin()])
      assert.deepEqual(
        await app.conversationService.list(toOwnershipContext(execution)),
        [],
      );
    // Not even when an administrator asks for the assistant's by name.
    assert.deepEqual(
      await app.conversationService.list(
        toOwnershipContext(admin()),
        "assistant",
      ),
      [],
    );
  });

  it("cannot decide an action of another conversation of theirs", async () => {
    const { app, actionId } = await bens();
    app.claude.will(says("Hello."));
    const other = await app.ask(member(), "Another one");
    await assert.rejects(
      app.assistant.decide(member(), other.conversation.id, actionId, true),
      notFound,
    );
  });

  it("is gone from every route once archived", async () => {
    const { app, id } = await bens();
    await app.assistant.archive(member(), id);
    await assert.rejects(app.assistant.thread(member(), id), notFound);
    assert.deepEqual(await app.assistant.list(member()), []);
  });
});

describe("Inside an organization a member acts on their own calls only (WRK-003)", () => {
  const byId: Array<[string, (callId: string) => Record<string, unknown>]> = [
    ["log_call_outcome", (callId) => ({ callId, outcome: "interested" })],
    ["get_ai_voice_agent_call", (callId) => ({ callId })],
  ];

  for (const [name, input] of byId) {
    it(`${name} does not find a teammate's call`, async () => {
      const app = build();
      app.placedBy.set("ana-call", ANA).set("ben-call", BEN);
      const ask = async (execution: ExecutionContext, callId: string) => {
        app.claude.will(calls([{ name, input: input(callId) }]), says("Ok."));
        await app.ask(execution, "That call");
        return app.claude.requests.at(-1)!.messages.at(-1) as {
          content: Record<string, unknown>;
        };
      };

      const refused = await ask(member(BEN), "ana-call");
      assert.match(String(refused.content.error), /not found/);
      assert.equal(app.tools.runs.length, 0);

      await ask(member(BEN), "ben-call");
      assert.equal(app.tools.runs.length, 1);
      // An administrator works with the whole organization's.
      await ask(admin(ANA), "ben-call");
      assert.equal(app.tools.runs.length, 2);
    });
  }
});

describe("AI Agents conversations stay as they were", () => {
  it("are still the whole organization's", async () => {
    const app = build();
    const shared = (await app.conversationService.create(
      { userId: BEN, organizationId: ORG },
      { agent: "prospecting_expert", title: "Dentists in Miami" },
    )) as AiConversation;

    const seen = await app.conversationService.getByIdScoped(
      toOwnershipContext(admin()),
      shared.id,
    );
    assert.equal(seen.id, shared.id);
    assert.deepEqual(
      (await app.conversationService.list(toOwnershipContext(admin()))).map(
        (row) => row.id,
      ),
      [shared.id],
    );
    await assert.rejects(
      app.conversationService.getByIdScoped(
        toOwnershipContext(admin(ANA, OTHER_ORG)),
        shared.id,
      ),
      (error: HttpException) => error.getStatus() === 403,
    );
    // And the assistant does not open them.
    await assert.rejects(app.assistant.thread(member(), shared.id), notFound);
  });
});
