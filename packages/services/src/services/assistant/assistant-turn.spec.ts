/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import type { AiStreamEvent } from "@ringee/platform";
import {
  admin,
  ANA,
  BEN,
  build,
  calls,
  member,
  ORG,
  PRIYA,
  says,
} from "../../../test/assistant-harness";
import { ASSISTANT_SYSTEM_PROMPT } from "./assistant-prompt";
import {
  AssistantTurnLockService,
  TURN_INTERRUPTED,
} from "./assistant-turn-lock.service";

(apiConfiguration as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY =
  "test-only";

const names = (request: { tools?: Array<{ name: string }> }) =>
  request.tools!.map((tool) => tool.name);

describe("What the assistant sends to Claude", () => {
  it("fixed instructions first, and everything that changes with the message", async () => {
    const app = build();
    app.claude.will(says("Hello."), says("Hola."));

    await app.ask(admin(), "Hi", {
      page: { path: "/dashboard/call", contactId: PRIYA },
    });
    await app.ask(member(), "Hola");

    const [first, second] = app.claude.requests;
    assert.equal(first!.system, ASSISTANT_SYSTEM_PROMPT);
    assert.equal(second!.system, first!.system);
    assert.equal(first!.model, "claude-haiku-5-5");
    assert.equal(first!.effort, "medium");
    assert.ok(!("temperature" in first!));

    const [context, question] = first!.messages as Array<{ content: string }>;
    assert.equal(question!.content, "Hi");
    assert.match(context!.content, /"time_zone":"America\/Santo_Domingo"/);
    assert.match(context!.content, /"role":"admin"/);
    assert.match(context!.content, /"page":"call"/);
    assert.match(context!.content, /"name":"Priya Shah"/);
    assert.doesNotMatch(first!.system, /Santo_Domingo|Priya Shah/);
  });

  it("drops a contact that is not in this workspace, whoever sent its id", async () => {
    const app = build();
    app.claude.will(says("Hello."));
    const foreign = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    await app.ask(admin(), "Who is this?", { page: { contactId: foreign } });
    assert.doesNotMatch(
      JSON.stringify(app.claude.requests[0]!.messages),
      new RegExp(foreign),
    );
  });

  it("repeats an earlier turn word for word, without its thinking", async () => {
    const app = build();
    app.tools.answer("search_contacts", {
      total: 1,
      contacts: [{ id: PRIYA, name: "Priya Shah" }],
    });
    app.claude.will(
      calls([{ name: "search_contacts", input: { query: "Priya" } }]),
      says("Found her."),
      says("Yes."),
    );
    const first = await app.ask(admin(), "Find Priya");
    await app.ask(admin(), "Is she in Miami?", {
      conversationId: first.conversation.id,
    });

    const [opening, , followUp] = app.claude.requests;
    assert.deepEqual(followUp!.messages.slice(0, 2), opening!.messages);
    assert.doesNotMatch(JSON.stringify(followUp!.messages), /thinking|signed/);
    assert.match(JSON.stringify(followUp!.messages), /"toolCallId"/);
  });
});

describe("Several tools in one reply", () => {
  it("runs them all and answers them together, behind the untouched reply", async () => {
    const app = build();
    app.tools
      .answer("list_calls", { total: 18, calls: [] })
      .answer("list_callbacks", { total: 2, callbacks: [] });
    app.claude.will(
      calls([{ name: "list_calls" }, { name: "list_callbacks" }]),
      says("18 calls and 2 callbacks."),
    );

    const { thread } = await app.ask(admin(), "How is my day?");

    assert.deepEqual(
      app.tools.runs.map((run) => run.name),
      ["list_calls", "list_callbacks"],
    );
    const sent = app.claude.requests[1]!.messages.slice(2) as Array<{
      role: string;
      replay?: { content: Array<{ type: string }> };
      toolCallId?: string;
    }>;
    assert.deepEqual(
      sent[0]!.replay!.content.map((block) => block.type),
      ["thinking", "tool_use", "tool_use"],
    );
    assert.deepEqual(
      sent.slice(1).map((message) => [message.role, message.toolCallId]),
      [
        ["tool", "toolu_list_calls_0"],
        ["tool", "toolu_list_callbacks_1"],
      ],
    );
    assert.deepEqual(
      thread.turns[0]!.steps.map((step) => [step.kind, step.state, step.facts]),
      [
        ["read_calls", "done", { count: 18 }],
        ["read_callbacks", "done", { count: 2 }],
      ],
    );
  });

  it("looks things up at the same time, and changes them one by one", async () => {
    const app = build();
    const log: string[] = [];
    const slowly = (name: string) => ({
      during: async () => {
        log.push(`${name} starts`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push(`${name} ends`);
      },
    });
    app.tools
      .answer("list_calls", {}, slowly("calls"))
      .answer("list_callbacks", {}, slowly("callbacks"))
      .answer("add_contact_note", { note: { id: "n1" } }, slowly("note"))
      .answer(
        "create_callback",
        { callbackId: "c1", scheduledAt: "2027-01-04T15:00:00.000Z" },
        slowly("callback"),
      );
    app.claude.will(
      calls([
        { name: "list_calls" },
        { name: "list_callbacks" },
        { name: "add_contact_note", input: { contactId: PRIYA, content: "x" } },
        { name: "create_callback", input: { contactId: PRIYA } },
      ]),
      says("Done."),
    );
    await app.ask(admin(), "Do it all");

    assert.deepEqual(log, [
      "calls starts",
      "callbacks starts",
      "calls ends",
      "callbacks ends",
      "note starts",
      "note ends",
      "callback starts",
      "callback ends",
    ]);
  });

  it("makes the same change once, however often one turn asks for it", async () => {
    const app = build();
    const input = {
      contactId: PRIYA,
      scheduledAt: "2027-01-04T10:00:00-05:00",
    };
    app.tools.answer("create_callback", {
      callbackId: "c1",
      scheduledAt: "2027-01-04T15:00:00.000Z",
    });
    app.claude.will(
      calls([
        { name: "create_callback", input, id: "a" },
        { name: "create_callback", input, id: "b" },
      ]),
      says("Done."),
    );
    const { thread } = await app.ask(admin(), "Remind me to call Priya");
    assert.equal(app.tools.ran("create_callback").length, 1);
    assert.equal(thread.turns[0]!.actions.length, 1);
  });

  it("gives an invalid input back to the model instead of running it", async () => {
    const app = build();
    app.tools.invalid.set(
      "create_callback",
      "Invalid input in scheduledAt: Invalid ISO datetime",
    );
    app.claude.will(
      calls([{ name: "create_callback", input: { scheduledAt: "Monday" } }]),
      says("When on Monday?"),
    );

    const { thread } = await app.ask(admin(), "Call her Monday");

    assert.equal(app.tools.runs.length, 0);
    const answer = app.claude.requests[1]!.messages.at(-1) as {
      isError?: boolean;
      content: { error: string };
    };
    assert.equal(answer.isError, true);
    assert.match(answer.content.error, /scheduledAt/);
    assert.equal(thread.turns[0]!.steps[0]!.state, "failed");
  });

  it("stops a model that never stops asking", async () => {
    const app = build();
    app.claude.will(
      ...Array.from({ length: 9 }, () => calls([{ name: "list_calls" }])),
      says("Here is what I found."),
    );
    const { thread } = await app.ask(admin(), "Loop");
    assert.equal(app.claude.requests.length, 10);
    assert.equal(app.claude.requests[9]!.toolChoice, "none");
    assert.equal(thread.turns[0]!.end, "stop");
  });
});

describe("How a turn ends", () => {
  it("a refusal is its own ending: no tool runs and the question is not sent again", async () => {
    const app = build();
    app.claude.will(
      () => [
        { type: "text_delta", delta: "First," },
        {
          type: "tool_call_completed",
          id: "t",
          name: "create_callback",
          arguments: {},
        },
        {
          type: "completed",
          finishReason: "stop",
          usage: {
            inputTokens: 10,
            outputTokens: 2,
            model: "claude-haiku-5-5",
          },
          refusal: { category: "cyber", billed: true },
        },
      ],
      says("Sure."),
    );

    const { conversation, thread } = await app.ask(admin(), "Something bad");

    assert.equal(thread.turns[0]!.end, "refusal");
    assert.deepEqual(thread.turns[0]!.replies, []);
    assert.equal(app.tools.runs.length, 0);
    assert.ok(
      app.events.some(
        ({ event }) => event.type === "error" && event.code === "refusal",
      ),
    );
    await app.ask(admin(), "Something else", {
      conversationId: conversation.id,
    });
    assert.doesNotMatch(
      JSON.stringify(app.claude.requests[1]!.messages),
      /Something bad|First,/,
    );
  });

  it("a reply cut at its limit says so, keeps its text and runs nothing", async () => {
    const app = build();
    app.claude.will(() => [
      { type: "text_delta", delta: "The calls were" },
      {
        type: "tool_call_completed",
        id: "t",
        name: "create_callback",
        arguments: {},
      },
      {
        type: "completed",
        finishReason: "length",
        usage: { outputTokens: 16_000, model: "claude-haiku-5-5" },
      },
    ]);
    const { thread } = await app.ask(admin(), "Tell me everything");
    assert.equal(thread.turns[0]!.end, "length");
    assert.equal(thread.turns[0]!.replies[0]!.text, "The calls were");
    assert.equal(app.tools.runs.length, 0);
  });

  it("asks Claude nothing it would have nowhere to write", async () => {
    const app = build();
    const { create } = app.tables.messageRepository;
    app.tables.messageRepository.create = async (input) => {
      if (input.role === "assistant") throw new Error("The database is away");
      return create(input);
    };
    app.claude.will(says("Hello."));
    const { thread } = await app.ask(admin(), "Hi");
    assert.equal(app.claude.requests.length, 0);
    assert.equal(app.credits.debits.length, 0);
    assert.equal(thread.turns[0]!.end, "error");
  });

  it("shows a reply from its first words, and one that only asks for tools never", async () => {
    const app = build();
    app.claude.will(calls([{ name: "list_calls" }]), says("None today."));
    const { thread } = await app.ask(admin(), "My calls");
    const [first, second] = app.tables.messages.filter(
      ({ role }) => role === "assistant",
    );
    assert.deepEqual(
      app.events.flatMap(({ event }) =>
        event.type === "message_started" ? [event.messageId] : [],
      ),
      [second!.id],
    );
    assert.equal(first!.status, "completed");
    assert.deepEqual(thread.turns[0]!.replies, [
      { id: second!.id, text: "None today." },
    ]);
  });

  it("whatever breaks in a turn stays in it", async () => {
    const app = build();
    const emit = app.turns.emit.bind(app.turns);
    app.turns.emit = (conversationId, event) => {
      if (event.type === "completed") throw new Error("The stream is away");
      emit(conversationId, event);
    };
    app.claude.will(says("Hello."));
    // Nobody waits for a turn: a rejection here would end the whole process.
    const { thread } = await app.ask(admin(), "Hi");
    assert.equal(thread.working, false);
    assert.equal(thread.turns[0]!.end, "stop");
  });

  it("an empty reply is not a silent success", async () => {
    const app = build();
    app.claude.will(says(""));
    const { thread } = await app.ask(admin(), "Hello?");
    assert.equal(thread.turns[0]!.end, "error");
  });
});

describe("Stopping", () => {
  it("cuts the reply, charges what was used and keeps the text", async () => {
    const app = build();
    app.claude.will((request) => stopped(request.signal!));
    const { conversation } = await app.assistant.send(admin(), {
      text: "Tell me about Priya",
    });
    await until(() =>
      app.events.some(({ event }) => event.type === "text_delta"),
    );

    assert.deepEqual(await app.assistant.stop(admin(), conversation.id), {
      stopped: true,
    });
    await app.settle();

    assert.deepEqual(app.ends(), ["cancelled"]);
    assert.equal(app.credits.spent, 0.0021);
    const thread = await app.assistant.thread(admin(), conversation.id);
    assert.equal(thread.working, false);
    assert.equal(thread.turns[0]!.end, "cancelled");
    assert.equal(thread.turns[0]!.replies[0]!.text, "Priya wants");
  });

  it("lets the change in progress finish and shows which steps were done", async () => {
    const app = build();
    let conversationId = "";
    let stopping: Promise<unknown> = Promise.resolve();
    app.tools.answer(
      "create_callback",
      { callbackId: "c1", scheduledAt: "2027-01-04T15:00:00.000Z" },
      {
        during: async () => {
          conversationId = [...app.tables.conversations.keys()][0]!;
          stopping = app.assistant.stop(admin(), conversationId);
          await new Promise((resolve) => setTimeout(resolve, 5));
        },
      },
    );
    app.claude.will(
      calls([
        { name: "create_callback", input: { contactId: PRIYA } },
        { name: "add_contact_note", input: { contactId: PRIYA } },
      ]),
    );

    const { thread } = await app.ask(admin(), "Callback and note");
    await stopping;

    assert.deepEqual(
      thread.turns[0]!.steps.map((step) => [step.kind, step.state]),
      [
        ["schedule_callback", "done"],
        ["save_note", "skipped"],
      ],
    );
    assert.equal(app.tools.ran("add_contact_note").length, 0);
    assert.equal(thread.turns[0]!.end, "cancelled");
    assert.equal(thread.turns[0]!.actions[0]!.card!.type, "callback_scheduled");
  });

  it("does not wait for a lookup: nobody is going to read it", async () => {
    const app = build();
    app.tools.answer("list_calls", {}, { during: () => new Promise(() => {}) });
    app.claude.will(calls([{ name: "list_calls" }]), says("Too late."));
    const { conversation } = await app.assistant.send(admin(), {
      text: "My calls",
    });
    await until(() => app.tools.ran("list_calls").length === 1);

    assert.deepEqual(await app.assistant.stop(admin(), conversation.id), {
      stopped: true,
    });
    await app.settle();

    const thread = await app.assistant.thread(admin(), conversation.id);
    assert.equal(thread.turns[0]!.end, "cancelled");
    assert.equal(thread.turns[0]!.steps[0]!.state, "skipped");
    assert.equal(app.claude.requests.length, 1);
  });

  it("a change that hangs does not keep the conversation for good", async (t) => {
    const app = build();
    app.tools.answer(
      "create_callback",
      {},
      { during: () => new Promise(() => {}) },
    );
    app.claude.will(
      calls([{ name: "create_callback", input: { contactId: PRIYA } }]),
      says("Let me look first."),
    );
    const { conversation } = await app.assistant.send(admin(), {
      text: "Callback",
    });
    await until(() => app.tools.ran("create_callback").length === 1);

    t.mock.timers.enable({ apis: ["setTimeout"] });
    app.locks.interruptAll();
    t.mock.timers.tick(59_000);
    assert.equal(await app.locks.isWorking(conversation.id), true);
    t.mock.timers.tick(1_000);
    t.mock.timers.reset();
    await app.settle();

    const { turns, working } = await app.assistant.thread(
      admin(),
      conversation.id,
    );
    assert.equal(working, false);
    assert.equal(turns[0]!.steps[0]!.state, "failed");
    // It may have been done, and the model reads that before it tries again.
    await app.ask(admin(), "And the callback?", {
      conversationId: conversation.id,
    });
    assert.match(
      JSON.stringify(app.claude.requests[1]!.messages),
      /may have been done/,
    );
  });

  it("a change that finishes after its turn still leaves its card there", async (t) => {
    const app = build();
    let finish = () => {};
    app.tools.answer(
      "create_callback",
      { callbackId: "c1", scheduledAt: "2027-01-04T15:00:00.000Z" },
      { during: () => new Promise<void>((resolve) => (finish = resolve)) },
    );
    app.claude.will(
      calls([{ name: "create_callback", input: { contactId: PRIYA } }]),
    );
    const { conversation } = await app.assistant.send(admin(), {
      text: "Callback",
    });
    await until(() => app.tools.ran("create_callback").length === 1);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    app.locks.interruptAll();
    t.mock.timers.tick(60_000);
    t.mock.timers.reset();
    await app.settle();
    const read = async () =>
      (await app.assistant.thread(admin(), conversation.id)).turns[0]!;
    assert.deepEqual((await read()).actions, []);

    finish();
    await until(() => app.tables.events.length === 1);
    const [action] = (await read()).actions;
    assert.equal(action!.card!.type, "callback_scheduled");
    assert.equal(action!.canUndo, true);
    // Told live, it would land on whatever is being answered by then.
    assert.ok(!app.events.some(({ event }) => event.type === "tool_event"));
  });

  it("does not start a change when the stop arrives while it gets ready", async () => {
    const app = build();
    const at = new Date(Date.now() + 86_400_000);
    app.callbacks.set("callback-1", {
      id: "callback-1",
      status: "scheduled",
      scheduledAt: at,
      contactId: PRIYA,
    });
    const find = app.callbackService.findOwnedById;
    let stopping: Promise<unknown> = Promise.resolve();
    app.callbackService.findOwnedById = async (id) => {
      const [conversationId] = app.tables.conversations.keys();
      stopping = app.assistant.stop(admin(), conversationId!);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return find(id);
    };
    app.claude.will(
      calls([
        {
          name: "reschedule_callback",
          input: { callbackId: "callback-1", scheduledAt: at.toISOString() },
        },
      ]),
    );
    const { thread } = await app.ask(admin(), "Move it");
    await stopping;
    assert.equal(app.tools.runs.length, 0);
    assert.equal(thread.turns[0]!.steps[0]!.state, "skipped");
    assert.equal(thread.turns[0]!.end, "cancelled");
  });

  it("reaches a turn that another API instance is running", async () => {
    const app = build();
    // The other instance shares Redis, and its broadcast never arrives.
    const elsewhere = new AssistantTurnLockService(
      app.redis as never,
      {
        subscribe: async () => () => undefined,
        publish: async () => undefined,
      } as never,
    );
    let stopping: Promise<boolean> = Promise.resolve(false);
    app.tools.answer(
      "list_calls",
      { total: 1 },
      {
        during: async () => {
          stopping = elsewhere.stop([...app.tables.conversations.keys()][0]!);
          await new Promise((resolve) => setTimeout(resolve, 5));
        },
      },
    );
    app.claude.will(calls([{ name: "list_calls" }]), says("Too late."));

    await app.ask(admin(), "My calls");

    assert.equal(await stopping, true);
    assert.deepEqual(app.ends(), ["cancelled"]);
    assert.equal(app.claude.requests.length, 1);
  });
});

describe("One turn at a time", () => {
  it("refuses a second message while the first is being answered", async () => {
    const app = build();
    app.claude.will((request) => stopped(request.signal!));
    const { conversation } = await app.assistant.send(admin(), { text: "One" });

    await assert.rejects(
      app.assistant.send(admin(), {
        text: "Two",
        conversationId: conversation.id,
      }),
      (error: HttpException) =>
        (error.getResponse() as { code: string }).code === "TURN_IN_PROGRESS",
    );
    await app.assistant.stop(admin(), conversation.id);
    await app.settle();
    app.claude.will(says("Two it is."));
    const { thread } = await app.ask(admin(), "Two", {
      conversationId: conversation.id,
    });
    assert.equal(thread.turns.length, 2);
  });

  it("stops before its hold runs out when Redis does not answer", async (t) => {
    const app = build();
    t.mock.timers.enable({ apis: ["setInterval", "Date"] });
    const held = (await app.locks.acquire("conversation", "turn"))!;
    const renew = app.redis.renewLease;
    const wait = async (seconds: number) => {
      t.mock.timers.tick(seconds * 1000);
      await new Promise((resolve) => setImmediate(resolve));
    };
    const away = async () => {
      throw new Error("Redis is away");
    };

    // It holds for 45 seconds: a renewal that is missed is made up for.
    app.redis.renewLease = away;
    await wait(10);
    app.redis.renewLease = renew;
    await wait(10);
    app.redis.renewLease = away;
    await wait(20);
    assert.equal(held.signal.aborted, false);
    // Two in a row are not, and it ends with fifteen seconds of it left.
    await wait(10);
    assert.equal(held.signal.reason, TURN_INTERRUPTED);
    await held.release();
  });

  it("a shutdown ends its turns accounted for", async () => {
    const app = build();
    app.claude.will((request) => stopped(request.signal!));
    const { conversation } = await app.assistant.send(admin(), { text: "Hi" });
    await until(() =>
      app.events.some(({ event }) => event.type === "text_delta"),
    );
    await app.turns.beforeApplicationShutdown();
    assert.equal(app.credits.spent, 0.0021);
    const thread = await app.assistant.thread(admin(), conversation.id);
    assert.equal(thread.turns[0]!.end, "interrupted");
  });
});

describe("What each role gets", () => {
  it("offers a member no administrator tools, and a person alone no organization ones", async () => {
    const app = build();
    app.claude.will(says("a"), says("b"), says("c"));
    await app.ask(admin(), "Hi");
    await app.ask(member(), "Hi");
    await app.ask(admin(ANA, null), "Hi");

    const [forAdmin, forMember, alone] = app.claude.requests.map(names);
    for (const name of ["update_campaign_status", "list_ai_pipelines"]) {
      assert.ok(forAdmin!.includes(name));
      assert.ok(!forMember!.includes(name));
    }
    assert.ok(!alone!.includes("update_campaign_status"));
    // AI Voice Agents are not in a personal workspace outside the pilot.
    assert.ok(!alone!.includes("start_ai_voice_agent_call"));
    assert.ok(forMember!.includes("start_ai_voice_agent_call"));
  });

  it("does not run one a member's model asks for anyway", async () => {
    const app = build();
    app.claude.will(
      calls([
        { name: "list_ai_pipelines" },
        {
          name: "update_campaign_status",
          input: { campaignId: "x", status: "paused" },
        },
      ]),
      says("Only an administrator can do that."),
    );
    const { thread } = await app.ask(member(), "Pause the campaign");
    assert.equal(app.tools.runs.length, 0);
    assert.deepEqual(
      thread.turns[0]!.steps.map((step) => step.state),
      ["failed", "failed"],
    );
  });

  it("runs every tool as the person, narrowed to their own rows", async () => {
    const app = build();
    app.claude.will(calls([{ name: "list_calls" }]), says("Yours."));
    await app.ask(member(), "My calls");
    const [run] = app.tools.runs;
    assert.equal(run!.execution.userId, BEN);
    assert.equal(run!.execution.organizationId, ORG);
    assert.equal(run!.execution.memberScopeUserId, BEN);
  });

  it("notices in the middle of a turn that the role was taken away", async () => {
    const app = build();
    app.claude.will(
      calls([{ name: "list_calls" }]),
      calls([{ name: "list_ai_pipelines" }]),
      says("I can't."),
    );
    app.tools.answer(
      "list_calls",
      { total: 1 },
      { during: () => void app.roles.set(`${ANA}:${ORG}`, "org:member") },
    );
    await app.ask(admin(), "Pipelines");
    assert.equal(app.tools.ran("list_ai_pipelines").length, 0);
  });

  it("ends the turn of somebody removed or blocked meanwhile", async () => {
    for (const take of [
      (app: ReturnType<typeof build>) => app.roles.delete(`${BEN}:${ORG}`),
      (app: ReturnType<typeof build>) => app.blocked.add(BEN),
    ]) {
      const app = build();
      app.claude.will(calls([{ name: "list_calls" }]));
      take(app);
      const { thread } = await app.ask(member(), "My calls");
      assert.equal(app.tools.runs.length, 0);
      assert.equal(thread.turns[0]!.end, "error");
    }
  });
});

describe("Numbers", () => {
  const kpis = {
    totalCalls: 18,
    answeredCalls: 7,
    meetingsBooked: 2,
    answerRate: 38.9,
  };
  it("shows the figures of one period, and none when two are compared", async () => {
    const app = build();
    app.tools.answer("get_call_analytics", { kpis });
    app.claude.will(calls([{ name: "get_call_analytics" }]), says("Normal."));
    const one = await app.ask(admin(), "How am I doing today?");
    assert.deepEqual(one.thread.turns[0]!.actions[0]!.card, {
      type: "numbers",
      calls: 18,
      conversations: 7,
      meetings: 2,
      answerRate: 38.9,
    });

    app.claude.will(
      calls([
        { name: "get_call_analytics", id: "a" },
        { name: "get_call_analytics", id: "b" },
      ]),
      says("Better than last week."),
    );
    const two = await app.ask(admin(), "Compared with last week?");
    assert.deepEqual(two.thread.turns[0]!.actions, []);
  });
});

/** A reply that writes a little and then waits until it is stopped. */
async function* stopped(signal: AbortSignal): AsyncIterable<AiStreamEvent> {
  yield { type: "text_delta", delta: "Priya wants" };
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
  yield { type: "error", error: "Request was aborted." };
  yield {
    type: "completed",
    finishReason: "error",
    interruptedUsage: {
      inputTokens: 20_000,
      outputTokens: 200,
      model: "claude-haiku-5-5",
    },
  };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++)
    await new Promise((resolve) => setTimeout(resolve, 2));
  assert.ok(done());
}
