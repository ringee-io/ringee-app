import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  AiVoiceAgentCallRepository,
  AiVoiceAgentRepository,
  CallAttemptRepository,
  CampaignRepository,
  CampaignLeadRepository,
  type CampaignLeadWithFullContact,
  OrganizationRepository,
} from "@ringee/database";
import {
  ProviderDispatchService,
  type LeadQualificationResult,
  type QualificationCampaignSettings,
  type OwnershipContext,
} from "@ringee/platform";
import { LeadQueueService } from "./lead-queue.service";
import {
  ComplianceService,
  evaluateLeadCallingWindow,
} from "./compliance.service";
import { RetryEngine } from "./retry-engine.service";
import {
  VoiceAgentCallService,
  VoiceAgentCallStartError,
  VoiceAgentCallStartOutcome,
  failedBeforePlacement,
} from "../voice-agents/voice-agent-call.service";
import {
  LeadQualificationService,
  qualificationFallback,
} from "../voice-agents/qualification/lead-qualification.service";
import { ContactService } from "../contact.service";
import { CampaignConfigService } from "./campaign-config.service";
import { CallerIdRotationService } from "../caller-id-rotation/caller-id-rotation.service";
import { NumberPurchasedService } from "../number.purchased.service";

type StoredAttempt = Awaited<
  ReturnType<CallAttemptRepository["listPendingQualificationAttempts"]>
>[number];
type Attempt =
  | StoredAttempt
  | (Omit<StoredAttempt, "campaignLead"> & {
      campaignLead: CampaignLeadWithFullContact;
    });
const PLACEMENT_DEFERRED =
  "Qualification campaign placement deferred before dispatch.";

/** Runs inside the existing voice-agent housekeeping activity; campaigns retain
 * their queue, claims, attempts, schedule and retry policy. */
@Injectable()
export class QualificationCampaignService {
  private readonly logger = new Logger(QualificationCampaignService.name);
  private campaignCursor?: string;
  private attemptCursor?: string;
  constructor(
    private readonly campaigns: CampaignRepository,
    private readonly leads: CampaignLeadRepository,
    private readonly attempts: CallAttemptRepository,
    private readonly queue: LeadQueueService,
    private readonly compliance: ComplianceService,
    private readonly retry: RetryEngine,
    private readonly calls: VoiceAgentCallService,
    private readonly agentCalls: AiVoiceAgentCallRepository,
    private readonly agents: AiVoiceAgentRepository,
    private readonly organizations: OrganizationRepository,
    private readonly qualifications: LeadQualificationService,
    private readonly config: CampaignConfigService,
    private readonly contacts: ContactService,
    private readonly rotation: CallerIdRotationService,
    private readonly numbers: NumberPurchasedService,
    @Optional() private readonly dispatch?: ProviderDispatchService,
  ) {}

  async sweep(): Promise<void> {
    let pending = await this.attempts.listPendingQualificationAttempts(
      50,
      this.attemptCursor,
    );
    if (!pending.length && this.attemptCursor) {
      this.attemptCursor = undefined;
      pending = await this.attempts.listPendingQualificationAttempts(50);
    }
    this.attemptCursor = pending.at(-1)?.id;
    for (const attempt of pending) {
      try {
        await this.process(attempt);
      } catch {
        this.logger.warn(
          `Qualification campaign attempt ${attempt.id} remains pending.`,
        );
      }
    }
    let active = await this.campaigns.listActiveQualificationCampaigns(
      25,
      this.campaignCursor,
    );
    if (!active.length && this.campaignCursor) {
      this.campaignCursor = undefined;
      active = await this.campaigns.listActiveQualificationCampaigns(25);
    }
    this.campaignCursor = active.at(-1)?.id;
    for (const campaign of active) {
      const settings =
        campaign.qualificationSettings as unknown as QualificationCampaignSettings;
      const ctx = {
        userId: settings.configuredByUserId,
        organizationId: campaign.organizationId,
      };
      try {
        if (
          !campaign.organizationId ||
          !settings.consentConfirmed ||
          !(await this.organizations.isWorkspaceAdmin(ctx)) ||
          (!campaign.respectLeadTimezone &&
            !this.compliance.isWithinCallingWindow(campaign))
        )
          continue;
        const claimId = randomUUID();
        const lead = await this.queue.selectAndLockNext(
          campaign.id,
          claimId,
          campaign.maxAttempts,
          campaign.organizationId,
          campaign.respectLeadTimezone ? campaign : undefined,
        );
        if (!lead) {
          if (!(await this.campaigns.hasOpenQualificationLeads(campaign.id)))
            await this.config.transitionStatus(ctx, campaign.id, "completed");
          continue;
        }
        if (lead === "lead_local_schedule") continue;
        let attempt;
        try {
          attempt = await this.attempts.createQualificationAttempt(
            ctx,
            campaign.id,
            lead.id,
            claimId,
          );
        } finally {
          if (!attempt)
            await this.queue.releaseLead(lead.id, {
              lockedBy: claimId,
              lockedAt: lead.lockedAt,
            });
        }
        // A committed attempt owns a dialing lead, which releaseLead must not
        // release. Process it only after its correlation has been committed.
        if (attempt) {
          await this.process({
            ...attempt,
            campaign,
            campaignLead: lead,
            qualificationAgentCall: null,
          });
        }
      } catch {
        this.logger.warn(
          `Qualification campaign ${campaign.id} could not advance.`,
        );
      }
    }
  }

