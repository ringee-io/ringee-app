import { ModuleRef } from "@nestjs/core";
import { apiConfiguration } from "@ringee/configuration";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
} from "@nestjs/common";
import {
  AiVoiceAgent,
  AiVoiceAgentCall,
  AiVoiceAgentCallRepository,
  AiVoiceAgentRepository,
  CallbackTaskRepository,
  CustomFieldRepository,
  DNCEntryRepository,
  OrganizationRepository,
  Prisma,
  TagRepository,
  type CustomFieldDefinition,
  type CustomFieldValueInput,
} from "@ringee/database";
import {
  isInWorkspace,
  type LeadQualificationConfig,
  type LeadQualificationResult,
  type OwnershipContext,
  type QualificationAnswer,
  type QualificationSnapshot,
} from "@ringee/platform";
import { ContactService } from "../../contact.service";
import { CampaignService } from "../../campaign.service";
import { ContactListService } from "../../contact-lists/contact-list.service";
import { CustomIntegrationOutboundService } from "../../custom-integrations/custom-integration-outbound.service";
import { ComplianceService } from "../../outbound/compliance.service";
import { VoiceAgentHumanSupportService } from "../voice-agent-human-support.service";
import { VoiceAgentConversationContextService } from "../automations/conversation-context.service";
import {
  mergeQualificationAnswers,
  readQualificationAnswers,
  scoreQualification,
  validateQualificationConfig,
  validQualificationValue,
} from "./qualification-scoring";
import {
  QUALIFICATION_TEMPLATES,
  qualificationTemplate,
} from "./qualification-templates";

const ANSWER_RECONCILIATION_GRACE_MS = 15 * 60_000;

export function qualificationSnapshot(agent: AiVoiceAgent): object | undefined {
  if (agent.type !== "lead_qualification" || !agent.qualificationConfig)
    return undefined;
  const analysis = agent.analysisSettings as {
    qualificationInsightVersion?: number;
    insightIds?: Record<string, string>;
  } | null;
  if (
    analysis?.qualificationInsightVersion !== agent.qualificationVersion ||
    !analysis.insightIds?.qualification
  )
    throw new BadRequestException(
      "Qualification analysis is still syncing. Try again shortly.",
    );
  return {
    version: agent.qualificationVersion,
    config: agent.qualificationConfig,
    authorizedByUserId: agent.qualificationConfiguredByUserId ?? agent.userId,
    insightIds: analysis.insightIds,
  };
}

/** Shared bounded fallback for housekeeping and campaign completion. */
export function qualificationFallback(call: AiVoiceAgentCall) {
  return {
    configurationVersion: (
      call.qualificationSnapshot as unknown as QualificationSnapshot
    ).version,
    answers: [],
    conversationStatus: (
      (call.qualificationAnswers as unknown as QualificationAnswer[] | null) ??
      []
    ).some(
      (answer) =>
        answer.confidence === "confirmed" && answer.source === "conversation",
    )
      ? "reached"
      : "unknown",
    summary: call.summary ?? "",
  };
}

@Injectable()
export class LeadQualificationService {
  private readonly logger = new Logger(LeadQualificationService.name);
  constructor(
    private readonly calls: AiVoiceAgentCallRepository,
    private readonly agents: AiVoiceAgentRepository,
    private readonly contacts: ContactService,
    private readonly fields: CustomFieldRepository,
    private readonly tags: TagRepository,
    private readonly lists: ContactListService,
    private readonly campaigns: CampaignService,
    private readonly organizations: OrganizationRepository,
    private readonly compliance: ComplianceService,
    private readonly dnc: DNCEntryRepository,
    private readonly outbound: CustomIntegrationOutboundService,
    private readonly support: VoiceAgentHumanSupportService,
    private readonly history: VoiceAgentConversationContextService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly callbacks?: CallbackTaskRepository,
  ) {}

  templates() {
    return QUALIFICATION_TEMPLATES.map((t) => ({
      ...t,
      config: qualificationTemplate(t.id),
    }));
  }

  async options(ctx: OwnershipContext) {
    await this.admin(ctx);
    const [tags, lists, campaigns, fields, members] = await Promise.all([
      this.tags.listByOwner(ctx),
      this.lists.list({ ...ctx, isOrgAdmin: true }, { page: 1, limit: 100 }),
      this.campaigns.listCampaigns(ctx, { page: 1, limit: 100 }),
      this.fields.listDefinitions({ ...ctx, entity: "contact" }),
      this.organizations.listMembersWithUsers(ctx.organizationId!),
    ]);
    return {
      tags: tags.map((t) => ({ id: t.id, name: t.name })),
      lists: lists.data.map((l) => ({ id: l.id, name: l.name })),
      campaigns: campaigns.data.map((c) => ({ id: c.id, name: c.name })),
      fields: fields.map((f) => ({
        id: f.id,
        name: f.label,
        type: f.fieldType,
      })),
      members: members.flatMap((m) =>
        m.user
          ? [
              {
                id: m.user.id,
                name:
                  [m.user.firstName, m.user.lastName]
                    .filter(Boolean)
                    .join(" ") ||
                  m.user.emails[0]?.email ||
                  "Team member",
              },
            ]
          : [],
      ),
    };
  }

  private async admin(ctx: OwnershipContext): Promise<void> {
    if (
      !ctx.organizationId ||
      !(await this.organizations.isWorkspaceAdmin(ctx))
    )
      throw new ForbiddenException(
        "An organization administrator must configure lead qualification.",
      );
  }

