import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  Call,
  CallAttemptRepository,
  CallRepository,
  CampaignLeadRepository,
  CampaignLeadStatus,
  Disposition,
  CampaignAssignmentChangedError,
} from "@ringee/database";
import { AgentSessionService } from "./agent-session.service";
import {
  DispositionService,
  canonicalOutcomeOf,
  dispositionBelongsToCampaign,
} from "./disposition.service";
import { RetryEngine } from "./retry-engine.service";
import { CallbackService } from "./callback.service";
import { ComplianceService } from "./compliance.service";
import { SSEBridgeService } from "./sse-bridge.service";
import { AgentSessionStatus } from "@ringee/database";
import { CrmCallLogService } from "../crm/crm-call-log.service";
import { PipelineFanoutService } from "../ai-pipeline";
import { ConcurrentCallGuardService } from "../security";
import { CustomIntegrationOutboundService } from "../custom-integrations/custom-integration-outbound.service";
import { PendingActionService } from "../ai-pipeline/pending-action.service";
import { ContactService } from "../contact.service";
import { dialableE164, type OwnershipContext } from "@ringee/platform";

/**
 * The device a campaign session dials from, as the one-call-at-a-time lease
 * knows it. One definition, because the lease taken when a dial is approved
 * has to be given back under the same name wherever that dial is abandoned.
 */
export function campaignDialDeviceId(agentSessionId: string): string {
  return `campaign-agent:${agentSessionId}`;
}

/** The fields of a `Call` row the campaign lifecycle reads. */
export type CampaignLegCall = Pick<
  Call,
  "id" | "userId" | "answeredAt" | "endedAt" | "hangupCause"
>;

/** Where an assignment that never became a call leaves the agent. */
export type UndialedOutcome =
  | typeof AgentSessionStatus.ready
  | typeof AgentSessionStatus.paused
  | typeof AgentSessionStatus.offline;

export interface DialBlocked {
  reason: string;
  message: string;
  /**
   * Only the lead was at fault (its number): it was put back in the queue and
   * the agent moves on. The agent is told it was skipped, not that the dialer
   * failed.
   */
  leadSkipped?: boolean;
}

/** Seconds the agent actually talked: from answer to hangup. */
function talkSeconds(call: CampaignLegCall): number {
  if (!call.answeredAt) return 0;
  const end = call.endedAt ? new Date(call.endedAt) : new Date();
  const seconds = Math.round(
    (end.getTime() - new Date(call.answeredAt).getTime()) / 1000,
  );
  return Math.max(0, seconds);
}

@Injectable()
export class CallAttemptService {
  private readonly logger = new Logger(CallAttemptService.name);

  constructor(
    private readonly attemptRepo: CallAttemptRepository,
    private readonly campaignLeadRepo: CampaignLeadRepository,
    private readonly agentSessionService: AgentSessionService,
    private readonly dispositionService: DispositionService,
    private readonly retryEngine: RetryEngine,
    private readonly callbackService: CallbackService,
    private readonly complianceService: ComplianceService,
    private readonly sseBridge: SSEBridgeService,
    private readonly callRepo: CallRepository,
    private readonly crmCallLog: CrmCallLogService,
    private readonly pipelineFanout: PipelineFanoutService,
    private readonly concurrentCallGuard: ConcurrentCallGuardService,
    private readonly customIntegrationOutbound: CustomIntegrationOutboundService,
    private readonly contactService: ContactService,
    private readonly pendingActions: PendingActionService,
  ) {}

  async createAttempt(data: {
    campaignId: string;
    campaignLeadId: string;
    agentSessionId: string;
    agentUserId: string;
    sessionStartedAt: Date;
    reservedAt: Date | null;
    leadLockedAt: Date | null;
    attemptNumber: number;
  }) {
    const attempt = await this.attemptRepo.create(data);
    if (!attempt)
      throw new ConflictException("This dialer reservation has been replaced.");
    return attempt;
  }

  async linkCall(attemptId: string, callId: string) {
    return this.attemptRepo.linkCall(attemptId, callId);
  }

  /** The browser is being told to place this attempt's call. */
  async markDialing(attemptId: string): Promise<boolean> {
    return this.attemptRepo.markDialing(attemptId);
  }

