import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { voiceAgentInsightsToken } from "@ringee/platform";
import { VoiceAgentResultService } from "./voice-agent-result.service";
import { VoiceAgentToolService } from "./voice-agent-tool.service";
import { VoiceAgentService } from "./voice-agent.service";
import { qualificationInsight } from "./blueprints/lead-qualification.blueprint";
import { qualificationTemplate } from "./qualification/qualification-templates";
import { qualificationSnapshot } from "./qualification/lead-qualification.service";

describe("qualification analysis callback ordering and version binding", () => {
  it("skips stale analysis, success and failure writes when a newer qualification sync wins", async () => {
    for (const phase of ["analysis", "status", "error"]) {
      const retired: unknown[] = [];
      let row = {
        id: "agent",
        type: "lead_qualification",
        qualificationVersion: 2,
        status: "active",
        providerInsightGroupId: "group",
        providerAssistantId: "assistant",
        analysisSettings: {
          insightIds: { qualification: "v1" },
          qualificationInsightVersion: 1,
        },
      };
      const newer = () => {
        row = {
          ...row,
          qualificationVersion: 3,
          analysisSettings: {
            insightIds: { qualification: "v3" },
            qualificationInsightVersion: 3,
          },
        };
      };
      const service = Object.assign(
        Object.create(VoiceAgentService.prototype),
        {
          logger: { error: () => {} },
          require: async () => structuredClone(row),
          blueprints: { require: () => ({ requiresCalendar: false }) },
          syncInsights: async (
            _agent: unknown,
            _group: unknown,
            created: string[],
          ) => {
            if (phase === "analysis") {
              created.push("v2");
              newer();
            }
            return { qualification: "v2" };
          },
          composeConfig: async () => ({}),
          configureCallingApp: async () => {},
          agents: {
            retainRetiredQualificationInsights: async (
              _ctx: unknown,
              _id: string,
              ids: unknown[],
            ) => {
              retired.push(...ids);
            },
            updateIfQualificationVersion: async (
              _ctx: unknown,
              _id: string,
              version: number,
              data: object,
            ) => {
              if (version !== row.qualificationVersion) return null;
              Object.assign(row, data);
              return structuredClone(row);
            },
          },
          provider: {
            updateInsightGroup: async () => {},
            updateAssistant: async () => {
              newer();
              if (phase === "error") throw new Error("Stale provider failure");
              return { assistantId: "assistant", callingAppId: "app" };
            },
          },
        },
      ) as VoiceAgentService;
      const result = await service.resync(
        { userId: "user", organizationId: "org" },
        "agent",
      );
      assert.equal(result.qualificationVersion, 3);
      assert.equal(result.status, "active");
      assert.equal(row.analysisSettings.insightIds.qualification, "v3");
      assert.deepEqual(
        retired,
        phase === "analysis"
          ? [{ insightGroupId: "group", insightId: "v2" }]
          : [],
      );
    }
  });
  it("persists the prior insight ID until pinned calls finish, then deletes it from its group", async () => {
    let pendingExtraction = true;
    let row = {
      id: "agent",
      type: "lead_qualification",
      qualificationVersion: 2,
      qualificationConfig: qualificationTemplate(),
      status: "active",
      providerInsightGroupId: "group",
      providerAssistantId: "assistant",
      analysisSettings: {
        insightIds: { qualification: "v1" },
        qualificationInsightVersion: 1,
        retiredQualificationInsights: [] as Array<{
          insightId: string;
          insightGroupId: string;
        }>,
      },
    };
    const deleted: string[][] = [];
    const service = Object.assign(Object.create(VoiceAgentService.prototype), {
      require: async () => structuredClone(row),
      composeConfig: async () => ({}),
      configureCallingApp: async () => {},
      blueprints: {
        require: () => ({
          requiresCalendar: false,
          buildInsights: () => ({ qualification: {} }),
        }),
      },
      agents: {
        updateIfQualificationVersion: async (
          _ctx: unknown,
          _id: string,
          version: number,
          data: object,
        ) => {
          assert.equal(version, row.qualificationVersion);
          row = { ...row, ...data };
          return row;
        },
        listWithRetiredQualificationInsights: async () =>
          row.analysisSettings.retiredQualificationInsights.length
            ? [structuredClone(row)]
            : [],
        hasPendingQualificationInsight: async (
          agentId: string,
          insightId: string,
        ) => {
          assert.equal(agentId, row.id);
          assert.equal(insightId, "v1");
          return pendingExtraction;
        },
        removeRetiredQualificationInsight: async (
          _id: string,
          expected: object,
          analysis: typeof row.analysisSettings,
        ) => {
          assert.deepEqual(expected, row.analysisSettings);
          row.analysisSettings = analysis;
        },
      },
      provider: {
        createInsight: async () => "v2",
        updateInsightGroup: async () => {},
        updateAssistant: async () => ({
          assistantId: "assistant",
          callingAppId: "app",
        }),
        deleteInsight: async (...ids: string[]) => {
          deleted.push(ids);
        },
      },
    }) as VoiceAgentService;
    await service.resync({ userId: "user", organizationId: "org" }, "agent");
    assert.equal(row.analysisSettings.insightIds.qualification, "v2");
    assert.deepEqual(row.analysisSettings.retiredQualificationInsights, [
      { insightGroupId: "group", insightId: "v1" },
    ]);
    await service.sweepRetiredQualificationInsights();
    assert.deepEqual(deleted, []);
    assert.equal(row.analysisSettings.retiredQualificationInsights.length, 1);
    pendingExtraction = false;
    await service.sweepRetiredQualificationInsights();
    assert.deepEqual(deleted, [["group", "v1"]]);
    assert.equal(row.analysisSettings.retiredQualificationInsights.length, 0);
  });
  it("creates a distinct insight when the qualification version changes", async () => {
    const updated: string[] = [],
      created: unknown[] = [];
    const service = Object.assign(Object.create(VoiceAgentService.prototype), {
      provider: {
        updateInsight: async (id: string) => updated.push(id),
        createInsight: async (_group: string, definition: unknown) => {
          created.push(definition);
          return "v2-insight";
        },
      },
      blueprints: {
        require: () => ({
          buildInsights: ({
            qualification,
          }: {
            qualification: {
              version: number;
              config: ReturnType<typeof qualificationTemplate>;
            };
          }) => ({
            qualification: qualificationInsight(
              qualification.config,
              qualification.version,
            ),
          }),
        }),
      },
    }) as VoiceAgentService;
    const agent = {
      type: "lead_qualification",
      qualificationVersion: 2,
      qualificationConfig: qualificationTemplate(),
      analysisSettings: {
        insightIds: { qualification: "v1-insight" },
        qualificationInsightVersion: 1,
      },
    };
    const sync = (
      service as unknown as {
        syncInsights: (
          agent: unknown,
          group: string,
          created?: string[],
        ) => Promise<{ qualification: string }>;
      }
    ).syncInsights.bind(service);
    const createdIds: string[] = [];
    const ids = await sync(agent, "group", createdIds);
    assert.deepEqual(createdIds, ["v2-insight"]);
    assert.equal(ids.qualification, "v2-insight");
    assert.deepEqual(updated, []);
    assert.equal(created.length, 1);
    assert.equal(agent.analysisSettings.insightIds.qualification, "v1-insight");
    const merge = (
      service as unknown as {
        mergeAnalysis: (
          current: unknown,
          patch: unknown,
        ) => typeof agent.analysisSettings;
      }
    ).mergeAnalysis.bind(service);
    const merged = merge(agent.analysisSettings, {
      qualificationInsightVersion: 2,
      insightIds: { qualification: "forged" },
    });
    assert.equal(merged.qualificationInsightVersion, 1);
    assert.equal(merged.insightIds.qualification, "v1-insight");
    assert.throws(() => qualificationSnapshot(agent as never), /still syncing/);
    await sync(
      {
        ...agent,
        analysisSettings: { insightIds: ids, qualificationInsightVersion: 2 },
      },
      "group",
    );
    assert.deepEqual(updated, []);
    assert.equal(created.length, 1);
  });
  it("uses the call's insight IDs and applies wrong-number outcome before qualification", async () => {
    let row = {
      id: "call",
      agentId: "agent",
      userId: "user",
      organizationId: "org",
      callId: "telephony",
      outcome: null as string | null,
      qualificationSnapshot: {
        version: 1,
        insightIds: {
          qualification: "old-qualification",
          outcome: "old-outcome",
        },
      },
      updatedAt: new Date(),
    };
    const sequence: string[] = [],
      qualified: unknown[] = [];
    const service = new VoiceAgentResultService(
      {
        findByConversationId: async () => row,
        updateOutcomeIfChanged: async (_id: string, outcome: string) => {
          sequence.push("outcome-persisted");
          row = { ...row, outcome };
          return row;
        },
      } as never,
      { findByIdForOwner: async () => ({ id: "agent" }) } as never,
      {
        readAnalysis: () => ({
          insightIds: {
            qualification: "new-qualification",
            outcome: "new-outcome",
          },
        }),
      } as never,
      { updateOutcomeUnlessTakenOver: async () => null } as never,
      {
        parseInsightWebhook: () => ({
          conversationId: "conversation",
          insights: [
            {
              insightId: "old-qualification",
              result: JSON.stringify({
                answers: [],
                conversationStatus: "wrong_number",
              }),
            },
            {
              insightId: "old-outcome",
              result: JSON.stringify({ outcome: "wrong_number" }),
            },
          ],
        }),
      } as never,
      {} as never,
      { enqueue: async () => {} } as never,
      {} as never,
      {} as never,
      {
        complete: async (call: unknown) => {
          sequence.push("qualification");
          qualified.push(call);
        },
      } as never,
    );
    assert.equal(
      await service.applyInsightCallback(
        "agent",
        voiceAgentInsightsToken("agent"),
        {},
      ),
      true,
    );
    assert.deepEqual(sequence, ["outcome-persisted", "qualification"]);
    assert.equal((qualified[0] as { outcome: string }).outcome, "wrong_number");
  });
});

