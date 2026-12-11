import { ForbiddenException, Injectable } from "@nestjs/common";
import {
  OutboundAnalyticsRepository,
  CampaignLeadRepository,
  OrganizationRepository,
} from "@ringee/database";
import { type ExecutionContext, OwnershipContext } from "@ringee/platform";
import { CampaignService } from "../campaign.service";

@Injectable()
export class OutboundAnalyticsService {
  constructor(
    private readonly analyticsRepo: OutboundAnalyticsRepository,
    private readonly campaignLeadRepo: CampaignLeadRepository,
    private readonly campaigns: CampaignService,
    private readonly organizations: OrganizationRepository,
  ) {}

  private async authorize(ctx: OwnershipContext, campaignId: string) {
    if (!ctx.organizationId)
      throw new ForbiddenException("Organization required");
    const isAdmin = await this.organizations.isWorkspaceAdmin(ctx);
    if (
      !isAdmin &&
      !(await this.organizations.isWorkspaceMember(ctx, ctx.userId))
    ) {
      throw new ForbiddenException("Organization membership required");
    }
    await this.campaigns.getCampaignById(ctx, campaignId, {
      requireMembershipForUserId: isAdmin ? undefined : ctx.userId,
    });
  }

  async getCampaignSummary(
    ctx: OwnershipContext,
    campaignId: string,
    startDate?: Date,
    endDate?: Date,
  ) {
    await this.authorize(ctx, campaignId);
    return this.campaignSummary(campaignId, startDate, endDate);
  }

  private async campaignSummary(
    campaignId: string,
    startDate?: Date,
    endDate?: Date,
  ) {
    const [stats, leadCounts] = await Promise.all([
      this.analyticsRepo.getCampaignSummary(campaignId, startDate, endDate),
      this.campaignLeadRepo.countByStatus(campaignId),
    ]);

    return { ...stats, leadsByStatus: leadCounts };
  }

  async getCampaignReport(
    ctx: OwnershipContext & { actor?: ExecutionContext["actor"] },
    campaignId: string,
    options: {
      startDate?: string;
      endDate?: string;
      includeAgents?: boolean;
      includeHourly?: boolean;
    },
  ) {
    const campaign = await this.campaigns.getForClient(ctx, campaignId);
    const start = options.startDate ? new Date(options.startDate) : undefined;
    const end = options.endDate ? new Date(options.endDate) : undefined;
    const [summary, dispositions, agents, hourly] = await Promise.all([
      this.campaignSummary(campaign.id, start, end),
      this.analyticsRepo.getDispositionDistribution(campaign.id, start, end),
      options.includeAgents !== false
        ? this.analyticsRepo.getAgentPerformance(campaign.id, start, end)
        : undefined,
      options.includeHourly
        ? this.analyticsRepo.getHourlyCallVolume(campaign.id, start, end)
        : undefined,
    ]);
    return {
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
      },
      window: {
        startDate: options.startDate ?? null,
        endDate: options.endDate ?? null,
      },
      summary,
      dispositions,
      ...(agents && { agents }),
      ...(hourly && { hourly }),
    };
  }

  async getAgentPerformance(
    ctx: OwnershipContext,
    campaignId: string,
    startDate?: Date,
    endDate?: Date,
  ) {
    await this.authorize(ctx, campaignId);
    return this.analyticsRepo.getAgentPerformance(
      campaignId,
      startDate,
      endDate,
    );
  }

  async getDispositionDistribution(
    ctx: OwnershipContext,
    campaignId: string,
    startDate?: Date,
    endDate?: Date,
  ) {
    await this.authorize(ctx, campaignId);
    return this.analyticsRepo.getDispositionDistribution(
      campaignId,
      startDate,
      endDate,
    );
  }

  async getDispositionsByAgent(
    ctx: OwnershipContext,
    campaignId: string,
    agentUserId?: string,
  ) {
    await this.authorize(ctx, campaignId);
    return this.analyticsRepo.getDispositionsByAgent(campaignId, agentUserId);
  }

  async getHourlyCallVolume(
    ctx: OwnershipContext,
    campaignId: string,
    startDate?: Date,
    endDate?: Date,
  ) {
    await this.authorize(ctx, campaignId);
    return this.analyticsRepo.getHourlyCallVolume(
      campaignId,
      startDate,
      endDate,
    );
  }
}