  getDialScheduleSnapshot(
    ctx: OwnershipContext,
    expected: Parameters<CallAttemptRepository["findDialScheduleSnapshot"]>[1],
  ) {
    return this.attemptRepo.findDialScheduleSnapshot(ctx, expected);
  }

  withDialDispatchFence(
    ctx: OwnershipContext,
    expected: Parameters<CallAttemptRepository["withDialDispatchFence"]>[1],
    dispatch: Parameters<CallAttemptRepository["withDialDispatchFence"]>[2],
  ) {
    return this.attemptRepo.withDialDispatchFence(ctx, expected, dispatch);
  }

  async findUndialedForSession(agentSessionId: string, campaignLeadId: string) {
    return this.attemptRepo.findUndialedForSession(
      agentSessionId,
      campaignLeadId,
    );
  }

  /** Remove an attempt that never produced a provider leg. */
  async discardUndialed(attemptId: string): Promise<boolean> {
    return this.attemptRepo.deleteUndialed(attemptId);
  }

  /**
   * The organization a campaign leg belongs to — when the attempt named in its
   * `client_state` really was handed to this user. Null otherwise.
   *
   * A campaign call is the campaign's, whichever organization the agent's
   * browser happens to have active: attributing it by the browser's header
   * checked credit and billed the call against the wrong workspace, and the
   * `call.initiated` backstop could then hang up every leg the dialer placed.
   */
  async resolveCampaignLeg(
    callAttemptId: string,
    userId: string,
  ): Promise<{ organizationId: string | null } | null> {
    const attempt =
      await this.attemptRepo.findByIdWithCampaignOrganization(callAttemptId);
    if (!attempt || attempt.agentUserId !== userId) return null;
    return { organizationId: attempt.campaign.organizationId };
  }

