import {
  ComplianceService,
  evaluateLeadCallingWindow,
} from "./compliance.service";
import {
  forwardRef,
  BadRequestException,
  Optional,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  AgentFilterTooBroadError,
  CallbackTaskRepository,
  CallRepository,
  AiVoiceAgentCall,
  AiVoiceAgentCallRepository,
  AiVoiceAgentCallStatus,
  CallbackAgentKind,
  CallbackTask,
  CampaignLeadRepository,
  CampaignRepository,
  CallbackStatus,
  CampaignLeadStatus,
  ReminderSubjectType,
  CampaignAttemptAssignment,
  AiVoiceAgentRepository,
  OrganizationRepository,
  type CallbackHistoryFilterOptions,
  type CallbackHistoryFilters,
  type CallbackHistorySummary,
  type CallbackOwnerFilter,
  WAITING_CALLBACK_STATUSES,
} from "@ringee/database";
import { ReminderService } from "../reminders/reminder.service";
import { ContactRepository } from "@ringee/database";
import { CustomIntegrationOutboundService } from "../custom-integrations/custom-integration-outbound.service";
import { buildCallbackEventData } from "../custom-integrations/custom-integration-event-builders";
import type {
  OwnershipContext,
  QualificationSnapshot,
  LeadQualificationResult,
} from "@ringee/platform";
import {
  VoiceAgentCallService,
  VoiceAgentCallStartError,
  VoiceAgentCallStartOutcome,
} from "../voice-agents/voice-agent-call.service";
import {
  HandoffDialRefused,
  VoiceAgentHandoffService,
} from "../voice-agents/automations/voice-agent-handoff.service";

import { PendingActionService } from "../ai-pipeline/pending-action.service";
import { captureJourneyException } from "../analytics/journey-exceptions";

const MAX_AUTOMATED_CALLBACK_ATTEMPTS = 3;
/** How long a worker owns a claimed agent callback before another may take it. */
const AGENT_CALLBACK_LEASE_MS = 5 * 60_000;
const AGENT_CALLBACK_BATCH = 20;
/** Dial tries inside one agent callback, only for failures before placement. */
const MAX_AGENT_CALLBACK_DIAL_TRIES = 3;
/**
 * How long a reclaimed try that wrote its call row but never learned whether
 * the provider took the leg is waited on. Longer than an agent call can last,
 * so the status callback — which writes the control id when the leg exists —
 * has had every chance to arrive.
 */
const PLACEMENT_CONFIRMATION_WINDOW_MS = 60 * 60_000;
/** How often such a try is looked at again while it waits. */
const PLACEMENT_RECHECK_MS = 5 * 60_000;
const CALLBACK_NOTE_MAX = 2000;

export class CallbackScheduleError extends BadRequestException {}

function assertFutureCallbackTime(scheduledAt: Date): void {
  if (!Number.isFinite(scheduledAt.getTime())) {
    throw new CallbackScheduleError("scheduledAt must be a valid ISO date");
  }
  if (scheduledAt.getTime() <= Date.now()) {
    throw new CallbackScheduleError("scheduledAt must be in the future");
  }
}

/**
 * A read narrowed to who places the callbacks (CALL-016) — the Callbacks
 * screen, or the KPIs of an AI voice agent's calls. When a period holds more
 * callbacks people scheduled on agents' calls than one request tells apart,
 * the answer is a shorter period — never a guess.
 */
export async function byWhoPlacesThem<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AgentFilterTooBroadError)
      throw new BadRequestException(
        "Too many callbacks in this period to tell people's from AI voice agents'. Choose a shorter period.",
      );
    throw error;
  }
}

@Injectable()
export class CallbackService {
  private readonly logger = new Logger(CallbackService.name);

  constructor(
    private readonly callbackRepo: CallbackTaskRepository,
    private readonly campaignLeadRepo: CampaignLeadRepository,
    private readonly campaignRepo: CampaignRepository,
    @Inject(forwardRef(() => ReminderService))
    private readonly reminderService: ReminderService,
    private readonly contactRepo: ContactRepository,
    private readonly customIntegrationOutbound: CustomIntegrationOutboundService,
    private readonly agentCalls: AiVoiceAgentCallRepository,
    private readonly voiceAgentCalls: VoiceAgentCallService,
    private readonly callRepo: CallRepository,
    private readonly handoffs: VoiceAgentHandoffService,
    private readonly pendingActions: PendingActionService,
    @Optional() private readonly qualificationCompliance?: ComplianceService,
    @Optional()
    private readonly qualificationOrganizations?: OrganizationRepository,
    @Optional() private readonly qualificationAgents?: AiVoiceAgentRepository,
  ) {}

  private async enqueueCallbackCreated(
    callback: {
      id: string;
      userId: string;
      organizationId: string | null;
      contactId: string;
      scheduledAt: Date;
      status: CallbackStatus;
      createdAt: Date;
      note: string | null;
    },
    strict = false,
  ) {
    const contact = await this.contactRepo
      .findById(callback.contactId)
      .catch(() => null);
    await this.customIntegrationOutbound.enqueue({
      ctx: { userId: callback.userId, organizationId: callback.organizationId },
      eventEnum: "callback_created",
      throwOnError: strict,
      subjectId: callback.id,
      data: buildCallbackEventData(callback as any, contact),
    });
  }

