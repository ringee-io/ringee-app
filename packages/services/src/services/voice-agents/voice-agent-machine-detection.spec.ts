/// <reference types="node" />

// The platform barrel carries decorated DTOs; a plain unit test installs the
// metadata polyfill itself before touching it.
import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import { hashApiKey, voiceAgentInsightsToken } from "@ringee/platform";
import {
  machineDetectionApplies,
  machineDetectionCharge,
  machineDetectionModeFor,
  machineDetectionOffer,
  voicemailDetectionFor,
  voicemailDetectionSynced,
} from "./voice-agent-machine-detection";
import { VoiceAgentBillingService } from "./voice-agent-billing.service";
import { VoiceAgentCallService } from "./voice-agent-call.service";
import { VoiceAgentResultService } from "./voice-agent-result.service";
import { VoiceAgentService } from "./voice-agent.service";

/**
 * Answering-machine detection on outbound agent calls (AGENT-026) and its
 * charge (BILL-023): whether a call asks for it, what the verdict does to the
 * call, and that a detection is charged once, at the price the settings show.
 */

const config = apiConfiguration as unknown as Record<string, unknown>;
config.PUBLIC_BACKEND_URL ||= "https://api.example.invalid";

/** Runs `fn` with the global switch and the call margin set, then restores them. */
async function withSettings<T>(
  settings: { enabled: boolean; margin?: number },
  fn: () => Promise<T> | T,
): Promise<T> {
  const enabled = config.AI_VOICE_AGENT_AMD_ENABLED;
  const margin = config.CALL_PROFIT_MARGIN;
  config.AI_VOICE_AGENT_AMD_ENABLED = settings.enabled;
  config.CALL_PROFIT_MARGIN = settings.margin ?? 2.5;
  try {
    return await fn();
  } finally {
    config.AI_VOICE_AGENT_AMD_ENABLED = enabled;
    config.CALL_PROFIT_MARGIN = margin;
  }
}

const CTX = { userId: "user-1", organizationId: "org-1" };

/** An outbound agent with detection as a new agent gets it. */
const OUTBOUND = {
  type: "appointment_booking",
  amdEnabled: true,
  amdMode: "standard",
  voicemailAction: "end_call",
  voicemailMessage: null,
} as const;

describe("answering-machine detection rules (AGENT-026)", () => {
  it("applies only with the global switch on, to an outbound agent that has it on", async () => {
    await withSettings({ enabled: false }, () => {
      // The rollback: off, no agent asks for detection, whatever it saved.
      assert.equal(machineDetectionApplies(OUTBOUND as never), false);
      assert.equal(machineDetectionModeFor(OUTBOUND as never), null);
    });
    await withSettings({ enabled: true }, () => {
      assert.equal(machineDetectionApplies(OUTBOUND as never), true);
      assert.equal(
        machineDetectionApplies({ ...OUTBOUND, amdEnabled: false } as never),
        false,
      );
      // A receptionist places no calls.
      assert.equal(
        machineDetectionApplies({ ...OUTBOUND, type: "receptionist" } as never),
        false,
      );
      for (const type of [
        "appointment_booking",
        "reminders_notifications",
        "lead_qualification",
      ]) {
        assert.equal(
          machineDetectionApplies({ ...OUTBOUND, type } as never),
          true,
          type,
        );
      }
    });
  });

  it("pins the agent's own mode on the calls it places", async () => {
    await withSettings({ enabled: true }, () => {
      assert.equal(machineDetectionModeFor(OUTBOUND as never), "standard");
      assert.equal(
        machineDetectionModeFor({ ...OUTBOUND, amdMode: "premium" } as never),
        "premium",
      );
    });
  });

  it("turns each action into the assistant's reaction", async () => {
    await withSettings({ enabled: true }, () => {
      assert.deepEqual(voicemailDetectionFor(OUTBOUND as never), {
        action: "end_call",
      });
      assert.deepEqual(
        voicemailDetectionFor({
          ...OUTBOUND,
          voicemailAction: "leave_message",
          voicemailMessage: "  Hi, this is Sofia from Acme.  ",
        } as never),
        { action: "leave_message", message: "Hi, this is Sofia from Acme." },
      );
      assert.deepEqual(
        voicemailDetectionFor({
          ...OUTBOUND,
          voicemailAction: "continue_conversation",
        } as never),
        { action: "continue_conversation" },
      );
    });
  });

  it("ends the call rather than leave a message nobody wrote", async () => {
    await withSettings({ enabled: true }, () => {
      for (const voicemailMessage of [null, "   "]) {
        assert.deepEqual(
          voicemailDetectionFor({
            ...OUTBOUND,
            voicemailAction: "leave_message",
            voicemailMessage,
          } as never),
          { action: "end_call" },
        );
      }
    });
  });

  it("leaves the assistant as it was when detection does not apply", async () => {
    await withSettings({ enabled: false }, () => {
      assert.equal(voicemailDetectionFor(OUTBOUND as never), null);
    });
    await withSettings({ enabled: true }, () => {
      assert.equal(
        voicemailDetectionFor({ ...OUTBOUND, amdEnabled: false } as never),
        null,
      );
      assert.equal(
        voicemailDetectionFor({ ...OUTBOUND, type: "receptionist" } as never),
        null,
      );
    });
  });

  it("reads drift only where a reaction is expected", () => {
    const leave = { action: "leave_message" as const, message: "Hi there" };
    // Nothing expected: switching the feature off never re-syncs anyone.
    assert.equal(voicemailDetectionSynced(null, null), true);
    assert.equal(voicemailDetectionSynced(null, { action: "end_call" }), true);
    // Not reported while a reaction is expected: it cannot be shown to hold
    // it, and the call is about to ask for detection.
    assert.equal(voicemailDetectionSynced(leave, undefined), false);
    assert.equal(
      voicemailDetectionSynced({ action: "end_call" }, undefined),
      false,
    );
    // Nothing expected and nothing reported: no drift either.
    assert.equal(voicemailDetectionSynced(null, undefined), true);
    // Stale.
    assert.equal(voicemailDetectionSynced({ action: "end_call" }, null), false);
    assert.equal(
      voicemailDetectionSynced(
        { action: "end_call" },
        { action: "continue_conversation" },
      ),
      false,
    );
    assert.equal(
      voicemailDetectionSynced(leave, {
        action: "leave_message",
        message: "Old words",
      }),
      false,
    );
    // Current, whatever whitespace the provider echoes back.
    assert.equal(
      voicemailDetectionSynced(leave, {
        action: "leave_message",
        message: " Hi there ",
      }),
      true,
    );
    assert.equal(
      voicemailDetectionSynced({ action: "end_call" }, { action: "end_call" }),
      true,
    );
  });

  it("prices one detection at the provider's list price × the call margin (BILL-023)", () => {
    assert.deepEqual(machineDetectionCharge("standard", 2.5), {
      providerCostUsd: 0.002,
      chargedCredits: 0.005,
    });
    assert.deepEqual(machineDetectionCharge("premium", 2.5), {
      providerCostUsd: 0.0065,
      chargedCredits: 0.01625,
    });
    assert.deepEqual(machineDetectionCharge("standard", 1), {
      providerCostUsd: 0.002,
      chargedCredits: 0.002,
    });
  });

  it("quotes the prices the settlement charges, and says whether it is offered (BILL-021)", async () => {
    await withSettings({ enabled: true, margin: 2.5 }, () => {
      assert.deepEqual(machineDetectionOffer(), {
        available: true,
        pricePerDetection: { standard: 0.005, premium: 0.01625 },
      });
    });
    await withSettings({ enabled: false }, () => {
      assert.equal(machineDetectionOffer().available, false);
    });
  });
});