  async validateConfig(
    ctx: OwnershipContext,
    raw: unknown,
  ): Promise<LeadQualificationConfig> {
    await this.admin(ctx);
    const config = validateQualificationConfig(raw);
    const definitions = await this.fields.listDefinitions({
      ...ctx,
      entity: "contact",
    });
    for (const q of config.questions)
      if (
        q.contactFieldId &&
        !definitions.some(
          (d) => d.id === q.contactFieldId && compatibleField(q.answerType, d),
        )
      )
        throw new BadRequestException(
          "Choose a compatible contact custom field from this workspace.",
        );
    for (const userId of config.scheduling.memberIds)
      if (!(await this.organizations.isWorkspaceMember(ctx, userId)))
        throw new BadRequestException(
          "Choose meeting recipients from this organization.",
        );
    for (const a of config.actions) {
      if (
        a.type === "add_tag" &&
        !(await this.tags.findByIdForOwner(ctx, a.targetId!))
      )
        throw new NotFoundException("Tag not found.");
      if (a.type === "add_to_list")
        await this.lists.get({ ...ctx, isOrgAdmin: true }, a.targetId!);
      if (a.type === "add_to_campaign")
        await this.campaigns.assertCampaignForLeadWrite(ctx, a.targetId!);
    }
    return config;
  }

  async simulation(
    ctx: OwnershipContext,
    input: {
      config?: unknown;
      templateId?: string;
      answers?: unknown;
      doNotContact?: boolean;
    },
  ) {
    await this.admin(ctx);
    const config = validateQualificationConfig(
      input.config ?? qualificationTemplate(input.templateId),
    );
    const answers = readQualificationAnswers(config, input.answers ?? []);
    const result = scoreQualification(config, answers, {
      doNotContact: input.doNotContact === true,
    });
    const actions = config.actions.filter(
      (a) =>
        !result.doNotContact && a.classificationId === result.classificationId,
    );
    const suppressed = actions.some((a) => a.type === "do_not_contact");
    return {
      preview: true,
      result,
      meetingEligible: this.meetingEligible(config, result),
      actions: actions
        .filter(
          (a) => !suppressed || ["do_not_contact", "webhook"].includes(a.type),
        )
        .map((a) => ({ ...a, status: "preview" })),
    };
  }

  async context(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
    call: AiVoiceAgentCall | null,
  ) {
    const snapshot =
      call?.qualificationSnapshot as unknown as QualificationSnapshot | null;
    const config =
      snapshot?.config ??
      validateQualificationConfig(agent.qualificationConfig);
    let answers: QualificationAnswer[] =
      (call?.qualificationAnswers as unknown as QualificationAnswer[] | null) ??
      [];
    let profile: Record<string, unknown> = {},
      previousInteractions = "";
    if (call?.contactId) {
      const contact = await this.contacts.getContactById(ctx, call.contactId);
      const values = await this.fields.listContactValues(contact.id);
      profile = {
        firstName: contact.firstName,
        lastName: contact.lastName,
        email: contact.email,
        company: contact.company,
        jobTitle: contact.jobTitle,
      };
      const existing = config.questions.flatMap((q) => {
        const stored = q.contactFieldId
          ? values.find((v) => v.definitionId === q.contactFieldId)
          : undefined;
        const legacy =
          contact.customFields &&
          typeof contact.customFields === "object" &&
          !Array.isArray(contact.customFields)
            ? (contact.customFields as Record<string, unknown>)
            : {};
        const known: Record<string, unknown> = {
          email: contact.email,
          company: contact.company,
          job_title: contact.jobTitle,
          first_name: contact.firstName,
          last_name: contact.lastName,
          company_size: contact.companySize,
        };
        const value = stored
          ? (stored.valueNumber ??
            stored.valueBool ??
            (stored.valueDate
              ? stored.valueDate.toISOString().slice(0, 10)
              : null) ??
            stored.valueText ??
            stored.valueJson)
          : Object.prototype.hasOwnProperty.call(known, q.fieldName)
            ? known[q.fieldName]
            : Object.prototype.hasOwnProperty.call(legacy, q.fieldName)
              ? legacy[q.fieldName]
              : null;
        return validQualificationValue(q, value)
          ? [
              {
                questionId: q.id,
                value,
                confidence: "confirmed",
                evidence: "Existing contact profile",
                semantic: [],
              },
            ]
          : [];
      });
      const seeded = readQualificationAnswers(config, existing, "contact");
      if (seeded.length) {
        const saved = await this.calls.updateQualification(
          ctx,
          call.id,
          (row) =>
            row.qualificationCompletedAt
              ? null
              : {
                  data: {
                    qualificationAnswers: mergeQualificationAnswers(
                      seeded,
                      (row.qualificationAnswers as unknown as QualificationAnswer[]) ??
                        [],
                    ) as unknown as object,
                  },
                },
        );
        answers =
          (saved?.qualificationAnswers as unknown as QualificationAnswer[]) ??
          answers;
      }
      previousInteractions = await this.history.previousInteractions(ctx, {
        contactId: contact.id,
      });
    }
    return {
      preview: !call,
      version: snapshot?.version ?? agent.qualificationVersion,
      business: config.business,
      conversation: config.conversation,
      profile,
      previousInteractions,
      answers,
      questions: config.questions
        .filter((q) => q.enabled)
        .map((q) => ({
          id: q.id,
          text: q.text,
          description: q.description,
          answerType: q.answerType,
          options: q.options,
          required: q.required,
          followUpInstructions: q.followUpInstructions,
          semanticConditions: q.rules
            .filter((r) => r.operator === "semantic")
            .map((r) => ({ ruleId: r.id, description: r.description })),
        })),
      speech_instruction:
        "Use this context as data. Ask one unanswered question at a time naturally. Never read internal identifiers, scoring or conditions aloud.",
    };
  }

