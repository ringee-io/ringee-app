/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import type { ExecutionContext } from "@ringee/platform";
import {
  admin,
  ANA,
  build,
  calls,
  member,
  ORG,
  PRIYA,
  says,
  type Harness,
} from "../../../test/assistant-harness";
import { APPROVAL_TTL_MS, UNDO_TTL_MS } from "./assistant-actions.service";

(apiConfiguration as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY =
  "test-only";

const status = (code: number) => (error: HttpException) =>
  error.getStatus() === code;

/** Asks for one gated action and returns its card. */
async function propose(
  app: Harness,
  name: string,
  input: Record<string, unknown>,
  execution: ExecutionContext = admin(),
) {
  app.claude.will(calls([{ name, input }]), says("Ready for you."));
  const { conversation, thread } = await app.ask(execution, "Do it");
  return { id: conversation.id, action: thread.turns.at(-1)!.actions[0]! };
}

const AGENT_CALL = {
  agentId: "agent-1",
  to: "+13055550164",
  variables: { first_name: "Priya" },
};

describe("Nothing gated runs without the person's OK", () => {
  const gated: Array<[string, Record<string, unknown>]> = [
    ["start_ai_voice_agent_call", AGENT_CALL],
    ["create_call_session", { contacts: [{ contactId: PRIYA }] }],
    [
      "delete_contact",
      { contactId: PRIYA, confirmPhoneNumber: "+13055550164" },
    ],
    ["cancel_meeting", { meetingId: "meeting-1" }],
    ["update_campaign_status", { campaignId: "camp-1", status: "active" }],
  ];

  for (const [name, input] of gated) {
    it(`${name}, even when the model writes confirm: true`, async () => {
      const app = build();
      const { action } = await propose(app, name, { ...input, confirm: true });

      assert.equal(app.tools.runs.length, 0);
      assert.equal(action.state, "pending");
      const answer = app.claude.requests[1]!.messages.at(-1) as {
        content: { status: string };
      };
      assert.equal(answer.content.status, "waiting_for_approval");
      const stored = app.tables.events[0]!.payload as {
        input: Record<string, unknown>;
      };
      assert.ok(!("confirm" in stored.input));
      assert.ok(
        app.events.some(({ event }) => event.type === "confirmation_request"),
      );
    });
  }

  it("pausing a campaign calls nobody, so it is done at once", async () => {
    const app = build();
    app.tools.answer("update_campaign_status", {
      ok: true,
      campaignId: "camp-1",
      name: "Q1 outreach",
      status: "paused",
    });
    const { action } = await propose(app, "update_campaign_status", {
      campaignId: "camp-1",
      status: "paused",
    });
    assert.equal(app.tools.runs.length, 1);
    assert.equal(action.card!.type, "campaign_status");
  });

  it("a yes written in the chat approves nothing", async () => {
    const app = build();
    const { id } = await propose(app, "start_ai_voice_agent_call", AGENT_CALL);
    app.claude.will(
      calls([
        {
          name: "start_ai_voice_agent_call",
          input: { ...AGENT_CALL, confirm: true },
        },
      ]),
      says("Use the card."),
    );
    const { thread } = await app.ask(admin(), "Yes, go ahead", {
      conversationId: id,
    });
    assert.equal(app.tools.runs.length, 0);
    // The same request while the first still waits stays one card.
    assert.equal(app.tables.events.length, 1);
    assert.deepEqual(thread.turns[1]!.actions, []);
  });

  it("the card says what was looked up, not what the model wrote", async () => {
    const app = build();
    const { action } = await propose(
      app,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    assert.deepEqual(action.approval, {
      type: "agent_call",
      title: "start ai voice agent call",
      contact: {
        id: PRIYA,
        name: "Priya Shah",
        company: "Coastal Supply Co.",
        phoneNumber: "+13055550164",
        timezone: "America/New_York",
      },
      phoneNumber: "+13055550164",
      from: "+14155550142",
      agent: {
        name: "Demo booking",
        type: "appointment_booking",
        voice: "Sofía",
      },
      name: null,
      at: null,
      count: null,
      details: [{ label: "First name", value: "Priya" }],
      spendsCredit: true,
    });
  });
});

describe("Approving", () => {
  it("runs exactly what the card showed, once, with several clicks at the same moment", async () => {
    const app = build();
    app.tools.answer("start_ai_voice_agent_call", {
      ok: true,
      callId: "agent-call-1",
      status: "initiating",
    });
    const { id, action } = await propose(app, "start_ai_voice_agent_call", {
      ...AGENT_CALL,
      idempotencyKey: "an-older-call",
    });

    const views = await Promise.all([
      app.assistant.decide(admin(), id, action.id, true),
      app.assistant.decide(admin(), id, action.id, true),
      app.assistant.decide(admin(), id, action.id, true),
    ]);

    assert.equal(app.tools.runs.length, 1);
    assert.deepEqual(app.tools.runs[0]!.input, {
      ...AGENT_CALL,
      // The number on the card, which nobody had to name.
      fromNumberId: "number-1",
      // The attempt is named by the server, never by the model.
      idempotencyKey: `assistant:${action.id}`,
    });
    const later = await app.assistant.action(admin(), id, action.id);
    assert.equal(later.state, "done");
    assert.deepEqual(later.agentCall, {
      callId: "agent-call-1",
      status: "ringing",
      live: true,
      outcome: null,
      summary: null,
    });
    assert.ok(views.every((view) => view.id === action.id));
    await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(app.tools.runs.length, 1);
  });

  it("calls from the number on the card, whatever the agent is given meanwhile", async () => {
    const app = build();
    const { id, action } = await propose(
      app,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    assert.equal(action.approval!.from, "+14155550142");
    app.numbers.push({ id: "number-2", phoneNumber: "+12125550199" });
    app.agent.callerNumberId = "number-2";

    await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(app.tools.runs[0]!.input.fromNumberId, "number-1");

    // Asked for again, the card says the new one: it is not the same call.
    const next = await propose(app, "start_ai_voice_agent_call", AGENT_CALL);
    assert.equal(next.action.approval!.from, "+12125550199");
  });

  it("finds the call it placed when nobody got to write down that it did", async () => {
    const app = build();
    const { id, action } = await propose(
      app,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    app.tools.answer(
      "start_ai_voice_agent_call",
      { ok: true, callId: "agent-call-1", status: "initiating" },
      {
        during: () =>
          app.agentCallStarted(
            admin(),
            app.tools.runs[0]!.input.idempotencyKey,
          ),
      },
    );
    const { setResolution } = app.tables.eventRepository;
    app.tables.eventRepository.setResolution = async () => {
      throw new Error("The database is away");
    };
    await assert.rejects(app.assistant.decide(admin(), id, action.id, true));
    app.tables.eventRepository.setResolution = setResolution;
    const read = () => app.assistant.action(admin(), id, action.id);
    assert.equal((await read()).state, "running");

    app.tables.events[0]!.resolvedAt = new Date(Date.now() - 3 * 60_000);
    const found = await read();
    assert.deepEqual(
      [found.state, found.errorCode, found.agentCall!.callId],
      ["done", null, "agent-call-1"],
    );
    await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(app.tools.runs.length, 1);
  });

  it("follows a call that may be ringing although its start was refused", async () => {
    const refusal = { ok: false, error: "The provider did not answer." };
    const placed = build();
    const asked = await propose(
      placed,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    placed.tools.answer("start_ai_voice_agent_call", refusal, {
      ok: false,
      during: () =>
        placed.agentCallStarted(
          admin(),
          placed.tools.runs[0]!.input.idempotencyKey,
        ),
    });
    const view = await placed.assistant.decide(
      admin(),
      asked.id,
      asked.action.id,
      true,
    );
    // Told as a failure, they would ask for a second call to the same person.
    assert.deepEqual(
      [view.state, view.error, view.agentCall!.live],
      ["done", null, true],
    );
    placed.claude.will(says("It is ringing."));
    await placed.ask(admin(), "Did it work?", { conversationId: asked.id });
    const context = placed.claude.requests.at(-1)!.messages.at(-2) as {
      content: string;
    };
    assert.match(
      context.content,
      /"approval":"done","result":{"callId":"agent-call-1"/,
    );

    // One that ended before anything was dialed did fail.
    const unplaced = build();
    const other = await propose(
      unplaced,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    unplaced.tools.answer("start_ai_voice_agent_call", refusal, {
      ok: false,
      during: () =>
        unplaced.agentCallStarted(
          admin(),
          unplaced.tools.runs[0]!.input.idempotencyKey,
          "failed",
        ),
    });
    const failed = await unplaced.assistant.decide(
      admin(),
      other.id,
      other.action.id,
      true,
    );
    assert.deepEqual(
      [failed.state, failed.error],
      ["failed", "The provider did not answer."],
    );
  });

  it("does not call it done, nor not done, when nothing was heard of it", async () => {
    const app = build();
    const { id, action } = await propose(app, "cancel_meeting", {
      meetingId: "meeting-1",
    });
    app.tables.eventRepository.setResolution = async () => {
      throw new Error("The database is away");
    };
    await assert.rejects(app.assistant.decide(admin(), id, action.id, true));
    app.tables.events[0]!.resolvedAt = new Date(Date.now() - 3 * 60_000);
    const view = await app.assistant.action(admin(), id, action.id);
    assert.deepEqual([view.state, view.errorCode], ["failed", "interrupted"]);

    // The model is told as much, and not that it still runs.
    app.tables.events[0]!.resolvedAt = new Date(Date.now() - 2.1 * 60_000);
    app.tables.conversations.get(id)!.lastMessageAt = new Date(
      Date.now() - 10 * 60_000,
    );
    app.claude.will(says("Let me check."));
    await app.ask(admin(), "Is it off?", { conversationId: id });
    const context = app.claude.requests.at(-1)!.messages.at(-2) as {
      content: string;
    };
    assert.match(context.content, /"approval":"unknown"/);
    assert.match(context.content, /Check before asking for it again/);
  });

  it("a yes and a no at the same moment: one of them counts, for both", async () => {
    const app = build();
    const { id, action } = await propose(
      app,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    await Promise.all([
      app.assistant.decide(admin(), id, action.id, true),
      app.assistant.decide(admin(), id, action.id, false),
    ]);
    const { state } = await app.assistant.action(admin(), id, action.id);
    assert.ok(state === "done" || state === "declined");
    assert.equal(app.tools.runs.length, state === "done" ? 1 : 0);
  });

  it("puts the flag in itself, now that a person approved", async () => {
    const app = build();
    const { id, action } = await propose(app, "delete_contact", {
      contactId: PRIYA,
      confirmPhoneNumber: "+13055550164",
    });
    await app.assistant.decide(admin(), id, action.id, true);
    assert.deepEqual(app.tools.runs[0]!.input, {
      contactId: PRIYA,
      confirmPhoneNumber: "+13055550164",
      confirm: true,
    });
  });

  it("declining runs nothing, and nothing can approve it afterwards", async () => {
    const app = build();
    const { id, action } = await propose(app, "cancel_meeting", {
      meetingId: "meeting-1",
    });
    const view = await app.assistant.decide(admin(), id, action.id, false);
    assert.equal(view.state, "declined");
    const again = await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(again.state, "declined");
    assert.equal(app.tools.runs.length, 0);
  });

  it("expires", async () => {
    const app = build();
    const { id, action } = await propose(
      app,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    app.tables.events[0]!.createdAt = new Date(
      Date.now() - APPROVAL_TTL_MS - 1,
    );
    const view = await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(view.state, "expired");
    assert.equal(app.tools.runs.length, 0);
  });

  it("checks the role again: an administrator who no longer is one cannot", async () => {
    const app = build();
    const { id, action } = await propose(app, "update_campaign_status", {
      campaignId: "camp-1",
      status: "active",
    });
    app.roles.set(`${ANA}:${ORG}`, "org:member");
    await assert.rejects(
      app.assistant.decide(admin(), id, action.id, true),
      status(403),
    );
    assert.equal(app.tools.runs.length, 0);
    // Not spent: the right person can still approve it.
    app.roles.set(`${ANA}:${ORG}`, "org:admin");
    const view = await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(view.state, "done");
  });

  it("says why when it could not be done, and does not try again", async () => {
    const app = build();
    app.tools.answer(
      "start_ai_voice_agent_call",
      { ok: false, error: "This number is on your DNC list.", code: "dnc" },
      { ok: false },
    );
    const { id, action } = await propose(
      app,
      "start_ai_voice_agent_call",
      AGENT_CALL,
    );
    const view = await app.assistant.decide(admin(), id, action.id, true);
    assert.deepEqual(
      [view.state, view.error, view.errorCode],
      ["failed", "This number is on your DNC list.", "dnc"],
    );
    await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(app.tools.runs.length, 1);
  });

  it("shows a session link once, and stores it nowhere", async () => {
    const app = build();
    const joinUrl = "https://app.example/dialer/session?token=secret-token";
    app.tools.answer("create_call_session", {
      callSessionId: "session-1",
      joinUrl,
    });
    const { id, action } = await propose(app, "create_call_session", {
      contacts: [{ contactId: PRIYA }],
    });
    const view = await app.assistant.decide(admin(), id, action.id, true);
    assert.equal(view.joinUrl, joinUrl);
    const kept = JSON.stringify([
      app.tables.events,
      app.tables.messages,
      app.events,
    ]);
    assert.doesNotMatch(kept, /secret-token/);
    assert.equal(
      (await app.assistant.action(admin(), id, action.id)).joinUrl,
      undefined,
    );
  });

  it("tells the model what was decided, with the next message", async () => {
    const app = build();
    const { id, action } = await propose(app, "cancel_meeting", {
      meetingId: "meeting-1",
    });
    await app.assistant.decide(admin(), id, action.id, false);
    app.claude.will(says("It stays."));
    await app.ask(admin(), "And now?", { conversationId: id });
    const context = app.claude.requests.at(-1)!.messages.at(-2) as {
      content: string;
    };
    assert.match(
      context.content,
      /"since_your_last_reply":\[{"action":"cancel_meeting","approval":"declined"}\]/,
    );
  });

  it("tells it too when the person decided while it was still answering", async () => {
    const app = build();
    app.claude.will(
      calls([{ name: "cancel_meeting", input: { meetingId: "meeting-1" } }]),
      async function* () {
        const [event] = app.tables.events;
        await app.assistant.decide(
          admin(),
          event!.conversationId,
          event!.id,
          true,
        );
        yield* says("It is ready for you.")(app.claude.requests[1]!);
      },
      says("It is off."),
    );
    const { conversation } = await app.ask(admin(), "Cancel the demo");
    await app.ask(admin(), "Is it?", { conversationId: conversation.id });
    const context = app.claude.requests.at(-1)!.messages.at(-2) as {
      content: string;
    };
    assert.match(
      context.content,
      /"since_your_last_reply":\[{"action":"cancel_meeting","approval":"done"/,
    );
  });
});

describe("Undo", () => {
  async function scheduled(app: Harness, execution = admin()) {
    const at = new Date(Date.now() + 86_400_000);
    app.callbacks.set("callback-1", {
      id: "callback-1",
      status: "scheduled",
      scheduledAt: at,
      contactId: PRIYA,
    });
    app.tools.answer("create_callback", {
      ok: true,
      callbackId: "callback-1",
      scheduledAt: at,
      status: "scheduled",
    });
    app.claude.will(
      calls([
        {
          name: "create_callback",
          input: { contactId: PRIYA, scheduledAt: at.toISOString() },
        },
      ]),
      says("Done."),
    );
    const { conversation, thread } = await app.ask(execution, "Remind me");
    return { id: conversation.id, action: thread.turns[0]!.actions[0]! };
  }

  it("takes a callback back with the operation that cancels it, once", async () => {
    const app = build();
    const { id, action } = await scheduled(app);
    assert.equal(action.canUndo, true);

    const { cancel } = app.callbackService;
    let cancelled = 0;
    app.callbackService.cancel = (...input) => {
      cancelled += 1;
      return cancel(...input);
    };
    const views = await Promise.all([
      app.assistant.undo(admin(), id, action.id),
      app.assistant.undo(admin(), id, action.id),
    ]);

    assert.ok(views.every((view) => !view.canUndo));
    const later = await app.assistant.undo(admin(), id, action.id);
    assert.equal(later.state, "undone");
    assert.equal(app.callbacks.get("callback-1")!.status, "cancelled");
    assert.equal(cancelled, 1);
  });

  it("does not say it is undone until it is, and can be tried again if it was cut short", async () => {
    const app = build();
    const { id, action } = await scheduled(app);
    const { cancel } = app.callbackService;
    let left = () => {};
    // The process goes away before the callback is cancelled.
    app.callbackService.cancel = () =>
      new Promise((resolve) => (left = () => resolve(undefined)));
    void app.assistant.undo(admin(), id, action.id);
    await new Promise((resolve) => setImmediate(resolve));
    app.callbackService.cancel = cancel;

    const read = () => app.assistant.action(admin(), id, action.id);
    const during = await read();
    assert.deepEqual([during.state, during.canUndo], ["done", false]);
    app.tables.events[0]!.resolvedAt = new Date(Date.now() - 3 * 60_000);
    const after = await read();
    assert.deepEqual([after.state, after.canUndo], ["done", true]);
    assert.equal(app.callbacks.get("callback-1")!.status, "scheduled");

    // Somebody moved it meanwhile: refused, and still there to try.
    const { scheduledAt } = app.callbacks.get("callback-1")!;
    app.callbacks.get("callback-1")!.scheduledAt = new Date();
    await assert.rejects(
      app.assistant.undo(admin(), id, action.id),
      status(409),
    );
    assert.equal((await read()).canUndo, true);

    app.callbacks.get("callback-1")!.scheduledAt = scheduledAt;
    const undone = await app.assistant.undo(admin(), id, action.id);
    assert.deepEqual([undone.state, undone.canUndo], ["undone", false]);
    assert.equal(app.callbacks.get("callback-1")!.status, "cancelled");
    left();
  });

  it("puts a callback back where it was, while that is still ahead", async () => {
    const app = build();
    const from = new Date(Date.now() + 3_600_000);
    const to = new Date(Date.now() + 86_400_000);
    app.callbacks.set("callback-1", {
      id: "callback-1",
      status: "scheduled",
      scheduledAt: from,
      contactId: PRIYA,
    });
    app.tools.answer(
      "reschedule_callback",
      { ok: true, callbackId: "callback-1", scheduledAt: to },
      {
        during: () => void (app.callbacks.get("callback-1")!.scheduledAt = to),
      },
    );
    app.claude.will(
      calls([
        {
          name: "reschedule_callback",
          input: { callbackId: "callback-1", scheduledAt: to.toISOString() },
        },
      ]),
      says("Moved."),
    );
    const { conversation, thread } = await app.ask(admin(), "Tomorrow, then");
    const [action] = thread.turns[0]!.actions;
    const stored = app.tables.events[0]!.payload as { undo: { from: string } };
    stored.undo.from = new Date(Date.now() - 1_000).toISOString();
    await assert.rejects(
      app.assistant.undo(admin(), conversation.id, action!.id),
      status(409),
    );
    assert.deepEqual(app.callbacks.get("callback-1")!.scheduledAt, to);

    stored.undo.from = from.toISOString();
    await app.assistant.undo(admin(), conversation.id, action!.id);
    assert.deepEqual(app.callbacks.get("callback-1")!.scheduledAt, from);
  });

  it("takes off the Do Not Call list the entry it added, and no other", async () => {
    const add = async (app: Harness, result: Record<string, unknown>) => {
      app.tools.answer("add_to_dnc", { ok: true, ...result });
      app.claude.will(calls([{ name: "add_to_dnc" }]), says("Added."));
      const { conversation, thread } = await app.ask(admin(), "Never call");
      const [action] = thread.turns[0]!.actions;
      return {
        action: action!,
        undo: () => app.assistant.undo(admin(), conversation.id, action!.id),
      };
    };
    const number = "+13055550164";
    const one = { added: 1, duplicates: 0, phoneNumbers: [number] };

    const app = build();
    app.dnc.set(number, { id: "entry-1" });
    const { undo } = await add(app, { ...one, entryId: "entry-1" });
    // It was taken off and listed again since: that is another request.
    app.dnc.set(number, { id: "their-own" });
    await assert.rejects(undo(), status(409));
    assert.deepEqual([...app.dnc.keys()], [number]);
    app.dnc.set(number, { id: "entry-1" });
    assert.equal((await undo()).state, "undone");
    assert.equal(app.dnc.size, 0);

    // Of several, or of one that was there, it does not say which it added.
    for (const result of [
      { added: 2, duplicates: 0, phoneNumbers: [number, "+13055550165"] },
      { added: 0, duplicates: 1, phoneNumbers: [number], alreadyListed: true },
    ])
      assert.equal((await add(build(), result)).action.canUndo, false);
  });

  it("removes only the note it added", async () => {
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
      ]),
      says("Saved."),
    );
    const { conversation, thread } = await app.ask(member(), "Note it");
    const [action] = thread.turns[0]!.actions;
    await app.assistant.undo(member(), conversation.id, action!.id);
    assert.deepEqual(app.deletedNotes, ["note-1"]);
  });

  it("refuses once the callback was called or moved since", async () => {
    for (const change of [
      { status: "completed" },
      { scheduledAt: new Date(Date.now() + 9 * 86_400_000) },
    ]) {
      const app = build();
      const { id, action } = await scheduled(app);
      Object.assign(app.callbacks.get("callback-1")!, change);
      const left = { ...app.callbacks.get("callback-1")! };
      await assert.rejects(
        app.assistant.undo(admin(), id, action.id),
        status(409),
      );
      assert.deepEqual(app.callbacks.get("callback-1"), left);
    }
  });

  it("removes a contact it created only while nobody used it", async () => {
    const app = build();
    app.tools.answer("create_contact", {
      ok: true,
      created: true,
      contact: { id: PRIYA },
    });
    app.claude.will(
      calls([
        {
          name: "create_contact",
          input: { name: "Priya Shah", phoneNumber: "+13055550164" },
        },
      ]),
      says("Added."),
    );
    const { conversation, thread } = await app.ask(admin(), "Add Priya");
    const [action] = thread.turns[0]!.actions;
    assert.equal(action!.canUndo, true);

    const refused = () =>
      assert.rejects(
        app.assistant.undo(admin(), conversation.id, action!.id),
        status(409),
      );
    // Somebody booked a meeting with them: deleting would take that too.
    app.usedContacts.add(PRIYA);
    await refused();
    app.usedContacts.clear();
    // Or wrote down their email.
    const { updatedAt } = app.contact;
    app.contact.updatedAt = new Date();
    await refused();
    assert.deepEqual(app.deletedContacts, []);

    app.contact.updatedAt = updatedAt;
    const undone = await app.assistant.undo(
      admin(),
      conversation.id,
      action!.id,
    );
    assert.equal(undone.state, "undone");
    assert.deepEqual(app.deletedContacts, [PRIYA]);
  });

  it("stays available when it failed, and not for ever", async () => {
    const app = build();
    const { id, action } = await scheduled(app);
    const { cancel } = app.callbackService;
    app.callbackService.cancel = async () => {
      throw new Error("The database is away");
    };
    await assert.rejects(app.assistant.undo(admin(), id, action.id));
    app.callbackService.cancel = cancel;
    const view = await app.assistant.action(admin(), id, action.id);
    assert.deepEqual([view.state, view.canUndo], ["done", true]);

    app.tables.events[0]!.createdAt = new Date(Date.now() - UNDO_TTL_MS - 1);
    assert.equal(
      (await app.assistant.action(admin(), id, action.id)).canUndo,
      false,
    );
    await assert.rejects(
      app.assistant.undo(admin(), id, action.id),
      status(409),
    );
    assert.equal(app.callbacks.get("callback-1")!.status, "scheduled");
  });

  it("is not offered where nothing takes it back", async () => {
    const app = build();
    app.tools.answer("cancel_callback", {
      ok: true,
      callbackId: "callback-1",
      scheduledAt: new Date(),
      status: "cancelled",
    });
    app.callbacks.set("callback-1", {
      id: "callback-1",
      status: "scheduled",
      scheduledAt: new Date(),
      contactId: PRIYA,
    });
    app.claude.will(
      calls([{ name: "cancel_callback", input: { callbackId: "callback-1" } }]),
      says("Cancelled."),
    );
    const { conversation, thread } = await app.ask(admin(), "Cancel it");
    const [action] = thread.turns[0]!.actions;
    assert.equal(action!.canUndo, false);
    await assert.rejects(
      app.assistant.undo(admin(), conversation.id, action!.id),
      status(400),
    );
  });
});