  /**
   * Handle webhook events for campaign calls.
   * Called by CallService when it detects a callAttemptId in clientState.
   *
   * Every transition is compare-and-set. The hangup webhook races the agent's
   * disposition, and Telnyx redelivers and reorders events; a write that lost
   * must not count the attempt twice or move a lead or agent backwards.
   */
  async handleWebhookEvent(
    callAttemptId: string,
    eventType: string,
    call: CampaignLegCall,
  ): Promise<void> {
    const attempt = await this.attemptRepo.findById(callAttemptId);
    if (!attempt) {
      this.logger.warn(`CallAttempt ${callAttemptId} not found`);
      return;
    }

    // `client_state` is written by the browser, so the attempt id in it is a
    // claim. Only the agent the attempt was handed to can drive it — otherwise
    // any leg could answer, end or re-link somebody else's lead.
    if (!call.userId || attempt.agentUserId !== call.userId) {
      this.logger.warn(
        `Ignoring ${eventType} for attempt ${callAttemptId}: call ${call.id} belongs to user ${call.userId ?? "none"}, the attempt to ${attempt.agentUserId}`,
      );
      return;
    }

    const sessionChannel = attempt.agentSessionId
      ? `agent:${attempt.agentSessionId}`
      : null;
    const incarnation =
      eventType !== "call.initiated" && attempt.agentSessionId
        ? await this.agentSessionService.getById(attempt.agentSessionId)
        : null;
    const currentIncarnation =
      incarnation &&
      attempt.sessionStartedAt?.getTime() === incarnation.startedAt.getTime();

    switch (eventType) {
      case "call.initiated": {
        const linked = await this.attemptRepo.linkCallIfUnlinked(
          attempt.id,
          call.id,
        );
        if (!linked && attempt.callId !== call.id) {
          this.logger.warn(
            `Attempt ${attempt.id} already has a leg (${attempt.callId ?? "released"}); not linking call ${call.id}`,
          );
        }
        return;
      }

      case "call.answered": {
        if (!(await this.attemptRepo.markAnsweredIf(attempt.id, call.id))) {
          return;
        }
        if (!attempt.agentSessionId || !sessionChannel || !currentIncarnation)
          return;

        await this.campaignLeadRepo.advanceIfHeldBy(
          attempt.campaignLeadId,
          attempt.agentSessionId,
          CampaignLeadStatus.in_call,
        );
        const session = await this.agentSessionService.incrementStats(
          attempt.agentSessionId,
          { callsConnected: 1 },
          incarnation.startedAt,
        );
        if (!session) return;
        const moved = await this.agentSessionService.transitionIf(
          attempt.agentSessionId,
          {
            from: [AgentSessionStatus.dialing, AgentSessionStatus.reserved],
            currentLeadId: attempt.campaignLeadId,
            startedAt: incarnation.startedAt,
          },
          AgentSessionStatus.in_call,
        );
        if (moved) {
          this.sseBridge.emit(sessionChannel, "call.state", {
            status: "in_call",
            attemptId: callAttemptId,
            sessionStartedAt: incarnation.startedAt.toISOString(),
          });
          this.sseBridge.emit(sessionChannel, "session.state", {
            status: AgentSessionStatus.in_call,
            attemptId: callAttemptId,
            sessionStartedAt: incarnation.startedAt.toISOString(),
            stats: this.statsOf(session),
          });
        }
        return;
      }

      case "call.hangup": {
        const talkSec = talkSeconds(call);
        const endedHere = await this.attemptRepo.markEndedIf(attempt.id, {
          callId: call.id,
        });
        // Duration and cause come from this webhook alone, so they are written
        // even when the agent's disposition ended the attempt first.
        const firstMetrics = await this.attemptRepo.recordCallMetricsOnce(
          attempt.id,
          call.id,
          { durationSec: talkSec, hangupCause: call.hangupCause ?? null },
        );
        const talkToAdd = firstMetrics ? talkSec : 0;

        if (!endedHere) {
          if (talkToAdd > 0 && attempt.agentSessionId && currentIncarnation) {
            await this.agentSessionService.incrementStats(
              attempt.agentSessionId,
              { totalTalkSec: talkToAdd },
              incarnation.startedAt,
            );
          }
          if (attempt.agentSessionId && currentIncarnation)
            await this.agentSessionService.releaseEndedAssignment(
              attempt.agentSessionId,
              incarnation.startedAt,
              attempt.campaignLeadId,
            );
          return;
        }

        if (!attempt.agentSessionId || !sessionChannel || !currentIncarnation)
          return;

        await this.campaignLeadRepo.advanceIfHeldBy(
          attempt.campaignLeadId,
          attempt.agentSessionId,
          CampaignLeadStatus.wrap_up,
        );
        const session = await this.agentSessionService.incrementStats(
          attempt.agentSessionId,
          { callsAttempted: 1, totalTalkSec: talkToAdd },
          incarnation.startedAt,
        );
        if (!session) return;
        const moved = await this.agentSessionService.transitionIf(
          attempt.agentSessionId,
          {
            from: [
              AgentSessionStatus.dialing,
              AgentSessionStatus.in_call,
              AgentSessionStatus.reserved,
            ],
            currentLeadId: attempt.campaignLeadId,
            startedAt: incarnation.startedAt,
          },
          AgentSessionStatus.wrap_up,
        );
        if (!moved) {
          await this.agentSessionService.releaseEndedAssignment(
            attempt.agentSessionId,
            incarnation.startedAt,
            attempt.campaignLeadId,
          );
          return;
        }

        // Load dispositions and emit disposition.required via SSE
        const dispositions = await this.dispositionService.listByCampaign(
          attempt.campaignId,
        );
        this.sseBridge.emit(sessionChannel, "call.state", {
          status: "ended",
          attemptId: callAttemptId,
          sessionStartedAt: incarnation.startedAt.toISOString(),
        });
        this.sseBridge.emit(sessionChannel, "disposition.required", {
          callAttemptId,
          sessionStartedAt: incarnation.startedAt.toISOString(),
          dispositions: dispositions.map((d) => ({
            id: d.id,
            code: d.code,
            label: d.label,
            category: d.category,
            color: d.color,
            triggersCallback: d.triggersCallback,
            automaticFollowUp: d.automaticFollowUp,
          })),
        });
        this.sseBridge.emit(sessionChannel, "session.state", {
          status: AgentSessionStatus.wrap_up,
          attemptId: callAttemptId,
          sessionStartedAt: incarnation.startedAt.toISOString(),
          stats: this.statsOf(session),
        });
        return;
      }
    }
  }