// ── The dial ─────────────────────────────────────────────────────────────

/** An inline agent call with every gate open; captures what reaches the provider. */
function buildDial(
  agentOverrides: Record<string, unknown> = {},
  options: {
    /** Whether the assistant's tools and voicemail reaction verify. */
    toolsVerified?: boolean;
  } = {},
) {
  const requests: Array<Record<string, unknown>> = [];
  const created: Array<Record<string, unknown>> = [];
  /** Agent-call writes and the provider request, in the order they ran. */
  const log: string[] = [];
  const agent = {
    id: "agent-1",
    name: "Sofia",
    type: "appointment_booking",
    providerAssistantId: "assistant-1",
    providerTexmlAppId: "app-1",
    callerNumberId: null,
    timezone: "UTC",
    amdEnabled: true,
    amdMode: "standard",
    voicemailAction: "end_call",
    voicemailMessage: null,
    ...agentOverrides,
  };
  const service = new VoiceAgentCallService(
    {
      require: async () => agent,
      assertReadyForCalls: () => {},
      ensureCallingApp: async () => {},
      ensureInsightGroup: async () => {},
      ensureToolEndpoints: async () => options.toolsVerified ?? true,
    } as never,
    { require: () => ({ variables: [] }) } as never,
    {
      // The repository returns the row it wrote, like Prisma does.
      create: async (data: Record<string, unknown>) => {
        created.push(data);
        return { id: "agent-call-1", ...data };
      },
      findByIdempotencyKey: async () => null,
      update: async (id: string, data: Record<string, unknown>) => {
        log.push(`update ${JSON.stringify(data)}`);
        return { id, ...data };
      },
    } as never,
    {
      createCall: async () => ({ id: "call-1" }),
      attachTelephony: async () => ({ id: "call-1" }),
      markForciblyEnded: async () => ({}),
    } as never,
    {
      startCall: async (request: Record<string, unknown>) => {
        requests.push(request);
        log.push("request");
        return {
          providerCallId: "v3:cc-1",
          callControlId: "v3:cc-1",
          callSessionId: null,
        };
      },
    } as never,
    { findOrCreateByPhone: async () => ({ id: "contact-1" }) } as never,
    { findOnDNC: async () => null } as never,
    { getBalance: async () => 100 } as never,
    {
      listOutboundCallerIds: async () => [
        { id: "num-1", phoneNumber: "+13055550001" },
      ],
    } as never,
    {
      getCachedUserById: async () => ({ canCall: true, freeCallTrial: false }),
    } as never,
  );
  return { service, requests, created, log };
}

const TO = "+13055559999";

