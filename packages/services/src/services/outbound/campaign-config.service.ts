import {
  Injectable,
  Optional,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import {
  CampaignRepository,
  CampaignLeadRepository,
  CampaignListRepository,
  NumberPurchasedRepository,
  Campaign,
  AiVoiceAgentRepository,
  OrganizationRepository,
  Prisma,
  DialerMode,
} from "@ringee/database";
import {
  CampaignStatus,
  QualificationCampaignSettings,
  isCampaignStatus,
  OwnershipContext,
} from "@ringee/platform";
import { DispositionService } from "./disposition.service";
import { LeadQueueService } from "./lead-queue.service";
import { ExternalCarrierService } from "../external-carrier/external-carrier.service";

export interface CreateCampaignFullDto {
  qualificationSettings?: QualificationCampaignSettings | null;
  name: string;
  description?: string;
  dialerMode?: DialerMode;
  callerIdId?: string;
  numberPurchasedId?: string;
  /** A number on the workspace's own carrier; it overrides every other number. */
  externalNumberId?: string;
  /** Owned numbers this campaign rotates among (when rotation is enabled). */
  rotationNumberIds?: string[];
  maxAttempts?: number;
  timezone?: string;
  respectLeadTimezone?: boolean;
  workStartMin?: number;
  workEndMin?: number;
  workDays?: number[];
  wrapUpTimeSec?: number;
  retryDelayMin?: number;
  /**
   * Workspace dispositions the campaign's dialer shows, in order. Absent or
   * empty: the workspace's default set (DISP-004).
   */
  dispositionIds?: string[];
}

export interface UpdateCampaignSettingsDto {
  qualificationSettings?: QualificationCampaignSettings | null;
  name?: string;
  description?: string;
  dialerMode?: DialerMode;
  callerIdId?: string;
  numberPurchasedId?: string | null;
  /** A number on the workspace's own carrier; it overrides every other number. */
  externalNumberId?: string | null;
  /** Owned numbers this campaign rotates among (when rotation is enabled). */
  rotationNumberIds?: string[];
  maxAttempts?: number;
  timezone?: string;
  respectLeadTimezone?: boolean;
  workStartMin?: number;
  workEndMin?: number;
  workDays?: number[];
  wrapUpTimeSec?: number;
  retryDelayMin?: number;
}

type CampaignSettings = Parameters<CampaignRepository["update"]>[1];

/**
 * The campaign columns a settings request may write. Request bodies are not
 * whitelisted by validation, so anything else one carries — a nested relation
 * write into the organization's credit, say — is dropped here instead of
 * being handed to Prisma.
 */
const CAMPAIGN_SETTINGS_FIELDS = [
  "dialerMode",
  "callerIdId",
  "numberPurchasedId",
  "externalNumberId",
  "rotationNumberIds",
  "maxAttempts",
  "timezone",
  "respectLeadTimezone",
  "workStartMin",
  "workEndMin",
  "workDays",
  "wrapUpTimeSec",
  "retryDelayMin",
] as const satisfies readonly (keyof CampaignSettings)[];

function pickCampaignSettings(
  dto: object,
  fields: readonly (keyof CampaignSettings)[],
): CampaignSettings {
  const source = dto as Record<string, unknown>;
  const settings: Record<string, unknown> = {};
  for (const field of fields) {
    if (source[field] !== undefined) settings[field] = source[field];
  }
  return settings as CampaignSettings;
}

@Injectable()
export class CampaignConfigService {
  constructor(
    private readonly campaignRepo: CampaignRepository,
    private readonly campaignLeadRepo: CampaignLeadRepository,
    private readonly campaignListRepo: CampaignListRepository,
    private readonly numberPurchasedRepo: NumberPurchasedRepository,
    private readonly dispositionService: DispositionService,
    private readonly leadQueueService: LeadQueueService,
    private readonly externalCarriers: ExternalCarrierService,
    @Optional() private readonly voiceAgents?: AiVoiceAgentRepository,
    @Optional() private readonly organizations?: OrganizationRepository,
  ) {}

  private async qualificationSettings(
    ctx: OwnershipContext,
    raw: unknown,
  ): Promise<QualificationCampaignSettings | null> {
    if (
      !this.organizations ||
      !(await this.organizations.isWorkspaceAdmin(ctx))
    )
      throw new ForbiddenException(
        "An administrator must configure qualification campaigns.",
      );
    if (raw === null) return null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new BadRequestException("Invalid qualification campaign settings.");
    const value = raw as Record<string, unknown>;
    if (
      typeof value.agentId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(value.agentId)
    )
      throw new BadRequestException("Choose a qualification agent.");
    const agent = await this.voiceAgents!.findByIdForOwner(ctx, value.agentId);
    if (
      !agent ||
      agent.type !== "lead_qualification" ||
      agent.status !== "active"
    )
      throw new BadRequestException(
        "Select an active Lead Qualification agent from this workspace.",
      );
    if (
      value.consentConfirmed !== true ||
      typeof value.excludePreviouslyQualified !== "boolean" ||
      typeof value.requalify !== "boolean" ||
      typeof value.completion !== "string" ||
      !["qualification", "qualified", "meeting"].includes(value.completion) ||
      !Array.isArray(value.statuses) ||
      value.statuses.length > 4 ||
      value.statuses.some(
        (s) =>
          typeof s !== "string" ||
          !["unqualified", "completed", "incomplete", "disqualified"].includes(
            s,
          ),
      )
    )
      throw new BadRequestException(
        "Confirm calling consent and choose valid qualification campaign settings.",
      );
    return {
      agentId: agent.id,
      excludePreviouslyQualified: value.excludePreviouslyQualified,
      requalify: value.requalify,
      completion:
        value.completion as QualificationCampaignSettings["completion"],
      statuses: value.statuses as string[],
      consentConfirmed: true,
      configuredByUserId: ctx.userId,
    };
  }

  private ensureOrganization(ctx: OwnershipContext): void {
    if (!ctx.organizationId) {
      throw new ForbiddenException("Campaigns require an organization");
    }
  }

  /**
   * Ensure the purchased number being assigned to a campaign exists and belongs
   * to the caller's organization. Returns silently when no id is provided.
   */
  private async ensureNumberPurchasedOwnership(
    ctx: OwnershipContext,
    numberPurchasedId?: string | null,
  ): Promise<void> {
    if (!numberPurchasedId) return;
    const number = await this.numberPurchasedRepo.findById(numberPurchasedId);
    if (!number) {
      throw new NotFoundException("Phone number not found");
    }
    if (number.organizationId !== ctx.organizationId) {
      throw new ForbiddenException(
        "Phone number does not belong to your organization",
      );
    }
  }

  /**
   * An external (BYOC) number must be one this workspace can call from right
   * now. Another organization's number reads as missing.
   */
  private async ensureExternalNumberUsable(
    ctx: OwnershipContext,
    externalNumberId?: string | null,
  ): Promise<void> {
    if (!externalNumberId) return;
    await this.externalCarriers.assertCallingNumber(ctx, externalNumberId);
  }

  /**
   * Ensure every number chosen for a campaign's rotation subset belongs to the
   * caller's organization. Verified caller IDs and purchased DIDs both qualify.
   */
  private async ensureNumbersOwnership(
    ctx: OwnershipContext,
    ids?: string[],
  ): Promise<void> {
    if (!ids || ids.length === 0) return;
    for (const id of ids) {
      const number = await this.numberPurchasedRepo.findById(id);
      if (!number || number.organizationId !== ctx.organizationId) {
        throw new ForbiddenException(
          "A selected number does not belong to your organization",
        );
      }
    }
  }

  private async getCampaignWithAuth(ctx: OwnershipContext, id: string) {
    const campaign = await this.campaignRepo.findById(id);
    if (!campaign) throw new NotFoundException("Campaign not found");
    if (campaign.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Access denied");
    }
    return campaign;
  }

  async createCampaign(
    ctx: OwnershipContext,
    dto: CreateCampaignFullDto,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);
    this.validateLeadTimezoneSetting(dto);
    await this.ensureNumberPurchasedOwnership(ctx, dto.numberPurchasedId);
    await this.ensureExternalNumberUsable(ctx, dto.externalNumberId);
    await this.ensureNumbersOwnership(ctx, dto.rotationNumberIds);
    // Checked before anything is written, so a bad pick leaves no campaign.
    const dispositionIds = dto.dispositionIds ?? [];
    await this.dispositionService.assertPickable(ctx, dispositionIds);

    const qualificationSettings =
      dto.qualificationSettings === undefined
        ? undefined
        : await this.qualificationSettings(ctx, dto.qualificationSettings);
    if (qualificationSettings && dto.externalNumberId)
      throw new BadRequestException(
        "Qualification campaigns require a Ringee outbound number.",
      );
    const campaign = await this.campaignRepo.create(
      ctx.userId,
      ctx.organizationId!,
      {
        name: dto.name,
        description: dto.description,
        respectLeadTimezone: dto.respectLeadTimezone,
        ...(qualificationSettings
          ? { qualificationSettings: qualificationSettings as object }
          : {}),
      },
    );

    // The checkbox is part of the initial insert; do not add a second write for
    // an otherwise name-only create. Other settings retain the existing flow.
    const settings = pickCampaignSettings(dto, CAMPAIGN_SETTINGS_FIELDS);
    delete settings.respectLeadTimezone;
    if (Object.keys(settings).length)
      await this.campaignRepo.update(campaign.id, settings);

    // A campaign no longer gets its own copy of every disposition: with no
    // pick it shows the workspace's default set (DISP-004).
    if (dispositionIds.length > 0) {
      await this.dispositionService.setCampaignSet(
        ctx,
        campaign.id,
        dispositionIds,
      );
    }

    return (await this.campaignRepo.findById(campaign.id))!;
  }

  async updateSettings(
    ctx: OwnershipContext,
    campaignId: string,
    dto: UpdateCampaignSettingsDto,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);
    this.validateLeadTimezoneSetting(dto);
    const campaign = await this.getCampaignWithAuth(ctx, campaignId);
    await this.ensureNumberPurchasedOwnership(ctx, dto.numberPurchasedId);
    await this.ensureExternalNumberUsable(ctx, dto.externalNumberId);
    await this.ensureNumbersOwnership(ctx, dto.rotationNumberIds);

    if (campaign.status !== "draft" && campaign.status !== "paused") {
      // Only allow limited changes on active campaigns
      const allowedWhileActive = [
        "name",
        "description",
        "callerIdId",
        "numberPurchasedId",
        "externalNumberId",
        "rotationNumberIds",
        "wrapUpTimeSec",
        "maxAttempts",
        "timezone",
        "respectLeadTimezone",
        "workStartMin",
        "workEndMin",
        "workDays",
        "retryDelayMin",
      ];
      const attemptedChanges = Object.keys(dto);
      const disallowed = attemptedChanges.filter(
        (k) => !allowedWhileActive.includes(k) && (dto as any)[k] !== undefined,
      );
      if (disallowed.length > 0) {
        throw new BadRequestException(
          `Cannot change ${disallowed.join(", ")} while campaign is active`,
        );
      }
    }

    const qualificationSettings =
      dto.qualificationSettings === undefined
        ? undefined
        : await this.qualificationSettings(ctx, dto.qualificationSettings);
    if (
      (qualificationSettings === undefined
        ? campaign.qualificationSettings
        : qualificationSettings) &&
      (dto.externalNumberId === undefined
        ? campaign.externalNumberId
        : dto.externalNumberId)
    )
      throw new BadRequestException(
        "Qualification campaigns require a Ringee outbound number.",
      );
    const settings = pickCampaignSettings(dto, [
      "name",
      "description",
      ...CAMPAIGN_SETTINGS_FIELDS,
    ]);
    if (qualificationSettings !== undefined)
      settings.qualificationSettings =
        qualificationSettings === null
          ? Prisma.DbNull
          : (qualificationSettings as object);
    try {
      return await this.campaignRepo.update(
        campaignId,
        settings,
        qualificationSettings !== undefined ? ["draft", "paused"] : undefined,
      );
    } catch (error) {
      if (
        qualificationSettings !== undefined &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
      )
        throw new ConflictException(
          "The campaign became active. Pause it before changing qualification settings.",
        );
      const constraintFailure =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2004"
          ? String(error.meta?.database_error ?? "")
          : error instanceof Prisma.PrismaClientUnknownRequestError &&
              error.message.includes("23514")
            ? error.message
            : "";
      if (constraintFailure.includes("Campaign_qualification_ringee_number"))
        throw new ConflictException(
          "Campaign number or qualification settings changed concurrently. Reload the campaign and try again.",
        );
      throw error;
    }
  }

  private validateLeadTimezoneSetting(dto: {
    respectLeadTimezone?: boolean;
  }): void {
    if (
      dto.respectLeadTimezone !== undefined &&
      typeof dto.respectLeadTimezone !== "boolean"
    ) {
      throw new BadRequestException("respectLeadTimezone must be a boolean");
    }
  }

  /**
   * Transition campaign status with validation.
   */
  async transitionStatus(
    ctx: OwnershipContext,
    campaignId: string,
    newStatus: string,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);
    if (
      !this.organizations ||
      !(await this.organizations.isWorkspaceAdmin(ctx))
    ) {
      throw new ForbiddenException(
        "This action is restricted to organization admins",
      );
    }

    // `Campaign.status` is a String column, so an unrecognised value would
    // otherwise be persisted verbatim and break every consumer that switches
    // on it. Reject it here, before the transition table is consulted.
    if (!isCampaignStatus(newStatus)) {
      throw new BadRequestException(`Invalid status: ${newStatus}`);
    }

    const campaign = await this.getCampaignWithAuth(ctx, campaignId);

    // Validate transition
    const validTransitions: Record<string, CampaignStatus[]> = {
      draft: ["active"],
      active: ["paused", "completed"],
      paused: ["active", "completed"],
      completed: [],
    };

    const allowed = validTransitions[campaign.status] || [];
    if (!allowed.includes(newStatus)) {
      throw new BadRequestException(
        `Cannot transition from ${campaign.status} to ${newStatus}`,
      );
    }

    // Validation for activating
    if (newStatus === "active") {
      const leadCount = campaign._count?.leads ?? 0;
      if (leadCount === 0) {
        throw new BadRequestException(
          "Campaign must have at least 1 lead to activate",
        );
      }

      const dispositions =
        await this.dispositionService.listByCampaign(campaignId);
      if (dispositions.length === 0) {
        throw new BadRequestException(
          "Campaign must have at least 1 disposition configured",
        );
      }

      // A caller ID is optional: the campaign can dial from its external
      // carrier number, an explicitly assigned purchased number, a caller ID,
      // or — failing those — any of the organization's purchased numbers.
      // Activation only requires that *some* number can be resolved.
      if (
        campaign.qualificationSettings &&
        !campaign.numberPurchasedId &&
        !campaign.callerIdId &&
        !campaign.rotationNumberIds.length
      )
        throw new BadRequestException(
          "Choose a caller ID or caller-ID pool before activating a qualification campaign.",
        );
      if (
        !campaign.qualificationSettings &&
        !campaign.externalNumberId &&
        !campaign.numberPurchasedId &&
        !campaign.callerIdId
      ) {
        const purchasedNumber = await this.numberPurchasedRepo.findOne({
          organizationId: ctx.organizationId,
          status: { in: ["active", "assigned"] },
        });
        if (!purchasedNumber) {
          throw new BadRequestException(
            "Campaign must have a phone number or caller ID to dial from",
          );
        }
      }

      // Queue all pending leads
      await this.leadQueueService.queueAllPending(campaignId);
    }

    return this.campaignRepo.updateStatus(campaignId, newStatus);
  }

  async deleteCampaign(
    ctx: OwnershipContext,
    campaignId: string,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);
    const campaign = await this.getCampaignWithAuth(ctx, campaignId);

    if (campaign.status !== "draft") {
      throw new BadRequestException("Can only delete draft campaigns");
    }

    return this.campaignRepo.delete(campaignId);
  }

  // List management
  async createList(
    ctx: OwnershipContext,
    campaignId: string,
    data: { name: string; description?: string; source?: string },
  ) {
    this.ensureOrganization(ctx);
    await this.getCampaignWithAuth(ctx, campaignId);
    return this.campaignListRepo.create({
      name: data.name,
      description: data.description,
      source: data.source,
      campaignId,
    });
  }

  async listLists(ctx: OwnershipContext, campaignId: string) {
    this.ensureOrganization(ctx);
    await this.getCampaignWithAuth(ctx, campaignId);
    return this.campaignListRepo.findByCampaignWithCounts(campaignId);
  }

  async deleteList(ctx: OwnershipContext, campaignId: string, listId: string) {
    this.ensureOrganization(ctx);
    await this.getCampaignWithAuth(ctx, campaignId);
    const list = await this.campaignListRepo.findById(listId);
    if (!list || list.campaignId !== campaignId) {
      throw new NotFoundException("List not found");
    }
    return this.campaignListRepo.delete(listId);
  }
}