describe("qualification booking retries and revision fences", () => {
  const setup = (existingMeeting = false) => {
    const start = existingMeeting
      ? "2020-01-05T15:00:00.000Z"
      : "2099-01-05T15:00:00.000Z";
    const result = { doNotContact: false, status: "completed" };
    let row = {
      id: "agent-call",
      agentId: "agent",
      userId: "user",
      organizationId: "org",
      callId: "call",
      contactId: null as string | null,
      calendarId: null as string | null,
      toNumber: "+14155550123",
      meetingId: existingMeeting ? "meeting" : null,
      outcome: existingMeeting ? "meeting_booked" : null,
      qualificationResult: result,
      updatedAt: new Date(0),
    };
    const writes: Record<string, unknown>[] = [];
    let eligibilityChecks = 0;
    const resolved = { calendar: { id: "calendar" }, timezone: "UTC" };
    const service = Object.assign(
      Object.create(VoiceAgentToolService.prototype),
      {
        logger: { error: () => {} },
        authorize: async () => ({
          agent: {
            id: "agent",
            type: "lead_qualification",
            meetingDurationMinutes: 30,
          },
          ctx: { userId: "user", organizationId: "org" },
        }),
        handoffs: { grantFor: async () => ({ kind: "root" }) },
        qualification: {
          assertMeetingAllowed: async () => {
            eligibilityChecks++;
            if (existingMeeting) throw new Error("Notice has elapsed");
            return { scheduling: { memberIds: [] } };
          },
        },
        agentCalls: {
          findByCallControlId: async () => ({ ...row }),
          findByIdForOwner: async () => ({ ...row }),
          update: async (_id: string, data: object) => {
            row = {
              ...row,
              ...data,
              updatedAt: new Date(row.updatedAt.getTime() + 1),
            };
            return row;
          },
          pinCalendarIfUnset: async (_id: string, calendarId: string) => {
            row = {
              ...row,
              calendarId,
              updatedAt: new Date(row.updatedAt.getTime() + 1),
            };
            return row;
          },
        },
        contacts: { findOrCreateByPhone: async () => ({ id: "contact" }) },
        calls: { attachContact: async () => {} },
        calendars: {
          resolveCalendar: async () => resolved,
          getBookableSlotsForCalendar: async () => [{ start }],
        },
        meetings: {
          getMeetingById: async () => ({
            id: "meeting",
            scheduledAt: start,
            duration: 30,
          }),
          createMeeting: async (
            _ctx: unknown,
            data: Record<string, unknown>,
          ) => {
            assert.equal(
              (data.expectedQualificationUpdatedAt as Date).getTime(),
              row.updatedAt.getTime(),
            );
            assert.deepEqual(data.expectedQualificationResult, result);
            writes.push(data);
            return { id: "meeting" };
          },
        },
      },
    ) as VoiceAgentToolService;
    return { service, start, writes, checks: () => eligibilityChecks };
  };
  it("uses the revision after contact linking and first calendar pinning", async () => {
    const h = setup();
    const result = await h.service.bookAppointment(
      "agent",
      "secret",
      "control",
      { start: h.start },
    );
    assert.equal(result.ok, true);
    assert.equal(h.writes.length, 1);
    assert.equal(
      (h.writes[0].expectedQualificationUpdatedAt as Date).getTime(),
      2,
    );
  });
  it("returns a stored booking without applying notice checks for a new booking", async () => {
    const h = setup(true);
    const result = await h.service.bookAppointment(
      "agent",
      "secret",
      "control",
      { start: h.start },
    );
    assert.equal(result.ok, true);
    assert.ok("appointment" in result);
    assert.equal(result.appointment.id, "meeting");
    assert.equal(result.appointment.start, h.start);
    assert.equal(h.checks(), 0);
    assert.equal(h.writes.length, 0);
  });
});