describe("an agent call asks for detection (AGENT-026)", () => {
  it("asks in the agent's mode, pins it on the call, and has the verdict posted to the call's own token route", async () => {
    await withSettings({ enabled: true }, async () => {
      const { service, requests, created } = buildDial({ amdMode: "premium" });

      await service.startCall(CTX as never, "agent-1", { to: TO });

      assert.equal(created[0]!.amdMode, "premium");
      const detection = requests[0]!.machineDetection as {
        mode: string;
        resultCallbackUrl: string;
      };
      assert.equal(detection.mode, "premium");
      const match = detection.resultCallbackUrl.match(
        /\/api\/ai-voice-agents\/webhooks\/status\/agent-call-1\/(rvc_[0-9a-f]+)$/,
      );
      assert.ok(match, detection.resultCallbackUrl);
      // The same per-call secret the status callback proves itself with.
      assert.equal(hashApiKey(match[1]!), created[0]!.callbackTokenHash);
    });
  });

  it("reaches every surface without anything in its request: dashboard, public API, MCP, CLI, n8n", async () => {
    await withSettings({ enabled: true }, async () => {
      for (const source of ["agent_dashboard", "agent_api", "agent_mcp"]) {
        const { service, requests } = buildDial();
        await service.startCall(CTX as never, "agent-1", {
          to: TO,
          dispatch: { source: source as never },
        });
        assert.equal(
          (requests[0]!.machineDetection as { mode: string }).mode,
          "standard",
          source,
        );
      }
    });
  });

  it("places the call without detection when its assistant could not be verified", async () => {
    await withSettings({ enabled: true }, async () => {
      const { service, requests, created, log } = buildDial(
        {},
        { toolsVerified: false },
      );

      await service.startCall(CTX as never, "agent-1", { to: TO });

      assert.equal(created[0]!.amdMode, "standard", "asked for at first");
      assert.equal("machineDetection" in requests[0]!, false);
      // Unpinned on the row before the request left, so no verdict is
      // recorded or charged against it.
      const unpinned = log.indexOf('update {"amdMode":null}');
      assert.ok(unpinned >= 0, log.join(" | "));
      assert.ok(unpinned < log.indexOf("request"), log.join(" | "));
    });
  });

  it("places the call exactly as before with the global switch off (rollback)", async () => {
    await withSettings({ enabled: false }, async () => {
      const { service, requests, created } = buildDial();

      await service.startCall(CTX as never, "agent-1", { to: TO });

      assert.equal(created[0]!.amdMode, null);
      assert.equal("machineDetection" in requests[0]!, false);
    });
  });

  it("places it without detection for an agent whose owner turned it off", async () => {
    await withSettings({ enabled: true }, async () => {
      const { service, requests, created } = buildDial({ amdEnabled: false });

      await service.startCall(CTX as never, "agent-1", { to: TO });

      assert.equal(created[0]!.amdMode, null);
      assert.equal("machineDetection" in requests[0]!, false);
    });
  });
});

// ── The verdict ──────────────────────────────────────────────────────────

const STATUS_TOKEN = "rvc_status-token";

/** The provider's verdict vocabulary, as the adapter folds it. */
const VERDICTS: Record<string, string> = {
  human: "human",
  machine_start: "machine",
  machine_end_beep: "machine",
  fax: "fax",
  unknown: "unknown",
};

function buildResults(
  row: Record<string, unknown> = {},
  options: {
    /** The call row's outcome, as a tool or the booking left it. */
    callOutcome?: string | null;
    /** Whether a tool recorded a meeting action on the call (AGENT-017). */
    toolActions?: boolean;
  } = {},
) {
  const state: Record<string, unknown> = {
    id: "agent-call-1",
    agentId: "agent-1",
    userId: "user-1",
    organizationId: "org-1",
    callId: "call-1",
    providerCallControlId: "v3:cc-1",
    providerConversationId: "conv-1",
    outcome: null,
    answeredBy: null,
    amdMode: "standard",
    callbackTokenHash: hashApiKey(STATUS_TOKEN),
    metadata: {},
    updatedAt: new Date("2026-12-08T10:00:00.000Z"),
    ...row,
  };
  const callRow: { outcome: string | null } = {
    outcome: options.callOutcome ?? null,
  };
  const callOutcomes: Array<{ id: string; outcome: string }> = [];
  const events: Array<Record<string, unknown>> = [];
  const statusWrites: Array<Record<string, unknown>> = [];
  const hooks: {
    /** Runs right after the verdict's read, before its outcome writes. */
    afterVerdictRead?: () => void;
    /** Runs right after the analysis read the call, before its writes. */
    afterAnalysisRead?: () => void;
  } = {};
  /** The conditions both outcome writes check, as the repositories do. */
  type Guards = {
    protectToolActions?: boolean;
    keepOutcomes?: readonly string[];
    unlessAnsweredBy?: readonly string[];
  };
  const refused = (current: string | null, outcome: string, guards: Guards) =>
    (guards.protectToolActions === true && options.toolActions === true) ||
    (current !== outcome && (guards.keepOutcomes ?? []).includes(current!)) ||
    (guards.unlessAnsweredBy ?? []).includes(state.answeredBy as string);
  const service = new VoiceAgentResultService(
    {
      findById: async () => ({ ...state }),
      findByConversationId: async (conversationId: string) => {
        if (conversationId !== state.providerConversationId) return null;
        const read = { ...state };
        hooks.afterAnalysisRead?.();
        return read;
      },
      // The repository's condition: a call that asked, and the first verdict.
      recordAnsweredBy: async (_id: string, answeredBy: string) => {
        if (state.amdMode && state.answeredBy === null) {
          state.answeredBy = answeredBy;
        }
        const read = { ...state };
        hooks.afterVerdictRead?.();
        return read;
      },
      // The repository's conditions: a real transition, and the guards.
      updateOutcomeIfChanged: async (
        _id: string,
        outcome: string,
        guards: Guards = {},
      ) => {
        if (state.outcome === outcome) return null;
        if (refused(state.outcome as string | null, outcome, guards)) {
          return null;
        }
        state.outcome = outcome;
        return { ...state };
      },
      update: async (_id: string, data: Record<string, unknown>) => {
        statusWrites.push(data);
        Object.assign(state, data);
        return { ...state };
      },
    } as never,
    {
      findByIdForOwner: async () => ({ id: "agent-1" }),
    } as never,
    {
      readAnalysis: () => ({
        summary: true,
        outcome: true,
        sentiment: false,
        insightIds: { summary: "insight-summary", outcome: "insight-outcome" },
      }),
    } as never,
    {
      updateOutcomeUnlessTakenOver: async (
        id: string,
        outcome: string,
        guards: Guards = {},
      ) => {
        if (refused(callRow.outcome, outcome, guards)) return null;
        callRow.outcome = outcome;
        callOutcomes.push({ id, outcome });
        return {
          id,
          outcome,
          fromNumber: "+13055550001",
          toNumber: TO,
          status: "answered",
          direction: "outbound",
          startedAt: null,
          answeredAt: null,
          endedAt: null,
          durationSeconds: null,
        };
      },
    } as never,
    {
      parseMachineDetection: (body: { AnsweredBy?: string }) =>
        (body?.AnsweredBy && VERDICTS[body.AnsweredBy]) ?? null,
      // The real adapter's parser, in miniature.
      parseInsightWebhook: (body: {
        conversation_id: string;
        outcome: string;
      }) => ({
        conversationId: body.conversation_id,
        insightGroupId: null,
        insights: [
          { insightId: "insight-summary", result: "Left after the greeting." },
          {
            insightId: "insight-outcome",
            result: JSON.stringify({ outcome: body.outcome }),
          },
        ],
      }),
    } as never,
    {} as never,
    {
      enqueue: async (event: Record<string, unknown>) => {
        events.push(event);
      },
    } as never,
    {} as never,
    {} as never,
  );
  const deliver = (body: Record<string, unknown>, token = STATUS_TOKEN) =>
    service.applyStatusCallback("agent-call-1", token, {
      CallSid: "v3:cc-1",
      ...body,
    });
  /** The post-call analysis, proposing `outcome`, on its own route. */
  const analyse = (outcome: string) =>
    service.applyInsightCallback(
      "agent-1",
      voiceAgentInsightsToken("agent-1"),
      { conversation_id: "conv-1", outcome },
    );
  return {
    deliver,
    analyse,
    state,
    callRow,
    callOutcomes,
    events,
    statusWrites,
    hooks,
  };
}

