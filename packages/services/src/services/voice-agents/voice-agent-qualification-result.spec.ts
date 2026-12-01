import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { voiceAgentInsightsToken } from "@ringee/platform";
import { VoiceAgentResultService } from "./voice-agent-result.service";
import { VoiceAgentToolService } from "./voice-agent-tool.service";

describe("qualification analysis callback ordering and version binding", () => {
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
});