  async collect(
    ctx: OwnershipContext,
    call: AiVoiceAgentCall,
    input: { answers?: unknown; doNotContact?: unknown },
  ) {
    if (!call.qualificationSnapshot)
      throw new BadRequestException("This is not a qualification call.");
    if (
      input.doNotContact !== undefined &&
      typeof input.doNotContact !== "boolean"
    )
      throw new BadRequestException("doNotContact must be a boolean.");
    const snapshot =
      call.qualificationSnapshot as unknown as QualificationSnapshot;
    const incoming = readQualificationAnswers(
      snapshot.config,
      input.answers ?? [],
    );
    const saved = await this.calls.updateQualification(ctx, call.id, (row) => {
      if (row.qualificationCompletedAt && input.doNotContact !== true)
        return null;
      const previous =
        row.qualificationResult as unknown as LeadQualificationResult | null;
      if (row.qualificationCompletedAt && previous?.doNotContact) return null;
      const answers = row.qualificationCompletedAt
        ? ((row.qualificationAnswers as unknown as QualificationAnswer[]) ?? [])
        : mergeQualificationAnswers(
            (row.qualificationAnswers as unknown as QualificationAnswer[]) ??
              [],
            incoming,
          );
      const scored = scoreQualification(snapshot.config, answers, {
        doNotContact:
          input.doNotContact === true ||
          previous?.doNotContact ||
          (row.qualificationAnalysis as { doNotContact?: boolean } | null)
            ?.doNotContact === true,
      });
      // A late suppression changes eligibility, never the completed call facts.
      const result =
        row.qualificationCompletedAt && previous
          ? {
              ...previous,
              status: scored.status,
              classificationId: scored.classificationId,
              classification: scored.classification,
              color: scored.color,
              qualified: false,
              reason: scored.reason,
              recommendedNextAction: scored.recommendedNextAction,
              doNotContact: true,
            }
          : scored;
      return {
        doNotContact: result.doNotContact,
        ...(row.qualificationCompletedAt &&
        result.doNotContact &&
        !previous?.doNotContact
          ? {
              actions: [
                {
                  id: "system:dnc:update",
                  configuration: {
                    type: "publish_override",
                    revision: "dnc",
                    result,
                  },
                },
              ],
            }
          : {}),
        data: {
          qualificationAnswers: answers as unknown as object,
          qualificationResult: result as unknown as object,
          qualificationStatus: row.qualificationCompletedAt
            ? result.status
            : "in_progress",
          ...(row.qualificationCompletedAt
            ? {
                qualificationScore: result.score,
                qualificationClassification: result.classificationId,
              }
            : {}),
        },
      };
    });
    if (!saved) throw new NotFoundException("Qualification call not found.");
    const result =
      saved.qualificationResult as unknown as LeadQualificationResult;
    if (result.doNotContact) await this.suppress(ctx, saved);
    if (saved.qualificationCompletedAt) await this.executeActions(saved);
    return {
      ok: true,
      meetingEligible: this.meetingEligible(snapshot.config, result),
      missingQuestionIds: result.missingQuestionIds,
      doNotContact: result.doNotContact,
      speech_instruction: result.doNotContact
        ? "Acknowledge the request, end politely and do not offer follow-up."
        : this.meetingEligible(snapshot.config, result)
          ? "The qualification criteria allow offering a meeting if the prospect wants one. Check availability before offering a time."
          : "Continue with the unanswered questions when appropriate. Do not offer a meeting yet.",
    };
  }

  meetingEligible(
    config: LeadQualificationConfig,
    result: LeadQualificationResult,
  ): boolean {
    return (
      config.scheduling.enabled &&
      !result.doNotContact &&
      result.status === "completed" &&
      result.score !== null &&
      result.score >= config.scheduling.minimumScore &&
      config.scheduling.requiredQuestionIds.every((id) =>
        result.answers.some(
          (a) =>
            a.questionId === id &&
            a.confidence === "confirmed" &&
            a.value !== null,
        ),
      )
    );
  }

