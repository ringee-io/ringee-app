import { LeadQualificationService } from "./qualification/lead-qualification.service";
import type {
  LeadQualificationResult,
  QualificationSnapshot,
} from "@ringee/platform";
import { Injectable, Logger, Optional } from "@nestjs/common";
import {
  AiVoiceAgentAnsweredBy,
  AiVoiceAgentCall,
  AiVoiceAgentCallRepository,
  AiVoiceAgentCallStatus,
  AiVoiceAgentHandoffRepository,
  AiVoiceAgentOutcome,
  AiVoiceAgentParticipantRole,
  AiVoiceAgentRepository,
  Call,
  CallOutcome,
  CallRepository,
  CallStatus,
  MeetingReminderExecutionRepository,
  MeetingReminderExecutionStatus,
} from "@ringee/database";
import {
  hashApiKey,
  safeHashEqual,
  voiceAgentInsightsTokenMatches,
  VoiceAgentProviderService,
  type TelephonyConversationDetails,
  type TelephonyEvent,
  type VoiceAgentAnsweredBy,
  type VoiceAgentInsightResult,
} from "@ringee/platform";
import { TranscriptionService } from "../transcription/transcription.service";
import { CustomIntegrationOutboundService } from "../custom-integrations/custom-integration-outbound.service";
import {
  buildVoiceAgentCallOutcomeData,
  normalizeVoiceAgentOutcome,
} from "../custom-integrations/custom-integration-event-builders";
import { VoiceAgentService } from "./voice-agent.service";
import type { VoiceAgentAnalysisSettings } from "./voice-agent.types";
import { executionStatusFor } from "./automations/reminder-execution-status";

/** The attendance answers only the confirmation tool may record (AGENT-017). */
const ATTENDANCE_OUTCOMES: ReadonlySet<AiVoiceAgentOutcome> = new Set([
  AiVoiceAgentOutcome.confirmed,
  AiVoiceAgentOutcome.cannot_attend,
]);

/**
 * Outcomes only a live tool records, because only the tool knows the meeting
 * or the callback exists (AGENT-006). Analysis never writes one, and nothing
 * Ringee infers about the call afterwards replaces one.
 */
const TOOL_BACKED_OUTCOMES: readonly AiVoiceAgentOutcome[] = [
  AiVoiceAgentOutcome.meeting_booked,
  AiVoiceAgentOutcome.callback_scheduled,
  AiVoiceAgentOutcome.appointment_booked,
  AiVoiceAgentOutcome.callback_requested,
];

/** Verdicts that mean no person answered (AGENT-026): never a conversation. */
const MACHINE_VERDICTS: readonly AiVoiceAgentAnsweredBy[] = [
  AiVoiceAgentAnsweredBy.machine,
  AiVoiceAgentAnsweredBy.fax,
];

/** Who produced an agent call's transcript, recorded on the header. */
const VOICE_AGENT_TRANSCRIPT_PROVIDER = "telnyx";

/** Provider call statuses, mapped onto Ringee's own agent-call states. */
const PROVIDER_STATUS_MAP: Record<string, AiVoiceAgentCallStatus> = {
  initiated: AiVoiceAgentCallStatus.initiating,
  ringing: AiVoiceAgentCallStatus.ringing,
  "in-progress": AiVoiceAgentCallStatus.in_progress,
  answered: AiVoiceAgentCallStatus.in_progress,
  completed: AiVoiceAgentCallStatus.completed,
  busy: AiVoiceAgentCallStatus.busy,
  "no-answer": AiVoiceAgentCallStatus.no_answer,
  voicemail: AiVoiceAgentCallStatus.voicemail,
  failed: AiVoiceAgentCallStatus.failed,
  canceled: AiVoiceAgentCallStatus.failed,
};

/** What a finished agent call looks like to every consumer (§16). */
export interface VoiceAgentCallResult {
  call_id: string;
  status: AiVoiceAgentCallStatus;
  queued_at?: string;
  expires_at?: string;
  outcome: AiVoiceAgentOutcome | null;
  summary: string | null;
  sentiment: string | null;
  extracted_data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  qualification?: LeadQualificationResult;
  qualification_configuration_version?: number;
  appointment?: {
    id: string;
    start: string;
    end: string;
  };
}

/**
 * Turns provider conversation events into Ringee's normalized result.
 *
 * Every handler here is safe to run twice. Webhooks are retried, and the two
 * events that fill a result in can arrive in either order — or twice — so each
 * one writes only the half it owns and guards on what is already stored.
 */
