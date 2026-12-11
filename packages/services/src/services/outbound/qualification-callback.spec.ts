import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallbackTask } from "@ringee/database";
import { CallbackService } from "./callback.service";
import { qualificationTemplate } from "../voice-agents/qualification/qualification-templates";
import {
  VoiceAgentCallStartError,
  VoiceAgentCallStartOutcome,
} from "../voice-agents/voice-agent-call.service";

function harness(
  options: {
    dnc?: boolean;
    admin?: boolean;
    depth?: unknown;
    live?: boolean;
    temporaryWindowClose?: boolean;
    failEventOnce?: boolean;
    commitResult?: "committed" | "defer" | "refused";
    campaignWindowClosed?: boolean;
    closeWindowAfterCommit?: boolean;
  } = {},
) {
  const config = qualificationTemplate("basic");
  config.actions = [
    {
      id: "followup",
      type: "schedule_follow_up",
      classificationId: "warm",
      delayMinutes: 1440,
    },
  ];
  const currentConfig = structuredClone(config);
  const source = {
    id: "source",
    agentId: "agent",
    contactId: "contact",
    callId: "call",
    userId: "user",
    organizationId: "org",
    toNumber: "+14155550123",
    qualificationSnapshot: { version: 1, authorizedByUserId: "user", config },
    qualificationResult: { classificationId: "warm", doNotContact: false },
    metadata: { qualification_followup_depth: options.depth ?? 0 },
    variables: { first_name: "Prospect" },
    responsibleUserId: null,
    updatedAt: new Date(),
  };
  const callback = {
    id: "callback",
    userId: "user",
    organizationId: "org",
    agentId: "agent",
    contactId: "contact",
    qualificationSourceCallId: source.id,
    callId: "call",
    agentCallbackKind: "policy",
    agentCallbackKey: "qualification:source:followup",
    scheduledAt: new Date(Date.now() + 3600_000),
    status: "scheduled",
    createdAt: new Date(),
    note: null,
    claimToken: "claim",
    dialTries: 0,
  } as unknown as CallbackTask;
  let created = 0;
  const events: unknown[] = [];
  let windowChecks = 0;
  let committed = false;
  let placements = 0;
  const deferrals: unknown[][] = [],
    finishes: unknown[][] = [];
  const exclusions: unknown[] = [];
  const service = new CallbackService(
    {
      findQualificationCallback: async () => (created ? callback : null),
      createQualificationCallbackOnce: async (
        _ctx: unknown,
        input: {
          scheduledAt: Date;
          kind: CallbackTask["agentCallbackKind"];
          key: string;
        },
      ) => {
        created++;
        callback.scheduledAt = input.scheduledAt;
        callback.agentCallbackKind = input.kind;
        callback.agentCallbackKey = input.key;
        return callback;
      },
      beginAgentDial: async () => ({ ...callback, dialTries: 1 }),
      commitQualificationDispatch: async () => {
        committed = true;
        return options.commitResult ?? "committed";
      },
      holdsAgentClaim: async () => true,
      deferAgentCallback: async (...args: unknown[]) => {
        deferrals.push(args);
      },
      finishAgentCallback: async (...args: unknown[]) => {
        finishes.push(args);
      },
      findById: async () => callback,
      findByIdForOwner: async () => callback,
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      findById: async () => ({
        id: "contact",
        name: "Prospect",
        phoneNumber: source.toNumber,
      }),
      findByIdForOwner: async () => ({
        id: "contact",
        phoneNumber: source.toNumber,
        doNotCall: false,
      }),
    } as never,
    {
      enqueue: async (event: unknown) => {
        events.push(event);
        if (options.failEventOnce && events.length === 1)
          throw new Error("outbox unavailable");
      },
    } as never,
    {
      findByIdForOwner: async () => source,
      hasLiveCallToNumber: async (
        _ctx: unknown,
        _to: unknown,
        _since: unknown,
        exclude: unknown,
      ) => {
        exclusions.push(exclude);
        return options.live ?? false;
      },
    } as never,
    {
      startCall: async (
        _ctx: unknown,
        _agent: unknown,
        _input: unknown,
        guard: (placement: {
          agentCallId: string;
          callId: string;
        }) => Promise<void | (() => void)>,
      ) => {
        try {
          const beforeRequest = await guard({
            agentCallId: "preparing-call",
            callId: "preparing-parent",
          });
          beforeRequest?.();
          placements++;
        } catch (error) {
          throw new VoiceAgentCallStartError(
            VoiceAgentCallStartOutcome.terminal_rejection,
            error,
            "preparing-call",
          );
        }
        return { id: "preparing-call" };
      },
    } as never,
    { findByIdForOwner: async () => ({ id: "call" }) } as never,
    {} as never,
    {} as never,
    {
      isOnDNC: async () => options.dnc ?? false,
      isWithinCallingWindow: () =>
        !options.campaignWindowClosed &&
        !(options.closeWindowAfterCommit && committed) &&
        (!options.temporaryWindowClose || ++windowChecks === 1),
    } as never,
    {
      isWorkspaceAdmin: async () => options.admin !== false,
      isWorkspaceMember: async () => true,
    } as never,
    {
      findByIdForOwner: async () => ({
        id: "agent",
        status: "active",
        qualificationConfig: currentConfig,
        timezone: "America/Los_Angeles",
      }),
    } as never,
  );
  const decide = (exclude?: string) =>
    (
      service as unknown as {
        decideQualificationCallback: (
          c: CallbackTask,
          exclude?: string,
        ) => Promise<{
          action: string;
          reason?: string;
          metadata?: Record<string, unknown>;
        }>;
      }
    ).decideQualificationCallback(callback, exclude);
  return {
    service,
    currentConfig,
    deferrals,
    finishes,
    events,
    callback,
    source,
    decide,
    exclusions,
    created: () => created,
    placements: () => placements,
  };
}