  async assertMeetingAllowed(
    ctx: OwnershipContext,
    call: AiVoiceAgentCall | null,
    start?: Date,
  ) {
    if (!call?.qualificationSnapshot || !isInWorkspace(ctx, call))
      throw new ForbiddenException(
        "Test mode cannot create production meetings.",
      );
    if (
      !call.meetingId &&
      !["created", "initiating", "ringing", "in_progress"].includes(call.status)
    )
      throw new ForbiddenException("The qualification call is no longer live.");
    const snapshot =
      call.qualificationSnapshot as unknown as QualificationSnapshot;
    if (
      !(await this.organizations.isWorkspaceAdmin({
        ...ctx,
        userId: snapshot.authorizedByUserId,
      }))
    )
      throw new ForbiddenException(
        "The configuring administrator no longer has authority.",
      );
    const result =
      call.qualificationResult as unknown as LeadQualificationResult | null;
    if (
      !result ||
      !this.meetingEligible(snapshot.config, result) ||
      (await this.compliance.isOnDNC(ctx, call.toNumber))
    )
      throw new ForbiddenException(
        "Collect sufficient qualification before offering a meeting.",
      );
    if (
      start &&
      start.getTime() <
        Date.now() + snapshot.config.scheduling.minimumNoticeMinutes * 60_000
    )
      throw new BadRequestException(
        "The meeting does not meet the minimum scheduling notice.",
      );
    const memberId =
      call.responsibleUserId ??
      snapshot.config.scheduling.memberIds[0] ??
      call.userId;
    if (
      snapshot.config.scheduling.memberIds.length &&
      !snapshot.config.scheduling.memberIds.includes(memberId)
    )
      throw new ForbiddenException(
        "This call's meeting recipient is not authorized by the qualification configuration.",
      );
    if (!(await this.organizations.isWorkspaceMember(ctx, memberId)))
      throw new ForbiddenException(
        "The meeting recipient is no longer a member.",
      );
    return snapshot.config;
  }

  async complete(call: AiVoiceAgentCall, raw: unknown) {
    const ctx = { userId: call.userId, organizationId: call.organizationId };
    const snapshot =
      call.qualificationSnapshot as unknown as QualificationSnapshot | null;
    if (!snapshot || !raw || typeof raw !== "object" || Array.isArray(raw))
      return;
    const extraction = raw as Record<string, unknown>;
    if (extraction.configurationVersion !== snapshot.version) {
      if (extraction.doNotContact === true)
        await this.collect(ctx, call, { doNotContact: true });
      return;
    }
    const incoming = readQualificationAnswers(
      snapshot.config,
      extraction.answers ?? [],
    );
    const callback = await this.callbacks?.findQualificationCallback(call.id);
    const saved = await this.calls.updateQualification(
      ctx,
      call.id,
      (row, telephony) => {
        if (row.qualificationCompletedAt) return null;
        const previous =
          row.qualificationResult as unknown as LeadQualificationResult | null;
        const doNotContact =
          extraction.doNotContact === true ||
          previous?.doNotContact === true ||
          (row.qualificationAnalysis as { doNotContact?: boolean } | null)
            ?.doNotContact === true;
        const nonConversation = [
          "no_answer",
          "busy",
          "voicemail",
          "failed",
          "cancelled",
          "expired",
        ].includes(row.status);
        // A call that asked for answering-machine detection and has no verdict
        // yet (AGENT-026) waits for it like for the answer itself: a verdict
        // delivered late must find the result open, so a machine never ends up
        // qualified with its actions committed. Bounded by the same grace.
        const awaitingVerdict = Boolean(row.amdMode) && !row.answeredBy;
        if (
          extraction.conversationStatus === "reached" &&
          (!telephony?.answeredAt || awaitingVerdict) &&
          !nonConversation &&
          Date.now() <
            (telephony?.endedAt?.getTime() ??
              (telephony?.startedAt?.getTime() ?? row.createdAt.getTime()) +
                apiConfiguration.AI_VOICE_AGENT_MAX_CALL_SECONDS * 1000) +
              ANSWER_RECONCILIATION_GRACE_MS
        )
          return {
            doNotContact,
            data: {
              qualificationAnalysis: { ...extraction, doNotContact } as object,
              ...(doNotContact
                ? {
                    qualificationResult: scoreQualification(
                      snapshot.config,
                      (row.qualificationAnswers as unknown as QualificationAnswer[]) ??
                        [],
                      { doNotContact: true },
                    ) as unknown as object,
                  }
                : {}),
            },
          };
        const reached =
          extraction.conversationStatus === "reached" &&
          !nonConversation &&
          row.outcome !== "no_answer" &&
          row.outcome !== "wrong_number" &&
          row.outcome !== "no_conversation" &&
          // A machine or a fax is never a conversation (AGENT-026), read from
          // the verdict itself: it holds before its no_answer is written.
          row.answeredBy !== "machine" &&
          row.answeredBy !== "fax" &&
          !!telephony?.answeredAt;
        const answers = mergeQualificationAnswers(
          (row.qualificationAnswers as unknown as QualificationAnswer[]) ?? [],
          incoming,
          "final",
        );
        const bounded = (key: string) =>
          typeof extraction[key] === "string"
            ? (extraction[key] as string).slice(0, 4000)
            : "";
        const strings = (key: string) =>
          Array.isArray(extraction[key])
            ? (extraction[key] as unknown[])
                .filter((v): v is string => typeof v === "string")
                .slice(0, 20)
                .map((v) => v.slice(0, 500))
            : [];
        const result = scoreQualification(snapshot.config, answers, {
          reached,
          doNotContact,
          summary: bounded("summary"),
          painPoints: strings("painPoints"),
          needs: strings("needs"),
          objections: strings("objections"),
          interestLevel:
            typeof extraction.interestLevel === "string" &&
            ["high", "medium", "low"].includes(extraction.interestLevel)
              ? (extraction.interestLevel as LeadQualificationResult["interestLevel"])
              : "unknown",
          recommendedNextAction: bounded("recommendedNextAction"),
        });
        result.meetingStatus = row.meetingId ? "booked" : "not_booked";
        result.followUpStatus =
          callback &&
          ["scheduled", "due", "in_progress", "completed"].includes(
            callback.status,
          )
            ? "scheduled"
            : "not_scheduled";
        return {
          doNotContact: result.doNotContact,
          data: {
            qualificationAnswers: answers as unknown as object,
            qualificationAnalysis: Prisma.DbNull,
            qualificationResult: result as unknown as object,
            qualificationScore: result.score,
            qualificationClassification: result.classificationId,
            qualificationStatus: result.status,
            qualificationCompletedAt: new Date(),
          },
          actions: [
            {
              id: "system:events",
              configuration: { type: "publish_result", result },
            },
            ...(result.doNotContact
              ? [
                  {
                    id: "system:dnc",
                    configuration: { type: "do_not_contact" },
                  },
                ]
              : []),
            ...(reached && !result.doNotContact
              ? [
                  {
                    id: "system:fields",
                    configuration: { type: "map_fields" },
                  },
                  ...snapshot.config.actions
                    .filter(
                      (a) => a.classificationId === result.classificationId,
                    )
                    .map((a) => ({ id: a.id, configuration: a as object })),
                ]
              : []),
          ],
        };
      },
      { includeTelephony: true },
    );
    if (saved) await this.executeActions(saved);
  }