  /**
   * The `call.initiated` backstop hung up this attempt's leg before it became a
   * call — the agent turned out to be on another call, or the workspace could
   * not pay for it.
   *
   * Without this the attempt was never linked and the leg's hangup was parked
   * forever, so the agent sat in `dialing` until they recorded an outcome for a
   * call that never happened — burning one of the lead's attempts. The session
   * is paused rather than returned to `ready`: a leg was already placed and torn
   * down, and ringing the next lead straight away would repeat exactly that.
   */
  async handleDialRefused(
    callAttemptId: string,
    userId: string,
    blocked: DialBlocked,
  ): Promise<void> {
    const attempt = await this.attemptRepo.findById(callAttemptId);
    if (!attempt || attempt.agentUserId !== userId) return;
    // Bound to a leg of its own: this was a second leg, and the first one
    // still owns the attempt's lifecycle.
    if (attempt.callId || !attempt.agentSessionId) return;
    const session = await this.agentSessionService.getById(
      attempt.agentSessionId,
    );
    if (attempt.sessionStartedAt?.getTime() !== session.startedAt.getTime())
      return;

    // Not bound yet, but the agent is already on the line with this very
    // prospect: the first leg's own `call.initiated` simply has not linked it
    // yet. Releasing now would put a lead back in the queue mid-conversation.
    const lead = await this.campaignLeadRepo.findByIdWithContact(
      attempt.campaignLeadId,
    );
    const prospect = lead?.contact.phoneNumber;
    if (prospect) {
      const live = await this.callRepo
        .findActiveByUserId(userId)
        .catch(() => []);
      // The leg went out on the number as dialed, which for a lead stored
      // without its `+` is not the stored string (see `dialDestination`).
      const dialed = dialableE164(prospect);
      if (
        live.some(
          (call) => call.toNumber === prospect || call.toNumber === dialed,
        )
      )
        return;
    }

    await this.releaseUndialed({
      agentSessionId: attempt.agentSessionId,
      agentUserId: attempt.agentUserId,
      campaignLeadId: attempt.campaignLeadId,
      attemptId: attempt.id,
      leadLockedAt: lead?.lockedAt ?? null,
      reservedAt: session.reservedAt,
      sessionStartedAt: session.startedAt,
      from: [AgentSessionStatus.dialing],
      to: AgentSessionStatus.paused,
      releaseLease: true,
      blocked,
    });
  }

  /**
   * Undo an assignment that never became a call: the dial was refused, the
   * browser could not place it, the agent skipped the lead, or it stalled.
   *
   * Compare-and-set on the session holding this lead, and every side effect
   * belongs to the writer that wins it. A writer that lost found the session
   * already moved on, and whoever moved it has already cleaned up the lead and
   * its attempt — releasing the lead again could return one that has since
   * been claimed anew.
   *
   * `session.state` is emitted as soon as the session moves, before any other
   * awaited work, so it reaches the browser ahead of whatever the next poll
   * tick assigns.
   */
  async releaseUndialed(input: {
    agentSessionId: string;
    agentUserId: string;
    campaignLeadId: string;
    attemptId?: string | null;
    from: AgentSessionStatus[];
    sessionStartedAt: Date;
    reservedAt?: Date | null;
    leadLockedAt: Date | null;
    to: UndialedOutcome;
    /** Keep the lead out of the queue until then. */
    deferLeadUntil?: Date;
    /** Give back the one-call-at-a-time lease the approved dial took. */
    releaseLease?: boolean;
    /** Tell the agent why (`call.blocked`). */
    blocked?: DialBlocked;
    /** `session.state` reason when the session goes offline. */
    offlineReason?: string;
  }): Promise<boolean> {
    if (input.leadLockedAt === undefined) return false;
    const channel = `agent:${input.agentSessionId}`;
    const moved = await this.agentSessionService
      .transitionIf(
        input.agentSessionId,
        {
          from: input.from,
          currentLeadId: input.campaignLeadId,
          startedAt: input.sessionStartedAt,
          reservedAt: input.reservedAt,
          undialedAttemptId: input.attemptId ?? null,
          undialedLead: {
            lockedAt: input.leadLockedAt,
            nextCallAt: input.deferLeadUntil,
          },
        },
        input.to,
        {
          currentLeadId: null,
          ...(input.to === AgentSessionStatus.offline
            ? { endedAt: new Date() }
            : {}),
        },
      )
      .catch((error: unknown) => {
        if (error instanceof CampaignAssignmentChangedError) return false;
        throw error;
      });

    if (!moved) return false;

    const notifyBlocked = (leadReleased: boolean) => {
      if (!input.blocked) return;
      this.sseBridge.emit(channel, "call.blocked", {
        attemptId: input.attemptId ?? null,
        sessionStartedAt: input.sessionStartedAt.toISOString(),
        ...input.blocked,
        ...(input.blocked.reason === "DISPATCH_FAILED" && leadReleased
          ? {
              message: `${input.blocked.message} Your lead was released safely.`,
            }
          : {}),
      });
    };
    if (input.blocked?.reason !== "DISPATCH_FAILED") notifyBlocked(false);
    this.sseBridge.emit(channel, "session.state", {
      status: input.to,
      attemptId: input.attemptId ?? null,
      sessionStartedAt: input.sessionStartedAt.toISOString(),
      assignmentVersion: input.reservedAt?.toISOString(),
      assignmentReleased: true,
      ...(input.offlineReason ? { reason: input.offlineReason } : {}),
    });

    // The attempt discard, session transition and fenced lead unlock committed
    // together. Only that winner may release its lease and publish the result.
    if (input.releaseLease) {
      await this.concurrentCallGuard
        .releasePending(
          input.agentUserId,
          campaignDialDeviceId(input.agentSessionId),
        )
        .catch((err: Error) =>
          this.logger.warn(
            `Could not release the dial lease of session ${input.agentSessionId}: ${err.message}`,
          ),
        );
    }
    if (input.blocked?.reason === "DISPATCH_FAILED") notifyBlocked(true);
    return true;
  }

