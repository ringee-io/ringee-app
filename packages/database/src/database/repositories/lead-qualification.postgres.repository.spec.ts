import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaClient, Prisma } from "@prisma/client";
import { AiVoiceAgentCallRepository } from "./ai-voice-agent-call.repository";
import { CallAttemptRepository } from "./call-attempt.repository";
import { CustomFieldRepository } from "./custom-field.repository";
import { CallbackTaskRepository } from "./callback-task.repository";
import { MeetingRepository } from "./meeting.repository";
import { CampaignRepository } from "./campaign.repository";
import { CustomIntegrationDeliveryRepository } from "./custom-integration-delivery.repository";
import { AiVoiceAgentRepository } from "./ai-voice-agent.repository";

function gate<T>() {
  let release!: (value: T) => void;
  const wait = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

async function waitForBlocker(
  prisma: PrismaClient,
  waiter: number,
  blocker: number,
) {
  const deadline = Date.now() + 2_000;
  while (true) {
    const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
      SELECT ${blocker}::int = ANY(pg_blocking_pids(${waiter}::int)) AS blocked`;
    if (state.blocked) return;
    assert.ok(Date.now() < deadline, "dispatch must wait for the held lock");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const url = process.env.RINGEE_QUALIFICATION_TEST_DATABASE_URL;
describe(
  "qualification persistence on disposable PostgreSQL",
  { skip: !url, timeout: 120_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    let acceptedDatabase = false;
    const calls = new AiVoiceAgentCallRepository(prisma as never),
      attempts = new CallAttemptRepository(prisma as never),
      fields = new CustomFieldRepository(prisma as never),
      meetings = new MeetingRepository(prisma as never);
    const userId = randomUUID(),
      otherUserId = randomUUID(),
      organizationId = randomUUID(),
      otherOrganizationId = randomUUID(),
      contactId = randomUUID(),
      agentId = randomUUID();
    const ctx = { userId, organizationId };
    const base = () =>
      prisma.aiVoiceAgentCall.create({
        data: {
          agentId,
          ...ctx,
          contactId,
          toNumber: "+14155550123",
          fromNumber: "+14155550100",
          qualificationSnapshot: {
            version: 1,
            authorizedByUserId: userId,
            config: {},
            insightIds: {},
          },
          qualificationAnswers: [],
        },
      });
    before(async () => {
      assert.ok(["127.0.0.1", "localhost"].includes(new URL(url!).hostname));
      assert.match(new URL(url!).pathname, /_test$/);
      acceptedDatabase = true;
      await prisma.user.createMany({
        data: [
          { id: userId, firstName: "Qualification" },
          { id: otherUserId, firstName: "Other" },
        ],
      });
      await prisma.organization.createMany({
        data: [
          {
            id: organizationId,
            clerkId: organizationId,
            name: "Qualification Test",
          },
          {
            id: otherOrganizationId,
            clerkId: otherOrganizationId,
            name: "Other Test",
          },
        ],
      });
      await prisma.contact.create({
        data: {
          id: contactId,
          ...ctx,
          name: "Prospect",
          phoneNumber: "+14155550123",
        },
      });
      await prisma.aiVoiceAgent.create({
        data: {
          id: agentId,
          ...ctx,
          name: "Qualification",
          type: "lead_qualification",
          qualificationVersion: 1,
        },
      });
    });
    after(async () => {
      try {
        if (!acceptedDatabase) return;
        await prisma.callbackTask.deleteMany({ where: { userId } });
        await prisma.callAttempt.deleteMany({ where: { agentUserId: userId } });
        await prisma.campaign.deleteMany({ where: { userId } });
        await prisma.externalPhoneNumber.deleteMany({
          where: { organizationId },
        });
        await prisma.externalSipEndpoint.deleteMany({
          where: { organizationId },
        });
        await prisma.externalCarrier.deleteMany({ where: { organizationId } });
        await prisma.aiVoiceAgentCall.deleteMany({ where: { userId } });
        await prisma.aiVoiceAgent.deleteMany({ where: { userId } });
        await prisma.call.deleteMany({ where: { userId } });
        await prisma.contact.deleteMany({ where: { userId } });
        await prisma.customFieldDefinition.deleteMany({
          where: { organizationId },
        });
        await prisma.dNCEntry.deleteMany({ where: { organizationId } });
        await prisma.organization.deleteMany({
          where: { id: { in: [organizationId, otherOrganizationId] } },
        });
        await prisma.user.deleteMany({
          where: { id: { in: [userId, otherUserId] } },
        });
      } finally {
        await prisma.$disconnect();
      }
    });
    it("serializes concurrent live updates without losing answers", async () => {
      const row = await base();
      await Promise.all(
        Array.from({ length: 16 }, (_, n) =>
          calls.updateQualification(ctx, row.id, (current) => ({
            data: {
              qualificationAnswers: [
                ...(current.qualificationAnswers as object[]),
                { questionId: `q${n}`, value: n },
              ],
            },
          })),
        ),
      );
      const saved = await calls.findById(row.id);
      assert.equal((saved!.qualificationAnswers as unknown[]).length, 16);
    });
    it("reads telephony evidence after waiting for the qualification lock", async () => {
      const parent = await prisma.call.create({
        data: {
          ...ctx,
          contactId,
          fromNumber: "+14155550100",
          toNumber: "+14155550123",
        },
      });
      const call = await base();
      await calls.update(call.id, { callId: parent.id });
      const locked = gate<number>(),
        unlock = gate<void>(),
        started = gate<number>();
      const blocker = prisma.$transaction(async (tx) => {
        const [backend] = await tx.$queryRaw<
          Array<{ pid: number }>
        >`SELECT pg_backend_pid() AS pid`;
        await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgentCall" WHERE "id"=${call.id}::uuid FOR UPDATE`;
        locked.release(backend.pid);
        await unlock.wait;
        await tx.aiVoiceAgentCall.update({
          where: { id: call.id },
          data: { status: "completed" },
        });
      });
      const fenced = new AiVoiceAgentCallRepository({
        $transaction: (
          run: (tx: Prisma.TransactionClient) => Promise<unknown>,
        ) =>
          prisma.$transaction(async (tx) => {
            const [backend] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            started.release(backend.pid);
            return run(tx);
          }),
      } as never);
      let completion: Promise<unknown> | undefined;
      try {
        const blockerPid = await locked.wait;
        completion = fenced.updateQualification(
          ctx,
          call.id,
          (row, telephony) => {
            assert.equal(row.status, "completed");
            assert.ok(telephony?.answeredAt);
            return {
              data: {
                qualificationScore: 100,
                qualificationCompletedAt: new Date(),
              },
            };
          },
          { includeTelephony: true },
        );
        await waitForBlocker(prisma, await started.wait, blockerPid);
        await prisma.call.update({
          where: { id: parent.id },
          data: { answeredAt: new Date() },
        });
      } finally {
        unlock.release();
        await Promise.allSettled([blocker, completion]);
      }
      await blocker;
      await completion;
      assert.equal((await calls.findById(call.id))!.qualificationScore, 100);
    });
    it("binds parent call writes to the workspace, including personal scope", async () => {
      const row = await base();
      let called = false;
      for (const owner of [
        { userId: otherUserId, organizationId: otherOrganizationId },
        { userId, organizationId: null },
      ]) {
        assert.equal(
          await calls.updateQualification(owner, row.id, () => {
            called = true;
            return { data: { qualificationScore: 1 } };
          }),
          null,
        );
      }
      assert.equal(called, false);
    });
    it("commits one final result and one action journal under concurrent callbacks", async () => {
      const row = await base();
      let wins = 0;
      await Promise.all(
        Array.from({ length: 16 }, () =>
          calls.updateQualification(ctx, row.id, (current) => {
            if (current.qualificationCompletedAt) return null;
            wins++;
            return {
              data: {
                qualificationScore: 100,
                qualificationCompletedAt: new Date(),
                qualificationClassification: "hot",
                qualificationStatus: "completed",
                qualificationResult: { qualified: true, objections: [] },
              },
              actions: [
                { id: "publish", configuration: { type: "publish_result" } },
              ],
            };
          }),
        ),
      );
      assert.equal(wins, 1);
      assert.equal(
        await prisma.leadQualificationAction.count({
          where: { agentCallId: row.id },
        }),
        1,
      );
      const action = (await calls.listQualificationActions(ctx, row.id))[0];
      const claims = await Promise.all(
        Array.from({ length: 16 }, () =>
          calls.claimQualificationAction(action.id, true),
        ),
      );
      assert.equal(claims.filter(Boolean).length, 1);
    });
    it("does not automatically replay uncertain notification deliveries", async () => {
      const row = await base();
      await calls.updateQualification(ctx, row.id, () => ({
        data: { qualificationCompletedAt: new Date() },
        actions: [{ id: "notify", configuration: { type: "notify_sales" } }],
      }));
      const action = (await calls.listQualificationActions(ctx, row.id))[0];
      await calls.claimQualificationAction(action.id, false);
      await prisma.leadQualificationAction.update({
        where: { id: action.id },
        data: { leaseUntil: new Date(0) },
      });
      assert.equal(
        await calls.claimQualificationAction(action.id, false),
        null,
      );
      assert.ok(await calls.claimQualificationAction(action.id, true));
    });
    it("fences stale action finishes and caps expired claims", async () => {
      const row = await base();
      await calls.updateQualification(ctx, row.id, () => ({
        data: { qualificationCompletedAt: new Date() },
        actions: [{ id: "tag", configuration: { type: "add_tag" } }],
      }));
      const action = (await calls.listQualificationActions(ctx, row.id))[0];
      const first = (await calls.claimQualificationAction(action.id, true))!;
      await prisma.leadQualificationAction.update({
        where: { id: action.id },
        data: { leaseUntil: new Date(0) },
      });
      const second = (await calls.claimQualificationAction(action.id, true))!;
      assert.equal(
        (await calls.finishQualificationAction(action.id, first, "completed"))
          .count,
        0,
      );
      assert.equal(
        (await calls.finishQualificationAction(action.id, first, "failed"))
          .count,
        0,
      );
      assert.equal(
        (await calls.finishQualificationAction(action.id, second, "completed"))
          .count,
        1,
      );
      await prisma.leadQualificationAction.update({
        where: { id: action.id },
        data: { status: "running", attempts: 8, leaseUntil: new Date(0) },
      });
      assert.equal(await calls.claimQualificationAction(action.id, true), null);
    });
    it("filters peer qualification calls from both member rows and totals", async () => {
      const peer = await base();
      await calls.update(peer.id, { userId: otherUserId });
      const historical = await base();
      await calls.update(historical.id, {
        userId: otherUserId,
        qualificationSnapshot: Prisma.DbNull,
      });
      const listed = await calls.listForAgent(ctx, agentId, {
        limit: 200,
        qualificationMemberUserId: userId,
      });
      assert.ok(!listed.data.some((call) => call.id === peer.id));
      assert.ok(listed.data.some((call) => call.id === historical.id));
      assert.equal(listed.total, listed.data.length);
      assert.ok(
        listed.data.every(
          (call) => !call.qualificationSnapshot || call.userId === userId,
        ),
      );
    });
    it("keeps the original webhook envelope and sending lease on concurrent retries", async () => {
      const integration = await prisma.customIntegration.create({
        data: {
          ...ctx,
          name: "Test",
          apiKeyPrefix: randomUUID(),
          apiKeyHash: randomUUID(),
          webhookSigningSecretCt: "test-only",
          subscribedEvents: [],
        },
      });
      const deliveries = new CustomIntegrationDeliveryRepository(
        prisma as never,
      );
      const input = {
        integrationId: integration.id,
        eventType: "lead_qualified" as const,
        subjectId: null,
        destinationUrl: "https://example.test/hook",
        payload: { eventId: "original" },
        dedupeKey: randomUUID(),
      };
      const first = await deliveries.enqueue(input);
      const lease = new Date(Date.now() + 600_000);
      await prisma.customIntegrationDelivery.update({
        where: { id: first.id },
        data: { status: "sending", nextAttemptAt: lease },
      });
      const retried = await Promise.all(
        Array.from({ length: 12 }, (_, n) =>
          deliveries.enqueue({ ...input, payload: { eventId: `retry-${n}` } }),
        ),
      );
      for (const row of retried) {
        assert.equal(row.id, first.id);
        assert.deepEqual(row.payload, first.payload);
        assert.equal(row.status, "sending");
        assert.equal(row.nextAttemptAt!.getTime(), lease.getTime());
      }
      const concurrentKey = randomUUID();
      const created = await Promise.all(
        Array.from({ length: 12 }, (_, n) =>
          deliveries.enqueue({
            ...input,
            dedupeKey: concurrentKey,
            payload: { eventId: `producer-${n}` },
          }),
        ),
      );
      assert.equal(new Set(created.map((row) => row.id)).size, 1);
      assert.equal(
        new Set(created.map((row) => JSON.stringify(row.payload))).size,
        1,
      );
      await deliveries.markFailed(first.id, "Retries exhausted");
      const reopened = await deliveries.enqueue({
        ...input,
        payload: { eventId: "replacement" },
      });
      assert.equal(reopened.status, "pending");
      assert.equal(reopened.attemptCount, 0);
      assert.deepEqual(reopened.payload, first.payload);
      await prisma.customIntegrationDelivery.update({
        where: { id: first.id },
        data: { status: "failed", nextAttemptAt: lease },
      });
      assert.equal((await deliveries.enqueue(input)).status, "failed");
      await deliveries.markSent(first.id, "test-signature");
      assert.equal((await deliveries.enqueue(input)).status, "sent");
    });
    it("records DNC and its result atomically, and rolls both back if journal insertion fails", async () => {
      const row = await base();
      await assert.rejects(() =>
        calls.updateQualification(ctx, row.id, () => ({
          data: { qualificationScore: 10 },
          doNotContact: true,
          actions: [
            {
              id: undefined as never,
              configuration: { type: "publish_result" },
            },
          ],
        })),
      );
      assert.equal((await calls.findById(row.id))!.qualificationScore, null);
      assert.equal(
        await prisma.dNCEntry.count({ where: { organizationId } }),
        0,
      );
      await calls.updateQualification(ctx, row.id, () => ({
        data: { qualificationStatus: "disqualified" },
        doNotContact: true,
      }));
      assert.equal(
        await prisma.dNCEntry.count({
          where: { organizationId, phoneNumber: row.toNumber },
        }),
        1,
      );
    });
    it("enforces normalized score bounds in the database", async () => {
      const row = await base();
      await assert.rejects(() =>
        calls.updateQualification(ctx, row.id, () => ({
          data: { qualificationScore: 101 },
        })),
      );
      assert.equal((await calls.findById(row.id))!.qualificationScore, null);
    });
    it("fills blank custom fields once and preserves a human's nonempty value", async () => {
      const definition = await prisma.customFieldDefinition.create({
        data: {
          organizationId,
          entity: "contact",
          key: randomUUID(),
          label: "Budget",
          fieldType: "number",
        },
      });
      await Promise.all([
        fields.fillContactValueIfEmpty(contactId, definition.id, {
          valueNumber: 1000,
          valueJson: 1000,
        }),
        fields.fillContactValueIfEmpty(contactId, definition.id, {
          valueNumber: 2000,
          valueJson: 2000,
        }),
      ]);
      let value = await prisma.contactCustomFieldValue.findUniqueOrThrow({
        where: {
          contactId_definitionId: { contactId, definitionId: definition.id },
        },
      });
      assert.ok([1000, 2000].includes(value.valueNumber!));
      await prisma.contactCustomFieldValue.update({
        where: { id: value.id },
        data: { valueNumber: 5000, valueJson: 5000 },
      });
      await fields.fillContactValueIfEmpty(contactId, definition.id, {
        valueNumber: 1,
        valueJson: 1,
      });
      value = await prisma.contactCustomFieldValue.findUniqueOrThrow({
        where: { id: value.id },
      });
      assert.equal(value.valueNumber, 5000);
      await fields.upsertContactValue({
        contactId,
        definitionId: definition.id,
        value: { valueNumber: null },
      });
      value = await prisma.contactCustomFieldValue.findUniqueOrThrow({
        where: { id: value.id },
      });
      assert.equal(value.valueNumber, null);
      assert.equal(value.valueJson, null);
      await fields.fillContactValueIfEmpty(contactId, definition.id, {
        valueNumber: 3000,
        valueJson: 3000,
      });
      assert.equal(
        (
          await prisma.contactCustomFieldValue.findUniqueOrThrow({
            where: { id: value.id },
          })
        ).valueNumber,
        3000,
      );
    });
    it("prevents booking on a qualification result that changed after eligibility was checked", async () => {
      const row = await base();
      await calls.update(row.id, {
        qualificationResult: { doNotContact: true },
        updatedAt: row.updatedAt,
      });
      const result = await meetings.createIfAvailable(
        ctx,
        {
          contactId,
          calendarId: randomUUID(),
          agentCallId: row.id,
          scheduledAt: new Date(Date.now() + 86400_000),
          expectedQualificationUpdatedAt: row.updatedAt,
          expectedQualificationResult: null,
        },
        {} as never,
        null,
      );
      assert.equal(result, null);
      assert.equal(
        await prisma.meeting.count({ where: { organizationId } }),
        0,
      );
    });
    it("creates one campaign attempt from a claimed lead and settles retries once", async () => {
      const campaign = await prisma.campaign.create({
        data: {
          ...ctx,
          name: "AI qualification",
          status: "active",
          qualificationSettings: {
            agentId,
            configuredByUserId: userId,
            consentConfirmed: true,
          },
        },
      });
      const claimId = randomUUID();
      const lead = await prisma.campaignLead.create({
        data: {
          campaignId: campaign.id,
          contactId,
          status: "locked",
          lockedBy: claimId,
          lockedAt: new Date(),
        },
      });
      const created = await Promise.all(
        Array.from({ length: 8 }, () =>
          attempts.createQualificationAttempt(
            ctx,
            campaign.id,
            lead.id,
            claimId,
          ),
        ),
      );
      const attempt = created.find(Boolean)!;
      assert.equal(created.filter(Boolean).length, 1);
      assert.equal(attempt.agentSessionId, null);
      assert.match(attempt.qualificationKey!, /qualification-campaign:/);
      await prisma.callAttempt.update({
        where: { id: attempt.id },
        data: { status: "dialing" },
      });
      assert.equal(await attempts.markEndedIf(attempt.id), true);
      assert.equal(
        (
          await prisma.campaignLead.findUniqueOrThrow({
            where: { id: lead.id },
          })
        ).attempts,
        1,
      );
      const settled = await Promise.all(
        Array.from({ length: 8 }, () =>
          attempts.settleQualificationAttempt(attempt.id, {
            status: "queued",
            nextCallAt: new Date(Date.now() + 3600_000),
          }),
        ),
      );
      assert.equal(settled.filter(Boolean).length, 1);
      const saved = await prisma.campaignLead.findUniqueOrThrow({
        where: { id: lead.id },
      });
      assert.equal(saved.attempts, 1);
      assert.equal(saved.status, "queued");
      assert.equal(saved.lockedBy, null);
    });
    it("reopens a proven unsent attempt once without consuming another attempt or retiring a possible live call", async () => {
      const campaign = await prisma.campaign.create({
        data: {
          ...ctx,
          name: "Deferred preparation",
          status: "active",
          qualificationSettings: { agentId },
        },
      });
      const claimId = randomUUID();
      const lead = await prisma.campaignLead.create({
        data: {
          campaignId: campaign.id,
          contactId,
          status: "locked",
          lockedBy: claimId,
          lockedAt: new Date(),
        },
      });
      const attempt = (await attempts.createQualificationAttempt(
        ctx,
        campaign.id,
        lead.id,
        claimId,
      ))!;
      const row = await base();
      await calls.update(row.id, {
        status: "failed",
        idempotencyKey: attempt.qualificationKey,
      });
      await attempts.bindQualificationCall(attempt.id, row.id, null);
      const reopened = await Promise.all(
        Array.from({ length: 8 }, () =>
          attempts.reopenUnplacedQualificationAttempt(
            ctx,
            attempt.id,
            row.id,
            attempt.qualificationKey!,
          ),
        ),
      );
      assert.ok(reopened.some(Boolean));
      const saved = await prisma.callAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      });
      assert.equal(saved.status, "created");
      assert.equal(saved.qualificationAgentCallId, null);
      assert.equal(saved.attemptNumber, 1);
      assert.equal((await calls.findById(row.id))!.idempotencyKey, null);
      assert.equal(
        (
          await prisma.campaignLead.findUniqueOrThrow({
            where: { id: lead.id },
          })
        ).attempts,
        1,
      );
      await calls.update(row.id, {
        status: "initiating",
        idempotencyKey: attempt.qualificationKey,
      });
      assert.equal(
        await attempts.reopenUnplacedQualificationAttempt(
          ctx,
          attempt.id,
          row.id,
          attempt.qualificationKey!,
        ),
        false,
      );
      assert.equal(
        (await calls.findById(row.id))!.idempotencyKey,
        attempt.qualificationKey,
      );
      assert.equal(
        await attempts.reopenUnplacedQualificationAttempt(
          { userId: otherUserId, organizationId: otherOrganizationId },
          attempt.id,
          row.id,
          attempt.qualificationKey!,
        ),
        false,
      );
    });
    it("pages beyond the worker batch limits without skipping pending work", async () => {
      const rows = Array.from({ length: 51 }, () => ({
        campaignId: randomUUID(),
        leadId: randomUUID(),
        attemptId: randomUUID(),
      }));
      await prisma.campaign.createMany({
        data: rows.map(({ campaignId }) => ({
          id: campaignId,
          ...ctx,
          name: "Qualification batch",
          status: "active",
          qualificationSettings: { agentId },
        })),
      });
      await prisma.campaignLead.createMany({
        data: rows.map(({ campaignId, leadId }) => ({
          id: leadId,
          campaignId,
          contactId,
          status: "dialing",
        })),
      });
      await prisma.callAttempt.createMany({
        data: rows.map(({ campaignId, leadId, attemptId }) => ({
          id: attemptId,
          campaignId,
          campaignLeadId: leadId,
          agentUserId: userId,
          attemptNumber: 1,
          qualificationKey: `qualification-batch:${attemptId}`,
        })),
      });
      const campaigns = new CampaignRepository(prisma as never);
      for (const [list, expected, limit] of [
        [
          (afterId?: string) =>
            campaigns.listActiveQualificationCampaigns(25, afterId),
          rows.map((row) => row.campaignId),
          25,
        ],
        [
          (afterId?: string) =>
            attempts.listPendingQualificationAttempts(50, afterId),
          rows.map((row) => row.attemptId),
          50,
        ],
      ] as const) {
        const seen = new Set<string>();
        let cursor: string | undefined;
        let pages = 0;
        while (true) {
          const page = await list(cursor);
          if (!page.length) break;
          assert.ok(page.length <= limit);
          for (const row of page) {
            assert.ok(!seen.has(row.id));
            assert.ok(!cursor || row.id > cursor);
            seen.add(row.id);
          }
          cursor = page.at(-1)!.id;
          assert.ok(++pages < 100, "pagination must make progress");
        }
        assert.ok(pages > 1);
        for (const id of expected) assert.ok(seen.has(id));
      }
    });
    it("creates one follow-up callback per qualification under concurrent retries", async () => {
      const callbackRepo = new CallbackTaskRepository(prisma as never);
      const parent = await prisma.call.create({
        data: {
          ...ctx,
          contactId,
          fromNumber: "+14155550100",
          toNumber: "+14155550123",
          status: "completed",
        },
      });
      const row = await base();
      await calls.update(row.id, { callId: parent.id });
      const source = (await calls.findById(row.id))!;
      const input = {
        sourceCallId: row.id,
        expectedUpdatedAt: source.updatedAt,
        agentId,
        contactId,
        callId: parent.id,
        scheduledAt: new Date(Date.now() + 3600_000),
        key: `qualification:${row.id}:follow-up`,
        kind: "policy" as const,
      };
      await calls.update(row.id, {
        qualificationResult: { doNotContact: true },
        updatedAt: source.updatedAt,
      });
      await assert.rejects(
        () =>
          callbackRepo.createQualificationCallbackOnce(ctx, {
            ...input,
            expectedQualificationResult: null,
          }),
        /Qualification changed/,
      );
      await calls.update(row.id, {
        qualificationResult: Prisma.DbNull,
        updatedAt: source.updatedAt,
      });
      const callbacks = await Promise.all(
        Array.from({ length: 12 }, () =>
          callbackRepo.createQualificationCallbackOnce(ctx, input),
        ),
      );
      assert.equal(new Set(callbacks.map((c) => c.id)).size, 1);
      const callback = callbacks[0];
      assert.equal(callback.qualificationSourceCallId, row.id);
      await prisma.callbackTask.update({
        where: { id: callback.id },
        data: { scheduledAt: new Date(Date.now() - 60_000) },
      });
      assert.ok(
        !(await callbackRepo.findDue()).some((c) => c.id === callback.id),
      );
      assert.ok(
        (
          await callbackRepo.claimDueAgentCallbacks(
            new Date(),
            new Date(Date.now() + 60_000),
            10,
          )
        ).some((c) => c.id === callback.id),
      );
      await assert.rejects(() =>
        callbackRepo.createQualificationCallbackOnce(
          { userId: otherUserId, organizationId: otherOrganizationId },
          input,
        ),
      );
    });
    it("checks callback notice and lease with fresh time after acquiring dispatch locks", async () => {
      const callbackRepo = new CallbackTaskRepository(prisma as never);
      const parent = await prisma.call.create({
        data: {
          ...ctx,
          contactId,
          fromNumber: "+14155550100",
          toNumber: "+14155550123",
          status: "completed",
        },
      });
      const source = await base();
      await calls.update(source.id, { callId: parent.id });
      const current = (await calls.findById(source.id))!;
      const callback = await callbackRepo.createQualificationCallbackOnce(ctx, {
        sourceCallId: source.id,
        expectedUpdatedAt: current.updatedAt,
        agentId,
        contactId,
        callId: parent.id,
        scheduledAt: new Date(),
        key: `qualification:${source.id}:followup`,
        kind: "agreed",
      });
      const claimToken = randomUUID();
      await prisma.callbackTask.update({
        where: { id: callback.id },
        data: {
          status: "in_progress",
          claimToken,
          leaseExpiresAt: new Date(Date.now() + 60_000),
        },
      });
      const preparing = await base();
      let evaluatedAt: Date | undefined;
      let windowOpen = true;
      const input = {
        callbackId: callback.id,
        claimToken,
        sourceCallId: source.id,
        expectedSourceUpdatedAt: current.updatedAt,
        expectedQualificationResult: null,
        agentCallId: preparing.id,
        timezone: "UTC",
        now: new Date(),
        callingWindowOpen: (now: Date) => {
          evaluatedAt = now;
          return windowOpen;
        },
      };
      const locked = gate<number>();
      const unlock = gate<void>();
      const started = gate<number>();
      const blocker = prisma.$transaction(async (tx) => {
        const [backend] = await tx.$queryRaw<
          Array<{ pid: number }>
        >`SELECT pg_backend_pid() AS pid`;
        await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "id" = ${contactId}::uuid FOR NO KEY UPDATE`;
        locked.release(backend.pid);
        await unlock.wait;
      });
      const fenced = new CallbackTaskRepository({
        $transaction: (
          run: (tx: Prisma.TransactionClient) => Promise<unknown>,
        ) =>
          prisma.$transaction(async (tx) => {
            const [backend] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            started.release(backend.pid);
            return run(tx);
          }),
      } as never);
      let dispatch: Promise<unknown> | undefined;
      try {
        const blockerPid = await locked.wait;
        assert.equal(input.callingWindowOpen(input.now), true);
        dispatch = fenced.commitQualificationDispatch(ctx, input);
        await waitForBlocker(prisma, await started.wait, blockerPid);
        windowOpen = false;
      } finally {
        unlock.release();
        await Promise.allSettled([blocker, dispatch]);
      }
      await blocker;
      assert.equal(await dispatch, "defer");
      assert.ok(evaluatedAt && evaluatedAt.getTime() > input.now.getTime());
      assert.equal(
        (
          await prisma.callbackTask.findUniqueOrThrow({
            where: { id: callback.id },
          })
        ).dispatchCommittedAt,
        null,
      );
      await prisma.callbackTask.update({
        where: { id: callback.id },
        data: { leaseExpiresAt: new Date(1) },
      });
      assert.equal(
        await callbackRepo.commitQualificationDispatch(ctx, {
          ...input,
          callingWindowOpen: () => true,
        }),
        "defer",
      );
      await prisma.callbackTask.update({
        where: { id: callback.id },
        data: { leaseExpiresAt: new Date(Date.now() + 60_000) },
      });
      assert.equal(
        await callbackRepo.commitQualificationDispatch(ctx, {
          ...input,
          callingWindowOpen: () => true,
        }),
        "committed",
      );
      const committed = await prisma.callbackTask.findUniqueOrThrow({
        where: { id: callback.id },
      });
      assert.ok(committed.dispatchCommittedAt!.getTime() > input.now.getTime());
      await prisma.callbackTask.update({
        where: { id: callback.id },
        data: { status: "completed" },
      });
      await calls.update(preparing.id, { status: "completed" });
    });
    it("returns a retired unplaced lead to the queue once without spending an attempt", async () => {
      const campaign = await prisma.campaign.create({
        data: {
          ...ctx,
          name: "Reauthorized campaign",
          status: "active",
          qualificationSettings: {
            agentId,
            configuredByUserId: userId,
            consentConfirmed: true,
          },
        },
      });
      const claimId = randomUUID();
      const lead = await prisma.campaignLead.create({
        data: {
          campaignId: campaign.id,
          contactId,
          status: "locked",
          lockedBy: claimId,
          lockedAt: new Date(),
        },
      });
      const first = (await attempts.createQualificationAttempt(
        ctx,
        campaign.id,
        lead.id,
        claimId,
      ))!;
      const retired = await Promise.all(
        Array.from({ length: 8 }, () =>
          attempts.retireUnplacedQualificationAttempt(
            ctx,
            first.id,
            first.qualificationKey!,
          ),
        ),
      );
      assert.equal(retired.filter(Boolean).length, 1);
      let placed = false;
      assert.equal(
        await attempts.withQualificationPlacementFence(
          ctx,
          first.id,
          first.qualificationKey!,
          async () => {
            placed = true;
          },
        ),
        null,
      );
      assert.equal(placed, false);
      const rejectedCall = await base();
      assert.equal(
        (await attempts.bindQualificationCall(first.id, rejectedCall.id, null))
          .count,
        0,
      );
      const queued = await prisma.campaignLead.findUniqueOrThrow({
        where: { id: lead.id },
      });
      assert.equal(queued.status, "queued");
      assert.equal(queued.attempts, 0);
      assert.equal(queued.lockedBy, null);
      assert.equal(
        await attempts.isPendingQualificationAttempt(
          ctx,
          first.id,
          first.qualificationKey!,
        ),
        false,
      );
      const nextClaim = randomUUID();
      await prisma.campaignLead.update({
        where: { id: lead.id },
        data: { status: "locked", lockedBy: nextClaim, lockedAt: new Date() },
      });
      const next = (await attempts.createQualificationAttempt(
        ctx,
        campaign.id,
        lead.id,
        nextClaim,
      ))!;
      assert.equal(next.attemptNumber, 1);
      assert.notEqual(next.qualificationKey, first.qualificationKey);
      const preparing = await base();
      await calls.update(preparing.id, {
        idempotencyKey: next.qualificationKey,
      });
      assert.equal(
        await attempts.retireUnplacedQualificationAttempt(
          ctx,
          next.id,
          next.qualificationKey!,
        ),
        false,
      );
      assert.equal(
        (
          await prisma.campaignLead.findUniqueOrThrow({
            where: { id: lead.id },
          })
        ).status,
        "dialing",
      );
    });
    it("fences retirement across the key check and provider placement window", async () => {
      const campaign = await prisma.campaign.create({
        data: {
          ...ctx,
          name: "Placement fence",
          status: "active",
          qualificationSettings: { agentId },
        },
      });
      const claimId = randomUUID();
      const lead = await prisma.campaignLead.create({
        data: {
          campaignId: campaign.id,
          contactId,
          status: "locked",
          lockedBy: claimId,
          lockedAt: new Date(),
        },
      });
      const attempt = (await attempts.createQualificationAttempt(
        ctx,
        campaign.id,
        lead.id,
        claimId,
      ))!;
      const placementPid = gate<number>();
      const retirementPid = gate<number>();
      const checked = gate<void>();
      const place = gate<void>();
      const observed = (signal: ReturnType<typeof gate<number>>) =>
        new CallAttemptRepository({
          $transaction: (
            run: (tx: Prisma.TransactionClient) => Promise<unknown>,
            options?: object,
          ) =>
            prisma.$transaction(async (tx) => {
              const [backend] = await tx.$queryRaw<
                Array<{ pid: number }>
              >`SELECT pg_backend_pid() AS pid`;
              signal.release(backend.pid);
              return run(tx);
            }, options),
        } as never);
      let requests = 0;
      const placement = observed(placementPid).withQualificationPlacementFence(
        ctx,
        attempt.id,
        attempt.qualificationKey!,
        async () => {
          assert.equal(
            await calls.findByIdempotencyKey(attempt.qualificationKey!),
            null,
          );
          assert.equal(
            await attempts.isPendingQualificationAttempt(
              ctx,
              attempt.id,
              attempt.qualificationKey!,
            ),
            true,
          );
          checked.release();
          await place.wait;
          const call = await base();
          await calls.update(call.id, {
            idempotencyKey: attempt.qualificationKey,
          });
          requests++;
        },
      );
      let retirement: Promise<boolean> | undefined;
      try {
        await checked.wait;
        retirement = observed(retirementPid).retireUnplacedQualificationAttempt(
          ctx,
          attempt.id,
          attempt.qualificationKey!,
        );
        await waitForBlocker(
          prisma,
          await retirementPid.wait,
          await placementPid.wait,
        );
      } finally {
        place.release();
        await Promise.allSettled([placement, retirement]);
      }
      await placement;
      assert.equal(await retirement, false);
      assert.equal(requests, 1);
      assert.equal(
        (
          await prisma.callAttempt.findUniqueOrThrow({
            where: { id: attempt.id },
          })
        ).status,
        "created",
      );
    });
    it("conditionally publishes sync state and retains insights until pinned extraction completes", async () => {
      const agents = new AiVoiceAgentRepository(prisma as never);
      const agent = await prisma.aiVoiceAgent.create({
        data: {
          ...ctx,
          name: "Version fence",
          type: "lead_qualification",
          qualificationVersion: 2,
          analysisSettings: { insightIds: { qualification: "v2" } },
          status: "active",
        },
      });
      assert.equal(
        await agents.updateIfQualificationVersion(ctx, agent.id, 1, {
          status: "error",
          analysisSettings: { insightIds: { qualification: "v1" } },
        }),
        null,
      );
      assert.equal(
        (await agents.findByIdForOwner(ctx, agent.id))?.status,
        "active",
      );
      const retired = [{ insightGroupId: "group", insightId: "v1" }];
      await agents.retainRetiredQualificationInsights(ctx, agent.id, [
        { insightGroupId: "group", insightId: "unpublished" },
      ]);
      await agents.updateIfQualificationVersion(ctx, agent.id, 2, {
        analysisSettings: {
          insightIds: { qualification: "v2" },
          retiredQualificationInsights: retired,
        },
      });
      const merged = (await agents.findByIdForOwner(ctx, agent.id))!
        .analysisSettings as {
        retiredQualificationInsights: Array<{ insightId: string }>;
      };
      assert.ok(
        merged.retiredQualificationInsights.some(
          (item) => item.insightId === "unpublished",
        ),
      );
      assert.ok(
        (await agents.listWithRetiredQualificationInsights()).some(
          (row) => row.id === agent.id,
        ),
      );
      const parent = await prisma.call.create({
        data: {
          ...ctx,
          fromNumber: "+14155550100",
          toNumber: "+14155550123",
          startedAt: new Date(),
        },
      });
      const call = await base();
      await calls.update(call.id, {
        agentId: agent.id,
        callId: parent.id,
        status: "completed",
        qualificationSnapshot: { insightIds: { qualification: "v1" } },
      });
      assert.equal(
        await agents.hasPendingQualificationInsight(agent.id, "v1"),
        true,
      );
      await calls.update(call.id, { qualificationCompletedAt: new Date() });
      assert.equal(
        await agents.hasPendingQualificationInsight(agent.id, "v1"),
        false,
      );
      await calls.update(call.id, {
        status: "voicemail",
        qualificationCompletedAt: null,
        providerConversationId: null,
        createdAt: new Date(Date.now() - 24 * 3600_000),
      });
      assert.ok(
        !(
          await calls.listPendingQualificationAnalysis(
            50,
            new Date(Date.now() - 3600_000),
            new Date(Date.now() - 15 * 60_000),
          )
        ).some((candidate) => candidate.id === call.id),
        "queue age must not replace the actual placement time",
      );
      await prisma.call.update({
        where: { id: parent.id },
        data: { endedAt: new Date(Date.now() - 24 * 3600_000) },
      });
      assert.equal(
        await agents.hasPendingQualificationInsight(agent.id, "v1"),
        true,
      );
      assert.ok(
        (await calls.listPendingQualificationAnalysis(50, new Date())).some(
          (candidate) => candidate.id === call.id,
        ),
      );
    });
    it("serializes the provider mutation with configuration saves and refuses stale writes", async () => {
      const agents = new AiVoiceAgentRepository(prisma as never);
      const agent = await prisma.aiVoiceAgent.create({
        data: {
          ...ctx,
          name: "Provider write fence",
          type: "lead_qualification",
          qualificationVersion: 3,
          analysisSettings: { insightIds: { qualification: "v3" } },
        },
      });
      let writes = 0;
      await agents.withQualificationSyncFence(
        ctx,
        agent.id,
        2,
        "v2",
        async () => {
          writes++;
        },
      );
      assert.equal(writes, 0);
      const writing = gate<void>(),
        release = gate<void>(),
        providerPid = gate<number>(),
        savePid = gate<number>();
      const fenced = new AiVoiceAgentRepository({
        $transaction: (
          run: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: object,
        ) =>
          prisma.$transaction(async (tx) => {
            const [backend] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            providerPid.release(backend.pid);
            return run(tx);
          }, options),
      } as never);
      const provider = fenced.withQualificationSyncFence(
        ctx,
        agent.id,
        3,
        "v3",
        async () => {
          writing.release();
          await release.wait;
          writes++;
        },
      );
      let save: Promise<unknown> | undefined;
      try {
        await writing.wait;
        save = prisma.$transaction(async (tx) => {
          const [backend] = await tx.$queryRaw<
            Array<{ pid: number }>
          >`SELECT pg_backend_pid() AS pid`;
          savePid.release(backend.pid);
          return tx.aiVoiceAgent.update({
            where: { id: agent.id },
            data: { qualificationVersion: 4 },
          });
        });
        await waitForBlocker(
          prisma,
          await savePid.wait,
          await providerPid.wait,
        );
      } finally {
        release.release();
        await Promise.allSettled([provider, save]);
      }
      await provider;
      await save;
      assert.equal(writes, 1);
      assert.equal(
        (await agents.findByIdForOwner(ctx, agent.id))!.qualificationVersion,
        4,
      );
    });
    it("publishes one insight winner when concurrent resyncs use the same version", async () => {
      const agents = new AiVoiceAgentRepository(prisma as never);
      const agent = await prisma.aiVoiceAgent.create({
        data: {
          ...ctx,
          name: "Same-version sync",
          type: "lead_qualification",
          qualificationVersion: 3,
          analysisSettings: {
            insightIds: { qualification: "v2" },
            qualificationInsightVersion: 2,
          },
        },
      });
      const results = await Promise.all(
        ["v3-a", "v3-b"].map((insightId) =>
          agents.updateIfQualificationVersion(
            ctx,
            agent.id,
            3,
            {
              analysisSettings: {
                insightIds: { qualification: insightId },
                qualificationInsightVersion: 3,
              },
            },
            "v2",
          ),
        ),
      );
      assert.equal(results.filter(Boolean).length, 1);
      assert.deepEqual(
        (await agents.findByIdForOwner(ctx, agent.id))!.analysisSettings,
        results.find(Boolean)!.analysisSettings,
      );
    });
    it("rejects a stale insight pin after waiting for a newer configuration to commit", async () => {
      const agent = await prisma.aiVoiceAgent.create({
        data: {
          ...ctx,
          name: "Pin admission",
          type: "lead_qualification",
          qualificationVersion: 1,
          analysisSettings: {
            insightIds: { qualification: "v1" },
            qualificationInsightVersion: 1,
          },
        },
      });
      const input = {
        agentId: agent.id,
        ...ctx,
        toNumber: "+14155550123",
        fromNumber: "+14155550100",
        qualificationSnapshot: {
          version: 1,
          insightIds: { qualification: "v1" },
        },
      };
      assert.ok(await calls.create(input));
      const locked = gate<number>(),
        unlock = gate<void>(),
        started = gate<number>();
      const save = prisma.$transaction(async (tx) => {
        const [backend] = await tx.$queryRaw<
          Array<{ pid: number }>
        >`SELECT pg_backend_pid() AS pid`;
        await tx.aiVoiceAgent.update({
          where: { id: agent.id },
          data: {
            qualificationVersion: 2,
            analysisSettings: {
              insightIds: { qualification: "v2" },
              qualificationInsightVersion: 2,
            },
          },
        });
        locked.release(backend.pid);
        await unlock.wait;
      });
      const admitting = new AiVoiceAgentCallRepository({
        $transaction: (
          run: (tx: Prisma.TransactionClient) => Promise<unknown>,
        ) =>
          prisma.$transaction(async (tx) => {
            const [backend] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            started.release(backend.pid);
            return run(tx);
          }),
      } as never);
      let admission: Promise<unknown> | undefined;
      try {
        const blockerPid = await locked.wait;
        admission = admitting.create(input);
        await waitForBlocker(prisma, await started.wait, blockerPid);
      } finally {
        unlock.release();
        await Promise.allSettled([save, admission]);
      }
      await save;
      await assert.rejects(admission!, /Qualification configuration changed/);
      assert.equal(
        await prisma.aiVoiceAgentCall.count({ where: { agentId: agent.id } }),
        1,
      );
    });
    it("atomically excludes external numbers from qualification campaigns during racing edits", async () => {
      const carrier = await prisma.externalCarrier.create({
        data: { ...ctx, name: "Test carrier" },
      });
      const endpoint = await prisma.externalSipEndpoint.create({
        data: {
          carrierId: carrier.id,
          organizationId,
          extension: "test",
          proxy: "example.test",
          sipUsername: "fixture",
          sipPasswordEncrypted: "test-only-fixture",
        },
      });
      const number = await prisma.externalPhoneNumber.create({
        data: {
          endpointId: endpoint.id,
          organizationId,
          phoneNumber: "+14155550101",
        },
      });
      const campaign = await prisma.campaign.create({
        data: { ...ctx, name: "Concurrent configuration", status: "active" },
      });
      const edits = await Promise.allSettled([
        prisma.campaign.update({
          where: { id: campaign.id },
          data: { qualificationSettings: { agentId } },
        }),
        prisma.campaign.update({
          where: { id: campaign.id },
          data: { externalNumberId: number.id },
        }),
      ]);
      assert.equal(edits.filter((r) => r.status === "fulfilled").length, 1);
      const rejected = edits.find(
        (r) => r.status === "rejected",
      ) as PromiseRejectedResult;
      assert.ok(rejected.reason instanceof Error);
      assert.match(rejected.reason.message, /23514/);
      assert.match(
        rejected.reason.message,
        /Campaign_qualification_ringee_number/,
      );
      const saved = await prisma.campaign.findUniqueOrThrow({
        where: { id: campaign.id },
      });
      assert.ok(!saved.qualificationSettings || !saved.externalNumberId);
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { externalNumberId: null, qualificationSettings: { agentId } },
      });
      assert.ok(
        !(
          await new CampaignRepository(prisma as never).findActiveForDialer()
        ).some((row) => row.id === campaign.id),
      );
    });
    it("scopes qualification analytics and filters to the current organization", async () => {
      const before = await calls.qualificationAnalytics(ctx, {});
      const live = await base();
      await calls.update(live.id, {
        qualificationResult: { qualified: true },
        qualificationStatus: "in_progress",
      });
      const metrics = await calls.qualificationAnalytics(ctx, {});
      assert.ok(metrics.totalCalls > 0);
      assert.equal(metrics.qualified, before.qualified);
      assert.ok(metrics.qualifiedMeetings <= metrics.qualified);
      const foreign = await calls.qualificationAnalytics(
        { userId: otherUserId, organizationId: otherOrganizationId },
        {},
      );
      assert.equal(foreign.totalCalls, 0);
      const [count] = await calls.listQualifications(
        { userId: otherUserId, organizationId: otherOrganizationId },
        { page: 1, limit: 20 },
      );
      assert.equal(count, 0);
    });
  },
);