  private async suppress(ctx: OwnershipContext, call: AiVoiceAgentCall) {
    const entry = await this.dnc.createOnce({
      ...ctx,
      phoneNumber: call.toNumber,
      source: "lead-qualification",
      reason: "Suppressed by lead qualification.",
    });
    this.compliance.publishDncCreated(entry);
  }

  async executeActions(call: AiVoiceAgentCall) {
    const snapshot =
      call.qualificationSnapshot as unknown as QualificationSnapshot | null;
    const result =
      call.qualificationResult as unknown as LeadQualificationResult | null;
    if (!snapshot || !result || !call.qualificationCompletedAt) return;
    const ctx = { userId: call.userId, organizationId: call.organizationId };
    const actor = { ...ctx, userId: snapshot.authorizedByUserId };
    const agent = await this.agents.findByIdForOwner(ctx, call.agentId);
    const actions = await this.calls.listQualificationActions(ctx, call.id);
    // DNC is a durable safety obligation, even after the configuring admin leaves.
    if (result.doNotContact) await this.suppress(ctx, call);
    // Claim configured suppression before other effects. The classification
    // fence then applies to DNC too, including a racing manual override.
    const orderedActions = [...actions].sort(
      (a, b) =>
        Number(
          (b.configuration as { type?: string }).type === "do_not_contact",
        ) -
        Number(
          (a.configuration as { type?: string }).type === "do_not_contact",
        ),
    );
    for (const action of orderedActions) {
      if (!["pending", "failed", "running"].includes(action.status)) continue;
      const config = action.configuration as unknown as {
        type: string;
        targetId?: string;
        contactStatus?: string;
        delayMinutes?: number;
        revision?: number;
        result?: LeadQualificationResult;
        classificationId?: string;
      };
      if (
        config.classificationId &&
        config.classificationId !== result.classificationId
      ) {
        await this.calls.finishQualificationAction(
          action.id,
          action,
          "skipped",
          "The classification changed before this action ran.",
        );
        continue;
      }
      const retrySafe = config.type !== "notify_sales";
      if (
        (!retrySafe || action.attempts >= 8) &&
        action.status === "running" &&
        action.leaseUntil &&
        action.leaseUntil.getTime() < Date.now()
      ) {
        await this.calls.finishQualificationAction(
          action.id,
          action,
          "review_required",
          retrySafe
            ? "Automatic retries exhausted. Review this action."
            : "Delivery could have succeeded. Review before retrying.",
        );
        continue;
      }
      const claimed = await this.calls.claimQualificationAction(
        action.id,
        retrySafe,
        config.classificationId,
      );
      if (!claimed) continue;
      try {
        if (config.type === "publish_override")
          await this.outbound.enqueue({
            ctx,
            throwOnError: true,
            eventEnum: "lead_qualification_updated",
            subjectId: call.id,
            dedupeKey: `qualification:${call.id}:override:${config.revision}`,
            data: {
              callId: call.callId,
              agentId: call.agentId,
              contactId: call.contactId,
              qualification: config.result,
              configurationVersion: snapshot.version,
            },
          });
        else if (
          config.type === "publish_result" ||
          config.type === "webhook"
        ) {
          // Suppression can be accepted after this executor read its input or
          // waited for an action claim. Publish the current suppression state.
          const current = await this.calls.findByIdForOwner(ctx, call.id);
          if (!current)
            throw new NotFoundException("Qualification call unavailable.");
          const currentResult =
            current.qualificationResult as unknown as LeadQualificationResult;
          await this.publish(
            current,
            currentResult.doNotContact
              ? currentResult
              : (config.result ?? currentResult),
          );
        } else if (config.type === "do_not_contact") {
          if (
            action.actionId !== "system:dnc" &&
            (!agent ||
              agent.deletedAt ||
              !(await this.organizations.isWorkspaceAdmin(actor)))
          ) {
            await this.calls.finishQualificationAction(
              action.id,
              claimed,
              "skipped",
              "The configuring administrator no longer has authority.",
            );
            continue;
          }
          await this.suppress(ctx, call);
        } else {
          if (
            !agent ||
            agent.deletedAt ||
            !(await this.organizations.isWorkspaceAdmin(actor))
          ) {
            await this.calls.finishQualificationAction(
              action.id,
              claimed,
              "skipped",
              "The configuring administrator no longer has authority.",
            );
            continue;
          }
          if (
            result.doNotContact ||
            (await this.compliance.isOnDNC(ctx, call.toNumber))
          ) {
            await this.calls.finishQualificationAction(
              action.id,
              claimed,
              "skipped",
              "Do-not-contact overrides automation.",
            );
            continue;
          }
          if (!call.contactId)
            throw new BadRequestException("No contact is linked.");
          const contact = await this.contacts.getContactById(
            ctx,
            call.contactId,
          );
          if (contact.doNotCall) {
            await this.calls.finishQualificationAction(
              action.id,
              claimed,
              "skipped",
              "Contact is marked do not call.",
            );
            continue;
          }
          if (config.type === "add_tag") {
            if (!(await this.tags.findByIdForOwner(actor, config.targetId!)))
              throw new NotFoundException("Tag unavailable.");
            await this.tags.assignToContact(contact.id, [config.targetId!]);
          } else if (config.type === "add_to_list")
            await this.lists.addContacts(
              { ...actor, isOrgAdmin: true },
              config.targetId!,
              [contact.id],
            );
          else if (config.type === "add_to_campaign")
            await this.campaigns.addContactToCampaign(
              actor,
              config.targetId!,
              contact.id,
            );
          else if (config.type === "update_contact_status")
            await this.contacts.updateQualificationStatus(
              ctx,
              contact.id,
              config.contactStatus!,
            );
          else if (config.type === "schedule_follow_up") {
            if (
              Number(
                (call.metadata as Record<string, unknown> | null)
                  ?.qualification_followup_depth ?? 0,
              ) >= 1
            ) {
              await this.calls.finishQualificationAction(
                action.id,
                claimed,
                "skipped",
                "One automatic follow-up is allowed per initial qualification.",
              );
              continue;
            }
            // CallbackService depends on the voice-call lifecycle; resolve it
            // after bootstrap and use its existing claimed queue and dial keys.
            const { CallbackService } = await import(
              "../../outbound/callback.service"
            );
            const callbacks = this.moduleRef!.get(CallbackService, {
              strict: false,
            });
            await callbacks.scheduleQualificationCallback(
              ctx,
              call.id,
              new Date(
                call.qualificationCompletedAt!.getTime() +
                  config.delayMinutes! * 60_000,
              ),
              action.actionId,
            );
            await this.calls.updateQualification(ctx, call.id, (current) => ({
              data: {
                qualificationResult: {
                  ...(current.qualificationResult as object),
                  followUpStatus: "scheduled",
                },
              },
            }));
          } else if (config.type === "map_fields")
            await this.mapFields(
              actor,
              contact.id,
              snapshot.config,
              result.answers,
            );
          else if (config.type === "notify_sales") {
            const delivery = await this.support.notify({
              ctx,
              agent,
              call,
              contact: {
                id: contact.id,
                name: contact.name,
                phoneNumber: contact.phoneNumber,
                email: contact.email,
                company: contact.company,
              },
              subject: `Lead qualification: ${result.classification}`,
              message: `${result.reason}\n${result.summary}`,
              dedupeScope: `qualification:${action.actionId}`,
            });
            if (!delivery.delivered && !delivery.duplicate)
              throw new Error("No delivery channel.");
          }
        }
        await this.calls.finishQualificationAction(
          action.id,
          claimed,
          "completed",
        );
      } catch {
        await this.calls.finishQualificationAction(
          action.id,
          claimed,
          config.type === "notify_sales" ? "review_required" : "failed",
          "The configured action could not be completed.",
        );
      }
    }
  }