  /**
   * Submit a disposition for a call attempt.
   * Triggers the appropriate workflow based on disposition flags.
   *
   * `disposition` is the one resolved for the attempt's campaign
   * (`DispositionService.resolveForCampaign`); it is checked against that
   * campaign again here, so no other campaign's or workspace's can be recorded.
   */
  async submitDisposition(data: {
    callAttemptId: string;
    disposition: Disposition;
    note?: string;
    callback?: { scheduledAt: Date; note?: string; timezone?: string };
    followUpPurpose?: "booking" | "information";
    stopRequested?: boolean;
    campaignDefaults: { maxAttempts: number; retryDelayMin: number };
    organizationId: string;
    /** The agent asked to stop dialing once this lead was wrapped up. */
    closeSession?: boolean;
  }) {
    const { disposition } = data;

    const current = await this.attemptRepo.findById(data.callAttemptId);
    if (!current) {
      throw new NotFoundException("Call attempt not found");
    }
    const incarnation = current.agentSessionId
      ? await this.agentSessionService.getById(current.agentSessionId)
      : null;
    const currentIncarnation =
      incarnation &&
      current.sessionStartedAt?.getTime() === incarnation.startedAt.getTime();
    // The dialer is organization-only, so the campaign's workspace is the
    // organization the caller's attempt was verified against.
    if (
      !dispositionBelongsToCampaign(disposition, current.campaignId, {
        userId: current.agentUserId,
        organizationId: data.organizationId,
      })
    ) {
      throw new ForbiddenException(
        "That disposition does not belong to this campaign",
      );
    }

    // An outcome recorded for an older attempt must not rewrite a lead that
    // has been dialed again since — it could put a lead back in the queue
    // while another agent is on the phone with them.
    const [latest] = await this.attemptRepo.findByCampaignLead(
      current.campaignLeadId,
    );
    if (latest && latest.id !== current.id) {
      throw new ConflictException(
        "This lead has been dialed again since that call, so its outcome can no longer be changed from it.",
      );
    }

    const mapped = canonicalOutcomeOf(disposition);
    if (
      (mapped === "callback_scheduled" && !data.callback) ||
      (data.callback && !Number.isFinite(data.callback.scheduledAt.getTime()))
    )
      throw new BadRequestException("A valid callback date is required");
    const lead = await this.campaignLeadRepo.findByIdWithContact(
      current.campaignLeadId,
    );
    if (!lead || lead.campaignId !== current.campaignId)
      throw new NotFoundException("Campaign lead not found");
    const assignment = {
      attemptId: current.id,
      lockedBy: lead.lockedBy,
      lockedAt: lead.lockedAt,
      reservedAt: incarnation?.reservedAt ?? null,
      dispositionedAt: current.dispositionedAt,
    };
    // Acceptance must finish before the session advances or any human callback
    // can be enqueued. A persistence failure keeps wrap-up retryable.
    const accepted =
      current.callId && mapped
        ? await this.forCurrentAssignment(
            this.pendingActions.recordHumanOutcome(
              {
                userId: current.agentUserId,
                organizationId: data.organizationId,
              },
              current.callId,
              {
                outcome: mapped,
                note: data.note,
                disposition: { id: disposition.id, name: disposition.label },
                purpose: data.followUpPurpose,
                callbackAt: data.callback?.scheduledAt.toISOString(),
                timezone: data.callback?.timezone,
                stopRequested: data.stopRequested,
                campaignLeadId: current.campaignLeadId,
                campaignAssignment: assignment,
              },
            ),
          )
        : null;
    const assigned = accepted?.followUp;

    // The browser saves the outcome the moment its call ends, which usually
    // beats the provider's hangup webhook. Whichever of the two ends the
    // attempt is the one that counts it; the other finds it already ended.
    if (
      await this.forCurrentAssignment(
        this.attemptRepo.markEndedIf(current.id, {
          assignment: { ...assignment, dispositionedAt: undefined },
        }),
      )
    ) {
      if (current.agentSessionId && currentIncarnation) {
        await this.agentSessionService.incrementStats(
          current.agentSessionId,
          {
            callsAttempted: 1,
          },
          incarnation.startedAt,
        );
      }
    }

    const attempt = await this.forCurrentAssignment(
      this.attemptRepo.setDisposition(
        data.callAttemptId,
        {
          dispositionId: disposition.id,
          dispositionCode: disposition.code,
          dispositionNote: data.note,
          dispositionOutcome: canonicalOutcomeOf(disposition),
        },
        accepted
          ? {
              callId: accepted.call.id,
              revision: accepted.call.outcomeRevision,
            }
          : undefined,
        assignment,
      ),
    );

    if (!attempt) {
      throw new ConflictException(
        "The call outcome changed; reload before saving again",
      );
    }

    // Every subsequent lifecycle write belongs to this save. A newer
    // disposition may keep the same assignment but choose a different action.
    const savedAssignment = {
      ...assignment,
      dispositionedAt: attempt.dispositionedAt,
    };
    const updateLead = (
      status: CampaignLeadStatus,
      extra?: Parameters<CampaignLeadRepository["updateStatus"]>[2],
    ) =>
      this.forCurrentAssignment(
        this.campaignLeadRepo.updateStatus(
          current.campaignLeadId,
          status,
          extra,
          savedAssignment,
        ),
      );

    // Callback creation owns its lead transition atomically. A replay must
    // reach the persisted key without first rewinding the lead here.
    const schedulesCallback =
      !data.stopRequested &&
      (!assigned || ["closed", "resolved"].includes(assigned.state)) &&
      !disposition.triggersCompletion &&
      !disposition.triggersDnc &&
      disposition.triggersCallback &&
      data.callback?.scheduledAt;
    if (!schedulesCallback)
      await updateLead(CampaignLeadStatus.dispositioned, {
        lockedBy: null,
        lockedAt: null,
      });

    let action = "dispositioned";

    // Process disposition workflow triggers
    if (data.stopRequested) {
      await updateLead(CampaignLeadStatus.dnc);
      action = "dnc";
    } else if (assigned && !["closed", "resolved"].includes(assigned.state)) {
      await updateLead(CampaignLeadStatus.completed);
      action = "ai_follow_up";
    } else if (disposition.triggersCompletion) {
      await updateLead(CampaignLeadStatus.completed);
      action = "completed";
    } else if (disposition.triggersDnc) {
      await updateLead(CampaignLeadStatus.dnc);
      action = "dnc";
    } else if (
      !data.stopRequested &&
      disposition.triggersCallback &&
      data.callback?.scheduledAt
    ) {
      await this.forCurrentAssignment(
        this.callbackService.scheduleFromCampaign({
          campaignLeadId: attempt.campaignLeadId,
          userId: attempt.agentUserId,
          scheduledAt: data.callback.scheduledAt,
          note: data.callback.note,
          assignment: savedAssignment,
        }),
      );
      action = "callback_scheduled";
    } else if (disposition.triggersRetry) {
      const retryResult = await this.forCurrentAssignment(
        this.retryEngine.evaluateRetry(
          attempt.campaignId,
          attempt.campaignLeadId,
          disposition.category,
          attempt.attemptNumber,
          data.campaignDefaults,
          savedAssignment,
        ),
      );
      action = retryResult;
    } else {
      // No workflow trigger (e.g. the default "Not Interested"): the agent
      // handled the lead and it should not be dialed again. Mark it terminal so
      // it leaves the queue and the campaign can auto-complete — exhausted if no
      // attempts remain, otherwise completed. (Previously such leads were left
      // stuck in `dispositioned`, never re-queued nor terminal, which blocked
      // campaign auto-completion indefinitely.)
      if (attempt.attemptNumber >= data.campaignDefaults.maxAttempts) {
        await this.forCurrentAssignment(
          this.campaignLeadRepo.markAsDead(
            attempt.campaignLeadId,
            savedAssignment,
          ),
        );
        action = "exhausted";
      } else {
        await updateLead(CampaignLeadStatus.completed);
        action = "completed";
      }
    }

    // Accepted human outcomes already persist an explicit stop atomically.
    if (action === "dnc" && (!data.stopRequested || !accepted)) {
      // Add to DNC list
      const leadData = await this.attemptRepo.findByIdWithRelations(
        data.callAttemptId,
      );
      if (leadData) {
        await this.complianceService.addToDNC({
          phoneNumber: leadData.campaignLead.contact.phoneNumber,
          userId: attempt.agentUserId,
          organizationId: data.organizationId,
          reason: `Disposition: ${disposition.label}`,
          source: "disposition",
          addedByUserId: attempt.agentUserId,
        });
      }
    }

    // Return the agent to `ready` — clearing the finished lead reference — so
    // the poller can hand them another one. Unless they asked to stop after
    // this lead, in which case the session ends right here.
    //
    // That decision has to be taken server-side, inside this request: a
    // progressive campaign polls every 500ms, so an agent whose browser sent
    // "end session" a moment after the disposition would already be ringing
    // the next lead by the time it arrived.
    //
    // Only a session still on this lead moves, and the browser hears about it
    // before anything else is awaited — the next tick may already be assigning
    // a lead, and a `ready` that arrived after it would wipe that lead off the
    // agent's screen mid-dial.
    let sessionClosed = false;
    if (attempt.agentSessionId && currentIncarnation) {
      const channel = `agent:${attempt.agentSessionId}`;
      const onThisLead = {
        from: [
          AgentSessionStatus.wrap_up,
          AgentSessionStatus.in_call,
          AgentSessionStatus.dialing,
          AgentSessionStatus.reserved,
        ],
        currentLeadId: attempt.campaignLeadId,
        startedAt: incarnation.startedAt,
        reservedAt: incarnation.reservedAt,
        disposition: {
          attemptId: attempt.id,
          dispositionedAt: attempt.dispositionedAt!,
        },
      };
      if (data.closeSession) {
        // The lead was just settled above, so there is no lock left to hand
        // back — the session only has to go offline. One that already let go
        // of the lead (paused by a stalled dial, say) still honours the
        // request, as long as nothing has been assigned to it since.
        const offline = { currentLeadId: null, endedAt: new Date() };
        sessionClosed =
          (await this.agentSessionService.transitionIf(
            attempt.agentSessionId,
            onThisLead,
            AgentSessionStatus.offline,
            offline,
          )) ||
          (await this.agentSessionService.transitionIf(
            attempt.agentSessionId,
            {
              from: [AgentSessionStatus.ready, AgentSessionStatus.paused],
              currentLeadId: null,
              startedAt: incarnation.startedAt,
              reservedAt: incarnation.reservedAt,
              disposition: {
                attemptId: attempt.id,
                dispositionedAt: attempt.dispositionedAt!,
              },
            },
            AgentSessionStatus.offline,
            offline,
          ));
        if (sessionClosed) {
          this.sseBridge.emit(channel, "session.state", {
            status: AgentSessionStatus.offline,
            reason: "closed_after_lead",
            attemptId: attempt.id,
            sessionStartedAt: incarnation.startedAt.toISOString(),
          });
        }
      } else if (
        await this.agentSessionService.transitionIf(
          attempt.agentSessionId,
          onThisLead,
          AgentSessionStatus.ready,
          { currentLeadId: null },
        )
      ) {
        this.sseBridge.emit(channel, "session.state", {
          status: AgentSessionStatus.ready,
          attemptId: attempt.id,
          sessionStartedAt: incarnation.startedAt.toISOString(),
        });
      }
    }

    // Persist the disposition on the linked Call and push the CRM call-log
    // note immediately — this request is the only thing that fires the note
    // for campaign calls; without it the notes never left the attempt row.
    const callId = attempt.callId ?? current.callId;
    if (callId) {
      await this.applyDispositionToCall(
        callId,
        disposition,
        data.note,
        attempt.agentUserId,
        accepted ?? undefined,
      );
    }

    this.logger.log(
      `Disposition '${disposition.code}' submitted for attempt ${data.callAttemptId}, action: ${action}` +
        (sessionClosed ? " (session closed at the agent's request)" : ""),
    );

    return {
      action,
      sessionClosed,
      ...(assigned
        ? {
            followUp: {
              id: assigned.id,
              state: assigned.state,
              objective: assigned.desiredResult,
              nextAction: assigned.nextAction,
              nextActionAt: assigned.nextActionAt,
              timingBasis: assigned.timingBasis,
              reason: assigned.reason,
            },
          }
        : {}),
    };
  }