  private async process(attempt: Attempt) {
    const ctx: OwnershipContext = {
      userId: attempt.agentUserId,
      organizationId: attempt.campaign.organizationId,
    };
    const settings = attempt.campaign
      .qualificationSettings as unknown as QualificationCampaignSettings | null;
    let call =
      attempt.qualificationAgentCall ??
      (await this.agentCalls.findByIdempotencyKey(attempt.qualificationKey!));
    let startFailure: VoiceAgentCallStartError | undefined;
    if (
      call &&
      failedBeforePlacement(call) &&
      (call.lastError === PLACEMENT_DEFERRED || call.idempotencyKey === null)
    ) {
      await this.attempts.reopenUnplacedQualificationAttempt(
        ctx,
        attempt.id,
        call.id,
        attempt.qualificationKey!,
      );
      return;
    }
    if (!call) {
      if (attempt.campaign.status === "paused") return;
      if (
        !settings ||
        attempt.campaign.status !== "active" ||
        !settings.consentConfirmed ||
        !(await this.organizations.isWorkspaceAdmin(ctx)) ||
        !(await this.organizations.isWorkspaceAdmin({
          ...ctx,
          userId: settings.configuredByUserId,
        }))
      ) {
        await this.attempts.retireUnplacedQualificationAttempt(
          ctx,
          attempt.id,
          attempt.qualificationKey!,
        );
        return;
      }
      const lead = attempt.campaignLead;
      if (
        (!attempt.campaign.respectLeadTimezone &&
          !this.compliance.isWithinCallingWindow(attempt.campaign)) ||
        (attempt.campaign.respectLeadTimezone &&
          !evaluateLeadCallingWindow(attempt.campaign, lead.contact.phoneNumber)
            .eligible)
      )
        return;
      if (
        ("doNotCall" in lead.contact && lead.contact.doNotCall) ||
        (await this.compliance.isOnDNC(ctx, lead.contact.phoneNumber))
      ) {
        await this.attempts.settleQualificationAttempt(attempt.id, {
          status: "dnc",
          nextCallAt: null,
        });
        return;
      }
      const history = await this.agentCalls.listQualificationHistory(
        ctx,
        lead.contactId,
      );
      const previous = history[0]?.qualificationResult as unknown as
        | LeadQualificationResult
        | undefined;
      const previousInCampaign = history.some(
        (row) => row.campaignAttempt?.campaignId === attempt.campaignId,
      );
      const previouslyQualified = history.some(
        (row) =>
          (row.qualificationResult as unknown as LeadQualificationResult | null)
            ?.qualified === true,
      );
      const explicitRequalification =
        settings.requalify ||
        !settings.excludePreviouslyQualified ||
        (!!previous && settings.statuses.includes(previous.status));
      if (
        (settings.excludePreviouslyQualified &&
          previouslyQualified &&
          !settings.requalify &&
          !previousInCampaign) ||
        (!previousInCampaign &&
          !explicitRequalification &&
          previous &&
          previous.status !== "incomplete") ||
        (!previousInCampaign &&
          settings.statuses.length &&
          !settings.statuses.includes(previous?.status ?? "unqualified"))
      ) {
        await this.attempts.settleQualificationAttempt(attempt.id, {
          status: "completed",
          nextCallAt: null,
          note: "Excluded by the configured qualification filter.",
        });
        return;
      }
      const agent = await this.agents.findByIdForOwner(ctx, settings.agentId);
      if (
        !agent ||
        agent.type !== "lead_qualification" ||
        agent.status !== "active"
      )
        return;
      if (
        this.dispatch &&
        !(
          await this.dispatch.peek({
            source: "agent_automation",
            workspace: ctx,
          })
        ).free
      )
        return;
      const configuredFromNumberId =
        attempt.campaign.numberPurchasedId ??
        attempt.campaign.callerIdId ??
        undefined;
      const available = await this.numbers.listOutboundCallerIds(ctx, {
        source: "ai_voice_agent",
        userId: ctx.userId,
      });
      const fixed = available.find(
        (number) => number.id === configuredFromNumberId,
      );
      const selected = await this.rotation.selectForDial(
        ctx,
        lead.contact.phoneNumber,
        {
          phoneNumber: fixed?.phoneNumber ?? null,
          numberId: configuredFromNumberId,
        },
        {
          source: "ai_voice_agent",
          restrictToNumberIds: attempt.campaign.rotationNumberIds ?? undefined,
          logContext: { campaignId: attempt.campaignId, sessionId: attempt.id },
        },
      );
      if (!selected.numberId || !selected.phoneNumber) {
        await this.attempts.retireUnplacedQualificationAttempt(
          ctx,
          attempt.id,
          attempt.qualificationKey!,
        );
        return;
      }
      const fromNumberId = selected.numberId;
      try {
        await this.attempts.withQualificationPlacementFence(
          ctx,
          attempt.id,
          attempt.qualificationKey!,
          () =>
            this.calls.startCall(
              ctx,
              agent.id,
              {
                to: lead.contact.phoneNumber,
                fromNumberId,
                variables: {
                  first_name: lead.contact.firstName ?? "",
                  last_name: lead.contact.lastName ?? "",
                  email: lead.contact.email ?? "",
                },
                metadata: {
                  campaignId: attempt.campaignId,
                  campaignLeadId: lead.id,
                  callAttemptId: attempt.id,
                },
                idempotencyKey: attempt.qualificationKey!,
                dispatch: { source: "agent_automation", queue: false },
              },
              async () => {
                const current = await this.campaigns.findById(
                  attempt.campaignId,
                );
                const currentAgent = await this.agents.findByIdForOwner(
                  ctx,
                  agent.id,
                );
                const currentContact = await this.contacts.getContactById(
                  ctx,
                  lead.contactId,
                );
                const windowOpen =
                  current &&
                  (current.respectLeadTimezone
                    ? evaluateLeadCallingWindow(
                        current,
                        lead.contact.phoneNumber,
                      ).eligible
                    : this.compliance.isWithinCallingWindow(current));
                if (
                  current &&
                  (current.status === "paused" ||
                    (current.status === "active" &&
                      (!windowOpen ||
                        (current.numberPurchasedId ??
                          current.callerIdId ??
                          undefined) !== configuredFromNumberId ||
                        JSON.stringify(current.rotationNumberIds) !==
                          JSON.stringify(attempt.campaign.rotationNumberIds) ||
                        JSON.stringify(current.qualificationSettings) !==
                          JSON.stringify(
                            attempt.campaign.qualificationSettings,
                          ))))
                )
                  throw new BadRequestException(PLACEMENT_DEFERRED);
                if (
                  currentContact.doNotCall ||
                  (await this.compliance.isOnDNC(
                    ctx,
                    currentContact.phoneNumber,
                  )) ||
                  currentContact.phoneNumber !== lead.contact.phoneNumber ||
                  !current ||
                  current.organizationId !== ctx.organizationId ||
                  current.status !== "active" ||
                  (current.numberPurchasedId ??
                    current.callerIdId ??
                    undefined) !== configuredFromNumberId ||
                  !(await this.attempts.isPendingQualificationAttempt(
                    ctx,
                    attempt.id,
                    attempt.qualificationKey!,
                  )) ||
                  JSON.stringify(current.qualificationSettings) !==
                    JSON.stringify(attempt.campaign.qualificationSettings) ||
                  currentAgent?.status !== "active" ||
                  !(await this.organizations.isWorkspaceAdmin(ctx)) ||
                  !(await this.organizations.isWorkspaceAdmin({
                    ...ctx,
                    userId: settings.configuredByUserId,
                  })) ||
                  (!current.respectLeadTimezone &&
                    !this.compliance.isWithinCallingWindow(current)) ||
                  (current.respectLeadTimezone &&
                    !evaluateLeadCallingWindow(
                      current,
                      lead.contact.phoneNumber,
                    ).eligible)
                )
                  throw new BadRequestException(
                    "Campaign authorization or calling schedule changed before placement.",
                  );
              },
            ),
        );
      } catch (error) {
        if (error instanceof VoiceAgentCallStartError) startFailure = error;
        // The key was committed before provider I/O. Even an uncertain provider
        // reply is reconciled through this row, never retried under another key.
      }
      call = await this.agentCalls.findByIdempotencyKey(
        attempt.qualificationKey!,
      );
      if (
        call &&
        failedBeforePlacement(call) &&
        (call.lastError === PLACEMENT_DEFERRED || call.idempotencyKey === null)
      ) {
        await this.attempts.reopenUnplacedQualificationAttempt(
          ctx,
          attempt.id,
          call.id,
          attempt.qualificationKey!,
        );
        return;
      }
      if (!call) {
        if (
          startFailure?.outcome ===
          VoiceAgentCallStartOutcome.terminal_rejection
        ) {
          await this.attempts.settleQualificationAttempt(attempt.id, {
            status: "exhausted",
            nextCallAt: null,
            note: "Call rejected before placement.",
          });
        }
        // Capacity and preparation failures proven unsent retain this attempt;
        // the next housekeeping tick retries its same key without consuming a
        // prospect retry. The dispatch clock is authoritative before placement.
        return;
      }
    }
    // A configuration can change after placement. Reconcile the original agent,
    // but never bind a call from another workspace or acting user.
    if (
      call.userId !== attempt.agentUserId ||
      call.organizationId !== ctx.organizationId
    )
      throw new BadRequestException("Invalid campaign call correlation.");
    await this.attempts.bindQualificationCall(attempt.id, call.id, call.callId);
    if (
      ![
        "completed",
        "no_answer",
        "busy",
        "voicemail",
        "failed",
        "cancelled",
        "expired",
      ].includes(call.status)
    )
      return;
    if (call.status === "completed" && !call.qualificationCompletedAt) {
      if (Date.now() - call.updatedAt.getTime() < 15 * 60_000) return;
      await this.qualifications.complete(call, qualificationFallback(call));
      call = await this.agentCalls.findById(call.id);
      if (!call) return;
    }
    const result =
      call.qualificationResult as unknown as LeadQualificationResult | null;
    const done =
      result &&
      result.status !== "incomplete" &&
      (!settings ||
        settings.completion === "qualification" ||
        (settings.completion === "qualified" && result.qualified) ||
        (settings.completion === "meeting" && !!call.meetingId));
    const suppressed =
      result?.doNotContact ||
      (await this.compliance.isOnDNC(ctx, call.toNumber));
    const plan = suppressed
      ? { status: "dnc" as const, nextCallAt: null }
      : startFailure?.outcome ===
            VoiceAgentCallStartOutcome.terminal_rejection &&
          failedBeforePlacement(call)
        ? { status: "exhausted" as const, nextCallAt: null }
        : done
          ? { status: "completed" as const, nextCallAt: null }
          : await this.retry.planRetry(
              ctx,
              attempt.campaignId,
              "no_contact",
              attempt.attemptNumber,
              attempt.campaign,
            );
    await this.attempts.settleQualificationAttempt(attempt.id, {
      ...plan,
      ...(call.meetingId ? { outcome: "meeting_booked" as const } : {}),
      note: result?.reason ?? `Call ended: ${call.status}`,
    });
  }
}
