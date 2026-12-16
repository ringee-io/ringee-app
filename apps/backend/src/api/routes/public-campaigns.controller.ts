import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Public } from "@ringee/platform";
import { CampaignService, OutboundAnalyticsService } from "@ringee/services";
import { z } from "zod";
import {
  AddCampaignLeadsShape,
  CAMPAIGN_LEAD_STATUS_VALUES,
  CAMPAIGN_STATUS_VALUES,
} from "../../generated/agent-contracts/schemas";
import { toCampaignLeadView, toCampaignView } from "../campaign.views";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { parseIsoDateBound } from "../query-dates";
import { optionalChoice, optionalText } from "./history.query";
import { parsePagination, parsePublicInput } from "./public-api.query";

const leadsBody = z.object({ leads: AddCampaignLeadsShape.leads });

@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1/campaigns")
export class PublicCampaignsController {
  constructor(
    private readonly campaigns: CampaignService,
    private readonly analytics: OutboundAnalyticsService,
  ) {}

  @Get()
  async list(
    @Req() request: CustomIntegrationApiRequest,
    @Query() query: Record<string, string>,
  ) {
    const paging = parsePagination(query.page, query.limit, { maxLimit: 50 });
    const { data, meta } = await this.campaigns.listForClient(
      request.executionContext,
      {
        page: paging.page ?? 1,
        limit: paging.limit ?? 10,
        search: optionalText(query.search, "search", 100),
        status: optionalChoice(query.status, "status", CAMPAIGN_STATUS_VALUES),
      },
    );
    return {
      ...meta,
      campaigns: data.map((campaign) => toCampaignView(campaign)),
    };
  }

  @Get(":campaignId")
  async get(
    @Req() request: CustomIntegrationApiRequest,
    @Param("campaignId", ParseUUIDPipe) campaignId: string,
  ) {
    return toCampaignView(
      await this.campaigns.getForClient(request.executionContext, campaignId),
      { full: true },
    );
  }

  @Get(":campaignId/leads")
  async listLeads(
    @Req() request: CustomIntegrationApiRequest,
    @Param("campaignId", ParseUUIDPipe) campaignId: string,
    @Query() query: Record<string, string>,
  ) {
    const paging = parsePagination(query.page, query.limit, { maxLimit: 50 });
    const status = optionalChoice(
      query.status,
      "status",
      CAMPAIGN_LEAD_STATUS_VALUES,
    );
    const { data, meta } = await this.campaigns.getLeadsForClient(
      request.executionContext,
      campaignId,
      {
        page: paging.page ?? 1,
        limit: paging.limit ?? 10,
        status,
      },
    );
    return {
      ...meta,
      campaignId,
      status: status ?? null,
      leads: data.map(toCampaignLeadView),
    };
  }

  @Post(":campaignId/leads")
  async addLeads(
    @Req() request: CustomIntegrationApiRequest,
    @Param("campaignId", ParseUUIDPipe) campaignId: string,
    @Body() body: unknown,
  ) {
    const { leads } = parsePublicInput(leadsBody, body);
    const result = await this.campaigns.addLeadsManually(
      request.executionContext,
      campaignId,
      leads,
    );
    return { ok: result.success, campaignId, ...result.summary };
  }

  @Get(":campaignId/analytics")
  async report(
    @Req() request: CustomIntegrationApiRequest,
    @Param("campaignId", ParseUUIDPipe) campaignId: string,
    @Query() query: Record<string, string>,
  ) {
    return this.analytics.getCampaignReport(
      request.executionContext,
      campaignId,
      {
        startDate: parseIsoDateBound(
          query.start_date,
          "start_date",
        )?.toISOString(),
        endDate: parseIsoDateBound(query.end_date, "end_date")?.toISOString(),
        includeAgents:
          optionalChoice(query.include_agents, "include_agents", [
            "true",
            "false",
          ]) !== "false",
        includeHourly:
          optionalChoice(query.include_hourly, "include_hourly", [
            "true",
            "false",
          ]) === "true",
      },
    );
  }
}
