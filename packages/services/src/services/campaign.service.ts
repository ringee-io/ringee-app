import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import {
  CampaignRepository,
  CampaignLeadRepository,
  CampaignMemberRepository,
  ContactRepository,
  TagRepository,
  Campaign,
  CampaignLeadStatus,
  Prisma,
  OrganizationRepository,
} from "@ringee/database";
import {
  OwnershipContext,
  CreateCampaignDto,
  UpdateCampaignStatusDto,
  ManualLeadDto,
  CSV_IMPORT_CONFIG,
  CsvImportFormat,
  CsvRowError,
  type ExecutionContext,
  isCampaignStatus,
} from "@ringee/platform";
import { CampaignLeadWriteService } from "./campaign-lead-write.service";
import { ContactService } from "./contact.service";
import { evaluateLeadCallingWindow } from "./outbound/compliance.service";

export interface CampaignLeadsImportResult {
  success: boolean;
  summary: {
    totalRows: number;
    contactsCreated: number;
    leadsAdded: number;
    duplicatesSkipped: number;
    invalidRows: number;
    errors: CsvRowError[];
  };
}

@Injectable()
export class CampaignService {
  constructor(
    private readonly campaignRepo: CampaignRepository,
    private readonly campaignLeadRepo: CampaignLeadRepository,
    private readonly campaignMemberRepo: CampaignMemberRepository,
    private readonly contactRepo: ContactRepository,
    private readonly tagRepo: TagRepository,
    private readonly contactService: ContactService,
    private readonly leadWrites: CampaignLeadWriteService,
    private readonly organizations: OrganizationRepository,
  ) {}

  private ensureOrganization(ctx: OwnershipContext): void {
    if (!ctx.organizationId) {
      throw new ForbiddenException("Campaigns require an organization");
    }
  }

  private async assertAdmin(ctx: OwnershipContext): Promise<void> {
    this.ensureOrganization(ctx);
    if (!(await this.organizations.isWorkspaceAdmin(ctx))) {
      throw new ForbiddenException(
        "This action is restricted to organization admins",
      );
    }
  }