@Injectable()
export class VoiceAgentResultService {
  private readonly logger = new Logger(VoiceAgentResultService.name);

  constructor(
    private readonly agentCalls: AiVoiceAgentCallRepository,
    private readonly agents: AiVoiceAgentRepository,
    private readonly agentService: VoiceAgentService,
    private readonly callRepository: CallRepository,
    private readonly provider: VoiceAgentProviderService,
    private readonly transcriptions: TranscriptionService,
    private readonly customIntegrationOutbound: CustomIntegrationOutboundService,
    private readonly reminderExecutions: MeetingReminderExecutionRepository,
    private readonly handoffs: AiVoiceAgentHandoffRepository,
    @Optional() private readonly qualification?: LeadQualificationService,
  ) {}

  /**
   * Entry point for the provider's post-call analysis callback.
   *
   * This is how a finished conversation's summary, outcome, sentiment and
   * extracted fields reach the call at all: the analysis runs provider-side
   * minutes after the call ends, and there is no endpoint to read a finished
   * conversation's results back — so a result that is not delivered here is a
   * result nothing ever recovers.
   *
   * The route is public, so authorization is proved here. The provider stores
   * a URL against the agent's analysis group and nothing else — no headers to
   * set, no signature to pin — so the URL carries a token derived from the
   * agent id, compared in constant time. Everything that does not verify is
   * treated identically: nothing written, nothing disclosed.
   */
  async applyInsightCallback(
    agentId: string,
    token: string,
    body: unknown,
  ): Promise<boolean> {
    if (!voiceAgentInsightsTokenMatches(agentId, token)) {
      this.logger.warn(
        `Rejected an analysis callback for agent ${agentId} (bad token)`,
      );
      return false;
    }

    const delivery = this.provider.parseInsightWebhook(body);
    if (!delivery?.conversationId) return true;

    const agentCall = await this.locateByConversation(delivery.conversationId);
    if (!agentCall) {
      this.logger.debug(
        `Ignoring analysis for conversation ${delivery.conversationId}: no call of agent ${agentId}`,
      );
      return true;
    }
    // The token proves which agent asked for the analysis; the row has to
    // agree. A conversation belonging to another agent is not this agent's to
    // write to, however valid the token is — unless this agent took the call
    // over (AGENT-021). Its analysis then describes the same conversation, but
    // the outcome stays the call's own: it never rewrites what the tools of
    // either agent recorded.
    if (agentCall.agentId !== agentId) {
      const participant = await this.handoffs
        .findParticipant(agentCall.id, agentId)
        .catch(() => null);
      if (participant?.role !== AiVoiceAgentParticipantRole.handoff) {
        this.logger.debug(
          `Ignoring analysis for conversation ${delivery.conversationId}: no call of agent ${agentId}`,
        );
        return true;
      }
      await this.applyInsights(agentCall, delivery.insights, {
        analysisAgentId: agentId,
        outcome: false,
      });
      return true;
    }

    await this.applyInsights(agentCall, delivery.insights);
    this.logger.log(
      `🧠 Analysis stored for agent call ${agentCall.id} (${delivery.insights.length} results)`,
    );
    return true;
  }