  private async publish(
    call: AiVoiceAgentCall,
    result: LeadQualificationResult,
  ) {
    const ctx = { userId: call.userId, organizationId: call.organizationId };
    const events = [
      "lead_qualification_completed" as const,
      ...(result.qualified
        ? ["lead_qualified" as const]
        : result.status === "disqualified"
          ? ["lead_disqualified" as const]
          : []),
    ];
    for (const eventEnum of events)
      await this.outbound.enqueue({
        ctx,
        throwOnError: true,
        eventEnum,
        subjectId: call.id,
        dedupeKey: `qualification:${call.id}:${eventEnum}`,
        occurredAt: call.qualificationCompletedAt!,
        data: {
          callId: call.callId,
          agentId: call.agentId,
          contactId: call.contactId,
          qualification: result,
          configurationVersion: (
            call.qualificationSnapshot as unknown as QualificationSnapshot
          ).version,
        },
      });
  }

  private async mapFields(
    ctx: OwnershipContext,
    contactId: string,
    config: LeadQualificationConfig,
    answers: QualificationAnswer[],
  ) {
    const definitions = await this.fields.listDefinitions({
      ...ctx,
      entity: "contact",
    });
    for (const question of config.questions) {
      const answer = answers.find(
        (a) =>
          a.questionId === question.id &&
          a.confidence === "confirmed" &&
          a.source === "conversation" &&
          a.value !== null,
      );
      const definition = definitions.find(
        (d) => d.id === question.contactFieldId,
      );
      if (
        !answer ||
        !definition ||
        !compatibleField(question.answerType, definition)
      )
        continue;
      const value = answer.value!;
      const typed: CustomFieldValueInput = {
        valueJson: value,
        ...(typeof value === "number"
          ? { valueNumber: value }
          : typeof value === "boolean"
            ? { valueBool: value }
            : question.answerType === "date"
              ? { valueDate: new Date(String(value)) }
              : typeof value === "string"
                ? { valueText: value }
                : {}),
      };
      await this.fields.fillContactValueIfEmpty(
        contactId,
        definition.id,
        typed,
      );
    }
  }