  async createCampaign(
    ctx: OwnershipContext,
    dto: CreateCampaignDto,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);
    return this.campaignRepo.create(ctx.userId, ctx.organizationId!, {
      name: dto.name,
      description: dto.description,
    });
  }

  async getCampaignById(
    ctx: OwnershipContext,
    id: string,
    options?: {
      requireMembershipForUserId?: string;
      hideInaccessible?: boolean;
    },
  ) {
    this.ensureOrganization(ctx);
    const campaign = await this.campaignRepo.findById(id);

    if (!campaign) {
      throw new NotFoundException("Campaign not found");
    }

    if (campaign.organizationId !== ctx.organizationId) {
      if (options?.hideInaccessible)
        throw new NotFoundException("Campaign not found");
      throw new ForbiddenException("Access denied");
    }

    // Non-admin members may only open campaigns they're assigned to.
    if (options?.requireMembershipForUserId) {
      const isMember = await this.campaignMemberRepo.isMember(
        id,
        options.requireMembershipForUserId,
      );
      if (!isMember) {
        if (options.hideInaccessible)
          throw new NotFoundException("Campaign not found");
        throw new ForbiddenException("You don't have access to this campaign");
      }
    }

    return campaign;
  }

  private async clientReadMember(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
  ) {
    this.ensureOrganization(ctx);
    if (
      ctx.actor?.kind === "integration" ||
      (await this.organizations.isWorkspaceAdmin(ctx))
    ) {
      return undefined;
    }
    if (!(await this.organizations.isWorkspaceMember(ctx, ctx.userId))) {
      throw new ForbiddenException("Organization membership required");
    }
    return ctx.userId;
  }

  async listForClient(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
    options: {
      search?: string;
      status?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return this.listCampaigns(ctx, {
      ...options,
      memberUserId: await this.clientReadMember(ctx),
    });
  }

  async getForClient(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
    id: string,
  ) {
    return this.getCampaignById(ctx, id, {
      requireMembershipForUserId: await this.clientReadMember(ctx),
      hideInaccessible: ctx.actor?.kind === "integration",
    });
  }

  async getLeadsForClient(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
    id: string,
    options: { page?: number; limit?: number; status?: string },
  ) {
    return this.getLeads(ctx, id, {
      ...options,
      requireMembershipForUserId: await this.clientReadMember(ctx),
      hideInaccessible: ctx.actor?.kind === "integration",
    });
  }

  /** One lead of a campaign the caller may open. */
  async findLeadForClient(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
    campaignId: string,
    leadId: string,
  ) {
    await this.getForClient(ctx, campaignId);
    const lead = await this.campaignLeadRepo.findByIdWithContact(
      leadId,
      campaignId,
    );
    if (!lead) throw new NotFoundException("Lead not found");
    return lead;
  }

  /**
   * Ownership + membership gate for the dialer (CMP-002).
   *
   * Same rule as `getCampaignById`, but a missing campaign is reported as
   * Forbidden rather than NotFound: the dialer endpoints have always answered
   * that way, and it keeps them from confirming whether a campaign id exists
   * in someone else's organization.
   */
  async assertDialableCampaign(
    ctx: OwnershipContext,
    campaignId: string,
    options: { isOrgAdmin: boolean },
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);

    const campaign = await this.campaignRepo.findById(campaignId);
    if (!campaign || campaign.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Campaign not found in your organization");
    }

    if (!options.isOrgAdmin) {
      const isMember = await this.campaignMemberRepo.isMember(
        campaignId,
        ctx.userId,
      );
      if (!isMember) {
        throw new ForbiddenException("You are not assigned to this campaign");
      }
    }

    if (campaign.status !== "active") {
      throw new BadRequestException(
        "Activate this campaign before starting a calling session.",
      );
    }

    if (campaign.qualificationSettings)
      throw new ForbiddenException(
        "This campaign is executed by its Lead Qualification agent.",
      );
    return campaign;
  }

  /**
   * Confirm a campaign belongs to the caller's organization, without the
   * membership requirement — for acting on an existing attempt, where the
   * agent's assignment was already checked when the lead was handed to them.
   */
  async assertCampaignInWorkspace(
    ctx: OwnershipContext,
    campaignId: string,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);
    const campaign = await this.campaignRepo.findById(campaignId);
    if (!campaign || campaign.organizationId !== ctx.organizationId) {
      throw new ForbiddenException(
        "Attempt does not belong to your organization",
      );
    }
    return campaign;
  }

  async listCampaigns(
    ctx: OwnershipContext,
    options?: {
      search?: string;
      status?: string;
      page?: number;
      limit?: number;
      memberUserId?: string;
    },
  ) {
    this.ensureOrganization(ctx);
    return this.campaignRepo.listByOrganization(ctx.organizationId!, options);
  }

  async updateStatus(
    ctx: OwnershipContext,
    campaignId: string,
    dto: UpdateCampaignStatusDto,
  ): Promise<Campaign> {
    this.ensureOrganization(ctx);

    const campaign = await this.campaignRepo.findById(campaignId);

    if (!campaign) {
      throw new NotFoundException("Campaign not found");
    }

    if (campaign.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Access denied");
    }

    if (!isCampaignStatus(dto.status)) {
      throw new BadRequestException(`Invalid status: ${dto.status}`);
    }

    return this.campaignRepo.updateStatus(campaignId, dto.status);
  }

  async getLeads(
    ctx: OwnershipContext,
    campaignId: string,
    options?: {
      page?: number;
      limit?: number;
      status?: string;
      /** Free-text match against the contact's name or e-mail. */
      search?: string;
      /** Campaign-scoped `Disposition.code` recorded on one of the attempts. */
      dispositionCode?: string;
      /** Set for non-admin members: they may only read assigned campaigns. */
      requireMembershipForUserId?: string;
      hideInaccessible?: boolean;
    },
  ) {
    const { requireMembershipForUserId, hideInaccessible, ...query } =
      options ?? {};
    const campaign = await this.getCampaignById(ctx, campaignId, {
      requireMembershipForUserId,
      hideInaccessible,
    });
    const result = await this.campaignLeadRepo.findByCampaign(
      campaignId,
      query,
    );
    if (!campaign.respectLeadTimezone) return result;
    const now = new Date();
    return {
      ...result,
      data: result.data.map((lead) => ({
        ...lead,
        callingSchedule: ["pending", "queued"].includes(lead.status)
          ? evaluateLeadCallingWindow(campaign, lead.contact.phoneNumber, now)
          : null,
      })),
    };
  }

  /**
   * Remove a single lead from a campaign. This is a hard delete of the
   * CampaignLead row (and its cascaded call attempts / callbacks); the
   * underlying Contact is preserved. A lead that is actively being dialed
   * cannot be removed — releasing it mid-flight would corrupt the dialer
   * state, so the caller must wait for the call to wrap up first.
   */
  async deleteLead(
    ctx: OwnershipContext,
    campaignId: string,
    leadId: string,
  ): Promise<{ success: true }> {
    await this.assertAdmin(ctx);

    const campaign = await this.campaignRepo.findById(campaignId);

    if (!campaign) {
      throw new NotFoundException("Campaign not found");
    }

    if (campaign.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Access denied");
    }

    const lead = await this.campaignLeadRepo.findByIdWithContact(leadId);

    if (!lead || lead.campaignId !== campaignId) {
      throw new NotFoundException("Lead not found");
    }

    const inFlightStatuses: CampaignLeadStatus[] = [
      CampaignLeadStatus.locked,
      CampaignLeadStatus.dialing,
      CampaignLeadStatus.in_call,
      CampaignLeadStatus.wrap_up,
    ];

    if (inFlightStatuses.includes(lead.status)) {
      throw new BadRequestException(
        "This lead is currently being dialed and cannot be removed. Try again once the call has wrapped up.",
      );
    }

    await this.campaignLeadRepo.deleteById(leadId);

    return { success: true };
  }

  async addLeadsManually(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
    campaignId: string,
    leads: ManualLeadDto[],
  ): Promise<CampaignLeadsImportResult> {
    await this.assertAdmin(ctx);

    await this.getCampaignById(ctx, campaignId, {
      hideInaccessible: ctx.actor?.kind === "integration",
    });

    let contactsCreated = 0;
    let leadsAdded = 0;
    const contactIds: string[] = [];

    // Create/find contacts first
    for (const lead of leads) {
      // Preserve matches on secondary and legacy spellings of a number. If
      // no match exists, serialize creation of the supplied number.
      const existing = await this.contactRepo.findByPhone(ctx, lead.phone);
      if (existing) {
        contactIds.push(existing.id);
        continue;
      }
      const { contact, created } =
        await this.contactRepo.createUnlessPhoneTaken(ctx, lead.phone, {
          name: lead.name,
          phoneNumber: lead.phone,
          email: lead.email,
          company: lead.company,
          jobTitle: lead.jobTitle,
          locationRegion: lead.state,
          websiteUrl: lead.website,
          revenue: lead.revenue,
          companySize: lead.companySize,
        });
      if (created) contactsCreated++;

      contactIds.push(contact.id);
    }

    // The unique campaign/contact key handles duplicate and concurrent imports.
    const newLeads = contactIds.map((contactId, idx) => ({
      contactId,
      metadata: (leads[idx].metadata ?? undefined) as
        | Prisma.JsonValue
        | undefined,
    }));

    if (newLeads.length > 0) {
      leadsAdded = await this.campaignLeadRepo.createMany(campaignId, newLeads);
    }

    // Released even when this import added nothing. An earlier import that
    // created leads and then failed before releasing them leaves `pending`
    // rows behind, and this retry skips those contacts as duplicates — so a
    // release gated on `leadsAdded` would never reach them. `queueAllPending`
    // is campaign-wide and idempotent, so the unconditional call is what
    // recovers the stranded leads.
    await this.leadWrites.releaseLeadsIfRunning(campaignId);

    return {
      success: true,
      summary: {
        totalRows: leads.length,
        contactsCreated,
        leadsAdded,
        duplicatesSkipped: contactIds.length - leadsAdded,
        invalidRows: 0,
        errors: [],
      },
    };
  }

  /**
   * Add a contact that already exists in the workspace to a campaign.
   *
   * The counterpart to {@link addLeadsManually} for callers that already own
   * the Contact row — a CRM sync, not a CSV upload — so nothing here touches
   * contact fields. See {@link CampaignLeadWriteService.addContactToCampaign}
   * for the ownership, idempotency and queue-release rules it applies.
   */
  async addContactToCampaign(
    ctx: OwnershipContext,
    campaignId: string,
    contactId: string,
  ): Promise<{ added: boolean }> {
    return this.leadWrites.addContactToCampaign(ctx, campaignId, contactId);
  }

  /**
   * Ownership gate for writing leads into a campaign. See
   * {@link CampaignLeadWriteService.assertCampaignForLeadWrite}.
   */
  async assertCampaignForLeadWrite(
    ctx: OwnershipContext,
    campaignId: string,
  ): Promise<Campaign> {
    return this.leadWrites.assertCampaignForLeadWrite(ctx, campaignId);
  }

  async importLeadsFromCsv(
    ctx: OwnershipContext,
    campaignId: string,
    csvContent: string,
    tagIds?: string[],
    format?: CsvImportFormat,
  ): Promise<CampaignLeadsImportResult> {
    this.ensureOrganization(ctx);

    const campaign = await this.campaignRepo.findById(campaignId);

    if (!campaign) {
      throw new NotFoundException("Campaign not found");
    }

    if (campaign.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Access denied");
    }

    const validatedTagIds = await this.validateImportTagIds(ctx, tagIds);

    // Same reader, columns and validation as the Contacts import.
    const parsed = this.contactService.parseContactsCsv(csvContent, format);
    const validContacts = parsed.rows;

    // Process contacts and create leads
    let contactsCreated = 0;
    let leadsAdded = 0;
    let duplicatesSkipped = 0;
    const insertedPhones: string[] = [];

    for (
      let i = 0;
      i < validContacts.length;
      i += CSV_IMPORT_CONFIG.BATCH_SIZE
    ) {
      const batch = validContacts.slice(i, i + CSV_IMPORT_CONFIG.BATCH_SIZE);
      const phonesBatch = batch.map((c) => c.phoneNumber);

      // Check existing contacts
      const existingPhones = await this.contactRepo.findByPhoneNumbers(
        ctx,
        phonesBatch,
      );
      const existingPhonesSet = new Set(existingPhones);

      await this.contactRepo.updateImportedSalesProperties(
        ctx,
        batch.filter((contact) => existingPhonesSet.has(contact.phoneNumber)),
      );

      // Create new contacts
      const newContacts = batch.filter(
        (c) => !existingPhonesSet.has(c.phoneNumber),
      );

      if (newContacts.length > 0) {
        const count = await this.contactRepo.createMany(ctx, newContacts);
        contactsCreated += count;
        insertedPhones.push(
          ...newContacts.map((contact) => contact.phoneNumber),
        );
      }

      await this.contactService.syncImportedCompanyLinkedinProfiles(ctx, batch);

      // Get all contact IDs for this batch
      const contactIds: string[] = [];
      for (const contact of batch) {
        const dbContact = await this.contactRepo.findByPhone(
          ctx,
          contact.phoneNumber,
        );
        if (dbContact) {
          contactIds.push(dbContact.id);
        }
      }

      // Check existing leads in this campaign
      const existingLeadContactIds =
        await this.campaignLeadRepo.findExistingContactIds(
          campaignId,
          contactIds,
        );
      const existingLeadsSet = new Set(existingLeadContactIds);

      // Create campaign leads for new contacts only
      const newLeads = contactIds
        .filter((id) => !existingLeadsSet.has(id))
        .map((contactId) => ({ contactId, metadata: { source: "csv" } }));

      duplicatesSkipped += contactIds.length - newLeads.length;

      if (newLeads.length > 0) {
        const count = await this.campaignLeadRepo.createMany(
          campaignId,
          newLeads,
        );
        leadsAdded += count;
      }
    }

    // Unconditional, for the same reason as the manual path: leads left
    // `pending` by an earlier failed import are skipped as duplicates above,
    // so a count-gated release could never recover them.
    await this.leadWrites.releaseLeadsIfRunning(campaignId);

    if (validatedTagIds.length > 0 && insertedPhones.length > 0) {
      const newContactIds = await this.contactRepo.findContactIdsByPhoneNumbers(
        ctx,
        insertedPhones,
      );
      if (newContactIds.length > 0) {
        await this.tagRepo.assignTagsToContacts(newContactIds, validatedTagIds);
      }
    }

    return {
      success: true,
      summary: {
        totalRows: parsed.totalRows,
        contactsCreated,
        leadsAdded,
        duplicatesSkipped,
        invalidRows: parsed.errors.length,
        errors: parsed.errors.slice(0, 50),
      },
    };
  }

  private async validateImportTagIds(
    ctx: OwnershipContext,
    tagIds?: string[],
  ): Promise<string[]> {
    const uniqueTagIds = [...new Set(tagIds ?? [])];
    if (uniqueTagIds.length === 0) return [];

    const ownedTagIds = await this.tagRepo.findOwnedIds(ctx, uniqueTagIds);
    if (ownedTagIds.length !== uniqueTagIds.length) {
      throw new BadRequestException(
        "One or more tags are invalid or do not belong to this workspace",
      );
    }

    return uniqueTagIds;
  }
}