  /**
   * Stores the conversation the provider transcribed while the call was live.
   *
   * Read from the provider rather than waited for: the transcript is never
   * pushed anywhere, and it is the one artifact of an agent call that costs
   * nothing — the provider transcribed the conversation in order to hold it,
   * so running Deepgram over the recording afterwards would be paying twice
   * for the same text.
   *
   * Best-effort, like the recording beside it: a transcript that cannot be
   * fetched must never hold up a settlement, and the next sweep tries again.
   */
  async recoverTranscript(agentCall: AiVoiceAgentCall): Promise<void> {
    if (!agentCall.callId || !agentCall.providerConversationId) return;

    try {
      const call = await this.callRepository.findById(agentCall.callId);
      if (!call) return;
      // Already stored. Asking the provider again would fetch text the call
      // already has, on every sweep until the window closes.
      if (await this.transcriptions.hasTranscript(call.id)) return;

      const turns = await this.provider.fetchTranscript(
        agentCall.providerConversationId,
      );
      const agent = await this.agents.findByIdForOwner(
        { userId: agentCall.userId, organizationId: agentCall.organizationId },
        agentCall.agentId,
      );

      await this.transcriptions.saveProviderTranscript(call, {
        provider: VOICE_AGENT_TRANSCRIPT_PROVIDER,
        // What the provider was told to transcribe in. Null while the agent
        // has no voice chosen yet.
        language: agent?.voiceLanguage ?? null,
        turns: turns
          // Tool turns are the agent's own function calls, not speech: they
          // explain the conversation without being part of it.
          .filter((turn) => turn.role !== "tool")
          .map((turn) => ({
            side: turn.role === "agent" ? ("outbound" as const) : "inbound",
            text: turn.text,
          })),
      });
    } catch (error) {
      this.logger.warn(
        `Could not recover the transcript for agent call ${agentCall.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Handles the AI-conversation events. Returns true when the event belonged to
   * an agent call, so the ordinary call lifecycle leaves it alone.
   */
  async handleTelephonyEvent(event: TelephonyEvent): Promise<boolean> {
    if (
      event.type !== "call.conversation.ended" &&
      event.type !== "call.conversation.insights"
    ) {
      return false;
    }

    const conversation = event.conversation;
    if (!conversation) return false;

    const agentCall = await this.locate(event.callControlId, conversation);
    if (!agentCall) {
      // A conversation Ringee did not start — another integration on the same
      // provider account. Not an error, and not ours to record.
      this.logger.debug(
        `Ignoring ${event.providerEventType} for an unknown conversation`,
      );
      return true;
    }

    if (event.type === "call.conversation.ended") {
      await this.applyConversationEnded(agentCall, event, conversation);
    } else {
      await this.applyInsights(agentCall, conversation.insights);
    }
    return true;
  }

  /**
   * Binds the conversation to the call and records that it finished. The
   * telephony status still comes from the call status callback — a conversation
   * that ended is not by itself proof the call completed normally, so the
   * reminder execution that placed it is settled there (a voicemail that held
   * the conversation is a no-answer), not here.
   */
  private async applyConversationEnded(
    agentCall: AiVoiceAgentCall,
    event: TelephonyEvent,
    conversation: TelephonyConversationDetails,
  ): Promise<void> {
    await this.agentCalls.update(agentCall.id, {
      providerConversationId:
        agentCall.providerConversationId ?? conversation.conversationId,
      providerCallControlId:
        agentCall.providerCallControlId ?? event.callControlId,
      ...(agentCall.status === AiVoiceAgentCallStatus.in_progress ||
      agentCall.status === AiVoiceAgentCallStatus.ringing ||
      agentCall.status === AiVoiceAgentCallStatus.initiating
        ? { status: AiVoiceAgentCallStatus.completed }
        : {}),
    });

    // Bind the telephony row too. The control id is already on it — the dial
    // path writes it down — but the session and leg handles are not, and this
    // event is one of the few places they are ever reported. The recording of
    // this call is filed under the session id, so a row that never learns it is
    // a call whose audio nothing can find.
    if (agentCall.callId) {
      const call = await this.callRepository.findById(agentCall.callId);
      const missingControlId = call && !call.callControlId;
      const missingSession = call && !call.callSessionId && event.callSessionId;
      if (call && (missingControlId || missingSession)) {
        await this.callRepository.attachTelephony(call.id, {
          callControlId: call.callControlId ?? event.callControlId,
          callSessionId: event.callSessionId,
          callLegId: event.callLegId,
        });
      }
    }
  }

  /**
   * Maps each analysis result back onto the field that asked for it. The
   * mapping is by insight id — the provider returns results in no particular
   * order, and matching on names would break the moment two agents share one.
   */
  private async applyInsights(
    agentCall: AiVoiceAgentCall,
    results: VoiceAgentInsightResult[],
    options: {
      /** Whose analysis it is: the call's agent unless another took over. */
      analysisAgentId?: string;
      /** Whether the delivery may set the outcome at all. */
      outcome?: boolean;
    } = {},
  ): Promise<void> {
    if (results.length === 0) return;

    const agent = await this.agents.findByIdForOwner(
      { userId: agentCall.userId, organizationId: agentCall.organizationId },
      options.analysisAgentId ?? agentCall.agentId,
    );
    if (!agent) return;

    const analysis: VoiceAgentAnalysisSettings =
      this.agentService.readAnalysis(agent);
    const snapshot =
      agentCall.qualificationSnapshot as unknown as QualificationSnapshot | null;
    const bySlot = this.invert(snapshot?.insightIds ?? analysis.insightIds);

    const update: {
      summary?: string;
      sentiment?: string;
      outcome?: AiVoiceAgentOutcome;
      extractedData?: object;
    } = {};

    let qualificationExtraction: unknown;
    for (const insight of results) {
      const slot = bySlot.get(insight.insightId);
      if (!slot) continue;

      switch (slot) {
        case "qualification": {
          if (snapshot && options.analysisAgentId === undefined)
            qualificationExtraction = this.parse(insight.result);
          break;
        }
        case "summary":
          update.summary = insight.result.trim();
          break;
        case "sentiment":
          update.sentiment = this.readField<string>(
            insight.result,
            "sentiment",
          );
          break;
        case "outcome": {
          if (options.outcome === false) break;
          // Tool-backed results are ground truth: only those tools know that a
          // meeting/callback row actually exists. Analysis may never overwrite
          // one or manufacture one from conversational intent alone.
          if (
            this.isToolBackedOutcome(agentCall.outcome) ||
            agentCall.outcome === AiVoiceAgentOutcome.no_answer
          ) {
            break;
          }
          const value = this.readField<string>(insight.result, "outcome");
          const analyzedOutcome = this.toOutcome(value);
          if (this.isToolBackedOutcome(analyzedOutcome)) {
            this.logger.warn(
              `Ignoring unconfirmed tool-backed outcome "${analyzedOutcome}" for agent call ${agentCall.id}`,
            );
            break;
          }
          // On a call about a scheduled meeting the attendance answer is the
          // confirmation tool's: the analysis neither overwrites the one it
          // recorded nor manufactures one from what it read (AGENT-017).
          if (
            (ATTENDANCE_OUTCOMES.has(analyzedOutcome) ||
              (agentCall.outcome !== null &&
                ATTENDANCE_OUTCOMES.has(agentCall.outcome))) &&
            (await this.isAboutAMeeting(agentCall))
          ) {
            if (ATTENDANCE_OUTCOMES.has(analyzedOutcome)) {
              this.logger.warn(
                `Ignoring analysed attendance "${analyzedOutcome}" for meeting call ${agentCall.id}: only the tool records it`,
              );
            }
            break;
          }
          update.outcome = analyzedOutcome;
          break;
        }
        case "extraction": {
          const parsed = this.parse(insight.result);
          if (parsed && typeof parsed === "object") {
            update.extractedData = parsed as object;
          }
          break;
        }
      }
    }

    if (
      Object.keys(update).length === 0 &&
      qualificationExtraction === undefined
    )
      return;

    // The non-outcome fields may legitimately be refreshed by a replay. The
    // outcome itself is a transition: claim it atomically so concurrent copies
    // of the same provider callback cannot publish it twice.
    const { outcome: proposedOutcome, ...otherUpdates } = update;
    if (Object.keys(otherUpdates).length > 0) {
      await this.agentCalls.update(agentCall.id, otherUpdates);
    }
    let qualificationCall = agentCall;
    if (proposedOutcome) {
      let outcome = proposedOutcome;
      if (outcome === AiVoiceAgentOutcome.no_conversation && agentCall.callId) {
        const call = await this.callRepository.findById(agentCall.callId);
        if (call && !call.answeredAt) outcome = AiVoiceAgentOutcome.no_answer;
      }
      // The checks above read the row as it was when the analysis began. The
      // same rules are conditions of the writes, so a tool's outcome, or a
      // machine verdict (AGENT-026), stored meanwhile still stands.
      const updated = await this.applyKnownOutcome(agentCall, outcome, {
        protectToolActions: true,
        keep: TOOL_BACKED_OUTCOMES,
        unlessAnsweredBy: MACHINE_VERDICTS,
      });
      qualificationCall = updated ?? { ...agentCall, outcome };
    }
    if (qualificationExtraction !== undefined)
      await this.qualification?.complete(
        qualificationCall,
        qualificationExtraction,
      );
  }

  /**
   * Persists and publishes an outcome established by either analysis or a live
   * tool. The atomic transition keeps provider retries from emitting twice.
   * The guards are conditions of the writes themselves, so what a tool stored
   * after the caller read the row still stands.
   */
  async applyKnownOutcome(
    agentCall: AiVoiceAgentCall,
    outcome: AiVoiceAgentOutcome,
    guards: {
      /** A meeting action a tool recorded on the call stands (AGENT-017). */
      protectToolActions?: boolean;
      /** Outcomes this write never replaces, on either row. */
      keep?: readonly AiVoiceAgentOutcome[];
      /** Verdicts on whose calls this write never lands (AGENT-026). */
      unlessAnsweredBy?: readonly AiVoiceAgentAnsweredBy[];
    } = {},
  ): Promise<AiVoiceAgentCall | null> {
    const callOutcome = this.toCallOutcome(outcome);
    const protectToolActions = guards.protectToolActions ?? false;
    const keep = guards.keep ?? [];
    const unlessAnsweredBy = guards.unlessAnsweredBy ?? [];
    const keepOnCall = [
      ...new Set(
        keep.flatMap((kept) => {
          const asCallOutcome = this.toCallOutcome(kept);
          return asCallOutcome ? [asCallOutcome] : [];
        }),
      ),
    ];
    let call: Call | null = null;
    if (agentCall.callId && callOutcome) {
      // The base Call row owns the public disposition used everywhere outside
      // the voice-agent detail. Write it first so a retry can repair the agent
      // row and event if the second write ever fails. A receptionist call a
      // member took over is that member's to disposition: the write is
      // conditional on the row, so the analysis — which lands minutes after
      // the conversation — stays on the agent's own row instead.
      call = await this.callRepository.updateOutcomeUnlessTakenOver(
        agentCall.callId,
        callOutcome,
        { protectToolActions, keepOutcomes: keepOnCall, unlessAnsweredBy },
      );
    }

    const updated = await this.agentCalls.updateOutcomeIfChanged(
      agentCall.id,
      outcome,
      { protectToolActions, keepOutcomes: keep, unlessAnsweredBy },
    );
    if (!updated) return null;

    // Agent analyses do not pass through CallService.setOutcome. Publish only
    // outcomes represented by CallOutcome; agent-specific reminder states stay
    // on AiVoiceAgentCall and cannot leak into the public call event contract.
    // `updatedAt` is this persisted transition's revision. It keeps an outbox
    // replay idempotent without collapsing a later, genuine outcome change.
    // Only an outcome the call actually took is published, and consumers get
    // the telephony detail inline from the row that write returned.
    if (updated.callId && updated.outcome && callOutcome && call) {
      await this.customIntegrationOutbound.enqueue({
        ctx: {
          userId: updated.userId,
          organizationId: updated.organizationId,
        },
        eventEnum: "call_outcome_updated",
        subjectId: updated.callId,
        dedupeKey: `${updated.callId}:outcome:${callOutcome}:${updated.updatedAt.toISOString()}`,
        data: buildVoiceAgentCallOutcomeData(updated, call),
        occurredAt: updated.updatedAt,
      });
    }
    return updated;
  }

  /**
   * Applies a provider call-status callback. This is what moves an agent call
   * through ringing → in progress → completed.
   *
   * The telephony row is bound as soon as a callback names the leg and closed
   * on the terminal one, both through the same repository methods every other
   * call surface uses.
   */
  async applyStatus(
    agentCall: AiVoiceAgentCall,
    input: {
      providerStatus: string;
      callControlId?: string | null;
      callLegId?: string | null;
      callSessionId?: string | null;
      startedAt?: string | null;
      answeredAt?: string | null;
      endedAt?: string | null;
      hangupCause?: string | null;
    },
  ): Promise<AiVoiceAgentCall> {
    const status =
      PROVIDER_STATUS_MAP[input.providerStatus.toLowerCase()] ?? null;
    const callControlId =
      input.callControlId ?? agentCall.providerCallControlId ?? null;

    const updated = await this.agentCalls.update(agentCall.id, {
      ...(status ? { status } : {}),
      ...(callControlId ? { providerCallControlId: callControlId } : {}),
    });

    if (!agentCall.callId) return updated;

    if (callControlId) {
      const call = await this.callRepository.findById(agentCall.callId);
      // Only move `Call.status` when the leg actually connected. A callback
      // carrying a control id is often `initiated` or `ringing` — and for a leg
      // that never connects it is `busy` or `failed`. Calling any of those
      // "answered" both misreports the call and, if the terminal callback never
      // arrives, leaves it parked in a connected state it never reached.
      const connected = status === AiVoiceAgentCallStatus.in_progress;
      // Three separate reasons to write, because the row is bound when the call
      // is placed: the control id when it is still missing, the session and leg
      // handles the moment a callback names them — the recording is filed under
      // the session — and the answer whenever the leg connects.
      const binds = call && !call.callControlId;
      const learnsSession =
        call && !call.callSessionId && !!input.callSessionId;
      const answers =
        call &&
        connected &&
        call.status !== CallStatus.answered &&
        call.status !== CallStatus.completed &&
        call.status !== CallStatus.failed;
      if (call && (binds || learnsSession || answers)) {
        await this.callRepository.attachTelephony(call.id, {
          callControlId,
          callSessionId: input.callSessionId,
          callLegId: input.callLegId,
          // The provider's telephony-markup callback carries a status and no
          // timestamps at all, so a connected leg has to be dated here. Left
          // unset, the row looks like a call nobody picked up and `completeCall`
          // dispositions it as a no-answer — on a call that just held a full
          // conversation.
          answeredAt: answers
            ? (input.answeredAt ?? new Date())
            : input.answeredAt,
          ...(answers ? { status: CallStatus.answered } : {}),
        });
      }
    }

    if (this.isTerminal(status) && callControlId) {
      // The shared settlement path: it computes the duration, records the
      // hangup cause and auto-dispositions a call that never connected.
      const completedCall = await this.callRepository.completeCall(
        callControlId,
        // Not "now". The row already knows when the call was placed, and
        // substituting the moment this callback arrived — which is what the
        // provider forces, since it sends no start time — made every agent call
        // last zero seconds.
        input.startedAt,
        input.endedAt ?? new Date().toISOString(),
        input.hangupCause ?? undefined,
        status === AiVoiceAgentCallStatus.failed
          ? CallStatus.failed
          : CallStatus.completed,
      );

      // Voice-agent status callbacks do not traverse CallService's ordinary
      // call.hangup branch. Publish from this terminal path too, otherwise a
      // call started through the public API is completed in Ringee but never
      // reaches any subscribed Custom Integration. A later signed hangup is
      // harmless because outbound delivery is deduplicated per integration,
      // event and call.
      if (completedCall) {
        await this.customIntegrationOutbound.enqueueCallTerminal(completedCall);
      }

      if (
        status === AiVoiceAgentCallStatus.no_answer ||
        status === AiVoiceAgentCallStatus.busy ||
        status === AiVoiceAgentCallStatus.voicemail
      ) {
        if (!this.isToolBackedOutcome(updated.outcome)) {
          await this.applyKnownOutcome(updated, AiVoiceAgentOutcome.no_answer);
        }
      }

      await this.settleReminderExecution(updated);
    }

    return updated;
  }

  /**
   * Closes the reminder execution that placed this call, with how the call
   * ended. An answer the attendance tool recorded closed it already; this
   * settles the calls that ended without one (no answer, a conversation with
   * no explicit answer, a failure). Best-effort: the reminder worker settles
   * anything still open from the agent call's own row later.
   */
  private async settleReminderExecution(
    agentCall: AiVoiceAgentCall,
  ): Promise<void> {
    const status = executionStatusFor(agentCall);
    if (!status) return;
    await this.reminderExecutions
      .finishByAgentCall(agentCall.id, status, [
        MeetingReminderExecutionStatus.placed,
      ])
      .catch((error: unknown) => {
        this.logger.warn(
          `Could not settle the reminder execution of agent call ${agentCall.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  /** Whether a reminder execution placed this call about a meeting. */
  private async isAboutAMeeting(agentCall: AiVoiceAgentCall): Promise<boolean> {
    try {
      return Boolean(
        await this.reminderExecutions.findByAgentCallId(agentCall.id),
      );
    } catch {
      // Unknown is treated as "about a meeting": refusing an analysed answer
      // is safe, inventing a confirmation is not.
      return true;
    }
  }

  private isTerminal(status: AiVoiceAgentCallStatus | null): boolean {
    return (
      status === AiVoiceAgentCallStatus.completed ||
      status === AiVoiceAgentCallStatus.no_answer ||
      status === AiVoiceAgentCallStatus.busy ||
      status === AiVoiceAgentCallStatus.voicemail ||
      status === AiVoiceAgentCallStatus.failed
    );
  }

  /**
   * Entry point for the provider's call-status callback.
   *
   * The route it arrives on is public, so authorization is proved here: a
   * single-use token whose hash was stored on the row when the call was
   * placed, compared in constant time. An unknown call or a token that does
   * not match is treated identically — nothing is written and nothing is
   * disclosed.
   */
  async applyStatusCallback(
    agentCallId: string,
    token: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    const agentCall = await this.agentCalls.findById(agentCallId);
    if (!agentCall?.callbackTokenHash) return false;
    if (!safeHashEqual(agentCall.callbackTokenHash, hashApiKey(token))) {
      this.logger.warn(
        `Rejected a status callback for agent call ${agentCallId} (bad token)`,
      );
      return false;
    }

    // An answering-machine verdict arrives on this same route, authorized by
    // the same token (AGENT-026). The detection callback carries no
    // `CallStatus`, so it never moves the call's status — which keeps a late
    // one from dragging a finished call back to "in progress".
    const answeredBy = this.provider.parseMachineDetection(payload);
    if (answeredBy) await this.applyMachineDetection(agentCall, answeredBy);

    const status = this.text(payload.CallStatus);
    if (!status) return true;

    await this.applyStatus(agentCall, {
      providerStatus: status,
      // The provider only names `CallControlId` on the terminal callback, but
      // every one of them carries `CallSid` — which in its telephony markup is
      // that same control id. Reading both binds the leg from the first
      // callback instead of the last.
      callControlId:
        this.text(payload.CallControlId) ?? this.text(payload.CallSid),
      callLegId: this.text(payload.CallLegId),
      callSessionId: this.text(payload.CallSessionId),
      startedAt: this.text(payload.StartTime),
      answeredAt: this.text(payload.AnsweredTime),
      endedAt: this.text(payload.EndTime),
      hangupCause: this.text(payload.HangupCause),
    });
    return true;
  }

  /**
   * Records who answered a call that asked for answering-machine detection,
   * and classifies the call by it (AGENT-026).
   *
   * The provider's assistant acts on the verdict itself — ends the call,
   * leaves the message, or carries on — so Ringee only writes it down. The
   * first verdict stands: a replayed or late callback changes nothing, and a
   * verdict for a call that never asked for one is not stored at all.
   *
   * A machine or a fax is not a conversation with a person, whatever the
   * agent did next. The call is reported the way an agent call reports a
   * voicemail everywhere — `no_answer` (`event-spec.ts`) — which keeps it out
   * of answered counts (CALL-012) and lead qualification (AGENT-025), and the
   * analysis that arrives minutes later cannot turn it into anything else. A
   * meeting or callback a tool really created still outranks it (AGENT-006),
   * and so does a meeting action a tool recorded (AGENT-017) — conditions of
   * the write itself, so a booking that lands between this read and the write
   * stands too. `human` and `unknown` change nothing: the call goes on as a
   * call.
   */
  async applyMachineDetection(
    agentCall: AiVoiceAgentCall,
    answeredBy: VoiceAgentAnsweredBy,
  ): Promise<void> {
    if (!agentCall.amdMode) return;
    const current = await this.agentCalls.recordAnsweredBy(
      agentCall.id,
      answeredBy as AiVoiceAgentAnsweredBy,
    );
    if (!current?.answeredBy) return;
    if (!agentCall.answeredBy) {
      this.logger.log(
        `🔎 Agent call ${agentCall.id} answered by: ${current.answeredBy}`,
      );
    }
    const reachedMachine = MACHINE_VERDICTS.includes(current.answeredBy);
    if (reachedMachine && !this.isToolBackedOutcome(current.outcome)) {
      await this.applyKnownOutcome(current, AiVoiceAgentOutcome.no_answer, {
        protectToolActions: true,
        keep: TOOL_BACKED_OUTCOMES,
      });
    }
  }

  private text(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  /** The §16 shape, assembled from the row. */
  toResult(
    agentCall: AiVoiceAgentCall & {
      dispatch?: { queuedAt: Date; expiresAt: Date } | null;
    },
  ): VoiceAgentCallResult {
    return {
      call_id: agentCall.id,
      status: agentCall.status,
      ...(agentCall.status === AiVoiceAgentCallStatus.queued &&
      agentCall.dispatch
        ? {
            queued_at: agentCall.dispatch.queuedAt.toISOString(),
            expires_at: agentCall.dispatch.expiresAt.toISOString(),
          }
        : {}),
      outcome: normalizeVoiceAgentOutcome(agentCall.outcome),
      summary: agentCall.summary,
      sentiment: agentCall.sentiment,
      extracted_data:
        (agentCall.extractedData as Record<string, unknown>) ?? {},
      metadata: (agentCall.metadata as Record<string, unknown>) ?? {},
      ...(agentCall.qualificationResult
        ? {
            qualification:
              agentCall.qualificationResult as unknown as LeadQualificationResult,
            qualification_configuration_version: (
              agentCall.qualificationSnapshot as unknown as QualificationSnapshot
            ).version,
          }
        : {}),
    };
  }

  // ── Helpers ──────────────────────────────────────────────────

  private isToolBackedOutcome(outcome: AiVoiceAgentOutcome | null): boolean {
    return outcome !== null && TOOL_BACKED_OUTCOMES.includes(outcome);
  }

  private toCallOutcome(outcome: AiVoiceAgentOutcome): CallOutcome | null {
    switch (normalizeVoiceAgentOutcome(outcome)) {
      case AiVoiceAgentOutcome.meeting_booked:
        return CallOutcome.meeting_booked;
      case AiVoiceAgentOutcome.callback_scheduled:
        return CallOutcome.callback_scheduled;
      case AiVoiceAgentOutcome.not_interested:
        return CallOutcome.not_interested;
      case AiVoiceAgentOutcome.no_answer:
        return CallOutcome.no_answer;
      case AiVoiceAgentOutcome.no_conversation:
        return CallOutcome.no_conversation;
      case AiVoiceAgentOutcome.wrong_number:
        return CallOutcome.wrong_number;
      default:
        return null;
    }
  }

  /**
   * The call a conversation belongs to, for a delivery that names only the
   * conversation.
   *
   * `providerConversationId` is written by the conversation webhook, and that
   * webhook is exactly the delivery an agent call cannot count on — so on a
   * miss the conversation is read from the provider, whose record of it carries
   * the call it ran on. Without this second look an analysis that arrives
   * before the sweep has bound the conversation is dropped, and post-call
   * analysis is delivered once or it is lost (AGENT-009).
   */
  async locateByConversation(
    conversationId: string,
  ): Promise<AiVoiceAgentCall | null> {
    const bound = await this.agentCalls.findByConversationId(conversationId);
    if (bound) return bound;

    const conversation = await this.provider.fetchConversation(conversationId);
    if (!conversation?.callControlId) return null;

    const agentCall = await this.agentCalls.findByCallControlId(
      conversation.callControlId,
    );
    if (!agentCall) return null;

    return this.bindConversation(agentCall, conversation);
  }

  /**
   * Writes a conversation's handles onto the call it belongs to, and returns
   * the row to keep working from.
   *
   * Two rows learn something here: the agent call gets the conversation id that
   * every later analysis and transcript read is keyed on, and the telephony row
   * gets the session and leg the provider files this call's recording under.
   */
  async bindConversation(
    agentCall: AiVoiceAgentCall,
    conversation: {
      conversationId: string | null;
      callSessionId?: string | null;
      callLegId?: string | null;
    },
  ): Promise<AiVoiceAgentCall> {
    let current = agentCall;
    const conversationId = conversation.conversationId;

    if (conversationId && !current.providerConversationId) {
      current = await this.agentCalls
        .update(current.id, {
          providerConversationId: conversationId,
        })
        .catch((error: unknown) => {
          // `providerConversationId` is unique: another row already holding it
          // means this call is not the one that conversation belongs to.
          this.logger.warn(
            `Could not bind conversation ${conversationId} to agent call ${current.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return current;
        });
    }

    if (current.callId && conversation.callSessionId) {
      const call = await this.callRepository.findById(current.callId);
      if (call?.callControlId && !call.callSessionId) {
        await this.callRepository.attachTelephony(call.id, {
          callControlId: call.callControlId,
          callSessionId: conversation.callSessionId,
          callLegId: conversation.callLegId,
        });
      }
    }

    return current;
  }

  private async locate(
    callControlId: string,
    conversation: TelephonyConversationDetails,
  ): Promise<AiVoiceAgentCall | null> {
    if (conversation.conversationId) {
      const byConversation = await this.agentCalls.findByConversationId(
        conversation.conversationId,
      );
      if (byConversation) return byConversation;
    }
    return this.agentCalls.findByCallControlId(callControlId);
  }

  private invert(
    insightIds: VoiceAgentAnalysisSettings["insightIds"],
  ): Map<string, keyof VoiceAgentAnalysisSettings["insightIds"]> {
    const map = new Map<
      string,
      keyof VoiceAgentAnalysisSettings["insightIds"]
    >();
    for (const [slot, id] of Object.entries(insightIds)) {
      if (id) {
        map.set(id, slot as keyof VoiceAgentAnalysisSettings["insightIds"]);
      }
    }
    return map;
  }

  /** Structured insights return JSON; a malformed one is dropped, not guessed. */
  private parse(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private readField<T>(raw: string, field: string): T | undefined {
    const parsed = this.parse(raw);
    if (!parsed || typeof parsed !== "object") return undefined;
    return (parsed as Record<string, T>)[field];
  }

  /**
   * The outcome is a closed set (§18). A value the model invented is recorded
   * as unknown rather than written through, so consumers can always branch.
   */
  private toOutcome(value: string | undefined): AiVoiceAgentOutcome {
    if (!value) return AiVoiceAgentOutcome.unknown;
    const match = Object.values(AiVoiceAgentOutcome).find(
      (outcome) => outcome === value,
    );
    if (!match) {
      this.logger.warn(`Analysis returned an unknown outcome "${value}"`);
      return AiVoiceAgentOutcome.unknown;
    }
    return match;
  }
}