describe("the detection verdict (AGENT-026)", () => {
  it("records a machine and reports the call the way an agent voicemail is reported: no_answer", async () => {
    const { deliver, state, callOutcomes, events, statusWrites } =
      buildResults();

    assert.equal(await deliver({ AnsweredBy: "machine_start" }), true);

    assert.equal(state.answeredBy, "machine");
    assert.equal(state.outcome, "no_answer");
    assert.deepEqual(callOutcomes, [{ id: "call-1", outcome: "no_answer" }]);
    assert.equal(events.length, 1);
    assert.equal(
      (events[0]!.data as Record<string, unknown>).outcome,
      "no_answer",
    );
    // The detection callback carries no status, so the status never moves.
    assert.deepEqual(statusWrites, []);
  });

  it("treats a fax like a machine: never a conversation with a person", async () => {
    const { deliver, state } = buildResults();
    await deliver({ AnsweredBy: "fax" });
    assert.equal(state.answeredBy, "fax");
    assert.equal(state.outcome, "no_answer");
  });

  it("records a person, or an inconclusive verdict, and lets the call go on", async () => {
    for (const verdict of ["human", "unknown"]) {
      const { deliver, state, callOutcomes, events } = buildResults();
      await deliver({ AnsweredBy: verdict });
      assert.equal(state.answeredBy, verdict);
      assert.equal(state.outcome, null, verdict);
      assert.deepEqual(callOutcomes, []);
      assert.deepEqual(events, []);
    }
  });

  it("keeps the first verdict: a replayed or contradicting callback changes nothing", async () => {
    const { deliver, state, events } = buildResults();

    await deliver({ AnsweredBy: "machine_start" });
    await deliver({ AnsweredBy: "machine_start" });
    await deliver({ AnsweredBy: "human" });

    assert.equal(state.answeredBy, "machine");
    assert.equal(events.length, 1, "one outcome event, not one per delivery");
  });

  it("turns an earlier analysis's outcome into no_answer when the verdict comes second", async () => {
    const { deliver, state } = buildResults({ outcome: "not_interested" });
    await deliver({ AnsweredBy: "machine_end_beep" });
    assert.equal(state.outcome, "no_answer");
  });

  it("does not let an analysis that read the call before the verdict overwrite it", async () => {
    const { deliver, analyse, state, callRow, events, hooks } = buildResults();
    // The analysis reads the call before any verdict. A verdict delivered
    // late is stored while it runs; its outcome writes come after.
    hooks.afterAnalysisRead = () => {
      state.answeredBy = "machine";
    };

    await analyse("not_interested");
    assert.equal(state.outcome, null, "the analysis wrote no outcome");
    assert.equal(callRow.outcome, null);

    await deliver({ AnsweredBy: "machine_start" });
    assert.equal(state.outcome, "no_answer");
    assert.equal(callRow.outcome, "no_answer");
    assert.deepEqual(
      events.map((event) => (event.data as Record<string, unknown>).outcome),
      ["no_answer"],
    );
  });

  it("does not let an analysis that read the call before a tool's booking replace it", async () => {
    for (const outcome of ["meeting_booked", "callback_scheduled"]) {
      const { analyse, state, callRow, callOutcomes, events, hooks } =
        buildResults();
      hooks.afterAnalysisRead = () => {
        state.outcome = outcome;
        callRow.outcome = outcome;
      };

      await analyse("not_interested");

      assert.equal(state.outcome, outcome, outcome);
      assert.equal(callRow.outcome, outcome, outcome);
      assert.deepEqual(callOutcomes, []);
      assert.deepEqual(events, []);
    }
  });

  it("never lets a later analysis turn a voicemail into a person's answer", async () => {
    const { deliver, analyse, state, callOutcomes, events } = buildResults();

    await deliver({ AnsweredBy: "machine_start" });
    assert.equal(await analyse("not_interested"), true);

    assert.equal(state.outcome, "no_answer");
    assert.deepEqual(callOutcomes, [{ id: "call-1", outcome: "no_answer" }]);
    assert.equal(events.length, 1, "only the verdict's outcome is published");
    // The rest of the analysis still lands.
    assert.equal(state.summary, "Left after the greeting.");
  });

  it("does not override a meeting or callback a tool really created (AGENT-006)", async () => {
    for (const outcome of ["meeting_booked", "callback_scheduled"]) {
      const { deliver, state, events } = buildResults({ outcome });
      await deliver({ AnsweredBy: "machine_start" });
      assert.equal(state.answeredBy, "machine");
      assert.equal(state.outcome, outcome);
      assert.deepEqual(events, []);
    }
  });

  it("keeps a meeting or callback a tool stores between the verdict's read and its write", async () => {
    for (const outcome of ["meeting_booked", "callback_scheduled"]) {
      const { deliver, state, callRow, callOutcomes, events, hooks } =
        buildResults();
      // The verdict read the call with no outcome; the tool's write lands
      // right after, on both rows, as the booking and the callback tool do.
      hooks.afterVerdictRead = () => {
        state.outcome = outcome;
        callRow.outcome = outcome;
      };

      await deliver({ AnsweredBy: "machine_start" });

      assert.equal(state.answeredBy, "machine");
      assert.equal(state.outcome, outcome, outcome);
      assert.equal(callRow.outcome, outcome, outcome);
      assert.deepEqual(callOutcomes, []);
      assert.deepEqual(events, []);
    }
  });

  it("leaves standing a meeting action a tool recorded on the call (AGENT-017)", async () => {
    // A reminder call where the person confirmed: the attendance tool
    // recorded its action and its answer before the verdict arrived.
    const { deliver, state, callOutcomes, events } = buildResults(
      { outcome: "confirmed" },
      { toolActions: true },
    );
    await deliver({ AnsweredBy: "machine_start" });
    assert.equal(state.answeredBy, "machine");
    assert.equal(state.outcome, "confirmed");
    assert.deepEqual(callOutcomes, []);
    assert.deepEqual(events, []);
  });

  it("ignores a verdict for a call that never asked for detection", async () => {
    const { deliver, state, events } = buildResults({ amdMode: null });
    await deliver({ AnsweredBy: "machine_start" });
    assert.equal(state.answeredBy, null);
    assert.equal(state.outcome, null);
    assert.deepEqual(events, []);
  });

  it("writes nothing for a token that does not verify", async () => {
    const { deliver, state, events } = buildResults();
    assert.equal(
      await deliver({ AnsweredBy: "machine_start" }, "rvc_forged"),
      false,
    );
    assert.equal(state.answeredBy, null);
    assert.deepEqual(events, []);
  });

  it("does nothing for a status callback with no verdict in it", async () => {
    const { deliver, state } = buildResults();
    await deliver({});
    assert.equal(state.answeredBy, null);
  });
});