  private statsOf(session: {
    callsAttempted: number;
    callsConnected: number;
    totalTalkSec: number;
  }) {
    return {
      callsAttempted: session.callsAttempted,
      callsConnected: session.callsConnected,
      totalTalkSec: session.totalTalkSec,
    };
  }

  private async forCurrentAssignment<T>(operation: Promise<T>): Promise<T> {
    try {
      return await operation;
    } catch (error) {
      if (error instanceof CampaignAssignmentChangedError)
        throw new ConflictException(
          "This lead has been dialed again or reassigned since that call; its outcome can no longer be changed from it.",
        );
      throw error;
    }
  }

  /**
   * Mirror a campaign disposition onto the Call row — the disposition the
   * agent picked and the canonical outcome it means (DISP-005); a custom code
   * that means no outcome records the disposition and the note only — and fold
   * it into the CRM call-log note right away. Custom Integrations get the
   * outcome (`call.outcome.updated`, when there is one) and the agent's note
   * (`note.created`, on the lead's contact). Best-effort — a CRM/DB hiccup
   * must never fail the disposition submit.
   */
  private async applyDispositionToCall(
    callId: string,
    disposition: Disposition,
    note: string | undefined,
    agentUserId: string,
    accepted?: { call: Call; changed: boolean },
  ): Promise<void> {
    const mappedOutcome = canonicalOutcomeOf(disposition);
    const recorded = { id: disposition.id, name: disposition.label };

    let outcomePersisted = false;
    let outcomeChanged = false;
    let call: Call | null = null;
    try {
      if (accepted) {
        call = accepted.call;
        outcomeChanged = accepted.changed;
        outcomePersisted = true;
      } else if (mappedOutcome) {
        ({ call, changed: outcomeChanged } = await this.callRepo.recordOutcome(
          callId,
          mappedOutcome,
          note,
          recorded,
        ));
        outcomePersisted = true;
      } else {
        call = await this.callRepo.recordDispositionWithoutOutcome(
          callId,
          recorded,
          note,
        );
      }
    } catch (err) {
      this.logger.warn(
        `could not persist disposition on call ${callId}: ${(err as Error).message}`,
      );
    }

    // AI Pipeline: campaign dispositions are the campaign dialer's canonical
    // outcome-write path, so feed the finalized call into its campaign context.
    if (outcomePersisted) {
      this.pipelineFanout.handleCallFinalized(callId);
    }

    if (call) {
      if (outcomeChanged)
        void this.customIntegrationOutbound.enqueueCallOutcomeUpdated(call);
      void this.contactService
        .addCallNote(agentUserId, call, note)
        .catch((err: Error) =>
          this.logger.warn(
            `could not add the note of call ${callId} to its contact: ${err.message}`,
          ),
        );
    }

    void this.crmCallLog
      .enqueueOutcomeUpdate(callId, {
        fallbackOutcomeLabel: mappedOutcome ? null : disposition.label,
      })
      .catch((err: Error) =>
        this.logger.warn(
          `crm outcome update failed for call ${callId}: ${err.message}`,
        ),
      );
  }

  async getAttemptById(attemptId: string) {
    return this.attemptRepo.findById(attemptId);
  }

  async getAttemptHistory(campaignLeadId: string) {
    return this.attemptRepo.findByCampaignLead(campaignLeadId);
  }
}
