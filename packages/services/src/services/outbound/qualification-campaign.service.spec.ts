import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QualificationCampaignService } from "./qualification-campaign.service";
import {
  VoiceAgentCallStartError,
  VoiceAgentCallStartOutcome,
} from "../voice-agents/voice-agent-call.service";

function harness(
  options: {
    dnc?: boolean;
    inHours?: boolean;
    admin?: boolean;
    qualified?: boolean;
    requalify?: boolean;
    pauseBeforePlacement?: boolean;
    unknownReply?: boolean;
    existing?: Record<string, unknown>;
    excludePreviouslyQualified?: boolean;
    previousInCampaign?: boolean;
    numberChanged?: boolean;
    startError?: VoiceAgentCallStartOutcome;
    persistRejected?: boolean;
    olderQualified?: boolean;
    capacityBlocked?: boolean;
    rotationNumberId?: string | null;
    configuredNumberId?: string | null;
  } = {},
) {
  const settings = {
    agentId: "agent",
    configuredByUserId: "owner",
    consentConfirmed: true,
    excludePreviouslyQualified: options.excludePreviouslyQualified ?? true,
    requalify: options.requalify ?? false,
    statuses: [] as string[],
    completion: "qualification",
  };
  const campaign = {
    id: "campaign",
    organizationId: "org",
    status: "active",
    qualificationSettings: settings,
    numberPurchasedId:
      options.configuredNumberId === undefined
        ? "number"
        : options.configuredNumberId,
    rotationNumberIds: ["rotated-number"],
    respectLeadTimezone: false,
    timezone: "America/New_York",
    workStartMin: 480,
    workEndMin: 1020,
    workDays: [1, 2, 3, 4, 5],
  };
  const contact = {
    id: "contact",
    phoneNumber: "+14155550123",
    firstName: "Alex",
    doNotCall: false,
  };
  const attempt = {
    id: "attempt",
    campaignId: campaign.id,
    agentUserId: "owner",
    qualificationKey: "qualification:attempt",
    qualificationAgentCallId: null as string | null,
    qualificationAgentCall: null as Record<string, unknown> | null,
    attemptNumber: 1,
    campaign,
    campaignLead: { id: "lead", contactId: contact.id, contact },
  };
  let call: Record<string, unknown> | null = options.existing ?? null;
  let starts = 0,
    retries = 0,
    bindings = 0;
  let reopened = 0;
  const placements: Array<Record<string, unknown>> = [],
    settlements: Array<Record<string, unknown>> = [];
  const service = new QualificationCampaignService(
    {
      listActiveQualificationCampaigns: async () => [],
      findById: async () => ({
        ...campaign,
        status: options.pauseBeforePlacement ? "paused" : campaign.status,
        numberPurchasedId: options.numberChanged
          ? "changed-number"
          : campaign.numberPurchasedId,
      }),
    } as never,
    {} as never,
    {
      listPendingQualificationAttempts: async () =>
        settlements.length ? [] : [attempt],
      bindQualificationCall: async () => {
        bindings++;
      },
      isPendingQualificationAttempt: async () => true,
      withQualificationPlacementFence: async (
        _ctx: unknown,
        _id: string,
        _key: string,
        place: () => Promise<unknown>,
      ) => place(),
      retireUnplacedQualificationAttempt: async () => {
        settlements.push({ status: "queued", retired: true });
        return true;
      },
      reopenUnplacedQualificationAttempt: async () => {
        reopened++;
        call = null;
        return true;
      },
      settleQualificationAttempt: async (
        _id: string,
        input: Record<string, unknown>,
      ) => {
        settlements.push(input);
        return true;
      },
    } as never,
    {} as never,
    {
      isOnDNC: async () => options.dnc ?? false,
      isWithinCallingWindow: () => options.inHours !== false,
    } as never,
    {
      planRetry: async () => {
        retries++;
        return {
          status: "queued",
          nextCallAt: new Date(Date.now() + 3600_000),
        };
      },
    } as never,
    {
      startCall: async (
        _ctx: unknown,
        _agent: unknown,
        input: Record<string, unknown>,
        beforePlacement: () => Promise<void>,
      ) => {
        starts++;
        if (options.startError) {
          if (options.persistRejected)
            call = {
              id: "agent-call",
              agentId: "agent",
              userId: "owner",
              organizationId: "org",
              status: "failed",
              providerCallControlId: null,
              toNumber: contact.phoneNumber,
            };
          throw new VoiceAgentCallStartError(
            options.startError,
            new Error("Preparation refused"),
          );
        }
        call = {
          id: "agent-call",
          agentId: "agent",
          userId: "owner",
          organizationId: "org",
          status: "created",
          providerCallControlId: null,
          toNumber: contact.phoneNumber,
        };
        try {
          await beforePlacement();
        } catch (error) {
          call.status = "failed";
          call.lastError =
            error instanceof Error ? error.message : String(error);
          throw new VoiceAgentCallStartError(
            VoiceAgentCallStartOutcome.terminal_rejection,
            error,
            "agent-call",
          );
        }
        placements.push(input);
        call = {
          id: "agent-call",
          agentId: "agent",
          userId: "owner",
          organizationId: "org",
          callId: "call",
          status: "initiating",
          toNumber: contact.phoneNumber,
        };
        if (options.unknownReply)
          throw new VoiceAgentCallStartError(
            VoiceAgentCallStartOutcome.placed_pending_reconciliation,
            new Error("Provider reply lost after persistence"),
            "agent-call",
          );
        return call;
      },
    } as never,
    {
      findByIdempotencyKey: async () => call,
      findById: async () => call,
      listQualificationHistory: async () =>
        options.olderQualified
          ? [
              {
                qualificationResult: { qualified: false, status: "incomplete" },
                campaignAttempt: null,
              },
              {
                qualificationResult: { qualified: true, status: "completed" },
                campaignAttempt: options.previousInCampaign
                  ? { campaignId: campaign.id }
                  : null,
              },
            ]
          : options.qualified
            ? [
                {
                  qualificationResult: { qualified: true, status: "completed" },
                  metadata: {
                    campaignId: options.previousInCampaign
                      ? campaign.id
                      : "older-campaign",
                  },
                  campaignAttempt: options.previousInCampaign
                    ? { campaignId: campaign.id }
                    : null,
                },
              ]
            : [],
    } as never,
    {
      findByIdForOwner: async () => ({
        id: "agent",
        type: "lead_qualification",
        status: "active",
      }),
    } as never,
    {
      isWorkspaceAdmin: async (ctx: { userId: string }) =>
        options.admin !== false && ctx.userId !== "revoked",
    } as never,
    {
      complete: async () => {
        throw new Error(
          "An unanswered call must not request completed analysis",
        );
      },
    } as never,
    {} as never,
    { getContactById: async () => contact } as never,
    {
      selectForDial: async (
        _ctx: unknown,
        _to: string,
        fixed: { numberId: string },
        optionsIn: { restrictToNumberIds: string[]; source: string },
      ) => {
        assert.deepEqual(
          optionsIn.restrictToNumberIds,
          campaign.rotationNumberIds,
        );
        assert.equal(optionsIn.source, "ai_voice_agent");
        return {
          numberId:
            options.rotationNumberId === undefined
              ? fixed.numberId
              : options.rotationNumberId,
          phoneNumber: "+14155550100",
        };
      },
    } as never,
    {
      listOutboundCallerIds: async () => [
        { id: "number", phoneNumber: "+14155550100" },
      ],
    } as never,
    { peek: async () => ({ free: !options.capacityBlocked }) } as never,
  );
  return {
    service,
    campaign,
    settings,
    options,
    placements,
    settlements,
    counts: () => ({ starts, retries, bindings, reopened }),
  };
}