// ── The charge ───────────────────────────────────────────────────────────

/** Whether a call's detection debit is marked as done (`amdDebitedAt`). */
const debited = (row: Record<string, unknown>) =>
  row.amdDebitedAt instanceof Date;

function buildBilling(row: Record<string, unknown> = {}) {
  const state: Record<string, unknown> = {
    id: "agent-call-1",
    userId: "user-1",
    organizationId: "org-1",
    callId: "call-1",
    providerConversationId: null,
    providerCallControlId: "v3:cc-1",
    amdMode: "standard",
    answeredBy: "machine",
    amdCostUsd: null,
    amdChargedCredits: null,
    amdDebitedAt: null,
    ...row,
  };
  /** The ledger: a key is taken once; a replay is refused, not charged. */
  const ledger = new Map<
    string,
    { ctx: unknown; amount: number; source: string }
  >();
  const attempts: string[] = [];
  const failures = { debit: 0, marker: 0 };
  /** Runs just before the claim is written, as a concurrent worker would. */
  const hooks: { beforeClaim?: () => void } = {};
  const service = new VoiceAgentBillingService(
    {
      findById: async () => ({ ...state }),
      // The repository's conditions: the first claim wins, the marker once.
      claimAmdCharge: async (_id: string, cost: number, charged: number) => {
        hooks.beforeClaim?.();
        if (state.amdChargedCredits !== null) return false;
        state.amdCostUsd = cost;
        state.amdChargedCredits = charged;
        return true;
      },
      markAmdDebited: async () => {
        if (failures.marker > 0) {
          failures.marker -= 1;
          throw new Error("the database blinked");
        }
        state.amdDebitedAt ??= new Date();
      },
    } as never,
    {} as never,
    {} as never,
    // No usage records yet: the detection is owed regardless.
    { fetchUsageRecords: async () => [] } as never,
    {
      consumeCredits: async (
        ctx: unknown,
        amount: number,
        ref: { idempotencyKey: string; source: string },
      ) => {
        attempts.push(ref.idempotencyKey);
        if (failures.debit > 0) {
          failures.debit -= 1;
          throw new Error("the database blinked");
        }
        if (!ledger.has(ref.idempotencyKey)) {
          ledger.set(ref.idempotencyKey, { ctx, amount, source: ref.source });
        }
        return {};
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, state, ledger, attempts, failures, hooks };
}

describe("the detection charge (BILL-023)", () => {
  it("charges one detection at list price × call margin, to the call's own workspace, under its own key", async () => {
    await withSettings({ enabled: true, margin: 2.5 }, async () => {
      const { service, state, ledger } = buildBilling();

      await service.settle("agent-call-1");

      assert.deepEqual(
        [...ledger.entries()],
        [
          [
            "amd-detection:agent-call-1",
            {
              ctx: { userId: "user-1", organizationId: "org-1" },
              amount: 0.005,
              source: "telnyx.amd.detection",
            },
          ],
        ],
      );
      assert.equal(state.amdCostUsd, 0.002);
      assert.equal(state.amdChargedCredits, 0.005);
      assert.ok(debited(state));
    });
  });

  it("charges Premium at its own price", async () => {
    await withSettings({ enabled: true, margin: 2.5 }, async () => {
      const { service, ledger } = buildBilling({ amdMode: "premium" });
      await service.settle("agent-call-1");
      assert.equal(ledger.get("amd-detection:agent-call-1")!.amount, 0.01625);
    });
  });

  it("charges a detection whatever it found: a person costs the same as a machine", async () => {
    await withSettings({ enabled: true, margin: 2.5 }, async () => {
      for (const answeredBy of ["human", "machine", "fax", "unknown"]) {
        const { service, ledger } = buildBilling({ answeredBy });
        await service.settle("agent-call-1");
        assert.equal(ledger.size, 1, answeredBy);
        assert.equal(
          ledger.get("amd-detection:agent-call-1")!.amount,
          0.005,
          answeredBy,
        );
      }
    });
  });

  it("charges nothing for detection that never ran: no verdict, or none requested", async () => {
    await withSettings({ enabled: true }, async () => {
      for (const row of [{ answeredBy: null }, { amdMode: null }]) {
        const { service, ledger, attempts, state } = buildBilling(row);
        await service.settle("agent-call-1");
        assert.equal(ledger.size, 0);
        assert.deepEqual(attempts, []);
        assert.equal(state.amdChargedCredits, null);
        assert.equal(debited(state), false);
      }
    });
  });

  it("still charges a detection that ran after the switch was turned off", async () => {
    // The call asked for it while the switch was on; the provider ran it.
    await withSettings({ enabled: false, margin: 2.5 }, async () => {
      const { service, ledger } = buildBilling();
      await service.settle("agent-call-1");
      assert.equal(ledger.size, 1);
    });
  });

  it("settles once: later sweeps charge nothing more", async () => {
    await withSettings({ enabled: true }, async () => {
      const { service, attempts } = buildBilling();
      await service.settle("agent-call-1");
      await service.settle("agent-call-1");
      assert.deepEqual(attempts, ["amd-detection:agent-call-1"]);
    });
  });

  it("retries a debit that failed, and never charges twice after a crash before the marker", async () => {
    await withSettings({ enabled: true, margin: 2.5 }, async () => {
      // The debit fails: the claim stays without its marker, so the next
      // sweep debits it again.
      const failedDebit = buildBilling();
      failedDebit.failures.debit = 1;
      await failedDebit.service.settle("agent-call-1");
      assert.equal(failedDebit.ledger.size, 0);
      assert.equal(failedDebit.state.amdChargedCredits, 0.005);
      assert.equal(debited(failedDebit.state), false);
      await failedDebit.service.settle("agent-call-1");
      assert.equal(failedDebit.ledger.size, 1);
      assert.ok(debited(failedDebit.state));

      // The debit lands but the marker does not: the retry finds the key
      // taken, charges nothing new, and writes the marker.
      const lostMarker = buildBilling();
      lostMarker.failures.marker = 1;
      await lostMarker.service.settle("agent-call-1");
      assert.equal(debited(lostMarker.state), false);
      await lostMarker.service.settle("agent-call-1");
      assert.equal(lostMarker.ledger.size, 1);
      assert.deepEqual(lostMarker.attempts, [
        "amd-detection:agent-call-1",
        "amd-detection:agent-call-1",
      ]);
      assert.equal(lostMarker.state.amdChargedCredits, 0.005);
      assert.ok(debited(lostMarker.state));
    });
  });

  it("retries at the amount first priced, even after the margin changed", async () => {
    // Priced at 2.5 and the debit fails; by the retry the margin is 3.0. The
    // first debit that lands must be the amount the call claimed.
    const failedDebit = buildBilling();
    failedDebit.failures.debit = 1;
    await withSettings({ enabled: true, margin: 2.5 }, () =>
      failedDebit.service.settle("agent-call-1"),
    );
    assert.equal(failedDebit.state.amdChargedCredits, 0.005);
    assert.equal(failedDebit.ledger.size, 0);
    await withSettings({ enabled: true, margin: 3 }, () =>
      failedDebit.service.settle("agent-call-1"),
    );
    assert.equal(
      failedDebit.ledger.get("amd-detection:agent-call-1")!.amount,
      0.005,
    );
    assert.equal(failedDebit.state.amdChargedCredits, 0.005);
    assert.ok(debited(failedDebit.state));

    // Priced and debited at 2.5, then the marker write fails; the retry at
    // 3.0 is refused by the ledger, and the breakdown still says 2.5's price.
    const { service, state, ledger, failures } = buildBilling();
    failures.marker = 1;
    await withSettings({ enabled: true, margin: 2.5 }, () =>
      service.settle("agent-call-1"),
    );
    await withSettings({ enabled: true, margin: 3 }, () =>
      service.settle("agent-call-1"),
    );
    assert.equal(ledger.get("amd-detection:agent-call-1")!.amount, 0.005);
    assert.equal(state.amdChargedCredits, 0.005);
    assert.ok(debited(state));

    // A detection priced after the change is charged at the new margin.
    const fresh = buildBilling();
    await withSettings({ enabled: true, margin: 3 }, () =>
      fresh.service.settle("agent-call-1"),
    );
    assert.equal(fresh.ledger.get("amd-detection:agent-call-1")!.amount, 0.006);
    assert.equal(fresh.state.amdChargedCredits, 0.006);
  });

  it("leaves the debit to the worker whose claim won, and finishes it if that worker never did", async () => {
    await withSettings({ enabled: true, margin: 2.5 }, async () => {
      const { service, state, ledger, attempts, hooks } = buildBilling();
      // Another worker claims between this one's read and its claim, then
      // dies before debiting.
      hooks.beforeClaim = () => {
        state.amdCostUsd = 0.002;
        state.amdChargedCredits = 0.005;
      };
      await service.settle("agent-call-1");
      assert.deepEqual(attempts, [], "the losing worker debits nothing");
      assert.equal(debited(state), false);

      // The next sweep finds the claim without its marker and debits it.
      hooks.beforeClaim = undefined;
      await service.settle("agent-call-1");
      assert.equal(ledger.get("amd-detection:agent-call-1")!.amount, 0.005);
      assert.ok(debited(state));
    });
  });

  it("charges a personal workspace's own balance, never an organization's", async () => {
    await withSettings({ enabled: true }, async () => {
      const { service, ledger } = buildBilling({ organizationId: null });
      await service.settle("agent-call-1");
      assert.deepEqual(ledger.get("amd-detection:agent-call-1")!.ctx, {
        userId: "user-1",
        organizationId: null,
      });
    });
  });
});

// ── The agent's settings and its assistant ───────────────────────────────

const AGENT = {
  id: "agent-1",
  userId: "user-1",
  organizationId: "org-1",
  name: "Sofia",
  type: "appointment_booking",
  status: "active",
  modelProvider: "ringee",
  llmApiKeyRef: null,
  voiceId: null,
  timezone: "UTC",
  providerAssistantId: "assistant-1",
  conversationSettings: null,
  qualificationConfig: null,
  knowledgeSources: [],
  calendarId: null,
  callerNumberId: null,
  amdEnabled: true,
  amdMode: "standard",
  voicemailAction: "end_call",
  voicemailMessage: null,
};

function supportToolUrl(): string {
  const base = (config.PUBLIC_BACKEND_URL as string).replace(/\/+$/, "");
  return `${base}/api/ai-voice-agents/tools/agent-1/request-human-support`;
}

function buildAgents(options: {
  agent?: Record<string, unknown>;
  /** What the provider reports for the assistant's voicemail reaction. */
  stored?: unknown;
}) {
  const agent = { ...AGENT, ...(options.agent ?? {}) };
  const syncs: string[] = [];
  const writes: Array<Record<string, unknown>> = [];
  const service = new VoiceAgentService(
    {
      // The repository's scope: the agent, only from its own workspace — an
      // organization by its id, a personal one by owner and no organization.
      findByIdForOwner: async (
        ctx: { userId: string; organizationId: string | null },
        id: string,
      ) =>
        id === agent.id &&
        (ctx.organizationId
          ? ctx.organizationId === agent.organizationId
          : ctx.userId === agent.userId && agent.organizationId === null)
          ? agent
          : null,
      update: async (_id: string, data: Record<string, unknown>) => {
        writes.push(data);
        return { ...agent, ...data };
      },
    } as never,
    {
      require: () => ({
        variables: [],
        buildSafetyInstructions: () => "Stay safe.",
        buildTools: (ctx: { agentId: string; toolBaseUrl: string }) => [
          {
            kind: "webhook",
            name: "request_human_support",
            description: "Notify an administrator.",
            url: `${ctx.toolBaseUrl}/${ctx.agentId}/request-human-support`,
            method: "POST",
            headers: [],
          },
        ],
      }),
    } as never,
    {} as never,
    {
      getAssistant: async () => ({
        assistantId: "assistant-1",
        callingAppId: "calling-app-1",
        unauthenticatedWebCallsEnabled: false,
        runtimeContextConfigured: true,
        toolWebhookUrls: [supportToolUrl()],
        handoffAssistantIds: [],
        ...(options.stored !== undefined
          ? { voicemailDetection: options.stored }
          : {}),
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { listByDestination: async () => [] } as never,
    {
      handoffTargetsFor: async () => [],
      acceptsHandoffs: () => false,
      resolveDestination: async () => ({ ok: false, reason: "none" }),
    } as never,
  );
  const internals = service as unknown as {
    syncToProvider: (ctx: unknown, agentId: string) => Promise<unknown>;
    resolveConversation: () => Promise<unknown>;
    composeConfig: (
      ctx: unknown,
      agent: unknown,
      insightGroupId: string,
    ) => Promise<Record<string, unknown>>;
  };
  internals.syncToProvider = async (_ctx, agentId) => {
    syncs.push(agentId);
    return { ...agent, status: "active" };
  };
  internals.resolveConversation = async () => ({
    company: { name: "Acme", description: "", website: "" },
    promptContext: { language: "en", timezone: "UTC" },
    defaults: {
      greetingMode: "assistant_speaks_first",
      greeting: "Hi!",
      instructions: "Book a meeting.",
      postConversationEnabled: false,
      postConversationInstructions: "",
    },
  });
  return { service, agent, syncs, writes, internals };
}

describe("the agent's assistant follows its detection settings (AGENT-026)", () => {
  it("sends the voicemail reaction with the assistant, only while detection applies", async () => {
    await withSettings({ enabled: true }, async () => {
      const { internals, agent } = buildAgents({
        agent: { voicemailAction: "leave_message", voicemailMessage: "Hi!" },
      });
      const composed = await internals.composeConfig(CTX, agent, "group-1");
      assert.deepEqual(composed.voicemailDetection, {
        action: "leave_message",
        message: "Hi!",
      });
    });
    await withSettings({ enabled: false }, async () => {
      const { internals, agent } = buildAgents({});
      const composed = await internals.composeConfig(CTX, agent, "group-1");
      assert.equal(composed.voicemailDetection, null);
    });
  });

  it("re-syncs before a dial an assistant that does not hold the expected reaction", async () => {
    await withSettings({ enabled: true }, async () => {
      for (const stored of [
        null,
        { action: "continue_conversation" },
        { action: "leave_message", message: "Old words" },
        // No telephony settings reported at all.
        undefined,
      ]) {
        const { service, agent, syncs } = buildAgents({ stored });
        await service.ensureToolEndpoints(CTX as never, agent as never);
        assert.deepEqual(syncs, ["agent-1"], String(JSON.stringify(stored)));
      }
    });
  });

  it("leaves a current assistant alone", async () => {
    await withSettings({ enabled: true }, async () => {
      const { service, agent, syncs } = buildAgents({
        stored: { action: "end_call" },
      });
      await service.ensureToolEndpoints(CTX as never, agent as never);
      assert.deepEqual(syncs, []);
    });
  });

  it("re-syncs nobody when the switch is off or an agent has detection off", async () => {
    for (const stored of [null, undefined]) {
      await withSettings({ enabled: false }, async () => {
        const { service, agent, syncs } = buildAgents({ stored });
        await service.ensureToolEndpoints(CTX as never, agent as never);
        assert.deepEqual(syncs, []);
      });
      await withSettings({ enabled: true }, async () => {
        const { service, agent, syncs } = buildAgents({
          agent: { amdEnabled: false },
          stored,
        });
        await service.ensureToolEndpoints(CTX as never, agent as never);
        assert.deepEqual(syncs, []);
      });
    }
  });
});

describe("saving an agent's detection settings (AGENT-026)", () => {
  it("writes only the detection fields a save carries, then re-syncs the assistant", async () => {
    const { service, writes, syncs } = buildAgents({});

    await service.update(CTX as never, "agent-1", {
      amdEnabled: false,
    } as never);
    await service.update(CTX as never, "agent-1", {
      amdMode: "premium",
      voicemailAction: "leave_message",
      voicemailMessage: "  Hi, call us back.  ",
    } as never);

    const detectionKeys = (write: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(write).filter(([key]) =>
          [
            "amdEnabled",
            "amdMode",
            "voicemailAction",
            "voicemailMessage",
          ].includes(key),
        ),
      );
    assert.deepEqual(detectionKeys(writes[0]!), { amdEnabled: false });
    assert.deepEqual(detectionKeys(writes[1]!), {
      amdMode: "premium",
      voicemailAction: "leave_message",
      voicemailMessage: "Hi, call us back.",
    });
    assert.deepEqual(syncs, ["agent-1", "agent-1"]);
  });

  it("refuses to leave a voicemail with nothing to say", async () => {
    const { service, writes } = buildAgents({});
    await assert.rejects(
      service.update(CTX as never, "agent-1", {
        voicemailAction: "leave_message",
        voicemailMessage: "   ",
      } as never),
      BadRequestException,
    );
    // A partial save is checked against what the agent would end up with.
    const saved = buildAgents({ agent: { voicemailAction: "leave_message" } });
    await assert.rejects(
      saved.service.update(CTX as never, "agent-1", { name: "Sofia" } as never),
      BadRequestException,
    );
    assert.deepEqual(writes, []);
    assert.deepEqual(saved.writes, []);
  });

  it("does not ask for a message while detection is off", async () => {
    const { service, writes } = buildAgents({});
    await service.update(CTX as never, "agent-1", {
      amdEnabled: false,
      voicemailAction: "leave_message",
    } as never);
    assert.equal(writes.length, 1);
  });

  it("acts only on an agent in the caller's workspace", async () => {
    const { service, writes } = buildAgents({});
    // The owner's personal workspace is admitted to the module here, so the
    // refusal below comes from the workspace-scoped lookup, not the pilot.
    const pilot = config.AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS;
    config.AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS = ["user-1"];
    try {
      // The same agent id, from another organization, and from the personal
      // workspace of the very member who owns it: refused, nothing written.
      for (const other of [
        { userId: "user-2", organizationId: "org-2" },
        { userId: "user-1", organizationId: null },
      ]) {
        await assert.rejects(
          service.update(other as never, "agent-1", {
            amdEnabled: false,
          } as never),
          NotFoundException,
        );
      }
    } finally {
      config.AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS = pilot;
    }
    assert.equal(writes.length, 0);

    // From its own workspace the same save goes through.
    await service.update(CTX as never, "agent-1", {
      amdEnabled: false,
    } as never);
    assert.equal(writes.length, 1);
    assert.equal(writes[0]!.amdEnabled, false);
  });
});