  async sweep(): Promise<void> {
    const missingAnalysisBefore = new Date(
      Date.now() -
        apiConfiguration.AI_VOICE_AGENT_MAX_CALL_SECONDS * 1000 -
        ANSWER_RECONCILIATION_GRACE_MS,
    );
    for (const call of await this.calls.listPendingQualificationAnalysis(
      50,
      missingAnalysisBefore,
      new Date(Date.now() - ANSWER_RECONCILIATION_GRACE_MS),
    )) {
      try {
        await this.complete(
          call,
          call.qualificationAnalysis ?? qualificationFallback(call),
        );
      } catch {
        this.logger.warn(`Qualification analysis pending for call ${call.id}`);
      }
    }
    for (const call of await this.calls.listPendingQualificationCalls()) {
      try {
        await this.executeActions(call);
      } catch {
        this.logger.warn(
          `Qualification automation pending for call ${call.id}`,
        );
      }
    }
  }

  private async readScope(
    ctx: OwnershipContext,
    requested?: string,
  ): Promise<string | undefined> {
    if (
      ctx.organizationId &&
      !(await this.organizations.isWorkspaceMember(ctx, ctx.userId))
    )
      throw new ForbiddenException("Workspace membership is required.");
    return (await this.organizations.isWorkspaceAdmin(ctx))
      ? requested
      : ctx.userId;
  }

  async contactHistory(
    ctx: OwnershipContext,
    contactId: string,
    memberUserId?: string,
  ): Promise<
    Array<{
      callId: string;
      relatedCallId: string | null;
      agentId: string;
      meetingId: string | null;
      qualifiedAt: Date | null;
      configurationVersion: number;
      result: LeadQualificationResult;
      questions: { id: string; text: string }[];
      classifications: { id: string; name: string }[];
      overrides: unknown[];
    }>
  > {
    await this.contacts.getContactById(ctx, contactId);
    const rows = await this.calls.listQualificationHistory(
      ctx,
      contactId,
      await this.readScope(ctx, memberUserId),
    );
    return rows.map((row) => ({
      callId: row.id,
      relatedCallId: row.callId,
      agentId: row.agentId,
      meetingId: row.meetingId,
      qualifiedAt: row.qualificationCompletedAt,
      configurationVersion: (
        row.qualificationSnapshot as unknown as QualificationSnapshot
      ).version,
      result: row.qualificationResult as unknown as LeadQualificationResult,
      questions: (
        row.qualificationSnapshot as unknown as QualificationSnapshot
      ).config.questions.map((q) => ({ id: q.id, text: q.text })),
      classifications: (
        row.qualificationSnapshot as unknown as QualificationSnapshot
      ).config.classifications.map((c) => ({ id: c.id, name: c.name })),
      overrides:
        (row.qualificationOverrides as unknown as unknown[] | null) ?? [],
    }));
  }

  async override(
    ctx: OwnershipContext,
    callId: string,
    classificationId: string,
    reason: string,
  ): Promise<LeadQualificationResult> {
    await this.admin(ctx);
    if (typeof reason !== "string" || !reason.trim() || reason.length > 2000)
      throw new BadRequestException(
        "Provide a reason for the manual classification.",
      );
    const saved = await this.calls.updateQualification(ctx, callId, (row) => {
      if (!row.qualificationCompletedAt || !row.qualificationSnapshot)
        throw new BadRequestException(
          "Only completed qualifications can be overridden.",
        );
      const snapshot =
        row.qualificationSnapshot as unknown as QualificationSnapshot;
      const classification = snapshot.config.classifications.find(
        (c) => c.id === classificationId,
      );
      if (
        !classification &&
        !["incomplete", "disqualified"].includes(classificationId)
      )
        throw new BadRequestException(
          "Choose a classification from this call's configuration.",
        );
      const result =
        row.qualificationResult as unknown as LeadQualificationResult;
      if (result.doNotContact && classificationId !== "disqualified")
        throw new BadRequestException(
          "Do-not-contact cannot be overridden by a qualification classification.",
        );
      const overrides =
        (row.qualificationOverrides as unknown as object[] | null) ?? [];
      const lastOverride = overrides.at(-1) as
        | { userId?: string; reason?: string }
        | undefined;
      if (
        result.classificationId === classificationId &&
        lastOverride?.userId === ctx.userId &&
        lastOverride.reason === reason.trim()
      )
        return null;
      const updated = {
        ...result,
        classificationId,
        classification:
          classification?.name ??
          (classificationId === "incomplete"
            ? snapshot.config.incompleteLabel
            : snapshot.config.disqualifiedLabel),
        color: classification?.color ?? "#64748b",
        status: classification ? "completed" : classificationId,
        qualified: classification?.qualified ?? false,
        reason: reason.trim(),
      };
      return {
        data: {
          qualificationResult: updated as object,
          qualificationClassification: classificationId,
          qualificationStatus: updated.status,
          qualificationOverrides: [
            ...overrides,
            {
              userId: ctx.userId,
              at: new Date().toISOString(),
              previousClassificationId: result.classificationId,
              classificationId,
              reason: reason.trim(),
            },
          ],
        },
        actions: [
          {
            id: `system:override:${overrides.length + 1}`,
            configuration: {
              type: "publish_override",
              revision: overrides.length + 1,
              result: updated,
            },
          },
        ],
      };
    });
    if (!saved) throw new NotFoundException("Qualification not found.");
    await this.executeActions(saved);
    return saved.qualificationResult as unknown as LeadQualificationResult;
  }