  /**
   * Best-effort reminder scheduling. Never blocks callback creation if
   * the reminder subsystem misbehaves.
   */
  private async scheduleReminders(
    userId: string,
    organizationId: string | null,
    callbackId: string,
    scheduledAt: Date,
  ) {
    try {
      await this.reminderService.scheduleForSubject({
        subjectType: ReminderSubjectType.callback,
        subjectId: callbackId,
        userId,
        organizationId,
        fireAt: scheduledAt,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to schedule reminders for callback ${callbackId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Schedule a callback originating from a campaign lead. Transitions the
   * lead to `scheduled` so the dialer skips it until the callback fires.
   * Use this from CallAttempt disposition handlers.
   */
  async scheduleFromCampaign(data: {
    campaignLeadId: string;
    userId: string;
    scheduledAt: Date;
    note?: string;
    assignment?: CampaignAttemptAssignment;
  }) {
    const lead = await this.campaignLeadRepo.findByIdWithContact(
      data.campaignLeadId,
    );
    if (!lead) throw new NotFoundException("Campaign lead not found");

    const campaign = await this.campaignRepo.findById(lead.campaignId);

    const callback = await this.callbackRepo.create(
      {
        userId: data.userId,
        organizationId: campaign?.organizationId ?? null,
        contactId: lead.contactId,
        campaignLeadId: data.campaignLeadId,
        scheduledAt: data.scheduledAt,
        note: data.note,
      },
      { leadId: data.campaignLeadId, assignment: data.assignment },
    );

    await this.scheduleReminders(
      data.userId,
      campaign?.organizationId ?? null,
      callback.id,
      data.scheduledAt,
    );

    this.logger.debug(
      `Campaign callback scheduled for lead ${data.campaignLeadId} at ${data.scheduledAt.toISOString()}`,
    );

    await this.enqueueCallbackCreated(callback);
    return callback;
  }

  /**
   * Schedule a callback directly against a contact, optionally linked to a
   * call (e.g. from the post-call flow). Works in freelancer and org modes.
   * Does NOT touch CampaignLead state — this path is independent of campaigns.
   */
  async scheduleFromContact(data: {
    userId: string;
    organizationId?: string | null;
    contactId: string;
    callId?: string | null;
    scheduledAt: Date;
    note?: string;
    memberScopeUserId?: string;
  }) {
    assertFutureCallbackTime(data.scheduledAt);
    // The callback is shown with its contact and call, so both must be the
    // workspace's own — and the call, when there is one, that contact's.
    const owner: OwnershipContext = {
      userId: data.userId,
      organizationId: data.organizationId ?? null,
    };
    const contact = await this.contactRepo.findByIdForOwner(
      owner,
      data.contactId,
    );
    if (!contact) throw new NotFoundException("Contact not found");
    if (data.callId) {
      const call = await this.callRepo.findByIdForOwner(owner, data.callId, {
        filterUserId: data.memberScopeUserId,
      });
      if (!call || (call.contactId && call.contactId !== contact.id)) {
        throw new NotFoundException("Call not found");
      }
    }

    const callback = await this.callbackRepo.create({
      userId: data.userId,
      organizationId: data.organizationId ?? null,
      contactId: data.contactId,
      callId: data.callId ?? null,
      scheduledAt: data.scheduledAt,
      note: data.note,
    });

    await this.scheduleReminders(
      data.userId,
      data.organizationId ?? null,
      callback.id,
      data.scheduledAt,
    );

    this.logger.debug(
      `Standalone callback ${callback.id} scheduled for contact ${data.contactId} at ${data.scheduledAt.toISOString()}`,
    );

    await this.enqueueCallbackCreated(callback);
    return callback;
  }

  /**
   * Schedule one replay-safe callback from a live AI voice-agent conversation.
   *
   * The source agent-call UUID is also the callback UUID. They live in separate
   * tables, and the deterministic key gives provider retries a database-backed
   * idempotency marker without adding another public identifier or schema field.
   */
  async scheduleFromVoiceAgent(
    ctx: OwnershipContext,
    data: {
      agentCallId: string;
      contactId: string;
      callId: string;
      scheduledAt: Date;
      note?: string;
    },
  ) {
    const [agentCall, call, contact] = await Promise.all([
      this.agentCalls.findByIdForOwner(ctx, data.agentCallId),
      this.callRepo.findByIdForOwner(ctx, data.callId),
      this.contactRepo.findByIdForOwner(ctx, data.contactId),
    ]);
    if (
      !agentCall ||
      agentCall.userId !== ctx.userId ||
      agentCall.callId !== data.callId ||
      agentCall.contactId !== data.contactId ||
      !call ||
      call.userId !== ctx.userId ||
      (call.contactId && call.contactId !== data.contactId) ||
      !contact
    )
      throw new NotFoundException("Callback source not found");

    if (agentCall.qualificationSnapshot)
      return this.scheduleQualificationCallback(
        ctx,
        agentCall.id,
        data.scheduledAt,
      );

    const objectiveCallback =
      await this.pendingActions.scheduleHumanObjectiveCallback(
        ctx,
        data.agentCallId,
        data.scheduledAt,
      );
    if (objectiveCallback) {
      if (
        objectiveCallback.userId !== ctx.userId ||
        objectiveCallback.organizationId !== (ctx.organizationId ?? null) ||
        objectiveCallback.contactId !== data.contactId
      )
        throw new ConflictException("Callback source changed");
      // The outbound outbox deduplicates callback_created by callback id,
      // including a replay after scheduling committed but publication failed.
      await this.enqueueCallbackCreated(objectiveCallback);
      return objectiveCallback;
    }
    const { callback, created } = await this.callbackRepo.createOnce({
      id: data.agentCallId,
      userId: ctx.userId,
      organizationId: ctx.organizationId,
      contactId: data.contactId,
      callId: data.callId,
      scheduledAt: data.scheduledAt,
      note: data.note,
    });

    // A same-id row can only be accepted as this tool's prior write. This also
    // fails closed if seeded/test data ever reuses an id across the two tables.
    if (
      callback.userId !== ctx.userId ||
      callback.organizationId !== (ctx.organizationId ?? null) ||
      callback.contactId !== data.contactId ||
      callback.callId !== data.callId
    ) {
      throw new ConflictException("Callback id is already in use");
    }

    if (created) {
      await this.scheduleReminders(
        ctx.userId,
        ctx.organizationId ?? null,
        callback.id,
        data.scheduledAt,
      );
      await this.enqueueCallbackCreated(callback);
      this.logger.debug(
        `AI voice-agent callback ${callback.id} scheduled at ${data.scheduledAt.toISOString()}`,
      );
    }

    return callback;
  }

  async scheduleQualificationCallback(
    ctx: OwnershipContext,
    sourceCallId: string,
    scheduledAt: Date,
    actionId?: string,
  ): Promise<CallbackTask> {
    const source = await this.agentCalls.findByIdForOwner(ctx, sourceCallId);
    if (!source?.qualificationSnapshot || !source.contactId || !source.callId)
      throw new NotFoundException("Qualification callback source not found.");
    const snapshot =
      source.qualificationSnapshot as unknown as QualificationSnapshot;
    const result =
      source.qualificationResult as unknown as LeadQualificationResult | null;
    const contact = await this.contactRepo.findByIdForOwner(
      ctx,
      source.contactId,
    );
    const parent = await this.callRepo.findByIdForOwner(ctx, source.callId);
    if (
      !contact ||
      !parent ||
      source.userId !== ctx.userId ||
      contact.phoneNumber !== source.toNumber ||
      contact.doNotCall ||
      result?.doNotContact ||
      (await this.qualificationCompliance!.isOnDNC(ctx, source.toNumber))
    )
      throw new BadRequestException(
        "Do-not-contact or changed contact information prohibits this callback.",
      );
    if (
      actionId &&
      !snapshot.config.actions.some(
        (a) =>
          a.id === actionId &&
          a.type === "schedule_follow_up" &&
          a.classificationId === result?.classificationId,
      )
    )
      throw new BadRequestException(
        "This follow-up action is not configured for the qualification.",
      );
    if (
      !(await this.qualificationOrganizations!.isWorkspaceAdmin({
        ...ctx,
        userId: snapshot.authorizedByUserId,
      }))
    )
      throw new BadRequestException(
        "The configuring administrator no longer has authority.",
      );
    const existing = await this.callbackRepo.findQualificationCallback(
      source.id,
    );
    const kind = actionId ? CallbackAgentKind.policy : CallbackAgentKind.agreed;
    const key = actionId
      ? `qualification:${source.id}:${actionId}`
      : `qualification-agreed:${source.id}`;
    const assertReplay = (stored: CallbackTask) => {
      if (
        stored.agentCallbackKind !== kind ||
        stored.agentCallbackKey !== key ||
        stored.scheduledAt.getTime() !== scheduledAt.getTime()
      )
        throw new ConflictException(
          "A different callback is already scheduled. Reschedule it explicitly.",
        );
    };
    if (existing) {
      assertReplay(existing);
      await this.enqueueCallbackCreated(existing, true);
      return existing;
    }
    if (
      !Number.isFinite(scheduledAt.getTime()) ||
      (!actionId && scheduledAt.getTime() <= Date.now())
    )
      throw new BadRequestException("Choose a future callback time.");
    // A policy action may be recovered after its due time. Preserve that time;
    // the existing due queue still rechecks local hours and dispatch authority.
    const callback = await this.callbackRepo.createQualificationCallbackOnce(
      ctx,
      {
        sourceCallId: source.id,
        expectedUpdatedAt: source.updatedAt,
        expectedQualificationResult: source.qualificationResult as
          | object
          | null,
        agentId: source.agentId,
        contactId: source.contactId,
        callId: source.callId,
        scheduledAt,
        key,
        kind,
        note: actionId
          ? "Follow-up configured by the organization after qualification. Not an agreed callback."
          : "The prospect agreed to this callback time.",
      },
    );
    assertReplay(callback);
    await this.enqueueCallbackCreated(callback, true);
    return callback;
  }

  /** Qualification callbacks use the same claimed queue, dial keys and recovery. */
  private async decideQualificationCallback(
    callback: CallbackTask,
    excludeAgentCallId?: string,
  ): Promise<
    | { action: "skip"; status: CallbackStatus; reason: string }
    | { action: "defer"; until: Date; reason: string }
    | {
        action: "dial";
        ctx: OwnershipContext;
        agentId: string;
        to: string;
        variables: Record<string, string>;
        responsibleUserId: string | null;
        qualificationSource: AiVoiceAgentCall;
        metadata: Record<string, unknown>;
        timezone: string;
        callingWindowOpen: (now: Date) => boolean;
      }
  > {
    const skip = (reason: string) => ({
      action: "skip" as const,
      status: CallbackStatus.cancelled,
      reason,
    });
    const ctx = {
      userId: callback.userId,
      organizationId: callback.organizationId,
    };
    const source = callback.qualificationSourceCallId
      ? await this.agentCalls.findByIdForOwner(
          ctx,
          callback.qualificationSourceCallId,
        )
      : null;
    if (
      !source?.qualificationSnapshot ||
      source.contactId !== callback.contactId ||
      source.agentId !== callback.agentId
    )
      return skip("qualification_source_unavailable");
    const snapshot =
      source.qualificationSnapshot as unknown as QualificationSnapshot;
    const result =
      source.qualificationResult as unknown as LeadQualificationResult | null;
    if (
      !this.qualificationOrganizations ||
      !(await this.qualificationOrganizations.isWorkspaceAdmin({
        ...ctx,
        userId: snapshot.authorizedByUserId,
      })) ||
      !(await this.qualificationOrganizations.isWorkspaceMember(
        ctx,
        ctx.userId,
      ))
    )
      return skip("authorization_revoked");
    const agent = await this.qualificationAgents!.findByIdForOwner(
      ctx,
      source.agentId,
    );
    const contact = await this.contactRepo.findByIdForOwner(
      ctx,
      callback.contactId,
    );
    if (
      !agent ||
      agent.status !== "active" ||
      !contact ||
      contact.phoneNumber !== source.toNumber ||
      contact.doNotCall ||
      result?.doNotContact ||
      (await this.qualificationCompliance!.isOnDNC(ctx, source.toNumber))
    )
      return skip("contact_or_agent_unavailable");
    if (callback.agentCallbackKind !== CallbackAgentKind.agreed) {
      const configured = snapshot.config.actions.find(
        (a) =>
          a.type === "schedule_follow_up" &&
          callback.agentCallbackKey === `qualification:${source.id}:${a.id}`,
      );
      const current =
        agent.qualificationConfig as unknown as QualificationSnapshot["config"];
      if (
        !configured ||
        configured.classificationId !== result?.classificationId ||
        !current?.actions.some(
          (a) =>
            a.id === configured.id &&
            a.type === "schedule_follow_up" &&
            a.classificationId === configured.classificationId &&
            a.delayMinutes === configured.delayMinutes,
        )
      )
        return skip("qualification_action_withdrawn");
    }
    const metadata = { ...this.objectRecord(source.metadata) };
    delete metadata.callAttemptId;
    delete metadata.campaignLeadId;
    const depth =
      typeof metadata.qualification_followup_depth === "number" &&
      Number.isInteger(metadata.qualification_followup_depth) &&
      metadata.qualification_followup_depth >= 0
        ? metadata.qualification_followup_depth
        : 0;
    if (callback.agentCallbackKind !== CallbackAgentKind.agreed && depth >= 1)
      return skip("automatic_follow_up_limit");
    let leadLocalOnly = false;
    let schedule = {
      timezone: agent.timezone ?? "UTC",
      workStartMin: 480,
      workEndMin: 1260,
      workDays: [0, 1, 2, 3, 4, 5, 6],
      respectLeadTimezone: true,
    };
    if (typeof metadata.campaignId === "string") {
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          metadata.campaignId,
        )
      )
        return skip("invalid_campaign_correlation");
      const campaign = await this.campaignRepo.findById(metadata.campaignId);
      if (
        !campaign ||
        campaign.organizationId !== ctx.organizationId ||
        !["active", "completed"].includes(campaign.status)
      )
        return skip("campaign_paused_or_unavailable");
      schedule = campaign;
      leadLocalOnly = campaign.respectLeadTimezone;
    }
    const eligibility = schedule.respectLeadTimezone
      ? evaluateLeadCallingWindow(schedule, source.toNumber)
      : null;
    if (
      (!leadLocalOnly &&
        !this.qualificationCompliance!.isWithinCallingWindow(schedule)) ||
      (eligibility !== null && !eligibility.eligible) ||
      (await this.agentCalls.hasLiveCallToNumber(
        ctx,
        source.toNumber,
        new Date(Date.now() - 24 * 3600_000),
        excludeAgentCallId,
      ))
    )
      return {
        action: "defer",
        until: new Date(Date.now() + 5 * 60_000),
        reason: "calling_window_or_live_call",
      };
    return {
      action: "dial",
      ctx,
      agentId: agent.id,
      to: source.toNumber,
      variables: this.stringRecord(source.variables),
      responsibleUserId: source.responsibleUserId,
      qualificationSource: source,
      timezone: eligibility?.timezone ?? schedule.timezone,
      callingWindowOpen: (now: Date) =>
        (leadLocalOnly ||
          this.qualificationCompliance!.isWithinCallingWindow(schedule, now)) &&
        (!schedule.respectLeadTimezone ||
          evaluateLeadCallingWindow(schedule, source.toNumber, now).eligible),
      metadata: { ...metadata, qualification_followup_depth: depth + 1 },
    };
  }

  /**
   * A callback an AI voice agent places itself to continue a handoff request
   * (AGENT-021): the scheduling agent calling back about a meeting the person
   * could not attend. Created under a key, so a provider replaying the tool
   * call — or a reconciler tick running twice — returns the same callback.
   *
   * It is shown in the workspace's callback list like any other, but never
   * owed by a person: "My day" leaves it out (CALL-013), and no "callback due"
   * reminder goes to a person, who would otherwise call the contact as well.
   */
  async scheduleAgentCallback(data: {
    handoffId: string;
    agentId: string;
    kind: CallbackAgentKind;
    key: string;
    /** The request's workspace: its owner, and no organization when personal. */
    userId: string;
    organizationId: string | null;
    contactId: string;
    callId: string | null;
    scheduledAt: Date;
    note?: string;
  }): Promise<CallbackTask> {
    await this.handoffs.authorizeCallbackCreation(data);
    const { callback, created } =
      await this.callbackRepo.createAgentCallbackOnce({
        userId: data.userId,
        organizationId: data.organizationId,
        contactId: data.contactId,
        callId: data.callId,
        scheduledAt: data.scheduledAt,
        note: data.note?.slice(0, CALLBACK_NOTE_MAX),
        agentCallbackKind: data.kind,
        agentId: data.agentId,
        handoffId: data.handoffId,
        agentCallbackKey: data.key,
      });
    // The key belongs to this request and agent, or it is not this write.
    if (
      callback.handoffId !== data.handoffId ||
      callback.agentId !== data.agentId ||
      callback.organizationId !== data.organizationId ||
      callback.userId !== data.userId
    ) {
      throw new ConflictException("Callback key is already in use");
    }
    if (created) {
      await this.enqueueCallbackCreated(callback);
      this.logger.log(
        `AI voice-agent ${data.kind} callback ${callback.id} for handoff ${data.handoffId} scheduled at ${data.scheduledAt.toISOString()}`,
      );
    }
    return callback;
  }

  async listForOwner(
    owner: CallbackOwnerFilter,
    options?: CallbackHistoryFilters & {
      page?: number;
      limit?: number;
      sort?: "next" | "latest";
      includeContext?: boolean;
    },
  ) {
    return byWhoPlacesThem(() =>
      this.callbackRepo.listForOwner(
        owner,
        owner.memberScopeUserId
          ? {
              ...options,
              userId: owner.memberScopeUserId,
              viewerMemberId: owner.memberScopeUserId,
            }
          : options,
      ),
    );
  }

  /** The Callbacks counts over every callback the filters match. */
  async summarizeHistory(
    owner: { userId: string; organizationId?: string | null },
    filters: CallbackHistoryFilters,
  ): Promise<CallbackHistorySummary> {
    return byWhoPlacesThem(() =>
      this.callbackRepo.summarizeHistory(owner, filters),
    );
  }

  /**
   * What the Callbacks filters offer. Only whoever runs the workspace is
   * offered other people (`includeUsers`); a member's options come from
   * their own callbacks, because their `userId` is already forced.
   */
  async historyFilterOptions(
    owner: { userId: string; organizationId?: string | null },
    filters: Pick<
      CallbackHistoryFilters,
      "userId" | "scheduledFrom" | "scheduledTo" | "viewerMemberId"
    >,
    options: { includeUsers: boolean },
  ): Promise<CallbackHistoryFilterOptions> {
    return this.callbackRepo.historyFilterOptions(owner, filters, options);
  }

  /**
   * Find a callback by id but only if it's visible to the given owner.
   * Throws NotFoundException when the workspace or member scope excludes it.
   */
  async findOwnedById(id: string, owner: CallbackOwnerFilter) {
    const callback = await this.callbackRepo.findByIdForOwner(owner, id);
    if (!callback) throw new NotFoundException("Callback not found");
    return callback;
  }

  /**
   * `ifStillAt` cancels only one that still waits for that time, checked in the
   * write itself: one called, finished or moved since is left as it is.
   */
  async cancel(
    owner: CallbackOwnerFilter,
    id: string,
    { ifStillAt }: { ifStillAt?: Date } = {},
  ) {
    const callback = await this.findOwnedById(id, owner);
    this.assertNotBeingPlaced(callback);

    // Conditional in the write itself: a worker may have claimed the row
    // since the read above, and overwriting its claim would let a second
    // call follow the one already ringing.
    const updated = await this.callbackRepo.cancelUnlessBeingPlaced(
      id,
      owner,
      ifStillAt,
    );
    if (!updated) throw ifStillAt ? changedSince() : beingPlaced();
    await this.silentlyCancelReminders(id);
    return updated;
  }

  async rescheduleAgreedAgentCallback(
    id: string,
    scheduledAt: Date,
    handoffId: string,
  ) {
    const callback = await this.callbackRepo.findById(id);
    if (
      !callback ||
      callback.handoffId !== handoffId ||
      callback.status !== CallbackStatus.scheduled ||
      !callback.agentId
    )
      throw beingPlaced();
    await this.handoffs.authorizeCallbackCreation({
      handoffId,
      userId: callback.userId,
      organizationId: callback.organizationId,
      agentId: callback.agentId,
      contactId: callback.contactId,
      callId: callback.callId,
      scheduledAt,
    });
    const moved = await this.callbackRepo.rescheduleAgentCallback(
      id,
      scheduledAt,
      CallbackStatus.scheduled,
      true,
    );
    if (!moved) throw beingPlaced();
    return moved;
  }

  /** `ifStillAt` moves only one that still waits for that time, as in `cancel`. */
  async reschedule(
    owner: CallbackOwnerFilter,
    id: string,
    scheduledAt: Date,
    { ifStillAt }: { ifStillAt?: Date } = {},
  ) {
    const callback = await this.findOwnedById(id, owner);
    this.assertNotBeingPlaced(callback);
    assertFutureCallbackTime(scheduledAt);
    // The writes below also require the status read here to be unchanged.
    if (ifStillAt && !WAITING_CALLBACK_STATUSES.includes(callback.status))
      throw changedSince();

    // The contact agreed this time on a call and was sent a receipt for it.
    // Only a call can record a new receipt, so a person cannot move it here.
    if (
      callback.agentCallbackKind === CallbackAgentKind.agreed &&
      (callback.handoffId || callback.qualificationSourceCallId) &&
      callback.callId
    )
      throw new ConflictException(
        "The contact agreed to this callback time. Cancel it and schedule a new one to change it.",
      );

    if (callback.agentCallbackKind) {
      if (
        callback.status === CallbackStatus.scheduled &&
        callback.scheduledAt.getTime() === scheduledAt.getTime()
      )
        return callback;
      // Conditional in the write: the row may have been claimed or cancelled
      // since the read above. A new time is a new dial with keys of its own,
      // and there is no reminder for a person to act on.
      const moved = await this.callbackRepo.rescheduleAgentCallback(
        id,
        scheduledAt,
        callback.status,
        false,
        owner,
        ifStillAt,
      );
      if (!moved) throw ifStillAt ? changedSince() : beingPlaced();
      return moved;
    }

    const updated = await this.callbackRepo.rescheduleHumanCallback(
      id,
      owner,
      scheduledAt,
      callback.status,
      ifStillAt,
    );
    if (!updated)
      throw ifStillAt
        ? changedSince()
        : new ConflictException(
            "Callback changed. Reload it before rescheduling.",
          );

    try {
      await this.reminderService.rescheduleForSubject({
        subjectType: ReminderSubjectType.callback,
        subjectId: id,
        userId: callback.userId,
        organizationId: callback.organizationId,
        fireAt: scheduledAt,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to reschedule reminders for callback ${id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    return updated;
  }

  private async silentlyCancelReminders(callbackId: string) {
    try {
      await this.reminderService.cancelForSubject(
        ReminderSubjectType.callback,
        callbackId,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to cancel reminders for callback ${callbackId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Process callbacks that are due. Called by the CallbackScheduler worker.
   * For campaign-bound callbacks, transitions the lead back to queued with
   * high priority so the dialer picks it up. Voice-agent callbacks place the
   * follow-up call after an atomic claim; other standalone callbacks just flip
   * to `due` — the user is notified via reminder.
   */
  async processDueCallbacks(): Promise<number> {
    const dueCallbacks = await this.callbackRepo.findDue();
    let count = 0;

    for (const callback of dueCallbacks) {
      const sourceAgentCall = callback.callId
        ? await this.agentCalls.findByCallId(callback.callId)
        : null;

      // Only callbacks created by the live-agent tool reuse the source call's
      // UUID. A human may also schedule a reminder from an AI call; that remains
      // a human callback and must not unexpectedly place an automated call.
      if (
        sourceAgentCall &&
        callback.id === sourceAgentCall.id &&
        callback.userId === sourceAgentCall.userId &&
        callback.organizationId === sourceAgentCall.organizationId
      ) {
        const claimed = await this.callbackRepo.claimScheduled(callback.id);
        if (!claimed) continue;

        try {
          await this.voiceAgentCalls.startCall(
            {
              userId: sourceAgentCall.userId,
              organizationId: sourceAgentCall.organizationId,
            },
            sourceAgentCall.agentId,
            {
              to: sourceAgentCall.toNumber,
              variables: this.stringRecord(sourceAgentCall.variables),
              metadata: this.objectRecord(sourceAgentCall.metadata),
              // Time-sensitive: someone is expecting this call (CPS-003).
              dispatch: { source: "agent_callback" },
            },
          );
          await this.callbackRepo.updateClaimed(callback.id, {
            status: CallbackStatus.completed,
            completedAt: new Date(),
          });
          count++;
          this.logger.debug(
            `AI voice-agent callback ${callback.id} placed successfully`,
          );
        } catch (error) {
          const startOutcome =
            error instanceof VoiceAgentCallStartError
              ? error.outcome
              : VoiceAgentCallStartOutcome.terminal_rejection;
          const message =
            error instanceof Error ? error.message : String(error);

          let status: CallbackStatus = CallbackStatus.missed;
          let completedAt: Date | undefined;
          if (
            startOutcome ===
            VoiceAgentCallStartOutcome.placed_pending_reconciliation
          ) {
            // A provider leg exists. Completing the claim is the safe
            // reconciliation: status callbacks can repair the call rows, and
            // this callback must never place a second billable leg.
            status = CallbackStatus.completed;
            completedAt = new Date();
          } else if (
            startOutcome ===
              VoiceAgentCallStartOutcome.retryable_before_placement &&
            claimed.attemptCount < MAX_AUTOMATED_CALLBACK_ATTEMPTS
          ) {
            status = CallbackStatus.scheduled;
          }

          await this.callbackRepo.updateClaimed(callback.id, {
            status,
            ...(completedAt ? { completedAt } : {}),
          });
          count++;
          this.logger.warn(
            `AI voice-agent callback ${callback.id} finished with ${startOutcome} (attempt ${claimed.attemptCount}/${MAX_AUTOMATED_CALLBACK_ATTEMPTS}): ${message}`,
          );
        }
        continue;
      }

      const due = await this.callbackRepo.markDueIfScheduled(callback.id);
      if (!due) continue;

      if (callback.campaignLeadId) {
        await this.campaignLeadRepo.updateStatus(
          callback.campaignLeadId,
          CampaignLeadStatus.queued,
          { priority: 10, lockedBy: null, lockedAt: null },
        );
      }

      count++;
      this.logger.debug(`Callback ${callback.id} is now due`);
    }

    // Handoff requests (AGENT-021): settle what finished calls left, plan the
    // recovery calls policy allows, then place the agent callbacks that are
    // due. Isolated, so a failure here never holds up the callbacks above.
    try {
      await this.pendingActions.reconcileFollowUps();
      count += await this.planHandoffRecoveries(new Date());
      await this.pendingActions.reconcileFollowUps();
    } catch (error) {
      this.logger.error(
        `Handoff recovery planning failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    try {
      count += await this.processAgentCallbacks();
      await this.pendingActions.reconcileFollowUps();
    } catch (error) {
      this.logger.error(
        `Agent callbacks failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return count;
  }

  /**
   * Plans the recovery calls the handoff reconciler asks for: the scheduling
   * agent calls once, at the next allowed moment, when a call ended before a
   * new time was found and nothing was agreed. A recovery is never presented
   * as a callback the person agreed to.
   */
  private async planHandoffRecoveries(now: Date): Promise<number> {
    const plans = await this.handoffs.reviewDue(now);
    let planned = 0;
    for (const plan of plans) {
      try {
        await this.scheduleAgentCallback({
          handoffId: plan.handoff.id,
          agentId: plan.agentId,
          kind: CallbackAgentKind.recovery,
          key: `handoff:${plan.handoff.id}:recovery:${plan.attempt}`,
          userId: plan.handoff.userId,
          organizationId: plan.handoff.organizationId,
          contactId: plan.contactId,
          callId: plan.handoff.callId,
          scheduledAt: plan.at,
          note: "Recovery call planned by Ringee: the earlier call ended before a new meeting time was found. Not a time the contact agreed to.",
        });
        if (await this.handoffs.markRecoveryPlanned(plan)) planned++;
      } catch (error) {
        this.logger.error(
          `Could not plan the recovery of handoff ${plan.handoff.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        captureJourneyException(error, {
          component: CallbackService.name,
          operation: "callbacks.plan_recovery",
          journeyStep: "agent_callback",
          correlation: { handoff: plan.handoff.id },
        });
      }
    }
    return planned;
  }

  /**
   * Places the agent callbacks that are due, under a lease (AGENT-021).
   *
   * Every callback is claimed atomically, re-decided from its request right
   * before the dial — still pending, meeting not already moved, destination
   * still authorized, nobody on the phone with the person — and dialed
   * through `VoiceAgentCallService.startCall` under a key persisted before the
   * leg exists. A worker that crashed after dialing is recovered by that key:
   * the call is linked, never placed twice. Unlike the legacy agent
   * callbacks, a claim whose worker died is taken over when its lease runs out.
   */
  private async processAgentCallbacks(): Promise<number> {
    const claimAt = new Date();
    const claimed = await this.callbackRepo.claimDueAgentCallbacks(
      claimAt,
      new Date(claimAt.getTime() + AGENT_CALLBACK_LEASE_MS),
      AGENT_CALLBACK_BATCH,
    );
    let placed = 0;
    for (const callback of claimed) {
      try {
        if (await this.runAgentCallback(callback)) placed++;
      } catch (error) {
        // Left claimed on purpose: the lease runs out and the next tick
        // reconciles by the dial key before it would ever dial again.
        this.logger.error(
          `Agent callback ${callback.id} failed unexpectedly: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        captureJourneyException(error, {
          component: CallbackService.name,
          operation: "callbacks.execute",
          journeyStep: "agent_callback",
          workspace: callback.userId
            ? {
                userId: callback.userId,
                organizationId: callback.organizationId ?? null,
              }
            : null,
          correlation: { callback: callback.id },
        });
      }
    }
    return placed;
  }

  private async runAgentCallback(callback: CallbackTask): Promise<boolean> {
    const claimToken = callback.claimToken;
    if (!claimToken) return false;
    const finish = (
      status: CallbackStatus,
      data: {
        reason?: string;
        lastError?: string;
        agentCallId?: string;
      } = {},
    ) =>
      this.callbackRepo.finishAgentCallback(callback.id, claimToken, status, {
        ...data,
        now: new Date(),
      });

    // Reclaimed after a worker died: if its last try may have placed a leg,
    // that call is the one — it is linked, never dialed a second time.
    if (callback.dialTries > 0) {
      const earlier = await this.agentCalls.findByIdempotencyKey(
        agentDialKey(callback, callback.dialTries),
      );
      if (earlier?.providerCallControlId) {
        await finish(CallbackStatus.completed, { agentCallId: earlier.id });
        return true;
      }
      if (earlier && !provablyUnplaced(earlier)) {
        // The try wrote its row but never learned whether the provider took
        // the leg, so it is neither completed nor dialed again. Its status
        // callback writes the control id if the leg exists: wait for that,
        // keeping the dial reservation so this key stays the one checked —
        // and only for a while. A leg never confirmed is recorded as such.
        if (
          Date.now() - earlier.createdAt.getTime() <
          PLACEMENT_CONFIRMATION_WINDOW_MS
        ) {
          await this.callbackRepo.deferAgentCallback(
            callback.id,
            claimToken,
            new Date(Date.now() + PLACEMENT_RECHECK_MS),
            "placement_pending",
          );
          return false;
        }
        await finish(CallbackStatus.missed, {
          reason: "placement_unconfirmed",
          agentCallId: earlier.id,
        });
        return false;
      }
    }

    if (callback.dispatchCommittedAt && callback.dialTries > 0) {
      const earlier = await this.agentCalls.findByIdempotencyKey(
        agentDialKey(callback, callback.dialTries),
      );
      if (earlier && provablyUnplaced(earlier)) {
        await this.callbackRepo.deferAgentCallback(
          callback.id,
          claimToken,
          new Date(Date.now() + 60_000),
          "retry_before_placement",
          true,
        );
        return false;
      }
    }
    const decision = callback.qualificationSourceCallId
      ? await this.decideQualificationCallback(callback)
      : callback.followUpId && !callback.handoffId
        ? await this.pendingActions.decideHumanCallback(callback, new Date())
        : await this.handoffs.decideCallback(callback, new Date());
    if (decision.action === "skip") {
      await finish(decision.status, { reason: decision.reason });
      return false;
    }
    if (decision.action === "defer") {
      await this.callbackRepo.deferAgentCallback(
        callback.id,
        claimToken,
        decision.until,
        decision.reason,
      );
      return false;
    }

    const reservedAt = new Date();
    const dialing = await this.callbackRepo.beginAgentDial(
      callback.id,
      claimToken,
      reservedAt,
      new Date(reservedAt.getTime() + AGENT_CALLBACK_LEASE_MS),
    );
    if (!dialing) return false;

    let started: { id: string };
    let qualificationDeferral: { until: Date; reason: string } | undefined;
    let qualificationWindow: ((now: Date) => boolean) | undefined;
    try {
      started = await this.voiceAgentCalls.startCall(
        decision.ctx,
        decision.agentId,
        {
          to: decision.to,
          variables: decision.variables,
          metadata: "qualificationSource" in decision ? decision.metadata : {},
          idempotencyKey: agentDialKey(dialing, dialing.dialTries),
          responsibleUserId: decision.responsibleUserId ?? undefined,
          dispatch: { source: "agent_callback" },
        },
        async (placement) => {
          // The commit point: re-checked after all provider preparation,
          // immediately before the leg. It also binds the new call's tools to
          // the request before the agent says a word.
          if ("qualificationSource" in decision) {
            const current = await this.decideQualificationCallback(
              dialing,
              placement.agentCallId,
            );
            if (current.action !== "dial") {
              if (current.action === "defer") qualificationDeferral = current;
              throw new HandoffDialRefused(
                CallbackStatus.cancelled,
                current.reason,
              );
            }
            const committed =
              await this.callbackRepo.commitQualificationDispatch(current.ctx, {
                callbackId: callback.id,
                claimToken,
                sourceCallId: current.qualificationSource.id,
                expectedSourceUpdatedAt: current.qualificationSource.updatedAt,
                expectedQualificationResult: current.qualificationSource
                  .qualificationResult as object | null,
                agentCallId: placement.agentCallId,
                timezone: current.timezone,
                now: new Date(),
                callingWindowOpen: current.callingWindowOpen,
              });
            if (committed !== "committed") {
              if (committed === "defer")
                qualificationDeferral = {
                  until: new Date(Date.now() + 5 * 60_000),
                  reason: "calling_window_or_contact_contention",
                };
              throw new HandoffDialRefused(
                CallbackStatus.cancelled,
                "qualification_dispatch_changed",
              );
            }
            qualificationWindow = current.callingWindowOpen;
          } else if ("handoff" in decision)
            await this.handoffs.authorizeCallbackDial(
              dialing,
              decision,
              placement,
            );
          else
            await this.pendingActions.authorizeHumanCallbackDial(
              dialing,
              decision,
              placement,
            );
          if (
            !(await this.callbackRepo.holdsAgentClaim(
              callback.id,
              claimToken,
              new Date(),
            ))
          ) {
            throw new HandoffDialRefused(
              CallbackStatus.cancelled,
              "claim_lost",
            );
          }
          // Executed synchronously by startCall at the provider request,
          // after the commit, claim check and provider dispatch scope.
          return (): undefined => {
            if (qualificationWindow && !qualificationWindow(new Date())) {
              qualificationDeferral = {
                until: new Date(Date.now() + 5 * 60_000),
                reason: "calling_window_closed",
              };
              throw new HandoffDialRefused(
                CallbackStatus.cancelled,
                qualificationDeferral.reason,
              );
            }
          };
        },
      );
    } catch (error) {
      const outcome =
        error instanceof VoiceAgentCallStartError
          ? error.outcome
          : VoiceAgentCallStartOutcome.terminal_rejection;
      const message = error instanceof Error ? error.message : String(error);

      if (
        outcome === VoiceAgentCallStartOutcome.placed_pending_reconciliation
      ) {
        // A leg may exist. Link it when the row is known; otherwise the call
        // is recorded as unconfirmed — never dialed again blindly.
        const agentCallId =
          error instanceof VoiceAgentCallStartError ? error.agentCallId : null;
        if (agentCallId) {
          const existing = await this.agentCalls.findByIdempotencyKey(
            agentDialKey(dialing, dialing.dialTries),
          );
          if (existing?.providerCallControlId) {
            await finish(CallbackStatus.completed, { agentCallId });
            return true;
          }
          await this.callbackRepo.deferAgentCallback(
            callback.id,
            claimToken,
            new Date(Date.now() + PLACEMENT_RECHECK_MS),
            "placement_pending",
          );
          return false;
        }
        await finish(CallbackStatus.missed, {
          reason: "placement_unconfirmed",
          lastError: message,
        });
        return false;
      }

      const refusal = dialRefusalOf(error);
      if (refusal) {
        if (qualificationDeferral) {
          await this.callbackRepo.deferAgentCallback(
            callback.id,
            claimToken,
            qualificationDeferral.until,
            qualificationDeferral.reason,
            true,
          );
          return false;
        }
        await finish(refusal.callbackStatus, { reason: refusal.reason });
        return false;
      }

      if (
        outcome === VoiceAgentCallStartOutcome.retryable_before_placement &&
        dialing.dialTries < MAX_AGENT_CALLBACK_DIAL_TRIES
      ) {
        await this.callbackRepo.deferAgentCallback(
          callback.id,
          claimToken,
          new Date(Date.now() + 2 ** dialing.dialTries * 60_000),
          "retry_before_placement",
          true,
        );
        return false;
      }

      await finish(CallbackStatus.missed, {
        reason:
          outcome === VoiceAgentCallStartOutcome.terminal_rejection
            ? "rejected"
            : "not_placed",
        lastError: message,
      });
      return false;
    }

    // Outside the dial's own error handling on purpose: the leg exists, so a
    // failure to write that down must not read as a failed dial. It leaves
    // the claim to expire, and the next tick links the call by its key.
    await finish(CallbackStatus.completed, { agentCallId: started.id });
    this.logger.log(
      `AI voice-agent callback ${callback.id} placed (agent call ${started.id})`,
    );
    return true;
  }

  /**
   * A person may not move, cancel or complete an agent callback while the
   * worker is placing it: the call may already be ringing, and changing the
   * row under the claim would let a second call follow the first.
   */
  private assertNotBeingPlaced(callback: CallbackTask): void {
    if (callback.followUpId)
      throw new ConflictException(
        "Use the follow-up objective controls for this automatic step.",
      );
    if (callback.status === CallbackStatus.in_progress) {
      throw beingPlaced();
    }
  }

  private stringRecord(value: unknown): Record<string, string> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  }

  private objectRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  async markCompleted(owner: CallbackOwnerFilter, id: string) {
    const callback = await this.findOwnedById(id, owner);
    this.assertNotBeingPlaced(callback);
    const updated = await this.callbackRepo.completeUnlessBeingPlaced(
      id,
      owner,
    );
    if (!updated) throw beingPlaced();
    await this.silentlyCancelReminders(id);
    return updated;
  }
}

/**
 * One key per dial try of an agent callback: `callback:<id>:<time>:d<try>`.
 * The scheduled time is part of it, so a callback a person moves gets new
 * keys instead of finding the call its old time already placed.
 */
function agentDialKey(callback: CallbackTask, tryNumber: number): string {
  return `callback:${callback.id}:${callback.scheduledAt.getTime()}:d${tryNumber}`;
}

/** What a person changing a callback a worker is placing is told. */
function beingPlaced(): ConflictException {
  return new ConflictException(
    "The AI voice agent is placing this callback right now.",
  );
}

/** What undoing a callback that is no longer as it was left is told. */
function changedSince(): ConflictException {
  return new ConflictException(
    "This callback changed since, so it was left as it is.",
  );
}

/** Only a try that failed before the provider accepted it may be followed. */
function provablyUnplaced(agentCall: AiVoiceAgentCall): boolean {
  return (
    agentCall.status === AiVoiceAgentCallStatus.failed &&
    !agentCall.providerCallControlId
  );
}

/** The commit point's refusal, however `startCall` wrapped it. */
function dialRefusalOf(error: unknown): HandoffDialRefused | null {
  if (error instanceof HandoffDialRefused) return error;
  const cause = (error as { cause?: unknown } | null)?.cause;
  return cause instanceof HandoffDialRefused ? cause : null;
}
