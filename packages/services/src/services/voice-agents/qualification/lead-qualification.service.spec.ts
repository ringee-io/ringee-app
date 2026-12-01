import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AiVoiceAgentCall } from "@ringee/database";
import type {
  LeadQualificationResult,
  OwnershipContext,
} from "@ringee/platform";
import { LeadQualificationService } from "./lead-qualification.service";
import { qualificationTemplate } from "./qualification-templates";

const ctx: OwnershipContext = { userId: "owner", organizationId: "org" };
const confirmed = (questionId: string, value: unknown) => ({
  questionId,
  value,
  confidence: "confirmed",
  evidence: "Explicitly said by the prospect.",
  semantic: [],
});
function harness(
  options: {
    reached?: boolean;
    pendingAnswer?: boolean;
    admin?: boolean;
    dnc?: boolean;
    foreignTag?: boolean;
    callbackStatus?: string;
  } = {},
) {
  const config = qualificationTemplate("basic");
  config.scheduling.enabled = true;
  let row = {
    id: "agent-call",
    agentId: "agent",
    userId: "owner",
    organizationId: "org",
    callId: "call",
    contactId: "contact",
    toNumber: "+14155550123",
    status:
      options.reached === false && !options.pendingAnswer
        ? "no_answer"
        : "in_progress",
    outcome: null,
    qualificationSnapshot: {
      version: 1,
      authorizedByUserId: "owner",
      config,
      insightIds: { qualification: "qualification-insight" },
    },
    qualificationAnswers: [],
    qualificationResult: null,
    qualificationCompletedAt: null,
    qualificationOverrides: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as unknown as AiVoiceAgentCall;
  const events: unknown[] = [],
    journal = new Map<
      string,
      {
        id: string;
        actionId: string;
        configuration: object;
        status: string;
        attempts: number;
      }
    >();
  let suppressed = 0,
    tagWrites = 0,
    mappings = 0;
  let queue = Promise.resolve();
  const calls = {
    updateQualification: async (
      _ctx: OwnershipContext,
      id: string,
      derive: (r: AiVoiceAgentCall) => {
        data: object;
        actions?: Array<{ id: string; configuration: object }>;
        doNotContact?: boolean;
      } | null,
    ) => {
      let release!: () => void;
      const previous = queue;
      queue = new Promise<void>((r) => {
        release = r;
      });
      await previous;
      try {
        if (_ctx.organizationId !== row.organizationId || id !== row.id)
          return null;
        const change = derive(row);
        if (change) {
          row = { ...row, ...change.data, updatedAt: new Date() };
          if (change.doNotContact) suppressed++;
          for (const a of change.actions ?? [])
            if (!journal.has(a.id))
              journal.set(a.id, {
                id: a.id,
                actionId: a.id,
                configuration: a.configuration,
                status: "pending",
                attempts: 0,
              });
        }
        return { ...row };
      } finally {
        release();
      }
    },
    listQualificationActions: async () => [...journal.values()],
    claimQualificationAction: async (id: string) => {
      const a = journal.get(id)!;
      if (a.status !== "pending" && a.status !== "failed") return null;
      a.status = "running";
      a.attempts++;
      return { ...a };
    },
    finishQualificationAction: async (
      id: string,
      claim: { status: string; attempts: number },
      status: string,
    ) => {
      const current = journal.get(id)!;
      if (
        current.status === claim.status &&
        current.attempts === claim.attempts
      )
        current.status = status;
    },
    listPendingQualificationAnalysis: async () =>
      row.qualificationAnalysis && !row.qualificationCompletedAt ? [row] : [],
    listPendingQualificationCalls: async () => [],
    listQualificationHistory: async () => [row],
    listQualifications: async () => [0, []],
    qualificationAnalytics: async () => ({
      totalCalls: 4,
      contactsReached: 3,
      completed: 3,
      qualified: 1,
      meetingsBooked: 2,
      qualifiedMeetings: 1,
      totalCost: 8,
      classifications: [],
      disqualificationReasons: [],
      objections: [],
    }),
  };
  const service = new LeadQualificationService(
    calls as never,
    {
      findByIdForOwner: async () => ({ id: "agent", deletedAt: null }),
    } as never,
    {
      getContactById: async () => ({
        id: "contact",
        name: "Prospect",
        phoneNumber: row.toNumber,
        email: null,
        company: null,
        doNotCall: false,
      }),
    } as never,
    {
      listDefinitions: async () => [],
      listContactValues: async () => [],
      fillContactValueIfEmpty: async () => {
        mappings++;
      },
    } as never,
    {
      findByIdForOwner: async () => (options.foreignTag ? null : { id: "tag" }),
      assignToContact: async () => {
        tagWrites++;
      },
    } as never,
    { get: async () => ({}), addContacts: async () => ({}) } as never,
    {
      assertCampaignForLeadWrite: async () => ({}),
      addContactToCampaign: async () => ({}),
    } as never,
    {
      isWorkspaceAdmin: async () => options.admin !== false,
      isWorkspaceMember: async () => true,
    } as never,
    {
      isOnDNC: async () => options.dnc || suppressed > 0,
      publishDncCreated: () => {},
    } as never,
    {
      createOnce: async () => {
        suppressed++;
        return {};
      },
    } as never,
    {
      enqueue: async (input: unknown) => {
        assert.ok(
          row.qualificationCompletedAt,
          "events must follow persistence",
        );
        events.push(input);
      },
    } as never,
    { notify: async () => ({ delivered: true, duplicate: false }) } as never,
    { previousInteractions: async () => "" } as never,
    {
      findById: async () => ({
        answeredAt: options.reached === false ? null : new Date(),
      }),
    } as never,
    undefined,
    {
      findQualificationCallback: async () =>
        options.callbackStatus ? { status: options.callbackStatus } : null,
    } as never,
  );
  const complete = service.complete.bind(service);
  service.complete = (call, raw) =>
    complete(call, {
      conversationStatus: "reached",
      configurationVersion: 1,
      ...(raw as object),
    });
  return {
    service,
    config,
    options,
    call: () => row,
    events,
    journal,
    counts: () => ({ suppressed, tagWrites, mappings }),
  };
}

describe("qualification service safety and reconciliation", () => {
  it("retains final analysis until answer evidence arrives and reconciles on sweep", async () => {
    const h = harness({ reached: false, pendingAnswer: true });
    await h.service.complete(h.call(), {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    assert.equal(h.call().qualificationCompletedAt, null);
    assert.ok(h.call().qualificationAnalysis);
    assert.equal(h.events.length, 0);
    h.options.reached = true;
    await h.service.sweep();
    assert.ok(h.call().qualificationCompletedAt);
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .classificationId,
      "hot",
    );
  });
  it("ignores a stale extraction entirely before accepting the pinned version", async () => {
    const h = harness();
    await h.service.collect(ctx, h.call(), {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    await h.service.complete(h.call(), {
      configurationVersion: 0,
      conversationStatus: "wrong_number",
    });
    assert.equal(h.call().qualificationCompletedAt, null);
    assert.equal(h.events.length, 0);
    await h.service.complete(h.call(), {});
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .classificationId,
      "hot",
    );
  });
  it("preserves completed facts when DNC arrives late and ignores its replay", async () => {
    const h = harness();
    h.call().meetingId = "meeting";
    await h.service.complete(h.call(), {
      summary: "Booked after discussing missed calls.",
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    const before = h.call()
      .qualificationResult as unknown as LeadQualificationResult;
    await h.service.collect(ctx, h.call(), { doNotContact: true });
    const after = h.call()
      .qualificationResult as unknown as LeadQualificationResult;
    assert.equal(after.summary, before.summary);
    assert.equal(after.meetingStatus, "booked");
    assert.equal(after.followUpStatus, before.followUpStatus);
    assert.deepEqual(after.answers, before.answers);
    assert.equal(after.doNotContact, true);
    assert.equal(after.status, "disqualified");
    const revision = h.call().updatedAt;
    await h.service.collect(ctx, h.call(), { doNotContact: true });
    assert.equal(h.call().updatedAt, revision);
  });
  it("does not treat an answered wrong-number call as a qualified prospect", async () => {
    const h = harness();
    await h.service.complete(h.call(), {
      conversationStatus: "wrong_number",
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .status,
      "incomplete",
    );
    assert.equal(h.counts().mappings, 0);
  });
  it("executes explicitly configured incomplete actions only after reaching the prospect", async () => {
    for (const reached of [true, false]) {
      const h = harness({ reached });
      h.config.actions = [
        {
          id: "incomplete-tag",
          type: "add_tag",
          classificationId: "incomplete",
          targetId: "tag",
        },
      ];
      await h.service.complete(h.call(), {
        answers: [confirmed("need", "A confirmed partial answer")],
      });
      assert.equal(h.counts().tagWrites, reached ? 1 : 0);
    }
  });
  it("calculates meeting conversion from bookings among qualified results", async () => {
    const h = harness();
    const metrics = await h.service.analytics(ctx, {});
    assert.equal(metrics.meetingsBooked, 2);
    assert.equal(metrics.meetingConversionRate, 100);
    assert.equal(metrics.costPerBookedMeeting, 4);
  });
  it("calculates a real-time decision before a meeting can be offered", async () => {
    const h = harness();
    const before = await h.service.collect(ctx, h.call(), {
      answers: [confirmed("need", "We need reliable calls")],
    });
    assert.equal(before.meetingEligible, false);
    const after = await h.service.collect(ctx, h.call(), {
      answers: [confirmed("interest", true)],
    });
    assert.equal(after.meetingEligible, true);
    assert.equal(h.call().qualificationCompletedAt, null);
    assert.equal(h.events.length, 0);
  });
  it("reconciles final extraction without erasing confirmed live answers", async () => {
    const h = harness();
    await h.service.collect(ctx, h.call(), {
      answers: [
        confirmed("need", "Missed customer calls"),
        confirmed("interest", true),
      ],
    });
    await h.service.complete(h.call(), {
      answers: [{ ...confirmed("need", null), confidence: "unknown" }],
      summary: "A clear business need.",
      score: 0,
      classification: "cold",
    });
    const result = h.call()
      .qualificationResult as unknown as LeadQualificationResult;
    assert.equal(result.score, 100);
    assert.equal(result.classificationId, "hot");
    assert.equal(
      result.answers.find((a) => a.questionId === "need")!.value,
      "Missed customer calls",
    );
  });
  it("serializes concurrent final analysis and executes each configured action once", async () => {
    const h = harness();
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "hot",
        type: "add_tag",
        targetId: "tag",
      },
    ];
    const body = {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    };
    await Promise.all(
      Array.from({ length: 12 }, () => h.service.complete(h.call(), body)),
    );
    assert.equal(h.counts().tagWrites, 1);
    assert.equal(h.events.length, 2);
    assert.equal(h.journal.size, 3);
  });
  it("keeps no-answer and wrong-number results incomplete without executing lead actions", async () => {
    const h = harness({ reached: false });
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "cold",
        type: "add_tag",
        targetId: "tag",
      },
    ];
    await h.service.complete(h.call(), { answers: [] });
    const result = h.call()
      .qualificationResult as unknown as LeadQualificationResult;
    assert.equal(result.score, null);
    assert.equal(result.classificationId, "incomplete");
    assert.equal(h.counts().tagWrites, 0);
  });
  it("persists DNC during collection and blocks all scheduling", async () => {
    const h = harness();
    await h.service.collect(ctx, h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
      doNotContact: true,
    });
    assert.ok(h.counts().suppressed > 0);
    await assert.rejects(
      () => h.service.assertMeetingAllowed(ctx, h.call()),
      /qualification|contact/i,
    );
    await h.service.complete(h.call(), { answers: [], doNotContact: false });
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .doNotContact,
      true,
    );
  });
  it("DNC overrides configured campaign, tag and notification actions", async () => {
    const h = harness({ dnc: true });
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "hot",
        type: "add_tag",
        targetId: "tag",
      },
    ];
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.equal(h.counts().tagWrites, 0);
    assert.equal(h.journal.get("tag-action")!.status, "skipped");
  });
  it("revalidates linked action IDs at execution time", async () => {
    const h = harness({ foreignTag: true });
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "hot",
        type: "add_tag",
        targetId: "foreign",
      },
    ];
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.equal(h.counts().tagWrites, 0);
    assert.equal(h.journal.get("tag-action")!.status, "failed");
  });
  it("requires current administrator authority for changes and automation", async () => {
    const h = harness({ admin: false });
    await assert.rejects(
      () => h.service.validateConfig(ctx, h.config),
      /administrator/,
    );
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "hot",
        type: "add_tag",
        targetId: "tag",
      },
    ];
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.equal(h.counts().tagWrites, 0);
  });
  it("runs configured suppression before enrollment or tags regardless of action order", async () => {
    const h = harness();
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "hot",
        type: "add_tag",
        targetId: "tag",
      },
      { id: "suppress", classificationId: "hot", type: "do_not_contact" },
    ];
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.ok(h.counts().suppressed > 0);
    assert.equal(h.counts().tagWrites, 0);
    assert.equal(h.journal.get("suppress")?.status, "completed");
    assert.equal(h.journal.get("tag-action")?.status, "skipped");
  });
  it("withdraws configured suppression when its administrator loses authority", async () => {
    const h = harness({ admin: false });
    h.config.actions = [
      { id: "suppress", classificationId: "hot", type: "do_not_contact" },
    ];
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.equal(h.counts().suppressed, 0);
    assert.equal(h.journal.get("suppress")?.status, "skipped");
  });
  it("preserves a completed action's audit state after a classification override", async () => {
    const h = harness();
    h.config.actions = [
      {
        id: "tag-action",
        classificationId: "hot",
        type: "add_tag",
        targetId: "tag",
      },
    ];
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.equal(h.journal.get("tag-action")?.status, "completed");
    await h.service.override(ctx, h.call().id, "warm", "Reviewed by sales.");
    assert.equal(h.journal.get("tag-action")?.status, "completed");
    assert.equal(h.counts().tagWrites, 1);
  });
  it("requires a persisted callback before reporting follow-up as scheduled", async () => {
    const h = harness();
    h.call().outcome = "callback_requested";
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .followUpStatus,
      "not_scheduled",
    );
    const actual = harness({ callbackStatus: "scheduled" });
    await actual.service.complete(actual.call(), { answers: [] });
    assert.equal(
      (actual.call().qualificationResult as unknown as LeadQualificationResult)
        .followUpStatus,
      "scheduled",
    );
    const cancelled = harness({ callbackStatus: "cancelled" });
    await cancelled.service.complete(cancelled.call(), { answers: [] });
    assert.equal(
      (
        cancelled.call()
          .qualificationResult as unknown as LeadQualificationResult
      ).followUpStatus,
      "not_scheduled",
    );
  });
  it("test mode cannot book a production meeting", async () => {
    const h = harness();
    await assert.rejects(
      () => h.service.assertMeetingAllowed(ctx, null),
      /Test mode/,
    );
    const preview = await h.service.simulation(ctx, {
      config: h.config,
      answers: [confirmed("need", "Test"), confirmed("interest", true)],
    });
    assert.equal(preview.preview, true);
    assert.equal(h.counts().tagWrites, 0);
    assert.equal(h.events.length, 0);
  });
  it("requires minimum notice and an explicitly eligible result", async () => {
    const h = harness();
    await h.service.collect(ctx, h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    await assert.rejects(
      () => h.service.assertMeetingAllowed(ctx, h.call(), new Date()),
      /notice/,
    );
    assert.ok(
      await h.service.assertMeetingAllowed(
        ctx,
        h.call(),
        new Date(Date.now() + 2 * 3600_000),
      ),
    );
  });
  it("manual overrides keep score, append an audit entry and emit only an updated event", async () => {
    const h = harness();
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Good fit"), confirmed("interest", true)],
    });
    const result = await h.service.override(
      ctx,
      h.call().id,
      "warm",
      "Salesperson verified a later purchasing date.",
    );
    assert.equal(result.score, 100);
    assert.equal(result.classificationId, "warm");
    assert.equal(
      (h.call().qualificationOverrides as unknown as unknown[]).length,
      1,
    );
    assert.equal(h.events.length, 3);
    assert.equal(
      (h.events[2] as { eventEnum: string }).eventEnum,
      "lead_qualification_updated",
    );
    assert.equal(h.counts().tagWrites, 0);
  });
  it("does not apply extraction from a newer configuration to a historical call", async () => {
    const h = harness();
    await h.service.complete(h.call(), {
      configurationVersion: 2,
      answers: [confirmed("need", "A need"), confirmed("interest", true)],
    });
    assert.equal(h.call().qualificationResult, null);
    assert.equal(h.call().qualificationCompletedAt, null);
  });
  it("does not overwrite live confirmations with conflicting final extraction", async () => {
    const h = harness();
    await h.service.collect(ctx, h.call(), {
      answers: [
        confirmed("need", "We need calls"),
        confirmed("interest", true),
      ],
    });
    await h.service.complete(h.call(), {
      answers: [confirmed("interest", false)],
    });
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .score,
      100,
    );
  });
  it("cannot apply an override across organizations", async () => {
    const h = harness();
    await h.service.complete(h.call(), { answers: [] });
    await assert.rejects(
      () =>
        h.service.override(
          { ...ctx, organizationId: "other" },
          h.call().id,
          "hot",
          "Attempted cross-tenant override",
        ),
      /not found/,
    );
  });
});
