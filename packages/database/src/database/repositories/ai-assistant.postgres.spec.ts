import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { AiAgentType, PrismaClient } from "@prisma/client";
import { AiConversationRepository } from "./ai-conversation.repository";
import { AiMessageRepository } from "./ai-message.repository";
import { AiToolEventRepository } from "./ai-tool-event.repository";
import { CallbackTaskRepository } from "./callback-task.repository";
import { ContactRepository } from "./contact.repository";

/**
 * What the floating assistant asks of a real PostgreSQL: one winner for a
 * decision several requests make at once, two writers of a conversation's
 * state that keep each other's keys, whose conversations a list returns, and
 * an undo that takes back what an action left and nothing that changed since.
 * Opt in with RINGEE_ASSISTANT_TEST_DATABASE_URL pointing at a local database
 * whose name ends in `_test`, with this branch's schema.
 */
const url = process.env.RINGEE_ASSISTANT_TEST_DATABASE_URL;

describe(
  "the assistant on disposable PostgreSQL",
  { skip: !url, timeout: 60_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const conversations = new AiConversationRepository(prisma as never);
    const messages = new AiMessageRepository(prisma as never);
    const events = new AiToolEventRepository(prisma as never);
    const ana = randomUUID();
    const ben = randomUUID();
    const organizationId = randomUUID();
    let accepted = false;

    before(async () => {
      const parsed = new URL(url!);
      assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname));
      assert.match(parsed.pathname, /_test$/);
      accepted = true;
      await prisma.user.createMany({
        data: [
          { id: ana, firstName: "Ana" },
          { id: ben, firstName: "Ben" },
        ],
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          clerkId: `org_${organizationId}`,
          name: "Northwind Sales",
        },
      });
    });

    after(async () => {
      if (accepted) {
        await prisma.organization.deleteMany({ where: { id: organizationId } });
        await prisma.user.deleteMany({ where: { id: { in: [ana, ben] } } });
      }
      await prisma.$disconnect();
    });

    const open = (
      userId = ana,
      agent: AiAgentType = AiAgentType.assistant,
      org: string | null = organizationId,
    ) => conversations.create({ userId, organizationId: org, agent });

    const pending = async (conversationId: string) =>
      events.create({
        conversationId,
        kind: "confirmation_request",
        payload: { tool: "delete_contact" },
      });

    it("lets exactly one of many simultaneous decisions through", async () => {
      const { id: conversationId } = await open();
      const { id } = await pending(conversationId);
      const claims = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          events.claim(
            { id, conversationId, kind: "confirmation_request" },
            { accepted: true, index },
          ),
        ),
      );
      assert.equal(claims.filter(Boolean).length, 1);
      const row = await events.findById(id);
      assert.equal(row!.resolved, true);
      assert.deepEqual(row!.resolutionData, {
        accepted: true,
        index: claims.indexOf(true),
      });
    });

    it("refuses one that expired, is of another conversation, or another kind", async () => {
      const { id: conversationId } = await open();
      const { id: other } = await open();
      const { id } = await pending(conversationId);
      const claim = (
        change: Partial<Parameters<typeof events.claim>[0]>,
      ): Promise<boolean> =>
        events.claim(
          { id, conversationId, kind: "confirmation_request", ...change },
          { accepted: true },
        );
      assert.equal(
        await claim({ createdAfter: new Date(Date.now() + 60_000) }),
        false,
      );
      assert.equal(await claim({ conversationId: other }), false);
      assert.equal(await claim({ kind: "prospect_results" }), false);
      assert.equal((await events.findById(id))!.resolved, false);
      assert.equal(
        await claim({ createdAfter: new Date(Date.now() - 60_000) }),
        true,
      );
    });

    it("can be claimed again only after it is given back", async () => {
      const { id: conversationId } = await open();
      const { id } = await pending(conversationId);
      const claim = () =>
        events.claim(
          { id, conversationId, kind: "confirmation_request" },
          { accepted: true },
        );
      assert.equal(await claim(), true);
      assert.equal(await claim(), false);
      const reopened = await events.reopen(id);
      assert.deepEqual(
        [reopened.resolved, reopened.resolvedAt, reopened.resolutionData],
        [false, null, null],
      );
      assert.equal(await claim(), true);
    });

    it("dates an outcome when it is known, not when it was asked for", async () => {
      const { id: conversationId } = await open();
      const { id } = await pending(conversationId);
      await events.claim(
        { id, conversationId, kind: "confirmation_request" },
        { state: "running" },
      );
      const before = (await events.findById(id))!.resolvedAt!;
      await new Promise((resolve) => setTimeout(resolve, 5));
      const after = await events.setResolution(id, { state: "done" });
      assert.ok(after.resolvedAt! > before);
      assert.deepEqual(after.resolutionData, { state: "done" });
    });

    it("keeps the keys two writers of the state change at once", async () => {
      const { id } = await open();
      assert.equal((await conversations.findById(id))!.agentState, null);
      await Promise.all(
        ["topic", "summaryUntil", "seen", "steps"].map((key) =>
          conversations.patchAgentState(id, { [key]: `${key}'s "value"` }),
        ),
      );
      const text = "Called María; it's booked.";
      const saved = await conversations.saveSummary(
        id,
        { text, tokens: null, through: "later" },
        null,
      );
      assert.equal(saved, true);
      const row = (await conversations.findById(id))!;
      assert.deepEqual(row.agentState, {
        topic: `topic's "value"`,
        summaryUntil: `summaryUntil's "value"`,
        seen: `seen's "value"`,
        steps: `steps's "value"`,
        summarizedThrough: "later",
      });
      assert.equal(row.summary, "Called María; it's booked.");
      assert.equal(row.summaryTokens, null);
      // Written in SQL, read by Prisma: both must agree on the time zone.
      assert.ok(Math.abs(row.updatedAt.getTime() - Date.now()) < 60_000);
      assert.ok(row.updatedAt >= row.createdAt);
    });

    it("saves one of the summaries that started from the same place", async () => {
      const { id } = await open();
      const from = async (after: string | null, round: string) => {
        const saved = await Promise.all(
          [1, 2, 3, 4].map((writer) => {
            const through = `${round}-${writer}`;
            const summary = { text: through, tokens: writer, through };
            return conversations.saveSummary(id, summary, after);
          }),
        );
        assert.equal(saved.filter(Boolean).length, 1);
        const row = (await conversations.findById(id))!;
        assert.equal(row.summary, `${round}-${saved.indexOf(true) + 1}`);
        assert.deepEqual(row.agentState, { summarizedThrough: row.summary });
        return row.summary;
      };
      // The first one of a conversation, and one that follows another.
      await from(await from(null, "first"), "second");
    });

    it("reads the newest messages, from after a moment, oldest first", async () => {
      const { id: conversationId } = await open();
      const at = (second: number) =>
        new Date(Date.UTC(2026, 11, 29, 10, 0, second));
      for (const second of [3, 1, 4, 2, 5])
        await prisma.aiMessage.create({
          data: {
            conversationId,
            role: "user",
            content: String(second),
            createdAt: at(second),
          },
        });
      const read = async (since: Date | null, limit: number) =>
        (await messages.listSince(conversationId, since, limit)).map(
          ({ content }) => content,
        );
      assert.deepEqual(await read(null, 10), ["1", "2", "3", "4", "5"]);
      assert.deepEqual(await read(at(2), 10), ["3", "4", "5"]);
      assert.deepEqual(await read(at(1), 2), ["4", "5"]);
    });

    it("never lists somebody else's conversation with the assistant", async () => {
      const mine = await open(ana);
      const teammate = await open(ben);
      const shared = await open(ben, AiAgentType.prospecting_expert);
      const personal = await open(ana, AiAgentType.assistant, null);
      const listed = async (
        userId: string,
        org: string | null,
        agent?: AiAgentType,
      ) =>
        (
          await conversations.listForOwner({
            userId,
            organizationId: org,
            agent,
          })
        ).map(({ id }) => id);

      const anas = await listed(ana, organizationId, AiAgentType.assistant);
      assert.ok(anas.includes(mine.id));
      assert.ok(!anas.includes(teammate.id));
      assert.ok(!anas.includes(personal.id));
      // AI Agents' list is what it was: shared, and without the assistant's.
      assert.deepEqual(await listed(ana, organizationId), [shared.id]);
      assert.deepEqual(await listed(ana, null), []);
      assert.deepEqual(await listed(ana, null, AiAgentType.assistant), [
        personal.id,
      ]);
    });

    it("takes a contact back only while nobody used it or edited it", async () => {
      const contacts = new ContactRepository(prisma as never);
      const workspace = { userId: ana, organizationId };
      const phoneNumber = "+13055550164";
      // As it is created: with the note it was given at that moment.
      const {
        contact: { id: contactId, updatedAt: asOf },
      } = await contacts.createUnlessPhoneTaken(workspace, phoneNumber, {
        name: "Priya",
        phoneNumber,
        notes: {
          create: {
            content: "From the fair",
            user: { connect: { id: ana } },
          },
        },
      });
      const owned = { ...workspace, contactId };
      const undo = (ctx: object = workspace) =>
        contacts.softDeleteIfUnused(ctx as typeof workspace, contactId, asOf);
      const isThere = async () =>
        !(await prisma.contact.findUniqueOrThrow({ where: { id: contactId } }))
          .deletedAt;
      const stays = async () => {
        assert.equal(await undo(), false);
        assert.equal(await isThere(), true);
      };

      assert.equal(await undo({ userId: ana, organizationId: null }), false);

      // Somebody completed what the assistant wrote down.
      await prisma.contact.update({
        where: { id: contactId },
        data: { email: "priya@example.com" },
      });
      await stays();
      await prisma.contact.update({
        where: { id: contactId },
        data: { email: null, updatedAt: asOf },
      });

      const session = await prisma.callSession.create({
        data: {
          ...workspace,
          items: { create: { contactId, phoneNumber, positionIndex: 0 } },
        },
      });
      await stays();
      await prisma.callSession.delete({ where: { id: session.id } });

      const note = await prisma.contactNote.create({
        data: { contactId, userId: ben, content: "Wants 12 seats" },
      });
      await stays();
      await contacts.deleteNote(contactId, note.id);

      const callback = await prisma.callbackTask.create({
        data: { ...owned, scheduledAt: new Date() },
      });
      await stays();
      await prisma.callbackTask.update({
        where: { id: callback.id },
        data: { status: "cancelled" },
      });

      const meeting = await prisma.meeting.create({
        data: { ...owned, scheduledAt: new Date() },
      });
      await stays();
      await prisma.meeting.delete({ where: { id: meeting.id } });

      const call = await prisma.call.create({
        data: { ...owned, fromNumber: "+14155550142", toNumber: phoneNumber },
      });
      await stays();
      // Linked to nobody, it was there before them and stays after.
      await prisma.call.update({
        where: { id: call.id },
        data: { contactId: null },
      });

      // Somebody is writing a note at this very moment: it waits, and sees it.
      let write = () => {};
      let written = Promise.resolve<unknown>(null);
      await new Promise<void>((started) => {
        written = prisma.$transaction(async (tx) => {
          const { id } = await tx.contactNote.create({
            data: { contactId, userId: ben, content: "On the phone now" },
          });
          started();
          await new Promise<void>((resolve) => (write = resolve));
          return id;
        });
      });
      const undoing = undo();
      await new Promise((resolve) => setTimeout(resolve, 100));
      write();
      const noteId = (await written) as string;
      assert.equal(await undoing, false);
      assert.equal(await isThere(), true);
      await contacts.deleteNote(contactId, noteId);

      const undone = await Promise.all([undo(), undo(), undo()]);
      assert.equal(undone.filter(Boolean).length, 1);
      assert.equal(await isThere(), false);
      assert.ok(await prisma.call.findUnique({ where: { id: call.id } }));
    });

    it("cancels or moves a callback only while it waits where it was left", async () => {
      const callbacks = new CallbackTaskRepository(prisma as never);
      const owner = { userId: ana, organizationId };
      const { id: contactId } = await prisma.contact.create({
        data: { ...owner, phoneNumber: "+13055550170" },
      });
      const at = new Date("2027-01-04T15:00:00.123Z");
      const later = new Date("2027-01-05T15:00:00.000Z");
      const create = (data: object) =>
        prisma.callbackTask.create({
          data: { ...owner, contactId, scheduledAt: at, ...data },
        });
      const kinds = [
        { agentCallbackKind: null },
        { agentCallbackKind: "recovery" as const },
      ];
      for (const kind of kinds) {
        const move = (id: string, status = "scheduled" as const) =>
          kind.agentCallbackKind
            ? callbacks.rescheduleAgentCallback(
                id,
                later,
                status,
                false,
                owner,
                at,
              )
            : callbacks.rescheduleHumanCallback(id, owner, later, status, at);

        for (const since of [
          { scheduledAt: new Date(at.getTime() + 1) },
          { status: "in_progress" as const },
          { status: "completed" as const },
          { status: "cancelled" as const },
        ]) {
          const left = await create({ ...kind, ...since });
          assert.equal(
            await callbacks.cancelUnlessBeingPlaced(left.id, owner, at),
            null,
          );
          assert.equal(await move(left.id), null);
          assert.deepEqual(
            await prisma.callbackTask.findUnique({ where: { id: left.id } }),
            left,
          );
        }

        const moved = await create(kind);
        assert.deepEqual((await move(moved.id))!.scheduledAt, later);
        const { id } = await create(kind);
        const cancelled = await Promise.all(
          [1, 2, 3].map(() => callbacks.cancelUnlessBeingPlaced(id, owner, at)),
        );
        assert.equal(cancelled.filter(Boolean).length, 1);
      }
    });
  },
);