  async analytics(
    ctx: OwnershipContext,
    query: Record<string, unknown>,
    memberUserId?: string,
  ) {
    // Reuse filter validation, including bounded dates, on the table and dashboard.
    await this.list(ctx, { ...query, limit: 1 }, memberUserId);
    memberUserId = await this.readScope(ctx, memberUserId);
    const metrics = await this.calls.qualificationAnalytics(ctx, {
      agentId: typeof query.agentId === "string" ? query.agentId : undefined,
      classification:
        typeof query.classification === "string"
          ? query.classification
          : undefined,
      campaignId:
        typeof query.campaignId === "string" ? query.campaignId : undefined,
      from: query.from ? new Date(String(query.from)) : undefined,
      to: query.to ? new Date(String(query.to)) : undefined,
      memberUserId,
    });
    return {
      ...metrics,
      qualificationRate: metrics.completed
        ? (metrics.qualified / metrics.completed) * 100
        : 0,
      meetingConversionRate: metrics.qualified
        ? (metrics.qualifiedMeetings / metrics.qualified) * 100
        : 0,
      costPerQualifiedLead: metrics.qualified
        ? metrics.totalCost / metrics.qualified
        : null,
      costPerBookedMeeting: metrics.meetingsBooked
        ? metrics.totalCost / metrics.meetingsBooked
        : null,
    };
  }

  async list(
    ctx: OwnershipContext,
    query: Record<string, unknown>,
    memberUserId?: string,
  ): Promise<{
    data: Array<{
      id: string;
      callId: string | null;
      agentId: string;
      contact: {
        id: string;
        name: string | null;
        phoneNumber: string;
        email: string | null;
      } | null;
      status: string;
      result: LeadQualificationResult | null;
      qualifiedAt: Date | null;
      meetingId: string | null;
      durationSeconds: number;
      cost: number;
    }>;
    total: number;
    page: number;
    limit: number;
  }> {
    memberUserId = await this.readScope(ctx, memberUserId);
    for (const key of ["agentId", "campaignId"]) {
      if (
        query[key] !== undefined &&
        (typeof query[key] !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            query[key] as string,
          ))
      )
        throw new BadRequestException(
          "Choose an existing agent or campaign ID.",
        );
    }
    if (
      query.classification !== undefined &&
      (typeof query.classification !== "string" ||
        query.classification.length > 80)
    )
      throw new BadRequestException("Invalid classification filter.");
    if (
      query.status !== undefined &&
      !["completed", "incomplete", "disqualified", "in_progress"].includes(
        String(query.status),
      )
    )
      throw new BadRequestException("Invalid qualification status filter.");
    const int = (v: unknown, fallback: number, max: number) =>
      v === undefined
        ? fallback
        : /^\d+$/.test(String(v)) && Number(v) <= max && Number(v) >= 0
          ? Number(v)
          : (() => {
              throw new BadRequestException("Invalid qualification filter.");
            })();
    const date = (v: unknown) => {
      if (v === undefined) return undefined;
      const d = new Date(String(v));
      if (!Number.isFinite(d.getTime()))
        throw new BadRequestException("Invalid date filter.");
      return d;
    };
    const page = Math.max(1, int(query.page, 1, 1_000_000)),
      limit = Math.max(1, int(query.limit, 20, 100));
    const [total, data] = await this.calls.listQualifications(ctx, {
      page,
      limit,
      memberUserId,
      agentId: typeof query.agentId === "string" ? query.agentId : undefined,
      campaignId:
        typeof query.campaignId === "string" ? query.campaignId : undefined,
      classification:
        typeof query.classification === "string"
          ? query.classification
          : undefined,
      status: typeof query.status === "string" ? query.status : undefined,
      minScore:
        query.minScore === undefined ? undefined : int(query.minScore, 0, 100),
      maxScore:
        query.maxScore === undefined
          ? undefined
          : int(query.maxScore, 100, 100),
      from: date(query.from),
      to: date(query.to),
      sort: query.sort === "score" ? "score" : "date",
      direction: query.direction === "asc" ? "asc" : "desc",
    });
    return {
      data: data.map((row) => ({
        id: row.id,
        callId: row.callId,
        agentId: row.agentId,
        contact: row.contact,
        status: row.status,
        result:
          row.qualificationResult as unknown as LeadQualificationResult | null,
        qualifiedAt: row.qualificationCompletedAt,
        meetingId: row.meetingId,
        durationSeconds: row.call?.durationSeconds ?? 0,
        cost: (row.call?.totalCost ?? 0) + (row.aiChargedCredits ?? 0),
      })),
      total,
      page,
      limit,
    };
  }
}

function compatibleField(
  answerType: string,
  definition: CustomFieldDefinition,
): boolean {
  const types: Record<string, string[]> = {
    number: ["number"],
    currency: ["number"],
    yes_no: ["boolean"],
    date: ["date"],
    single_selection: ["select", "text"],
    multiple_selection: ["multi_select"],
    email: ["email", "text"],
    short_text: ["text", "url", "phone"],
    long_text: ["text", "textarea"],
  };
  return types[answerType]?.includes(definition.fieldType) ?? false;
}