describe("qualification campaign execution", () => {
  it("uses the selected rotation number and retires an unplaced attempt after refusal", async () => {
    const rotated = harness({ rotationNumberId: "rotated-number" });
    await rotated.service.sweep();
    assert.equal(rotated.placements[0]?.fromNumberId, "rotated-number");
    const blocked = harness({ rotationNumberId: null });
    await blocked.service.sweep();
    assert.equal(blocked.counts().starts, 0);
    assert.deepEqual(blocked.settlements, [
      { status: "queued", retired: true },
    ]);
    const poolOnly = harness({
      configuredNumberId: null,
      rotationNumberId: "rotated-number",
    });
    await poolOnly.service.sweep();
    assert.equal(poolOnly.placements[0]?.fromNumberId, "rotated-number");
  });
  it("continues its campaign goal after a newer result from another campaign", async () => {
    const h = harness({ olderQualified: true, previousInCampaign: true });
    h.settings.completion = "meeting";
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("waits for dispatch capacity without spending a prospect retry", async () => {
    const h = harness({ capacityBlocked: true });
    await h.service.sweep();
    assert.equal(h.counts().starts, 0);
    assert.equal(h.counts().retries, 0);
    assert.equal(h.settlements.length, 0);
    h.options.capacityBlocked = false;
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
    assert.equal(h.placements[0].idempotencyKey, "qualification:attempt");
  });
  it("keeps previously qualified contacts excluded after a newer incomplete call", async () => {
    const h = harness({ olderQualified: true });
    await h.service.sweep();
    assert.equal(h.placements.length, 0);
    assert.equal(h.settlements[0]?.status, "completed");
  });
  it("rechecks the current configuring administrator, even when the attempt's original actor remains authorized", async () => {
    const h = harness();
    h.settings.configuredByUserId = "revoked";
    await h.service.sweep();
    assert.equal(h.placements.length, 0);
  });
  it("does not reapply the enrollment status filter to its own goal retries", async () => {
    const h = harness({ qualified: true, previousInCampaign: true });
    h.settings.statuses = ["unqualified"];
    h.settings.completion = "meeting";
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("uses lead-local hours instead of also requiring the campaign's clock", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T22:30:00Z"),
    });
    const h = harness({ inHours: false });
    h.campaign.respectLeadTimezone = true;
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("retains the same attempt when paused at the final placement gate", async () => {
    const h = harness({ pauseBeforePlacement: true });
    await h.service.sweep();
    assert.equal(h.settlements.length, 0);
    assert.equal(h.counts().reopened, 1);
    h.options.pauseBeforePlacement = false;
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("honors a terminal refusal even when the failed call row exists", async () => {
    const h = harness({
      startError: VoiceAgentCallStartOutcome.terminal_rejection,
      persistRejected: true,
    });
    await h.service.sweep();
    assert.equal(h.settlements[0]?.status, "exhausted");
    assert.equal(h.counts().retries, 0);
  });
  it("retains an unplaced attempt across pause and resume", async () => {
    const h = harness();
    h.campaign.status = "paused";
    await h.service.sweep();
    assert.equal(h.settlements.length, 0);
    assert.equal(h.counts().starts, 0);
    h.campaign.status = "active";
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("honors explicitly disabled prior qualification exclusions", async () => {
    const h = harness({ qualified: true, excludePreviouslyQualified: false });
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("continues this campaign toward its goal without excluding its own prior qualification", async () => {
    const h = harness({ qualified: true, previousInCampaign: true });
    h.settings.completion = "meeting";
    await h.service.sweep();
    assert.equal(h.placements.length, 1);
  });
  it("rejects a stale prepared outbound number", async () => {
    const h = harness({ numberChanged: true });
    await h.service.sweep();
    assert.equal(h.placements.length, 0);
  });
  for (const [outcome, status] of [
    [VoiceAgentCallStartOutcome.terminal_rejection, "exhausted"],
    [VoiceAgentCallStartOutcome.retryable_before_placement, "queued"],
  ] as const)
    it(`settles ${outcome} even when no keyed call row was written`, async () => {
      const h = harness({ startError: outcome });
      await h.service.sweep();
      await h.service.sweep();
      if (outcome === VoiceAgentCallStartOutcome.terminal_rejection) {
        assert.equal(h.counts().starts, 1);
        assert.equal(h.settlements[0]?.status, status);
      } else {
        assert.equal(h.settlements.length, 0);
        assert.equal(h.placements.length, 0);
        h.options.startError = undefined;
        await h.service.sweep();
        assert.equal(h.placements.length, 1);
        assert.equal(h.placements[0]?.idempotencyKey, "qualification:attempt");
      }
    });
  for (const completion of ["meeting", "qualified"])
    it(`requires the selected ${completion} completion goal`, async () => {
      const h = harness({
        existing: {
          id: "existing",
          agentId: "agent",
          userId: "owner",
          organizationId: "org",
          status: "completed",
          toNumber: "+14155550123",
          qualificationCompletedAt: new Date(),
          qualificationResult: { status: "completed", qualified: false },
        },
      });
      h.settings.completion = completion;
      await h.service.sweep();
      assert.equal(h.settlements[0]?.status, "queued");
    });
  it("suppresses DNC contacts before starting a paid call", async () => {
    const h = harness({ dnc: true });
    await h.service.sweep();
    assert.equal(h.counts().starts, 0);
    assert.equal(h.settlements[0]?.status, "dnc");
  });
  it("waits for the configured calling hours", async () => {
    const h = harness({ inHours: false });
    await h.service.sweep();
    assert.equal(h.counts().starts, 0);
    assert.equal(h.settlements.length, 0);
  });
  it("withdraws placement when the configuring administrator loses authority", async () => {
    const h = harness({ admin: false });
    await h.service.sweep();
    assert.equal(h.counts().starts, 0);
    assert.equal(h.settlements[0]?.status, "queued");
  });
  it("excludes previously qualified contacts unless explicitly requalifying", async () => {
    const h = harness({ qualified: true });
    await h.service.sweep();
    assert.equal(h.counts().starts, 0);
    assert.equal(h.settlements[0]?.status, "completed");
    const explicit = harness({ qualified: true, requalify: true });
    await explicit.service.sweep();
    assert.equal(explicit.placements.length, 1);
  });
  it("rechecks campaign status at the placement boundary", async () => {
    const h = harness({ pauseBeforePlacement: true });
    await h.service.sweep();
    assert.equal(h.placements.length, 0);
  });
  it("reconciles an uncertain provider reply under the same attempt key without another call", async () => {
    const h = harness({ unknownReply: true });
    await h.service.sweep();
    await h.service.sweep();
    assert.equal(h.counts().starts, 1);
    assert.equal(h.placements[0]?.idempotencyKey, "qualification:attempt");
    assert.equal(h.placements.length, 1);
    assert.equal(h.settlements.length, 0);
  });
  it("uses the existing retry policy for an unanswered call", async () => {
    const h = harness({
      existing: {
        id: "existing",
        agentId: "agent",
        userId: "owner",
        organizationId: "org",
        status: "no_answer",
        toNumber: "+14155550123",
        callId: "call",
      },
    });
    await h.service.sweep();
    assert.equal(h.counts().starts, 0);
    assert.equal(h.counts().retries, 1);
    assert.equal(h.settlements[0]?.status, "queued");
  });
  it("never binds a foreign workspace's call even if the agent identifier matches", async () => {
    const h = harness({
      existing: {
        id: "foreign",
        agentId: "agent",
        userId: "owner",
        organizationId: "other",
        status: "no_answer",
      },
    });
    await h.service.sweep();
    assert.equal(h.counts().bindings, 0);
    assert.equal(h.settlements.length, 0);
  });
});