describe("qualification follow-up authorization", () => {
  it("defers a committed callback when its window closes before the provider request", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness({ closeWindowAfterCommit: true });
    const executed = await (
      h.service as unknown as {
        runAgentCallback: (callback: CallbackTask) => Promise<boolean>;
      }
    ).runAgentCallback(h.callback);
    assert.equal(executed, false);
    assert.equal(h.placements(), 0);
    assert.equal(h.finishes.length, 0);
    assert.equal(h.deferrals[0][3], "calling_window_closed");
    assert.equal(h.deferrals[0][4], true);
  });
  it("uses campaign hours alone when lead-local scheduling is disabled", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness();
    h.source.toNumber = "+12125550123";
    Object.assign(h.source.metadata, {
      campaignId: "11111111-1111-4111-8111-111111111111",
    });
    const campaign = {
      organizationId: "org",
      status: "active",
      respectLeadTimezone: false,
      timezone: "America/Los_Angeles",
      workStartMin: 8 * 60,
      workEndMin: 12 * 60,
      workDays: [1],
    };
    (
      h.service as unknown as {
        campaignRepo: { findById: () => Promise<typeof campaign> };
      }
    ).campaignRepo.findById = async () => campaign;
    const decision = await h.decide();
    assert.equal(decision.action, "dial");
    campaign.respectLeadTimezone = true;
    assert.equal((await h.decide()).action, "defer");
  });
  it("rejects a different agreed time on replay and on concurrent result reuse", async () => {
    const h = harness();
    const ctx = { userId: "user", organizationId: "org" };
    const firstTime = h.callback.scheduledAt;
    await h.service.scheduleQualificationCallback(ctx, "source", firstTime);
    await h.service.scheduleQualificationCallback(ctx, "source", firstTime);
    await assert.rejects(
      h.service.scheduleQualificationCallback(
        ctx,
        "source",
        new Date(firstTime.getTime() + 60_000),
      ),
      /different callback/,
    );
    const concurrent = harness();
    (
      concurrent.service as unknown as {
        callbackRepo: {
          createQualificationCallbackOnce: () => Promise<CallbackTask>;
        };
      }
    ).callbackRepo.createQualificationCallbackOnce = async () =>
      concurrent.callback;
    await assert.rejects(
      concurrent.service.scheduleQualificationCallback(
        ctx,
        "source",
        new Date(concurrent.callback.scheduledAt.getTime() + 60_000),
      ),
      /different callback/,
    );
    assert.equal(concurrent.events.length, 0);
  });
  it("defers temporary contact contention without cancelling the agreed callback", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness({ commitResult: "defer" });
    h.callback.agentCallbackKind = "agreed";
    const executed = await (
      h.service as unknown as {
        runAgentCallback: (callback: CallbackTask) => Promise<boolean>;
      }
    ).runAgentCallback(h.callback);
    assert.equal(executed, false);
    assert.equal(h.finishes.length, 0);
    assert.equal(h.deferrals[0][3], "calling_window_or_contact_contention");
    assert.equal(h.deferrals[0][4], true);
  });
  it("uses lead-local hours without an additional campaign-zone gate when opted in", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness({ campaignWindowClosed: true });
    h.source.toNumber = "+12125550123";
    Object.assign(h.source.metadata, {
      campaignId: "11111111-1111-4111-8111-111111111111",
    });
    const campaign = {
      organizationId: "org",
      status: "active",
      respectLeadTimezone: true,
      timezone: "America/Los_Angeles",
      workStartMin: 13 * 60,
      workEndMin: 17 * 60,
      workDays: [1],
    };
    (
      h.service as unknown as {
        campaignRepo: { findById: () => Promise<typeof campaign> };
      }
    ).campaignRepo.findById = async () => campaign;
    assert.equal((await h.decide()).action, "dial");
    campaign.respectLeadTimezone = false;
    assert.equal((await h.decide()).action, "defer");
  });
  it("retries event publication for the same persisted callback", async () => {
    const h = harness({ failEventOnce: true });
    const args = [
      { userId: "user", organizationId: "org" },
      "source",
      new Date(Date.now() + 3600_000),
      "followup",
    ] as const;
    await assert.rejects(
      h.service.scheduleQualificationCallback(...args),
      /outbox/,
    );
    await h.service.scheduleQualificationCallback(...args);
    assert.equal(h.created(), 1);
    assert.equal(h.events.length, 2);
  });
  it("refuses unconfigured policy actions for a current administrator", async () => {
    const h = harness();
    await assert.rejects(
      h.service.scheduleQualificationCallback(
        { userId: "user", organizationId: "org" },
        "source",
        new Date(Date.now() + 3600_000),
        "unknown-action",
      ),
      /not configured/,
    );
    assert.equal(h.created(), 0);
  });
  it("protects a qualification callback time agreed with the prospect", async () => {
    const h = harness();
    h.callback.agentCallbackKind = "agreed";
    await assert.rejects(
      h.service.reschedule(
        { userId: "user", organizationId: "org" },
        h.callback.id,
        new Date(Date.now() + 3600_000),
      ),
      /contact agreed/,
    );
  });
  it("keeps prior campaign attempt IDs out of a new callback leg", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness();
    Object.assign(h.source.metadata, {
      callAttemptId: "original-attempt",
      campaignLeadId: "original-lead",
    });
    const next = await h.decide();
    assert.equal(next.action, "dial");
    assert.equal(next.metadata?.callAttemptId, undefined);
    assert.equal(next.metadata?.campaignLeadId, undefined);
  });
  it("withdraws a queued callback when its classification or delay is edited under the same action ID", async () => {
    for (const edit of ["classification", "delay"]) {
      const h = harness();
      if (edit === "classification")
        h.currentConfig.actions[0].classificationId = "cold";
      else h.currentConfig.actions[0].delayMinutes = 60;
      assert.equal((await h.decide()).reason, "qualification_action_withdrawn");
    }
  });
  it("defers instead of cancelling when calling hours change during provider preparation", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness({ temporaryWindowClose: true });
    const executed = await (
      h.service as unknown as {
        runAgentCallback: (callback: CallbackTask) => Promise<boolean>;
      }
    ).runAgentCallback(h.callback);
    assert.equal(executed, false);
    assert.equal(h.finishes.length, 0);
    assert.equal(h.deferrals.length, 1);
    assert.equal(h.deferrals[0][3], "calling_window_or_live_call");
    assert.equal(h.deferrals[0][4], true);
  });
  it("recovers an overdue policy action while refusing past agreed callback times", async () => {
    const h = harness();
    const past = new Date(Date.now() - 60_000);
    await assert.rejects(
      () =>
        h.service.scheduleQualificationCallback(
          { userId: "user", organizationId: "org" },
          "source",
          past,
        ),
      /future/,
    );
    await h.service.scheduleQualificationCallback(
      { userId: "user", organizationId: "org" },
      "source",
      past,
      "followup",
    );
    assert.equal(h.created(), 1);
  });
  it("requires the configured action and a current administrator", async () => {
    const h = harness({ admin: false });
    await assert.rejects(
      () =>
        h.service.scheduleQualificationCallback(
          { userId: "user", organizationId: "org" },
          "source",
          new Date(Date.now() + 3600_000),
          "followup",
        ),
      /authority/,
    );
    assert.equal(h.created(), 0);
  });
  it("DNC suppresses both callback creation and dispatch", async () => {
    const h = harness({ dnc: true });
    await assert.rejects(
      () =>
        h.service.scheduleQualificationCallback(
          { userId: "user", organizationId: "org" },
          "source",
          new Date(Date.now() + 3600_000),
          "followup",
        ),
      /contact/i,
    );
    assert.equal((await h.decide()).action, "skip");
  });
  it("does not recursively schedule another automatic follow-up", async () => {
    const h = harness({ depth: 1 });
    assert.equal((await h.decide()).reason, "automatic_follow_up_limit");
  });
  it("normalizes caller metadata and excludes the call currently being placed", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness({ depth: "invalid" });
    {
      const decision = await h.decide("new-call");
      assert.equal(decision.action, "dial");
      assert.equal(decision.metadata?.qualification_followup_depth, 1);
      assert.deepEqual(h.exclusions, ["new-call"]);
    }
  });
  it("defers a callback when another call is live", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-11-30T18:00:00Z"),
    });
    const h = harness({ live: true });
    {
      assert.equal((await h.decide()).action, "defer");
    }
  });
  it("withdraws a policy callback after a manual classification change", async () => {
    const h = harness();
    h.source.qualificationResult.classificationId = "cold";
    assert.equal((await h.decide()).reason, "qualification_action_withdrawn");
  });
});
