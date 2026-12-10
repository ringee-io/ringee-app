import { ForbiddenException, Injectable } from "@nestjs/common";
import {
  OutboundAnalyticsRepository,
  CampaignLeadRepository,
  OrganizationRepository,
} from "@ringee/database";
import { OwnershipContext } from "@ringee/platform";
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
    const [stats, leadCounts] = await Promise.all([
      this.analyticsRepo.getCampaignSummary(campaignId, startDate, endDate),
      this.campaignLeadRepo.countByStatus(campaignId),
    ]);

    return { ...stats, leadsByStatus: leadCounts };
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
