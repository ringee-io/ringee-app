import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  AiVoiceAgentCall,
  AiVoiceAgentCallRepository,
} from "@ringee/database";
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
    answerDuringCallback?: boolean;
    afterEventClaim?: () => Promise<void>;
    telephonyStartedAt?: Date;
  } = {},
) {
  const config = qualificationTemplate("basic");
  config.scheduling.enabled = true;
  config.questions.find((q) => q.id === "need")!.contactFieldId =
    "11111111-1111-4111-8111-111111111111";
  const contactFields = new Map<string, unknown>([
    ["11111111-1111-4111-8111-111111111111", null],
  ]);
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
      derive: Parameters<AiVoiceAgentCallRepository["updateQualification"]>[2],
      read: { includeTelephony?: boolean } = {},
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
        const change = derive(
          row,
          read.includeTelephony
            ? {
                answeredAt: options.reached === false ? null : new Date(),
                endedAt: null,
                startedAt: options.telephonyStartedAt ?? row.createdAt,
              }
            : null,
        );
        if (change) {
          row = { ...row, ...(change.data as object), updatedAt: new Date() };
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
    findByIdForOwner: async () => ({ ...row }),
    claimQualificationAction: async (id: string) => {
      const a = journal.get(id)!;
      if (a.status !== "pending" && a.status !== "failed") return null;
      a.status = "running";
      a.attempts++;
      if (id === "system:events") await options.afterEventClaim?.();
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
    listPendingQualificationAnalysis: async (
      _take: number,
      missingBefore?: Date,
    ) =>
      !row.qualificationCompletedAt &&
      (row.qualificationAnalysis ||
        (missingBefore &&
          row.createdAt <= missingBefore &&
          [
            "completed",
            "no_answer",
            "busy",
            "voicemail",
            "failed",
            "cancelled",
            "expired",
          ].includes(row.status)))
        ? [row]
        : [],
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
      listDefinitions: async () => [
        { id: "11111111-1111-4111-8111-111111111111", fieldType: "text" },
      ],
      listContactValues: async () => [],
      fillContactValueIfEmpty: async (
        contactId: string,
        fieldId: string,
        value: { valueText: string },
      ) => {
        assert.equal(contactId, "contact");
        mappings++;
        if (contactFields.get(fieldId) == null)
          contactFields.set(fieldId, value.valueText);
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
    undefined,
    {
      findQualificationCallback: async () => {
        if (options.answerDuringCallback) {
          options.reached = true;
          row.status = "completed";
        }
        return options.callbackStatus
          ? { status: options.callbackStatus }
          : null;
      },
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
    contactFields,
    counts: () => ({ suppressed, tagWrites, mappings }),
  };
}

describe("qualification service safety and reconciliation", () => {
  it("does not age out answer recovery using time spent queued before placement", async () => {
    const h = harness({
      reached: false,
      pendingAnswer: true,
      telephonyStartedAt: new Date(),
    });
    h.call().createdAt = new Date(Date.now() - 24 * 3600_000);
    h.call().status = "completed";
    await h.service.complete(h.call(), { answers: [] });
    assert.equal(h.call().qualificationCompletedAt, null);
    assert.ok(h.call().qualificationAnalysis);
  });
  it("finalizes a terminal call with no analysis after the recovery window", async () => {
    const h = harness({ reached: false });
    h.call().status = "voicemail";
    h.call().createdAt = new Date(Date.now() - 24 * 3600_000);
    await h.service.sweep();
    assert.ok(h.call().qualificationCompletedAt);
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .status,
      "incomplete",
    );
    assert.equal(h.counts().mappings, 0);
  });
  it("publishes suppression accepted while an older executor claims its system event", async () => {
    const h = harness();
    h.options.afterEventClaim = async () => {
      await h.service.collect(ctx, h.call(), { doNotContact: true });
    };
    await h.service.complete(h.call(), {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    const events = h.events as Array<{
      eventEnum: string;
      data: { qualification: LeadQualificationResult };
    }>;
    assert.ok(events.length > 0);
    assert.ok(events.every((event) => event.data.qualification.doNotContact));
    assert.ok(events.every((event) => event.eventEnum !== "lead_qualified"));
  });
  it("uses answer evidence recorded while finalization waits for related data", async () => {
    const h = harness({
      reached: false,
      pendingAnswer: true,
      answerDuringCallback: true,
    });
    await h.service.complete(h.call(), {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .classificationId,
      "hot",
    );
  });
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
    assert.equal(
      h.contactFields.get("11111111-1111-4111-8111-111111111111"),
      null,
    );
    const reached = harness();
    await reached.service.complete(reached.call(), {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    assert.equal(
      reached.contactFields.get("11111111-1111-4111-8111-111111111111"),
      "Reliable calls",
    );
  });
  it("finalizes terminal calls without answer evidence after a bounded grace period", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-12-01T18:00:00Z"),
    });
    const h = harness({ reached: false, pendingAnswer: true });
    h.call().providerConversationId = "conversation";
    await h.service.complete(h.call(), {
      answers: [confirmed("need", "Reliable calls")],
    });
    assert.ok(h.call().qualificationAnalysis);
    h.call().status = "completed";
    await h.service.sweep();
    assert.equal(h.call().qualificationCompletedAt, null);
    t.mock.timers.tick(24 * 3600_000);
    await h.service.sweep();
    assert.ok(h.call().qualificationCompletedAt);
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .status,
      "incomplete",
    );
    assert.equal(
      h.contactFields.get("11111111-1111-4111-8111-111111111111"),
      null,
    );
    const revision = h.call().updatedAt;
    await h.service.sweep();
    assert.equal(h.call().updatedAt, revision);
  });
  it("accepts an answer delivered after terminal state during the grace period", async () => {
    const h = harness({ reached: false, pendingAnswer: true });
    h.call().status = "completed";
    await h.service.complete(h.call(), {
      answers: [
        confirmed("need", "Reliable calls"),
        confirmed("interest", true),
      ],
    });
    assert.equal(h.call().qualificationCompletedAt, null);
    h.options.reached = true;
    await h.service.sweep();
    assert.equal(
      (h.call().qualificationResult as unknown as LeadQualificationResult)
        .classificationId,
      "hot",
    );
  });
  it("preserves a DNC request stored only in legacy deferred analysis", async () => {
    for (const collectFirst of [false, true]) {
      const h = harness();
      h.call().qualificationAnalysis = {
        configurationVersion: 1,
        doNotContact: true,
      };
      if (collectFirst)
        await h.service.collect(ctx, h.call(), { doNotContact: false });
      await h.service.complete(h.call(), {
        doNotContact: false,
        answers: [
          confirmed("need", "Reliable calls"),
          confirmed("interest", true),
        ],
      });
      assert.equal(
        (h.call().qualificationResult as unknown as LeadQualificationResult)
          .doNotContact,
        true,
      );
      assert.ok(
        (h.events as Array<{ eventEnum: string }>).every(
          (event) => event.eventEnum !== "lead_qualified",
        ),
      );
    }
  });
  it("keeps deferred DNC through collection, replacement extraction and campaign fallback", async () => {
    for (const fallback of [false, true]) {
      const h = harness({ reached: false, pendingAnswer: true });
      await h.service.complete(h.call(), { doNotContact: true, answers: [] });
      assert.equal(
        (h.call().qualificationResult as unknown as LeadQualificationResult)
          .doNotContact,
        true,
      );
      await h.service.collect(ctx, h.call(), {
        answers: [
          confirmed("need", "Reliable calls"),
          confirmed("interest", true),
        ],
        doNotContact: false,
      });
      h.options.reached = true;
      h.call().status = "completed";
      await h.service.complete(
        h.call(),
        fallback
          ? { conversationStatus: "reached", answers: [] }
          : {
              answers: [
                confirmed("need", "Reliable calls"),
                confirmed("interest", true),
              ],
              doNotContact: false,
            },
      );
      const result = h.call()
        .qualificationResult as unknown as LeadQualificationResult;
      assert.equal(result.doNotContact, true);
      assert.equal(result.qualified, false);
      assert.equal(result.status, "disqualified");
      assert.equal(h.counts().mappings, 0);
      assert.ok(!h.journal.has("system:fields"));
      const events = h.events as Array<{
        eventEnum: string;
        data: { qualification: LeadQualificationResult };
      }>;
      assert.ok(events.length > 0);
      assert.ok(events.every((event) => event.data.qualification.doNotContact));
      assert.ok(events.every((event) => event.eventEnum !== "lead_qualified"));
    }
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
  it("does not count a call a machine answered as reaching the prospect (AGENT-026)", async () => {
    for (const answeredBy of [null, "human", "unknown", "machine", "fax"]) {
      const h = harness();
      h.config.actions = [
        {
          id: "tag-action",
          classificationId: "hot",
          type: "add_tag",
          targetId: "tag",
        },
      ];
      // The verdict is stored; the no_answer it brings is not written yet.
      Object.assign(h.call() as unknown as Record<string, unknown>, {
        answeredBy,
      });
      await h.service.complete(h.call(), {
        answers: [
          confirmed("need", "Reliable calls"),
          confirmed("interest", true),
        ],
      });
      const result = h.call()
        .qualificationResult as unknown as LeadQualificationResult;
      const label = String(answeredBy);
      if (answeredBy === "machine" || answeredBy === "fax") {
        assert.equal(result.score, null, label);
        assert.equal(result.qualified, false, label);
        assert.equal(result.classificationId, "incomplete", label);
        assert.equal(h.journal.has("tag-action"), false, label);
      } else {
        assert.equal(result.classificationId, "hot", label);
        assert.equal(result.qualified, true, label);
        assert.equal(h.journal.has("tag-action"), true, label);
      }
    }
  });
  it("waits for a requested verdict before closing, so a late machine stays out (AGENT-026)", async () => {
    for (const verdict of ["machine", "human"]) {
      const h = harness();
      h.config.actions = [
        {
          id: "tag-action",
          classificationId: "hot",
          type: "add_tag",
          targetId: "tag",
        },
      ];
      // Detection was asked for, and the analysis lands before the verdict.
      Object.assign(h.call() as unknown as Record<string, unknown>, {
        amdMode: "standard",
        answeredBy: null,
      });
      await h.service.complete(h.call(), {
        answers: [
          confirmed("need", "Reliable calls"),
          confirmed("interest", true),
        ],
      });
      assert.equal(h.call().qualificationCompletedAt, null, verdict);
      assert.ok(h.call().qualificationAnalysis, verdict);
      assert.equal(h.journal.size, 0, verdict);

      // The verdict arrives; the next sweep closes the result with it.
      Object.assign(h.call() as unknown as Record<string, unknown>, {
        answeredBy: verdict,
      });
      await h.service.sweep();
      assert.ok(h.call().qualificationCompletedAt, verdict);
      const result = h.call()
        .qualificationResult as unknown as LeadQualificationResult;
      if (verdict === "machine") {
        assert.equal(result.qualified, false);
        assert.equal(result.classificationId, "incomplete");
        assert.equal(h.journal.has("tag-action"), false);
      } else {
        assert.equal(result.classificationId, "hot");
        assert.equal(h.journal.has("tag-action"), true);
      }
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