describe("qualification live tool authorization and test isolation", () => {
  const make = (call: unknown) =>
    Object.assign(Object.create(VoiceAgentToolService.prototype), {
      logger: { warn: () => {} },
      authorize: async () => ({
        agent: {
          id: "agent",
          type: "lead_qualification",
          userId: "user",
          organizationId: "org",
        },
        ctx: { userId: "user", organizationId: "org" },
      }),
      agentCalls: { findByCallControlId: async () => call },
      handoffs: { grantFor: async () => ({ kind: "root" }) },
      qualification: {
        collect: async () => {
          throw new Error("A preview must not collect production answers");
        },
        context: async (_ctx: unknown, _agent: unknown, source: unknown) => ({
          preview: source === null,
        }),
      },
    }) as VoiceAgentToolService;
  it("refuses a call belonging to another organization", async () => {
    const tools = make({
      id: "foreign",
      agentId: "agent",
      userId: "user",
      organizationId: "foreign-org",
    });
    await assert.rejects(
      () =>
        tools.recordQualification(
          "agent",
          "verified-secret",
          "foreign-control",
          { answers: [] },
        ),
      /not the agent's call/,
    );
  });
  it("refuses another agent's call in the same organization", async () => {
    const tools = make({
      id: "foreign",
      agentId: "other-agent",
      userId: "user",
      organizationId: "org",
    });
    await assert.rejects(
      () =>
        tools.qualificationContext(
          "agent",
          "verified-secret",
          "foreign-control",
        ),
      /not the agent's call/,
    );
  });
  it("browser conversations without a stored call are previews with no actions", async () => {
    const tools = make(null);
    const result = await tools.recordQualification(
      "agent",
      "verified-secret",
      null,
      { answers: [], doNotContact: true },
    );
    assert.equal("preview" in result && result.preview, true);
    assert.equal(result.meetingEligible, false);
  });
  it("refuses unresolved live calls so answers and DNC can be retried", async () => {
    const tools = make(null);
    await assert.rejects(
      () =>
        tools.recordQualification("agent", "verified-secret", "not-bound-yet", {
          answers: [],
          doNotContact: true,
        }),
      /Retry this qualification request/,
    );
    await assert.rejects(
      () =>
        tools.qualificationContext("agent", "verified-secret", "not-bound-yet"),
      /Retry this qualification request/,
    );
  });
});
